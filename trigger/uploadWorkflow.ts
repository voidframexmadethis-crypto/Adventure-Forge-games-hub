// Durable Owner Studio upload workflow.
// Each Cloud Storage / package step runs as its own Trigger.dev task with retries.
// The Express server keeps the store record and in-memory upload session; these tasks
// run the verification, inspection and storage moves and return a serializable result.
import path from 'node:path';
import dotenv from 'dotenv';
import {AbortTaskRunError, batch, logger, task, wait} from '@trigger.dev/sdk';
import {packageCoverContentType} from '../shared/packageScan.ts';
import {FILE_SIGNATURE_SAMPLE_BYTES, formatZipBytes} from '../shared/uploadLimits.ts';
import {isPublicMediaType, getUploadType, type UploadKind} from '../shared/uploadTypes.ts';
import {checkFileSignature} from '../server/fileSignature.ts';
import {
  inspectUploadedPackage,
  moveMediaToPublic,
  movePackageToRelease,
  type UploadSession,
} from '../server/packageIntake.ts';
import {
  getGcsObjectSummary,
  normalizeGcsKey,
  readGcsObjectRange,
  uploadObjectToGcs,
  type GcsObjectSummary,
} from '../server/storage.ts';

dotenv.config();

export type {GcsObjectSummary};

export interface WorkflowFailure {
  ok: false;
  code: string;
  status: number;
  error: string;
  discardSession?: boolean;
}

export interface PackageMetadata {
  entryFile: string;
  manifestFound: boolean;
  manifestName: string;
  manifestShortName: string;
  manifestDescription: string;
  fileCount: number;
  totalUncompressedBytes: number;
}

export interface FinalizeUploadPayload {
  uploadId: string;
  kind: UploadKind;
  ownerKey: string;
  objectKey: string;
  prefix: string;
  filename: string;
  ext: string;
  sizeBytes: number;
  title: string;
  /** When true, the workflow pauses on a wait token before releasing the upload. */
  requireApproval?: boolean;
}

export interface FinalizeUploadOutput {
  ok: true;
  summary: GcsObjectSummary;
  moved: {objectKey: string; fileName?: string};
  packageData: PackageMetadata | null;
  coverImageUrl: string;
}

export type FinalizeUploadResult = FinalizeUploadOutput | WorkflowFailure;

function failure(
  code: string,
  status: number,
  error: string,
  discardSession = false,
): WorkflowFailure {
  return {ok: false, code, status, error, ...(discardSession ? {discardSession: true} : {})};
}

function runErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return typeof error === 'string' && error ? error : 'Unknown workflow error.';
}

// Step 1: confirm the browser uploaded the expected object into the expected bucket key.
export const verifyUploadedObjectTask = task({
  id: 'verify-uploaded-object',
  retry: {maxAttempts: 3},
  run: async (payload: {
    uploadId: string;
    ownerKey: string;
    objectKey: string;
    sizeBytes: number;
  }): Promise<{ok: true; summary: GcsObjectSummary} | WorkflowFailure> => {
    const object = await getGcsObjectSummary(payload.objectKey);
    if (!object.ok) {
      if (object.notFound) {
        return failure(
          'UPLOAD_OBJECT_MISSING',
          409,
          'No uploaded file was found for this session. Upload the file again.',
          true,
        );
      }
      // Transient cloud error: throw so the task retries.
      throw new Error(`The uploaded file could not be verified: ${object.error}`);
    }
    const summary = object.summary;

    if (summary.metadata.uploadId !== payload.uploadId) {
      return failure(
        'UPLOAD_IDENTITY_MISMATCH',
        409,
        'The uploaded object does not match this upload session.',
        true,
      );
    }
    if (summary.metadata.studioOwner !== payload.ownerKey) {
      return failure(
        'UPLOAD_OWNER_MISMATCH',
        403,
        'The uploaded object belongs to a different studio account.',
        true,
      );
    }
    if (summary.sizeBytes !== payload.sizeBytes) {
      return failure(
        'UPLOAD_SIZE_MISMATCH',
        409,
        `The uploaded file is ${formatZipBytes(summary.sizeBytes)} but the upload session expected ${formatZipBytes(payload.sizeBytes)}. Upload the file again.`,
        true,
      );
    }
    return {ok: true, summary};
  },
});

