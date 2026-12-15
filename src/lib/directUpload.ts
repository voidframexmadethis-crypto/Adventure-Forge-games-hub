// Backend-free Owner Studio uploads.
// Files are written to this browser's IndexedDB. The storefront on this device
// can show them right away. To make them live for visitors, Owner Studio exports
// a site update zip with public/catalog.json and public/uploads/*.
import type {
  DirectUploadCompleteResponse,
  UploadedPublicAsset,
} from '../../shared/uploadProtocol.ts';
import type {UploadKind} from '../../shared/uploadTypes.ts';
import type {PwaBundleInfo, StudioGameRecord} from '../../shared/types.ts';
import {
  buildPwaBundle,
  createLocalFilePath,
  getLocalGame,
  resolveMediaUrl,
  saveLocalFile,
  saveLocalGamePatch,
  setLocalPreviewUrl,
} from './localStudioStore.ts';
import {
  isPersistentStorageConnected,
  syncPersistentStudioData,
  uploadFileToPersistentStorage,
} from './persistentStore.ts';
import {
  uploadZipToGitHubRelease,
  type GitHubUploadedRelease,
} from './githubReleases.ts';

export interface DirectUploadProgress {
  percent: number;
  label: string;
}

interface DirectUploadBaseParams {
  file: File;
  /** Kept for compatibility. No backend request is made. */
  authHeaders?: Record<string, string>;
  onProgress?: (progress: DirectUploadProgress) => void;
}

