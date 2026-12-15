// Browser client for the first-party Adventure Forge storage engine.
// Uploads use resumable multipart transfer with retry, real progress, and
// SHA-256 integrity checks. Library records are loaded from the same server.
import {Sha256, sha256Hex} from '../../shared/sha256.ts';
import {
  StorageApiError,
  type PublicationRecord,
  type StorageHealth,
  type StorageIntegrityResult,
  type StoragePublishResult,
  type StoredFileRecord,
  type StoredUploadKind,
  type UploadPartInfo,
  type UploadPartResponse,
  type UploadSessionStatus,
} from '../../shared/storageTypes.ts';
import type {GameRelease, StudioGameRecord} from '../../shared/types.ts';

const API_BASE = '/api/storage';
const MAX_PART_ATTEMPTS = 8;

export interface ResumableUploadProgress {
  percent: number;
  label: string;
  uploadedBytes: number;
  totalBytes: number;
  partNumber?: number;
  totalParts?: number;
}

export interface ResumableUploadOptions {
  kind: StoredUploadKind;
  onProgress?: (progress: ResumableUploadProgress) => void;
  signal?: AbortSignal;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'unknown error';
}

async function readResponseJson(res: Response): Promise<unknown> {
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (!type.includes('application/json')) return null;
  try {
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      cache: 'no-store',
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? {'Content-Type': 'application/json'} : {}),
        ...(init.headers || {}),
      },
    });
  } catch (err) {
    throw new StorageApiError(
      0,
      'STORAGE_UNREACHABLE',
      `Adventure Forge Storage is not reachable. Start or deploy the storage server. (${errorMessage(err)})`,
    );
  }
  const body = await readResponseJson(response);
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (!response.ok) {
    throw new StorageApiError(
      response.status,
      typeof record.code === 'string' ? record.code : 'STORAGE_REQUEST_FAILED',
      typeof record.error === 'string' ? record.error : `Storage request failed (HTTP ${response.status}).`,
    );
  }
  return body as T;
}

function isRetryable(err: unknown): boolean {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return false;
  }
  if (err instanceof StorageApiError) {
    return err.status === 0 || err.status === 408 || err.status === 425 || err.status === 429 || err.status >= 500;
  }
  return true;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload cancelled.', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Upload cancelled.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, {once: true});
  });
}

async function withRetry<T>(
  action: () => Promise<T>,
  options: {signal?: AbortSignal; onRetry?: (attempt: number, err: unknown) => void} = {},
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_PART_ATTEMPTS; attempt += 1) {
    if (options.signal?.aborted) {
      throw new DOMException('Upload cancelled.', 'AbortError');
    }
    try {
      return await action();
    } catch (err) {
      lastError = err;
      if (!isRetryable(err) || attempt === MAX_PART_ATTEMPTS) throw err;
      options.onRetry?.(attempt, err);
      const delay = Math.min(8000, 350 * 2 ** (attempt - 1)) + Math.random() * 150;
      await wait(delay, options.signal);
    }
  }
  throw lastError;
}

function resumeStorageKey(file: File, kind: StoredUploadKind): string {
  return `af-storage-upload:${kind}:${file.name}:${file.size}:${file.lastModified}`;
}

function readResumeId(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeResumeId(key: string, uploadId: string): void {
  try {
    window.localStorage.setItem(key, uploadId);
  } catch {
    // Resume metadata is optional when storage is blocked.
  }
}

function clearResumeId(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore unavailable local storage.
  }
}

function partMap(parts: UploadPartInfo[]): Map<number, UploadPartInfo> {
  return new Map(parts.map((part) => [part.partNumber, part]));
}

async function putPart(
  uploadId: string,
  partNumber: number,
  bytes: Uint8Array,
  chunkSha256: string,
  signal?: AbortSignal,
): Promise<UploadPartResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/uploads/${encodeURIComponent(uploadId)}/parts/${partNumber}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Chunk-SHA256': chunkSha256,
      },
      body: bytes as unknown as BodyInit,
      signal,
    });
  } catch (err) {
    if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new StorageApiError(0, 'PART_TRANSFER_FAILED', `Upload part transfer failed: ${errorMessage(err)}`);
  }
  const body = await readResponseJson(response);
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  if (!response.ok) {
    throw new StorageApiError(
      response.status,
      typeof record.code === 'string' ? record.code : 'PART_TRANSFER_FAILED',
      typeof record.error === 'string' ? record.error : `Upload part failed (HTTP ${response.status}).`,
    );
  }
  return body as UploadPartResponse;
}