// Step 2a: read the first bytes and verify the real file format.
export const verifyFileSignatureTask = task({
  id: 'verify-file-signature',
  retry: {maxAttempts: 3},
  run: async (payload: {
    objectKey: string;
    filename: string;
    sizeBytes: number;
  }): Promise<{ok: true} | WorkflowFailure> => {
    const type = getUploadType(payload.filename);
    if (!type) {
      return failure('UNSUPPORTED_FILE_TYPE', 400, 'The uploaded file type is not supported.', true);
    }
    const sample = await readGcsObjectRange(
      payload.objectKey,
      0,
      Math.min(payload.sizeBytes, FILE_SIGNATURE_SAMPLE_BYTES),
    );
    const signature = checkFileSignature(type, sample, payload.sizeBytes);
    if (!signature.ok) {
      return failure('FILE_CONTENT_REJECTED', 400, signature.error, true);
    }
    return {ok: true};
  },
});

// Step 2b: inspect ZIP package structure straight from Cloud Storage. Runs in parallel
// with the file-signature check. A package cover, when present, is stored to the
// public media prefix and only its URL is returned.
export const inspectGamePackageTask = task({
  id: 'inspect-game-package',
  retry: {maxAttempts: 3},
  run: async (payload: {
    uploadId: string;
    objectKey: string;
    prefix: string;
    filename: string;
    sizeBytes: number;
  }): Promise<
    | {ok: true; packageData: PackageMetadata | null; coverImageUrl: string}
    | WorkflowFailure
  > => {
    if (!payload.filename.toLowerCase().endsWith('.zip')) {
      return {ok: true, packageData: null, coverImageUrl: ''};
    }
    const inspected = await inspectUploadedPackage({
      objectKey: payload.objectKey,
      sizeBytes: payload.sizeBytes,
    });
    if (!inspected.ok) {
      return failure('PACKAGE_REJECTED', inspected.status, inspected.error, true);
    }
    const pkg = inspected.package;
    let coverImageUrl = '';
    if (pkg.cover) {
      const rawExt = path.extname(pkg.cover.name).toLowerCase();
      const allowed =
        rawExt === '.png' ||
        rawExt === '.jpg' ||
        rawExt === '.jpeg' ||
        rawExt === '.webp' ||
        rawExt === '.gif';
      const ext = allowed ? rawExt : '.png';
      // Deterministic per upload so a retry overwrites the same media object.
      const fileName = `${payload.uploadId.slice(0, 8)}-cover${ext}`;
      const coverUpload = await uploadObjectToGcs({
        objectKey: normalizeGcsKey(payload.prefix, 'media', fileName),
        buffer: pkg.cover.data,
        contentType: packageCoverContentType(ext),
      });
      if (coverUpload.uploaded) {
        coverImageUrl = `/uploads/${fileName}`;
      } else {
        logger.warn('Package cover could not be stored; continuing without a cover.', {
          uploadId: payload.uploadId,
          error: coverUpload.error,
        });
      }
    }
    return {
      ok: true,
      packageData: {
        entryFile: pkg.entryFile,
        manifestFound: pkg.manifestFound,
        manifestName: pkg.manifestName,
        manifestShortName: pkg.manifestShortName,
        manifestDescription: pkg.manifestDescription,
        fileCount: pkg.fileCount,
        totalUncompressedBytes: pkg.totalUncompressedBytes,
      },
      coverImageUrl,
    };
  },
});

// Optional human approval gate. The run pauses until the token is completed from the
// app or the Trigger.dev dashboard, or until the 1 hour timeout expires.
export const approveUploadReleaseTask = task({
  id: 'approve-upload-release',
  retry: {maxAttempts: 3},
  run: async (payload: {uploadId: string; filename: string; title: string}) => {
    const token = await wait.createToken({
      timeout: '1h',
      tags: [`upload-${payload.uploadId}`],
    });
    logger.info('Waiting for upload release approval.', {
      uploadId: payload.uploadId,
      filename: payload.filename,
      title: payload.title,
      tokenId: token.id,
    });
    const result = await wait.forToken<{approved?: boolean; note?: string}>(token);
    if (!result.ok) {
      throw new AbortTaskRunError('The release approval window expired.');
    }
    if (result.output && result.output.approved === false) {
      throw new AbortTaskRunError('The release was rejected by the approver.');
    }
    return {approved: true};
  },
});

