// Direct-to-cloud upload intake: upload sessions, file type rules and storage moves.
// There is no application minimum or maximum file size. Archives are still checked for
// unsafe structure and decompression bombs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAX_PACKAGE_COVER_BYTES,
  MAX_PACKAGE_MANIFEST_BYTES,
  MAX_ZIP_CENTRAL_DIRECTORY_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_ENTRY_NAME_CHARS,
  MAX_ZIP_UNCOMPRESSED_BYTES,
  formatZipBytes,
} from '../shared/uploadLimits.ts';
import {
  isPackageManifestPath,
  isUnsafePackagePath,
  parsePackageManifest,
  pickPackageCoverEntry,
  pickPackageEntryFile,
  type PackageManifest,
} from '../shared/packageScan.ts';
import {
  MAX_ACTIVE_UPLOADS_PER_OWNER,
  UPLOAD_SESSION_TTL_MS,
  type UploadedPublicAsset,
} from '../shared/uploadProtocol.ts';
import {
  getUploadType,
  isPublicMediaType,
  uploadTypeSummary,
  type UploadFileType,
  type UploadKind,
} from '../shared/uploadTypes.ts';
import {
  cancelGcsResumableSession,
  createGcsResumableUpload,
  deleteGcsObject,
  getGcsObjectSummary,
  moveGcsObject,
  readGcsObjectRange,
} from './storage.ts';
import {readZipEntryBytes, scanZipDirectory, type ZipEntry, type ZipRangeReader} from './zipInspector.ts';

export interface UploadSession {
  uploadId: string;
  kind: UploadKind;
  ownerKey: string;
  filename: string;
  ext: string;
  contentType: string;
  type: UploadFileType;
  sizeBytes: number;
  gameId: string;
  title: string;
  publish: boolean;
  externalStoragePath: string;
  prefix: string;
  objectKey: string;
  /** Sensitive short-lived write credential. Never log or return this outside the init call. */
  sessionUrl: string;
  createdAtMs: number;
  expiresAtMs: number;
  finalObjectKey?: string;
  completedGameId?: string;
  completedAsset?: UploadedPublicAsset;
}

const sessions = new Map<string, UploadSession>();

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = (process.env[name] || '').trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.floor(value);
}

// Archive inspection guard. This protects the inspector from decompression bombs.
// It is not a file size policy and it can be raised with STUDIO_MAX_UNCOMPRESSED_BYTES.
export function getMaxUncompressedBytes(): number {
  return readPositiveIntEnv('STUDIO_MAX_UNCOMPRESSED_BYTES', MAX_ZIP_UNCOMPRESSED_BYTES);
}

export const ARCHIVE_SAFETY_LIMITS = {
  maxEntries: MAX_ZIP_ENTRIES,
  maxCentralDirectoryBytes: MAX_ZIP_CENTRAL_DIRECTORY_BYTES,
  maxEntryNameChars: MAX_ZIP_ENTRY_NAME_CHARS,
};

export function archiveUncompressedLimitError(): string {
  return `The archive contents expand beyond the configured decompression-safety limit of ${formatZipBytes(
    getMaxUncompressedBytes(),
  )}. Raise STUDIO_MAX_UNCOMPRESSED_BYTES to inspect larger archives.`;
}

// Returns a safe base filename with a supported extension, or null.
export function sanitizeUploadFilename(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const base = path.basename(raw.trim().replace(/\\/g, '/'));
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, '-').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  const dot = cleaned.lastIndexOf('.');
  if (dot <= 0) return null;
  const extension = cleaned.slice(dot).toLowerCase();
  const stem = cleaned.slice(0, dot).slice(0, 160) || 'file';
  const safeName = `${stem}${extension}`;
  if (!getUploadType(safeName)) return null;
  return safeName;
}

export function buildIncomingObjectKey(prefix: string, uploadId: string, filename: string): string {
  const safePrefix = prefix.replace(/^\/+|\/+$/g, '');
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '-');
  return [safePrefix, 'uploads', 'incoming', `${uploadId}-${safeName}`].filter(Boolean).join('/');
}

export async function createUploadSession(params: {
  ownerKey: string;
  filename: string;
  sizeBytes: number;
  kind: UploadKind;
  gameId: string;
  title: string;
  publish: boolean;
  externalStoragePath: string;
  prefix: string;
  origin?: string;
}): Promise<
  {ok: true; session: UploadSession} | {ok: false; status: number; code: string; error: string}
