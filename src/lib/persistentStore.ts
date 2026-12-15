// Client for the site's persistent storage.
// Storage is built into the site hosting. The owner signs in with Freebuff once,
// with no keys or settings to fill in. Files upload in chunks through the Worker.
import type {StudioGameRecord} from '../../shared/types.ts';
import {
  buildPublicCatalog,
  deleteLocalFile,
  listLocalFiles,
  listLocalGames,
  saveLocalGame,
} from './localStudioStore.ts';

export interface PersistentStorageUser {
  sub?: string;
  name?: string;
  email?: string;
}

export interface PersistentStorageTest {
  apiReachable: boolean;
  authorized: boolean;
  signedIn?: boolean;
  user?: PersistentStorageUser;
  code: string;
  message: string;
}

export interface UploadProgress {
  percent: number;
  label: string;
}

let persistentAuthorized = false;

export function isPersistentStorageConnected(): boolean {
  return persistentAuthorized;
}

export function getPersistentSignInUrl(): string {
  return `/auth/freebuff/signin?returnTo=${encodeURIComponent('/#/owner-studio')}`;
}

async function errorInfo(
  res: Response,
  fallback: string,
): Promise<{error: string; code: string}> {
  try {
    const data = (await res.json()) as {error?: string; code?: string};
    return {
      error: data?.error || fallback,
      code: data?.code || '',
    };
  } catch {
    return {error: fallback, code: ''};
  }
}

export async function testPersistentStorage(): Promise<PersistentStorageTest> {
  let apiReachable = false;
  try {
    const res = await fetch('/api/catalog', {cache: 'no-store'});
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (type.includes('application/json')) {
      apiReachable = true;
    }
  } catch {
    apiReachable = false;
  }

  if (!apiReachable) {
    persistentAuthorized = false;
    return {
      apiReachable: false,
      authorized: false,
      code: 'API_NOT_DEPLOYED',
      message: 'Persistent storage is not live on this site yet.',
    };
  }

  try {
    const res = await fetch('/api/studio/data', {cache: 'no-store'});
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as {
        user?: PersistentStorageUser;
      } | null;
      persistentAuthorized = true;
      return {
        apiReachable: true,
        authorized: true,
        signedIn: Boolean(data?.user && data.user.sub !== 'owner'),
        user: data?.user,
        code: 'CONNECTED',
        message: 'Connected to persistent storage. No keys or settings are needed.',
      };
    }
    persistentAuthorized = false;
    const info = await errorInfo(res, `Persistent storage returned HTTP ${res.status}.`);
    if (res.status === 401) {
      // Older deployments may still require the optional Freebuff sign-in.
      let signedIn = false;
      try {
        const sessionRes = await fetch('/auth/freebuff/session', {cache: 'no-store'});
        const type = (sessionRes.headers.get('content-type') || '').toLowerCase();
        if (sessionRes.ok && type.includes('application/json')) {
          const data = (await sessionRes.json()) as {user?: PersistentStorageUser | null};
          signedIn = Boolean(data?.user);
        }
      } catch {
        signedIn = false;
      }
      if (!signedIn) {
        return {
          apiReachable: true,
          authorized: false,
          signedIn: false,
          code: info.code || 'SIGN_IN_REQUIRED',
          message: info.error || 'Sign in with Freebuff to save uploads for all visitors.',
        };
      }
      const retry = await fetch('/api/studio/data', {cache: 'no-store'});
      if (retry.ok) {
        const data = (await retry.json().catch(() => null)) as {
          user?: PersistentStorageUser;
        } | null;
        persistentAuthorized = true;
        return {
          apiReachable: true,
          authorized: true,
          signedIn: true,
          user: data?.user,
          code: 'CONNECTED',
          message: 'Connected to persistent storage.',
        };
      }
    }
    return {
      apiReachable: true,
      authorized: false,
      signedIn: false,
      code: info.code || 'PERSISTENT_ERROR',
      message: info.error,
    };
  } catch (err) {
    persistentAuthorized = false;
    return {
      apiReachable: true,
      authorized: false,
      signedIn: false,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Could not reach persistent storage.',
    };
  }
}

export async function loadStudioDataFromPersistentStorage(): Promise<{
  games: StudioGameRecord[];
  catalog: unknown;
  user?: PersistentStorageUser;
} | null> {
  try {
    const res = await fetch('/api/studio/data', {cache: 'no-store'});
    if (!res.ok) return null;
    const data = (await res.json()) as {
      games?: StudioGameRecord[];
      catalog?: unknown;
      user?: PersistentStorageUser;
    };
    return {
      games: Array.isArray(data.games) ? data.games : [],
      catalog: data.catalog,
      user: data.user,
    };
  } catch {
    return null;
  }
}

export async function syncPersistentStudioData(
  games?: StudioGameRecord[],
  options?: {deletedIds?: string[]},
): Promise<{ok: boolean; code?: string; error?: string}> {
  try {
    const localGames = games || (await listLocalGames());
    // Read the current remote list first. A partial local list must never
    // replace games that other devices already saved.
    const remoteRes = await fetch('/api/studio/data', {cache: 'no-store'});
    if (!remoteRes.ok) {
      const info = await errorInfo(
        remoteRes,
        `Could not read the current persistent catalog (HTTP ${remoteRes.status}). No changes were saved.`,
      );
      return {ok: false, code: info.code || 'REMOTE_READ_FAILED', error: info.error};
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
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({games: allGames, catalog}),
    });
    if (!res.ok) {
      const info = await errorInfo(
        res,
        `Could not save the catalog to persistent storage (HTTP ${res.status}).`,
      );
      return {ok: false, code: info.code || 'SYNC_FAILED', error: info.error};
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

export async function migrateLocalFilesToPersistentStorage(
  onProgress?: (progress: UploadProgress) => void,
): Promise<{ok: boolean; uploaded: number; skipped: number; error?: string}> {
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
          await deleteLocalFile(key).catch(() => undefined);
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
      await uploadFileToPersistentStorage(uploadFile, key, (progress) => onProgress?.(progress));
      remember();
      uploaded += 1;
      // The file is safe online now. Remove the browser copy to keep local
      // storage small when many games are uploaded.
      await deleteLocalFile(key).catch(() => undefined);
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
            ? 'Persistent storage'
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

export async function uploadFileToPersistentStorage(
  file: File,
  key: string,
  onProgress?: (progress: UploadProgress) => void,
): Promise<{url: string; key: string}> {
  onProgress?.({percent: 2, label: 'Starting persistent upload...'});
  const startRes = await fetch('/api/studio/upload/start', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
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
        headers: {'Content-Type': 'application/octet-stream'},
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
      headers: {'Content-Type': 'application/json'},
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
    onProgress?.({percent: 100, label: 'Saved in persistent storage.'});
    return {url: completeData.url, key};
  } catch (err) {
    void fetch('/api/studio/upload/abort', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({key, uploadId: startData.uploadId}),
    }).catch(() => undefined);
    throw err;
  }
}