// Step 3: move the verified object from the incoming prefix into its final prefix.
export const moveUploadedObjectTask = task({
  id: 'move-uploaded-object',
  retry: {maxAttempts: 3},
  run: async (payload: {
    uploadId: string;
    kind: UploadKind;
    prefix: string;
    filename: string;
    ext: string;
    objectKey: string;
  }): Promise<{moved: {objectKey: string; fileName?: string}}> => {
    // Only the fields used by the move helpers are needed here.
    const session = {
      uploadId: payload.uploadId,
      kind: payload.kind,
      prefix: payload.prefix,
      filename: payload.filename,
      ext: payload.ext,
      objectKey: payload.objectKey,
    } as UploadSession;

    if (payload.kind === 'media') {
      const moved = await moveMediaToPublic(session, Date.now());
      if (!moved.ok) {
        // Throw so a transient Cloud Storage move failure retries this step alone.
        throw new Error(`The verified media could not be stored: ${moved.error}`);
      }
      return {moved: {objectKey: moved.objectKey, fileName: moved.fileName}};
    }
    const moved = await movePackageToRelease(session, Date.now());
    if (!moved.ok) {
      throw new Error(`The verified package could not be stored: ${moved.error}`);
    }
    return {moved: {objectKey: moved.objectKey}};
  },
});

// Main workflow: verify, check files in parallel, optional approval, then move.
export const finalizeStudioUploadTask = task({
  id: 'finalize-studio-upload',
  retry: {maxAttempts: 3},
  run: async (payload: FinalizeUploadPayload): Promise<FinalizeUploadResult> => {
    const verified = await verifyUploadedObjectTask.triggerAndWait({
      uploadId: payload.uploadId,
      ownerKey: payload.ownerKey,
      objectKey: payload.objectKey,
      sizeBytes: payload.sizeBytes,
    });
    if (!verified.ok) {
      return failure(
        'CLOUD_VERIFY_FAILED',
        502,
        `The uploaded file could not be verified: ${runErrorMessage(verified.error)}`,
      );
    }
    if (!verified.output.ok) return verified.output;
    const summary = verified.output.summary;

    // Signature verification and ZIP inspection are independent; run them together.
    const checks = await batch.triggerByTaskAndWait([
      {
        task: verifyFileSignatureTask,
        payload: {
          objectKey: payload.objectKey,
          filename: payload.filename,
          sizeBytes: summary.sizeBytes,
        },
      },
      {
        task: inspectGamePackageTask,
        payload: {
          uploadId: payload.uploadId,
          objectKey: payload.objectKey,
          prefix: payload.prefix,
          filename: payload.filename,
          sizeBytes: summary.sizeBytes,
        },
      },
    ]);

    const signatureRun = checks.runs[0];
    if (!signatureRun.ok) {
      return failure(
        'CLOUD_READ_FAILED',
        502,
        `The uploaded file could not be read for verification: ${runErrorMessage(signatureRun.error)}`,
      );
    }
    if (!signatureRun.output.ok) return signatureRun.output;

    const inspectionRun = checks.runs[1];
    if (!inspectionRun.ok) {
      return failure(
        'PACKAGE_REJECTED',
        502,
        `The uploaded package could not be inspected: ${runErrorMessage(inspectionRun.error)}`,
        true,
      );
    }
    if (!inspectionRun.output.ok) return inspectionRun.output;

    if (payload.kind === 'media' && !isPublicMediaType(payload.ext)) {
      return failure(
        'UNSUPPORTED_MEDIA_TYPE',
        400,
        'Only images, audio and video can be published as storefront media.',
        true,
      );
    }

    if (payload.requireApproval) {
      const approval = await approveUploadReleaseTask.triggerAndWait({
        uploadId: payload.uploadId,
        filename: payload.filename,
        title: payload.title,
      });
      if (!approval.ok || !approval.output.approved) {
        return failure(
          'RELEASE_NOT_APPROVED',
          403,
          'The release did not receive approval before it was published.',
        );
      }
    }

    const moved = await moveUploadedObjectTask.triggerAndWait({
      uploadId: payload.uploadId,
      kind: payload.kind,
      prefix: payload.prefix,
      filename: payload.filename,
      ext: payload.ext,
      objectKey: payload.objectKey,
    });
    if (!moved.ok) {
      return failure(
        'CLOUD_MOVE_FAILED',
        502,
        `The verified ${payload.kind} could not be stored: ${runErrorMessage(moved.error)}`,
      );
    }

    return {
      ok: true,
      summary,
      moved: moved.output.moved,
      packageData: inspectionRun.output.packageData,
      coverImageUrl: inspectionRun.output.coverImageUrl,
    };
  },
});