> {
  const type = getUploadType(params.filename);
  if (!type) {
    return {
      ok: false,
      status: 400,
      code: 'UNSUPPORTED_FILE_TYPE',
      error: `Unsupported file type. Supported files: ${uploadTypeSummary()}.`,
    };
  }
  if (params.kind === 'media' && !isPublicMediaType(type.ext)) {
    return {
      ok: false,
      status: 400,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      error:
        'This field takes storefront media only. Supported media: images (PNG, JPG, WEBP, GIF, AVIF), audio (MP3, WAV, OGG, M4A, AAC, FLAC, OPUS) and video (MP4, WEBM, MOV, M4V, OGV).',
    };
  }
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes < 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FILE_SIZE',
      error: 'The file size could not be read. Choose the file again.',
    };
  }
  if (params.sizeBytes === 0) {
    return {
      ok: false,
      status: 400,
      code: 'EMPTY_FILE',
      error: 'The file is empty (0 bytes). Choose a file that contains data.',
    };
  }
  if (countActiveSessionsForOwner(params.ownerKey) >= MAX_ACTIVE_UPLOADS_PER_OWNER) {
    return {
      ok: false,
      status: 429,
      code: 'TOO_MANY_ACTIVE_UPLOADS',
      error: `There are already ${MAX_ACTIVE_UPLOADS_PER_OWNER} uploads in progress for this studio. Finish or cancel one before you start another.`,
    };
  }

  const uploadId = cryptoRandomId();
  const objectKey = buildIncomingObjectKey(params.prefix, uploadId, params.filename);
  const created = await createGcsResumableUpload({
    objectKey,
    contentType: type.contentType,
    origin: params.origin,
    metadata: {
      uploadId,
      studioOwner: params.ownerKey,
      filename: params.filename,
      declaredSize: String(params.sizeBytes),
      gameId: params.gameId,
      kind: params.kind,
    },
  });
  if (!created.ok) {
    console.error(
      `[studio-upload] upload session failed (${created.code}): ${created.error} ${created.hint}`,
    );
    return {
      ok: false,
      status: 503,
      code: created.code,
      error: `${created.error} ${created.hint}`,
    };
  }

  const now = Date.now();
  const session: UploadSession = {
    uploadId,
    kind: params.kind,
    ownerKey: params.ownerKey,
    filename: params.filename,
    ext: type.ext,
    contentType: type.contentType,
    type,
    sizeBytes: params.sizeBytes,
    gameId: params.gameId,
    title: params.title,
    publish: params.publish,
    externalStoragePath: params.externalStoragePath,
    prefix: params.prefix,
    objectKey,
    sessionUrl: created.sessionUrl,
    createdAtMs: now,
    expiresAtMs: now + UPLOAD_SESSION_TTL_MS,
  };
  sessions.set(uploadId, session);
  return {ok: true, session};
}

export function findUploadSession(uploadId: string): UploadSession | null {
  return sessions.get(uploadId) || null;
}

export function markUploadSessionCompletedGame(
  uploadId: string,
  gameId: string,
  finalObjectKey: string,
): void {
  const session = sessions.get(uploadId);
  if (!session) return;
  session.completedGameId = gameId;
  session.finalObjectKey = finalObjectKey;
}

export function markUploadSessionCompletedAsset(uploadId: string, asset: UploadedPublicAsset): void {
  const session = sessions.get(uploadId);
  if (!session) return;
  session.completedAsset = asset;
  session.finalObjectKey = asset.gcsObjectKey;
}

export function countActiveSessionsForOwner(ownerKey: string): number {
  let count = 0;
  for (const session of sessions.values()) {
    if (session.ownerKey === ownerKey && !session.completedGameId && !session.completedAsset) {
      count += 1;
    }
  }
  return count;
}

// Removes a failed or rejected upload: cancels the session and deletes the partial object.
export async function discardUploadSession(session: UploadSession): Promise<void> {
  sessions.delete(session.uploadId);
  await cancelGcsResumableSession(session.sessionUrl);
  try {
    await deleteGcsObject(session.objectKey);
  } catch {
    // A missing or already removed object needs no further action.
  }
}

// Cancels uploads that were never finished, so abandoned sessions do not hold storage.
export async function pruneExpiredUploadSessions(now = Date.now()): Promise<number> {
  let removed = 0;
  for (const session of [...sessions.values()]) {
    const finished = Boolean(session.completedGameId || session.completedAsset);
    if (finished) {
      if (now - session.expiresAtMs > UPLOAD_SESSION_TTL_MS) {
        sessions.delete(session.uploadId);
      }
      continue;
    }
    if (now <= session.expiresAtMs) continue;
    await discardUploadSession(session);
    removed += 1;
  }
  return removed;
}

export async function movePackageToRelease(
  session: UploadSession,
  stamp: number,
): Promise<{ok: true; objectKey: string} | {ok: false; error: string}> {
  const safePrefix = session.prefix.replace(/^\/+|\/+$/g, '');
  const safeName = session.filename.replace(/[^a-zA-Z0-9._-]/g, '-');
  const releaseKey = [safePrefix, 'releases', `${stamp}-${session.uploadId.slice(0, 8)}-${safeName}`]
    .filter(Boolean)
    .join('/');
  const result = await moveGcsObject(session.objectKey, releaseKey);
  return result.ok ? {ok: true, objectKey: releaseKey} : {ok: false, error: result.error};
}