export interface GamePackageUploadOptions extends DirectUploadBaseParams {
  gameId?: string;
  title?: string;
  version?: string;
  description?: string;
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

type InternalParams = DirectUploadBaseParams & {
  kind: UploadKind;
  gameId?: string;
  title?: string;
  version?: string;
  description?: string;
  publishNow?: boolean;
  externalStoragePath?: string;
};

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function emit(params: DirectUploadBaseParams, percent: number, label: string): void {
  params.onProgress?.({percent: clampPercent(percent), label});
}

function emptyChecksums(path: string, size: number) {
  return {
    bucketName: 'browser',
    objectKey: path,
    sizeBytes: size,
    generation: 'local',
    crc32c: '',
    md5Hash: '',
  };
}

async function runLocalUpload(
  params: InternalParams,
): Promise<{ok: true; response: DirectUploadCompleteResponse} | UploadFailure> {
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
    const kind = params.kind === 'package' ? 'package' : 'media';
    const persistent = isPersistentStorageConnected();
    emit(
      params,
      5,
      persistent ? `Uploading ${file.name}...` : `Saving ${file.name} in this browser...`,
    );

    let fileUrl = '';
    let storagePath = '';
    let storageType = file.type || 'application/octet-stream';
    let storageLabel = 'Browser only (not persistent yet)';
    let githubRelease: GitHubUploadedRelease | null = null;

    if (persistent) {
      storagePath = createLocalFilePath(file, kind);
      if (kind === 'package') {
        // Game ZIPs live as GitHub Release assets. The client stages the file
        // in temporary site storage; the Worker streams it to GitHub, then
        // deletes the temporary copy.
        const github = await uploadZipToGitHubRelease({
          file,
          title: params.title?.trim() || file.name.replace(/\.[^.]+$/, '') || 'Untitled',
          version: params.version,
          description: params.description,
          gameId: params.gameId,
          onProgress: (progress) => emit(params, progress.percent, progress.label),
        });
        if (!github.ok) {
          return {
            ok: false,
            status: github.status || 502,
            code: github.code || 'GITHUB_UPLOAD_FAILED',
            error: `GitHub Releases upload failed: ${
              github.error || 'unknown error'
            } The file was not saved.`,
          };
        }
        githubRelease = github.release;
        fileUrl = github.release.downloadUrl;
        storagePath = github.release.storageKey;
        storageType = file.type || 'application/zip';
        storageLabel = 'GitHub Releases';
      } else {
        try {
          const remote = await uploadFileToPersistentStorage(file, storagePath, (progress) => {
            emit(params, progress.percent, progress.label);
          });
          fileUrl = remote.url;
          storageLabel = 'Persistent storage';
        } catch (err) {
          return {
            ok: false,
            status: 502,
            code: 'PERSISTENT_UPLOAD_FAILED',
            error: `Persistent upload failed: ${
              err instanceof Error ? err.message : 'unknown error'
            } The file was not saved.`,
          };
        }
        setLocalPreviewUrl(storagePath, file);
      }
    } else {
      const stored = await saveLocalFile(file, kind);
      storagePath = stored.path;
      storageType = stored.type;
      fileUrl = stored.url;
      emit(params, 92, 'Finishing upload...');
    }

    if (params.kind === 'package') {
      const existing = params.gameId ? await getLocalGame(params.gameId) : null;
      const title =
        params.title?.trim() || existing?.title || file.name.replace(/\.[^.]+$/, '') || 'Untitled';
      const pwaBundle = buildPwaBundle(file);
      const githubFields = githubRelease
        ? {
            storageProvider: 'github' as const,
            githubReleaseId: githubRelease.githubReleaseId,
            githubAssetId: githubRelease.githubAssetId,
            githubTag: githubRelease.githubTag,
            githubHtmlUrl: githubRelease.htmlUrl,
          }
        : {};
      const game = await saveLocalGamePatch(existing?.id ?? null, {
        title,
        status: params.publishNow ? 'published' : existing?.status || 'draft',
        hasDownloadPackage: true,
        downloadPackageName: githubRelease?.fileName || file.name,
        downloadPackageUrl: fileUrl,
        externalStoragePath: githubRelease
          ? githubRelease.htmlUrl || fileUrl
          : params.externalStoragePath?.trim() || existing?.externalStoragePath || fileUrl,
        storageProviderLabel: storageLabel,
        gcsObjectKey: storagePath,
        ...githubFields,
        pwaBundle,
        deliveryType: existing?.deliveryType || 'download',
        downloadFormatLabel: existing?.downloadFormatLabel || 'Static package',
        downloadPlatforms: existing?.downloadPlatforms || [],
        testedInstallPlatforms: existing?.testedInstallPlatforms || [],
      });
      if (persistent) {
        const synced = await syncPersistentStudioData();
        if (!synced.ok) {
          return {
            ok: false,
            status: 502,
            code: synced.code || 'PERSISTENT_CATALOG_FAILED',
            error: `The file reached GitHub Releases, but the catalog could not be saved: ${synced.error || 'unknown error'}`,
          };
        }
        emit(
          params,
          100,
          kind === 'package' ? 'Uploaded to GitHub Releases.' : 'Saved in persistent storage.',
        );
      } else {
        emit(
          params,
          100,
          'Saved in this browser. Sign in with Freebuff to publish it for all visitors.',
        );
      }
      return {
        ok: true,
        response: {
          kind: 'package',
          game,
          pwaBundle,
          upload: emptyChecksums(storagePath, file.size),
        },
      };
    }

    const asset: UploadedPublicAsset = {
      url: fileUrl,
      originalName: file.name,
      sizeBytes: file.size,
      contentType: storageType,
      gcsObjectKey: storagePath,
      crc32c: '',
      md5Hash: '',
    };
    emit(
      params,
      100,
      persistent
        ? 'Saved in persistent storage.'
        : 'Saved in this browser. Sign in with Freebuff to publish it for all visitors.',
    );
    return {
      ok: true,
      response: {
        kind: 'media',
        asset,
        upload: emptyChecksums(storagePath, file.size),
      },
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error:
        err instanceof Error
          ? err.message
          : 'The file could not be saved in this browser. Check that storage is allowed.',
      code: 'LOCAL_STORAGE_FAILED',
    };
  }
}

export async function uploadGamePackageDirect(
  params: GamePackageUploadOptions,
): Promise<PackageUploadResult> {
  const result = await runLocalUpload({...params, kind: 'package'});
  if (!result.ok) return result;
  const response = result.response;
  if (response.kind !== 'package') {
    return {ok: false, status: 500, error: 'Unexpected upload response.', code: 'UPLOAD_RESPONSE_MISMATCH'};
  }
  return {ok: true, kind: 'package', game: response.game, pwaBundle: response.pwaBundle};
}

export async function uploadMediaFileDirect(params: MediaUploadOptions): Promise<MediaUploadResult> {
  const result = await runLocalUpload({...params, kind: 'media'});
  if (!result.ok) return result;
  const response = result.response;
  if (response.kind !== 'media') {
    return {ok: false, status: 500, error: 'Unexpected upload response.', code: 'UPLOAD_RESPONSE_MISMATCH'};
  }
  return {ok: true, kind: 'media', asset: response.asset};
}

export {resolveMediaUrl};
