// Owner Studio uploads now go to Adventure Forge Storage through resumable
// multipart transfers. Files are verified with SHA-256 and stored persistently.
import type {
  UploadedPublicAsset,
} from '../../shared/uploadProtocol.ts';
import type {PwaBundleInfo, StudioGameRecord} from '../../shared/types.ts';
import {StorageApiError} from '../../shared/storageTypes.ts';
import {
  buildPwaBundle,
  getLocalGame,
  resolveMediaUrl,
  saveLocalGamePatch,
} from './localStudioStore.ts';
import {uploadFileResumable} from './storageClient.ts';

export interface DirectUploadProgress {
  percent: number;
  label: string;
}

interface DirectUploadBaseParams {
  file: File;
  /** Kept for compatibility. Storage access is same-origin and needs no token. */
  authHeaders?: Record<string, string>;
  onProgress?: (progress: DirectUploadProgress) => void;
}

export interface GamePackageUploadOptions extends DirectUploadBaseParams {
  gameId?: string;
  title?: string;
  publishNow?: boolean;
  externalStoragePath?: string;
}

export interface MediaUploadOptions extends DirectUploadBaseParams {}

export interface UploadFailure {
  ok: false;
  status: number;
  error: string;
  code?: string;
}

export type PackageUploadResult =
  | {ok: true; kind: 'package'; game: StudioGameRecord; pwaBundle: PwaBundleInfo}
  | UploadFailure;

export type MediaUploadResult =
  | {ok: true; kind: 'media'; asset: UploadedPublicAsset}
  | UploadFailure;

function emit(params: DirectUploadBaseParams, percent: number, label: string): void {
  if (!Number.isFinite(percent)) return;
  params.onProgress?.({percent: Math.max(0, Math.min(100, Math.round(percent))), label});
}

function uploadFailure(err: unknown): UploadFailure {
  if (err instanceof StorageApiError) {
    return {
      ok: false,
      status: err.status,
      error: err.message,
      code: err.code,
    };
  }
  return {
    ok: false,
    status: 0,
    error: err instanceof Error ? err.message : 'The file could not be saved in Adventure Forge Storage.',
    code: 'STORAGE_UPLOAD_FAILED',
  };
}

export async function uploadGamePackageDirect(
  params: GamePackageUploadOptions,
): Promise<PackageUploadResult> {
  const {file} = params;
  if (file.size === 0) {
    return {
      ok: false,
      status: 400,
      error: 'The file is empty (0 bytes). Choose a file that contains data.',
      code: 'EMPTY_FILE',
    };
  }
  try {
    const stored = await uploadFileResumable(file, {
      kind: 'package',
      onProgress: ({percent, label}) => emit(params, percent, label),
    });
    const pwaBundle = buildPwaBundle(file);
    const existing = params.gameId ? await getLocalGame(params.gameId) : null;
    const title =
      params.title?.trim() || existing?.title || file.name.replace(/\.[^.]+$/, '') || 'Untitled';
    const game = await saveLocalGamePatch(existing?.id ?? null, {
      title,
      status: params.publishNow ? 'published' : existing?.status || 'draft',
      hasDownloadPackage: true,
      downloadPackageName: file.name,
      downloadPackageUrl: stored.downloadUrl,
      externalStoragePath: params.externalStoragePath?.trim() || existing?.externalStoragePath || stored.downloadUrl,
      storageProviderLabel: 'Adventure Forge Storage',
      gcsObjectKey: stored.sha256,
      packageSha256: stored.sha256,
      pwaBundle,
      deliveryType: existing?.deliveryType || 'download',
      downloadFormatLabel: existing?.downloadFormatLabel || 'Stored game package',
      downloadPlatforms: existing?.downloadPlatforms || [],
      testedInstallPlatforms: existing?.testedInstallPlatforms || [],
    });
    emit(
      params,
      100,
      stored.duplicate
        ? 'Upload complete. Duplicate detected; the existing stored file was reused.'
        : 'Saved in Adventure Forge Storage. File is persistent and verified.',
    );
    return {ok: true, kind: 'package', game, pwaBundle};
  } catch (err) {
    return uploadFailure(err);
  }
}

export async function uploadMediaFileDirect(params: MediaUploadOptions): Promise<MediaUploadResult> {
  const {file} = params;
  if (file.size === 0) {
    return {
      ok: false,
      status: 400,
      error: 'The file is empty (0 bytes). Choose a file that contains data.',
      code: 'EMPTY_FILE',
    };
  }
  try {
    const stored = await uploadFileResumable(file, {
      kind: 'media',
      onProgress: ({percent, label}) => emit(params, percent, label),
    });
    const asset: UploadedPublicAsset = {
      url: stored.downloadUrl,
      originalName: file.name,
      sizeBytes: stored.sizeBytes,
      contentType: stored.contentType,
      gcsObjectKey: stored.sha256,
      crc32c: '',
      md5Hash: '',
    };
    emit(params, 100, 'Saved in Adventure Forge Storage. File is persistent and verified.');
    return {ok: true, kind: 'media', asset};
  } catch (err) {
    return uploadFailure(err);
  }
}

export {resolveMediaUrl};
