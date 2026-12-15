// GitHub Releases ZIP upload client.
// The ZIP uploads in 40 MB chunks to temporary site storage, then the Worker
// streams it to a new GitHub Release asset and deletes the temporary copy.
import {
  uploadFileToPersistentStorage,
  type UploadProgress,
} from './persistentStore.ts';
import {createLocalFilePath} from './localStudioStore.ts';

export const GITHUB_MAX_ASSET_BYTES = 2 * 1024 * 1024 * 1024;

export interface GitHubReleaseStatus {
  configured: boolean;
  repo: string;
  uploads?: boolean;
  error?: string;
}

export interface GitHubUploadedRelease {
  fileName: string;
  storedFileName?: string;
  sizeBytes: number;
  downloadUrl: string;
  htmlUrl: string;
  storageKey: string;
  storageProvider: 'github';
  githubReleaseId: number;
  githubAssetId: number;
  githubTag: string;
}

export type GitHubUploadResult =
  | {ok: true; release: GitHubUploadedRelease}
  | {ok: false; code?: string; error: string; status?: number};

export interface UploadZipToGithubParams {
  file: File;
  title: string;
  version?: string;
  description?: string;
  gameId?: string;
  onProgress?: (progress: UploadProgress) => void;
}

export async function fetchGitHubReleaseStatus(): Promise<GitHubReleaseStatus | null> {
  try {
    const res = await fetch('/api/studio/github/status', {cache: 'no-store'});
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !type.includes('application/json')) return null;
    const data = (await res.json()) as Partial<GitHubReleaseStatus>;
    if (typeof data?.configured !== 'boolean') return null;
    return {
      configured: data.configured,
      repo: typeof data.repo === 'string' ? data.repo : '',
      uploads: data.uploads === true,
      error: typeof data.error === 'string' && data.error ? data.error : undefined,
    };
  } catch {
    return null;
  }
}

export async function uploadZipToGitHubRelease(
  params: UploadZipToGithubParams,
): Promise<GitHubUploadResult> {
  const {file} = params;
  if (!file || file.size === 0) {
    return {ok: false, code: 'EMPTY_FILE', error: 'The selected file is empty (0 bytes).'};
  }
  if (file.size >= GITHUB_MAX_ASSET_BYTES) {
    return {
      ok: false,
      code: 'GITHUB_ASSET_TOO_LARGE',
      error: 'GitHub Releases requires each file to be under 2 GiB. Choose a smaller ZIP.',
    };
  }

  const status = await fetchGitHubReleaseStatus();
  if (!status) {
    return {
      ok: false,
      code: 'GITHUB_STATUS_FAILED',
      error: 'Could not reach the GitHub Releases upload endpoint. Check the connection and try again.',
    };
  }
  if (!status.configured) {
    return {
      ok: false,
      code: 'GITHUB_NOT_CONFIGURED',
      error:
        status.error ||
        'GitHub uploads are not configured. Add a server secret named GITHUB_TOKEN and try again.',
    };
  }

  const tempKey = createLocalFilePath(file, 'package');
  try {
    params.onProgress?.({percent: 2, label: `Preparing ${file.name}...`});
    await uploadFileToPersistentStorage(file, tempKey, (progress) => {
      if (progress.percent >= 100) return;
      params.onProgress?.({
        percent: Math.max(1, Math.min(60, Math.round(progress.percent * 0.6))),
        label: `Uploading ${file.name}...`,
      });
    });
  } catch (err) {
    return {
      ok: false,
      code: 'UPLOAD_FAILED',
      error: `Could not stage the ZIP for upload: ${
        err instanceof Error ? err.message : 'unknown error'
      }`,
    };
  }

  params.onProgress?.({percent: 70, label: `Uploading ${file.name} to GitHub Releases...`});
  let res: Response;
  try {
    res = await fetch('/api/studio/github/releases', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        key: tempKey,
        fileName: file.name,
        title: params.title,
        version: params.version || '',
        description: params.description || '',
        gameId: params.gameId || undefined,
      }),
    });
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: `Could not reach the GitHub Releases upload endpoint: ${
        err instanceof Error ? err.message : 'network error'
      }`,
    };
  }

  const type = (res.headers.get('content-type') || '').toLowerCase();
  const data = type.includes('application/json')
    ? ((await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        code?: string;
        release?: Partial<GitHubUploadedRelease>;
      } | null)
    : null;
  const apiRelease = data?.release;
  if (
    !res.ok ||
    !data?.ok ||
    !apiRelease ||
    typeof apiRelease.downloadUrl !== 'string' ||
    !apiRelease.downloadUrl ||
    typeof apiRelease.githubReleaseId !== 'number' ||
    typeof apiRelease.githubAssetId !== 'number' ||
    typeof apiRelease.githubTag !== 'string'
  ) {
    return {
      ok: false,
      code: data?.code || `HTTP_${res.status}`,
      error: data?.error || `GitHub upload failed (HTTP ${res.status}).`,
      status: res.status,
    };
  }

  const release: GitHubUploadedRelease = {
    fileName:
      typeof apiRelease.fileName === 'string' && apiRelease.fileName
        ? apiRelease.fileName
        : file.name,
    storedFileName:
      typeof apiRelease.storedFileName === 'string' ? apiRelease.storedFileName : undefined,
    sizeBytes:
      typeof apiRelease.sizeBytes === 'number' && apiRelease.sizeBytes > 0
        ? apiRelease.sizeBytes
        : file.size,
    downloadUrl: apiRelease.downloadUrl,
    htmlUrl:
      typeof apiRelease.htmlUrl === 'string' && apiRelease.htmlUrl
        ? apiRelease.htmlUrl
        : apiRelease.downloadUrl,
    storageKey:
      typeof apiRelease.storageKey === 'string' && apiRelease.storageKey
        ? apiRelease.storageKey
        : `github:${apiRelease.githubReleaseId}/${apiRelease.githubAssetId}`,
    storageProvider: 'github',
    githubReleaseId: apiRelease.githubReleaseId,
    githubAssetId: apiRelease.githubAssetId,
    githubTag: apiRelease.githubTag,
  };
  params.onProgress?.({percent: 100, label: 'Uploaded to GitHub Releases.'});
  return {ok: true, release};
}