export async function moveMediaToPublic(
  session: UploadSession,
  stamp: number,
): Promise<{ok: true; objectKey: string; fileName: string} | {ok: false; error: string}> {
  const safePrefix = session.prefix.replace(/^\/+|\/+$/g, '');
  const fileName = `${stamp}-${session.uploadId.slice(0, 8)}${session.ext}`;
  const mediaKey = [safePrefix, 'media', fileName].filter(Boolean).join('/');
  const result = await moveGcsObject(session.objectKey, mediaKey);
  return result.ok
    ? {ok: true, objectKey: mediaKey, fileName}
    : {ok: false, error: result.error};
}

export interface InspectedPackage {
  entryFile: string;
  manifestFound: boolean;
  manifestName: string;
  manifestShortName: string;
  manifestDescription: string;
  fileCount: number;
  totalUncompressedBytes: number;
  cover: {name: string; data: Buffer} | null;
}

export type PackageInspectionResult =
  | {ok: true; package: InspectedPackage}
  | {ok: false; status: number; error: string};

function gcsZipReader(objectKey: string, sizeBytes: number): ZipRangeReader {
  return {
    size: sizeBytes,
    readRange: (start: number, length: number) => readGcsObjectRange(objectKey, start, length),
  };
}

// Reads the archive structure and the small entries it needs straight from Cloud Storage.
export async function inspectUploadedPackage(params: {
  objectKey: string;
  sizeBytes: number;
}): Promise<PackageInspectionResult> {
  const reader = gcsZipReader(params.objectKey, params.sizeBytes);

  const maxUncompressedBytes = getMaxUncompressedBytes();
  const scan = await scanZipDirectory(reader, {
    ...ARCHIVE_SAFETY_LIMITS,
    maxUncompressedBytes,
    uncompressedLimitLabel: formatZipBytes(maxUncompressedBytes),
  });
  if (!scan.ok) {
    return {ok: false, status: 400, error: scan.error};
  }

  let manifestData: PackageManifest | null = null;
  let manifestFound = false;
  let manifestEntry: ZipEntry | undefined;

  const htmlCandidates: string[] = [];
  for (const entry of scan.entries) {
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      htmlCandidates.push(entry.name);
    }
    if (!manifestEntry && isPackageManifestPath(entry.name)) {
      manifestEntry = entry;
    }
  }

  if (manifestEntry) {
    const manifestBytes = await readZipEntryBytes(
      reader,
      manifestEntry,
      MAX_PACKAGE_MANIFEST_BYTES,
    );
    if (manifestBytes.ok) {
      const parsed = parsePackageManifest(manifestBytes.data.toString('utf8'));
      if (parsed) {
        manifestData = parsed;
        manifestFound = true;
      }
    }
  }

  const entryNames = scan.entries.map((entry) => entry.name);
  const coverName = pickPackageCoverEntry(entryNames, manifestData?.icons);
  let cover: {name: string; data: Buffer} | null = null;
  if (coverName) {
    const coverEntry = scan.entries.find((entry) => entry.name === coverName);
    if (coverEntry) {
      const bytes = await readZipEntryBytes(reader, coverEntry, MAX_PACKAGE_COVER_BYTES);
      if (bytes.ok && bytes.data.length > 0) {
        cover = {name: coverName, data: bytes.data};
      }
    }
  }

  return {
    ok: true,
    package: {
      entryFile: pickPackageEntryFile(htmlCandidates),
      manifestFound,
      manifestName: typeof manifestData?.name === 'string' ? manifestData.name.trim() : '',
      manifestShortName:
        typeof manifestData?.short_name === 'string' ? manifestData.short_name.trim() : '',
      manifestDescription:
        typeof manifestData?.description === 'string' ? manifestData.description.trim() : '',
      fileCount: scan.entries.length,
      totalUncompressedBytes: scan.totalUncompressedBytes,
      cover,
    },
  };
}

export async function verifyUploadedObject(objectKey: string) {
  return getGcsObjectSummary(objectKey);
}

export function isSafeIncomingKey(objectKey: string, prefix: string): boolean {
  const safePrefix = prefix.replace(/^\/+|\/+$/g, '');
  const expected = [safePrefix, 'uploads', 'incoming'].filter(Boolean).join('/');
  if (!objectKey.startsWith(`${expected}/`)) return false;
  return !isUnsafePackagePath(objectKey);
}

export async function writePackageCoverToDisk(
  uploadsDir: string,
  cover: {name: string; data: Buffer},
): Promise<{fileName: string; fullPath: string} | null> {
  const ext = path.extname(cover.name).toLowerCase();
  const allowed = ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.gif';
  const fileName = `${Date.now()}-${cryptoRandomId(4)}${allowed ? ext : '.png'}`;
  const fullPath = path.resolve(uploadsDir, fileName);
  if (!fullPath.startsWith(uploadsDir + path.sep)) return null;
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, {recursive: true});
  fs.writeFileSync(fullPath, cover.data);
  return {fileName, fullPath};
}

function cryptoRandomId(byteLength = 16): string {
  return crypto.randomBytes(byteLength).toString('hex');
}