export async function uploadFileResumable(file: File, options: ResumableUploadOptions): Promise<StoredFileRecord> {
  if (!file || file.size <= 0) {
    throw new StorageApiError(400, 'EMPTY_FILE', 'The file is empty (0 bytes). Choose a file that contains data.');
  }
  const totalBytes = file.size;
  const resumeKey = resumeStorageKey(file, options.kind);
  let session: UploadSessionStatus | null = null;
  const report = (
    percent: number,
    label: string,
    uploadedBytes: number,
    partNumber?: number,
    totalParts?: number,
  ) => {
    options.onProgress?.({
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      label,
      uploadedBytes,
      totalBytes,
      ...(partNumber !== undefined ? {partNumber} : {}),
      ...(totalParts !== undefined ? {totalParts} : {}),
    });
  };

  const storedId = readResumeId(resumeKey);
  if (storedId) {
    try {
      const resumed = await apiJson<UploadSessionStatus>(`/uploads/${encodeURIComponent(storedId)}`);
      if (
        resumed.status === 'uploading' &&
        resumed.sizeBytes === file.size &&
        resumed.kind === options.kind
      ) {
        session = resumed;
        report(
          totalBytes > 0 ? (resumed.uploadedBytes / totalBytes) * 100 : 0,
          `Resuming upload: ${resumed.receivedParts.length} of ${resumed.totalParts} part(s) already stored.`,
          resumed.uploadedBytes,
        );
      } else {
        clearResumeId(resumeKey);
      }
    } catch (err) {
      if (err instanceof StorageApiError && (err.status === 404 || err.status === 410)) {
        clearResumeId(resumeKey);
      } else {
        throw err;
      }
    }
  }

  if (!session) {
    session = await withRetry(
      () =>
        apiJson<UploadSessionStatus>('/uploads', {
          method: 'POST',
          body: JSON.stringify({
            fileName: file.name,
            sizeBytes: file.size,
            contentType: file.type || (options.kind === 'package' ? 'application/zip' : 'application/octet-stream'),
            kind: options.kind,
          }),
          signal: options.signal,
        }),
      {signal: options.signal},
    );
    writeResumeId(resumeKey, session.uploadId);
    report(0, 'Upload session created.', 0, 0, session.totalParts);
  }

  const uploadId = session.uploadId;
  const chunkSizeBytes = session.chunkSizeBytes;
  const totalParts = session.totalParts;
  const existingParts = partMap(session.receivedParts || []);
  const hasher = new Sha256();
  let confirmedBytes = 0;

  for (let partNumber = 0; partNumber < totalParts; partNumber += 1) {
    if (options.signal?.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
    const start = partNumber * chunkSizeBytes;
    const end = Math.min(totalBytes, start + chunkSizeBytes);
    const chunkBuffer = await file.slice(start, end).arrayBuffer();
    const chunkBytes = new Uint8Array(chunkBuffer);
    hasher.update(chunkBytes);
    const chunkSha = sha256Hex(chunkBytes);
    const existing = existingParts.get(partNumber);
    const alreadyStored =
      existing && existing.sha256 === chunkSha && existing.sizeBytes === chunkBytes.length;

    if (alreadyStored) {
      confirmedBytes += chunkBytes.length;
      report(
        (confirmedBytes / totalBytes) * 100,
        `Resumed part ${partNumber + 1} of ${totalParts}.`,
        confirmedBytes,
        partNumber + 1,
        totalParts,
      );
      continue;
    }

    const response = await withRetry(
      () => putPart(uploadId, partNumber, chunkBytes, chunkSha, options.signal),
      {
        signal: options.signal,
        onRetry: (attempt) =>
          report(
            (confirmedBytes / totalBytes) * 100,
            `Connection interrupted. Retrying part ${partNumber + 1} of ${totalParts} (attempt ${attempt + 1}).`,
            confirmedBytes,
            partNumber + 1,
            totalParts,
          ),
      },
    );
    confirmedBytes += response.sizeBytes;
    report(
      (confirmedBytes / totalBytes) * 100,
      `Uploaded part ${partNumber + 1} of ${totalParts}.`,
      confirmedBytes,
      partNumber + 1,
      totalParts,
    );
  }

  const fullSha256 = hasher.digestHex();
  report(99, 'Verifying SHA-256 and saving the file...', totalBytes, totalParts, totalParts);
  const completed = await withRetry(
    () =>
      apiJson<{file: StoredFileRecord; duplicate: boolean}>(`/uploads/${encodeURIComponent(uploadId)}/complete`, {
        method: 'POST',
        body: JSON.stringify({sha256: fullSha256}),
        signal: options.signal,
      }),
    {signal: options.signal},
  );
  clearResumeId(resumeKey);
  const result: StoredFileRecord = {
    ...completed.file,
    duplicate: Boolean(completed.duplicate),
  };
  report(
    100,
    completed.duplicate
      ? 'Upload complete. Duplicate detected; the existing stored file was reused.'
      : 'Upload complete. File verified and saved in Adventure Forge Storage.',
    totalBytes,
    totalParts,
    totalParts,
  );
  return result;
}

export async function abortUploadSession(uploadId: string): Promise<void> {
  await apiJson<{ok: true}>(`/uploads/${encodeURIComponent(uploadId)}`, {method: 'DELETE'});
}

export async function getStorageHealth(): Promise<StorageHealth> {
  return apiJson<StorageHealth>('/health');
}

export async function getStorageIntegrity(): Promise<StorageIntegrityResult> {
  return apiJson<StorageIntegrityResult>('/integrity');
}

export async function publishStorageLibrary(): Promise<StoragePublishResult> {
  return apiJson<StoragePublishResult>('/publish', {method: 'POST', body: '{}'});
}

export async function listStoredFiles(): Promise<StoredFileRecord[]> {
  const data = await apiJson<{files?: StoredFileRecord[]}>('/files');
  return Array.isArray(data.files) ? data.files : [];
}

export async function listStudioGamesRemote(): Promise<StudioGameRecord[]> {
  const data = await apiJson<{games?: StudioGameRecord[]}>('/games');
  return Array.isArray(data.games) ? data.games : [];
}

export async function getStudioGameRemote(id: string): Promise<StudioGameRecord | null> {
  try {
    const data = await apiJson<{game?: StudioGameRecord}>(`/games/${encodeURIComponent(id)}`);
    return data.game || null;
  } catch (err) {
    if (err instanceof StorageApiError && err.status === 404) return null;
    throw err;
  }
}

export async function saveStudioGameRemote(game: StudioGameRecord): Promise<StudioGameRecord> {
  const data = await apiJson<{game?: StudioGameRecord}>(`/games/${encodeURIComponent(game.id)}`, {
    method: 'PUT',
    body: JSON.stringify(game),
  });
  return data.game || game;
}

export async function deleteStudioGameRemote(id: string): Promise<void> {
  await apiJson<{ok: boolean}>(`/games/${encodeURIComponent(id)}`, {method: 'DELETE'});
}

export async function listStudioReleasesRemote(): Promise<GameRelease[]> {
  const data = await apiJson<{releases?: GameRelease[]}>('/studio/releases');
  return Array.isArray(data.releases) ? data.releases : [];
}

export async function saveStudioReleaseRemote(release: GameRelease): Promise<GameRelease> {
  const data = await apiJson<{release?: GameRelease}>(`/releases/${encodeURIComponent(release.id)}`, {
    method: 'PUT',
    body: JSON.stringify(release),
  });
  return data.release || release;
}

export async function deleteStudioReleaseRemote(id: string): Promise<void> {
  await apiJson<{ok: boolean}>(`/releases/${encodeURIComponent(id)}`, {method: 'DELETE'});
}

export async function listPublicationsRemote(): Promise<PublicationRecord[]> {
  const data = await apiJson<{publications?: PublicationRecord[]}>('/publications');
  return Array.isArray(data.publications) ? data.publications : [];
}

export async function savePublicationsRemote(records: PublicationRecord[]): Promise<PublicationRecord[]> {
  const data = await apiJson<{ok: boolean; publications?: PublicationRecord[]}>('/publications', {
    method: 'PUT',
    body: JSON.stringify({publications: records}),
  });
  return Array.isArray(data.publications) ? data.publications : records;
}
