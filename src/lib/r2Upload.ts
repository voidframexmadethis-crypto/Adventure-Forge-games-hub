// Client for persistent Cloudflare R2 storage through the same Cloudflare Worker.
// The owner upload key is stored only in this browser. No Google service is used.
import type {StudioGameRecord} from '../../shared/types.ts';
import {
  buildPublicCatalog,
  listLocalFiles,
  listLocalGames,
  saveLocalGame,
} from './localStudioStore.ts';

const OWNER_KEY_STORAGE = 'adventure-forge-owner-upload-key-v1';

export interface PersistentStorageTest {
  apiReachable: boolean;
  authorized: boolean;
  code: string;
  message: string;
}

export interface UploadProgress {
  percent: number;
  label: string;
}

export function getOwnerUploadKey(): string {
  try {
    return (localStorage.getItem(OWNER_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setOwnerUploadKey(key: string): void {
  try {
    localStorage.setItem(OWNER_KEY_STORAGE, key.trim());
  } catch {
    // Private browsing may block storage.
  }
}

export function clearOwnerUploadKey(): void {
  try {
    localStorage.removeItem(OWNER_KEY_STORAGE);
  } catch {
    // Nothing to clear.
  }
}

export function hasOwnerUploadKey(): boolean {
  return Boolean(getOwnerUploadKey());
}

function authHeaders(json = false): Record<string, string> {
  const key = getOwnerUploadKey();
  return {
    ...(json ? {'Content-Type': 'application/json'} : {}),
    ...(key ? {Authorization: `Bearer ${key}`} : {}),
  };
}

async function errorFrom(res: Response, fallback: string): Promise<string> {
  try {
    const data = (await res.json()) as {error?: string; code?: string};
    if (data?.error) return data.error;
  } catch {
    // Keep fallback.
  }
  return fallback;
}

export async function testPersistentStorage(): Promise<PersistentStorageTest> {
  let apiReachable = false;
  let apiCode = '';
  try {
    const res = await fetch('/api/catalog', {cache: 'no-store'});
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (type.includes('application/json')) {
      apiReachable = true;
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {code?: string} | null;
        apiCode = data?.code || '';
      }
    }
  } catch {
    apiReachable = false;
  }

  if (!apiReachable) {
    return {
      apiReachable: false,
      authorized: false,
      code: 'WORKER_NOT_DEPLOYED',
      message:
        'Persistent storage API is not live on this site. Deploy the Worker from this repository with the R2 binding.',
    };
  }
  if (apiCode === 'STORAGE_NOT_CONFIGURED') {
    return {
      apiReachable: true,
      authorized: false,
      code: apiCode,
      message: 'The Worker is live, but the R2 bucket binding is missing.',
    };
  }

  const key = getOwnerUploadKey();
  if (!key) {
    return {
      apiReachable: true,
      authorized: false,
      code: 'NO_KEY',
      message:
        'Persistent storage API is live. Enter the owner upload key to store files in Cloudflare R2.',
    };
  }

  try {
    const res = await fetch('/api/studio/data', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    if (res.ok) {
      return {
        apiReachable: true,
        authorized: true,
        code: 'CONNECTED',
        message: 'Connected to persistent Cloudflare R2 storage.',
      };
    }
    const data = (await res.json().catch(() => null)) as {code?: string; error?: string} | null;
    if (res.status === 401) {
      return {
        apiReachable: true,
        authorized: false,
        code: data?.code || 'OWNER_KEY_INVALID',
        message: data?.error || 'The owner upload key is wrong.',
      };
    }
    if (res.status === 503) {
      return {
        apiReachable: true,
        authorized: false,
        code: data?.code || 'STORAGE_NOT_CONFIGURED',
        message: data?.error || 'The Worker upload key secret or R2 binding is not set.',
      };
    }
    return {
      apiReachable: true,
      authorized: false,
      code: data?.code || 'PERSISTENT_ERROR',
      message: data?.error || `Persistent storage returned HTTP ${res.status}.`,
    };
  } catch (err) {
    return {
      apiReachable: true,
      authorized: false,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Could not reach persistent storage.',
    };
  }
}

export async function loadStudioDataFromR2(): Promise<{
  games: StudioGameRecord[];
  catalog: unknown;
} | null> {
  if (!hasOwnerUploadKey()) return null;
  try {
    const res = await fetch('/api/studio/data', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {games?: StudioGameRecord[]; catalog?: unknown};
    return {
      games: Array.isArray(data.games) ? data.games : [],
      catalog: data.catalog,
    };
  } catch {
    return null;
  }
}

export async function syncPersistentStudioData(
  games?: StudioGameRecord[],
  options?: {deletedIds?: string[]},
): Promise<{ok: boolean; code?: string; error?: string}> {
  if (!hasOwnerUploadKey()) {
    return {ok: false, code: 'NO_KEY', error: 'Persistent storage is not connected.'};
  }
  try {
    const localGames = games || (await listLocalGames());
    // Read the current remote list first. A partial local list must never
    // replace games that other devices already saved.
    const remoteRes = await fetch('/api/studio/data', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    if (!remoteRes.ok) {
      return {
        ok: false,
        code: 'REMOTE_READ_FAILED',
        error: await errorFrom(
          remoteRes,
          `Could not read the current persistent catalog (HTTP ${remoteRes.status}). No changes were saved.`,
        ),
      };
    }
    const remoteData = (await remoteRes.json().catch(() => null)) as {
      games?: StudioGameRecord[];
    } | null;
    const remoteGames = Array.isArray(remoteData?.games) ? remoteData.games : [];
    const deleted = new Set(options?.deletedIds || []);
    const byId = new Map<string, StudioGameRecord>();
    for (const game of remoteGames) {
      if (game && !deleted.has(game.id)) byId.set(game.id, game);
    }
    for (const game of localGames) {
      if (game && !deleted.has(game.id)) byId.set(game.id, game);
    }
    const allGames = Array.from(byId.values());
    const catalog = buildPublicCatalog(allGames);
    const res = await fetch('/api/studio/data', {
      method: 'PUT',
      headers: authHeaders(true),
      body: JSON.stringify({games: allGames, catalog}),
    });
    if (!res.ok) {
      return {
        ok: false,
        code: 'SYNC_FAILED',
        error: await errorFrom(res, `Could not save the catalog to persistent storage (HTTP ${res.status}).`),
      };
    }
    for (const game of allGames) {
      await saveLocalGame(game).catch(() => undefined);
    }
    return {ok: true};
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : 'Could not save the catalog to persistent storage.',
    };
  }
}

export async function migrateLocalFilesToR2(
  onProgress?: (progress: UploadProgress) => void,
): Promise<{ok: boolean; uploaded: number; skipped: number; error?: string}> {
  if (!hasOwnerUploadKey()) {
    return {ok: false, uploaded: 0, skipped: 0, error: 'Persistent storage is not connected.'};
  }
  try {
    const files = await listLocalFiles();
    const games = await listLocalGames();
    const urlMap = new Map<string, string>();
    let uploaded = 0;
    let skipped = 0;

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const key = file.path;
      if (!/^uploads\/(media|package)\//.test(key)) continue;
      const remoteUrl = `/api/media/${key}`;
      const remember = () => {
        urlMap.set(`/${key}`, remoteUrl);
        urlMap.set(key, remoteUrl);
      };
      try {
        const head = await fetch(remoteUrl, {method: 'HEAD', cache: 'no-store'});
        if (head.ok) {
          remember();
          skipped += 1;
          continue;
        }
      } catch {
        // Upload below.
      }
      onProgress?.({
        percent: Math.round((index / Math.max(files.length, 1)) * 100),
        label: `Uploading ${file.name} (${index + 1}/${files.length}) to persistent storage...`,
      });
      const uploadFile = new File([file.blob], file.name, {
        type: file.type || 'application/octet-stream',
      });
      await uploadFileToR2(uploadFile, key, (progress) => onProgress?.(progress));
      remember();
      uploaded += 1;
    }

    const rewrite = (url: string): string => {
      if (!url) return url;
      const clean = url.split('?')[0].split('#')[0];
      const key = clean.replace(/^\/+/, '');
      return urlMap.get(clean) || urlMap.get(key) || url;
    };

    for (const game of games) {
      const externalStoragePath = rewrite(game.externalStoragePath);
      const downloadPackageUrl =
        rewrite(game.downloadPackageUrl) ||
        (externalStoragePath.startsWith('/api/media/uploads/package/')
          ? externalStoragePath
          : game.downloadPackageUrl);
      await saveLocalGame({
        ...game,
        coverImage: rewrite(game.coverImage),
        heroImage: rewrite(game.heroImage),
        screenshots: game.screenshots.map(rewrite),
        trailerUrl: rewrite(game.trailerUrl),
        trailerPoster: rewrite(game.trailerPoster),
        downloadPackageUrl,
        externalStoragePath,
        storageProviderLabel:
          !game.storageProviderLabel || /browser/i.test(game.storageProviderLabel)
            ? 'Cloudflare R2 persistent storage'
            : game.storageProviderLabel,
      });
    }

    const synced = await syncPersistentStudioData();
    if (!synced.ok) {
      return {ok: false, uploaded, skipped, error: synced.error || synced.code};
    }
    return {ok: true, uploaded, skipped};
  } catch (err) {
    return {
      ok: false,
      uploaded: 0,
      skipped: 0,
      error: err instanceof Error ? err.message : 'Could not upload local files to persistent storage.',
    };
  }
}

export async function uploadFileToR2(
  file: File,
  key: string,
  onProgress?: (progress: UploadProgress) => void,
): Promise<{url: string; key: string}> {
  if (!hasOwnerUploadKey()) {
    throw new Error(
      'Persistent storage is not connected. Enter the owner upload key in Owner Studio.',
    );
  }
  onProgress?.({percent: 2, label: 'Starting persistent upload...'});
  const startRes = await fetch('/api/studio/upload/start', {
    method: 'POST',
    headers: authHeaders(true),
    body: JSON.stringify({
      key,
      name: file.name,
      contentType: file.type || 'application/octet-stream',
    }),
  });
  const startData = (await startRes.json().catch(() => null)) as {
    key?: string;
    uploadId?: string;
    partSize?: number;
    error?: string;
  } | null;
  if (!startRes.ok || !startData?.uploadId || !startData.partSize) {
    throw new Error(
      startData?.error || `Could not start the persistent upload (HTTP ${startRes.status}).`,
    );
  }

  const partSize = startData.partSize;
  const parts: Array<{partNumber: number; etag: string}> = [];
  let partNumber = 1;
  try {
    for (let offset = 0; offset < file.size; offset += partSize) {
      const chunk = file.slice(offset, Math.min(offset + partSize, file.size));
      const partUrl =
        `/api/studio/upload/part?key=${encodeURIComponent(key)}` +
        `&uploadId=${encodeURIComponent(startData.uploadId)}` +
        `&partNumber=${partNumber}`;
      const res = await fetch(partUrl, {
        method: 'PUT',
        headers: {...authHeaders(), 'Content-Type': 'application/octet-stream'},
        body: chunk,
      });
      const data = (await res.json().catch(() => null)) as {
        partNumber?: number;
        etag?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.etag) {
        throw new Error(
          data?.error || `Upload part ${partNumber} failed (HTTP ${res.status}).`,
        );
      }
      parts.push({partNumber: data.partNumber ?? partNumber, etag: data.etag});
      const sent = Math.min(offset + chunk.size, file.size);
      const percent = Math.min(90, Math.round((sent / file.size) * 88) + 2);
      onProgress?.({
        percent,
        label: `Uploading ${file.name} to persistent storage...`,
      });
      partNumber += 1;
    }

    const completeRes = await fetch('/api/studio/upload/complete', {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({key, uploadId: startData.uploadId, parts}),
    });
    const completeData = (await completeRes.json().catch(() => null)) as {
      url?: string;
      error?: string;
    } | null;
    if (!completeRes.ok || !completeData?.url) {
      throw new Error(
        completeData?.error ||
          `Could not finish the persistent upload (HTTP ${completeRes.status}).`,
      );
    }
    onProgress?.({percent: 100, label: 'Saved in persistent Cloudflare R2 storage.'});
    return {url: completeData.url, key};
  } catch (err) {
    void fetch('/api/studio/upload/abort', {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({key, uploadId: startData.uploadId}),
    }).catch(() => undefined);
    throw err;
  }
}
