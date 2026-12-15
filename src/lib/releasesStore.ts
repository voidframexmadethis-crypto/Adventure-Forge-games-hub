// Releases store. Published releases live in the site's persistent storage
// (releases.json) and are readable by every visitor through /api/releases.
import type {GameRelease, StudioGameRecord} from '../../shared/types.ts';
import {isPersistentStorageConnected} from './persistentStore.ts';

export function todayIsoDate(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function normalizeReleaseDate(text: string): string {
  const trimmed = String(text || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return '';
}

export function makeReleaseId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rel-${crypto.randomUUID()}`;
  }
  return `rel-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function releaseDownloadHref(release: Pick<GameRelease, 'downloadUrl' | 'fileName'>): string {
  const base = release.downloadUrl;
  if (!base.startsWith('/api/media/')) return base;
  const separator = base.includes('?') ? '&' : '?';
  const filename = encodeURIComponent(release.fileName || 'release.zip');
  return `${base}${separator}download=1&filename=${filename}`;
}

export function isGitHubRelease(
  release: Pick<GameRelease, 'storageProvider' | 'githubReleaseId' | 'downloadUrl'>,
): boolean {
  return (
    release.storageProvider === 'github' ||
    typeof release.githubReleaseId === 'number' ||
    /^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\//.test(release.downloadUrl || '')
  );
}

export function releaseHasStoredFile(
  release: Pick<
    GameRelease,
    'storageProvider' | 'githubReleaseId' | 'downloadUrl' | 'storageKey'
  >,
): boolean {
  return isGitHubRelease(release) || Boolean(release.storageKey);
}

export function formatReleaseBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

function normalizeRelease(raw: unknown): GameRelease | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = typeof value.id === 'string' ? value.id : '';
  const title = typeof value.title === 'string' ? value.title : '';
  const version = typeof value.version === 'string' ? value.version : '';
  const downloadUrl = typeof value.downloadUrl === 'string' ? value.downloadUrl : '';
  if (!id || !title || !version || !downloadUrl) return null;
  const release: GameRelease = {
    id,
    title,
    version,
    description: typeof value.description === 'string' ? value.description : '',
    releaseDate: typeof value.releaseDate === 'string' ? value.releaseDate : '',
    fileName: typeof value.fileName === 'string' ? value.fileName : '',
    sizeBytes:
      typeof value.sizeBytes === 'number' && Number.isFinite(value.sizeBytes)
        ? value.sizeBytes
        : 0,
    downloadUrl,
    storageKey: typeof value.storageKey === 'string' ? value.storageKey : '',
    contentType: typeof value.contentType === 'string' ? value.contentType : 'application/zip',
    status: value.status === 'published' ? 'published' : 'draft',
    createdAt:
      typeof value.createdAt === 'string' && value.createdAt
        ? value.createdAt
        : new Date().toISOString(),
  };
  if (typeof value.gameId === 'string' && value.gameId) release.gameId = value.gameId;
  if (typeof value.publishedAt === 'string' && value.publishedAt) {
    release.publishedAt = value.publishedAt;
  }
  const githubReleaseId =
    typeof value.githubReleaseId === 'number' && Number.isFinite(value.githubReleaseId)
      ? value.githubReleaseId
      : undefined;
  if (value.storageProvider === 'github' || githubReleaseId !== undefined) {
    release.storageProvider = 'github';
  } else if (value.storageProvider === 'freebuff') {
    release.storageProvider = 'freebuff';
  }
  if (githubReleaseId !== undefined) release.githubReleaseId = githubReleaseId;
  if (typeof value.githubAssetId === 'number' && Number.isFinite(value.githubAssetId)) {
    release.githubAssetId = value.githubAssetId;
  }
  if (typeof value.githubTag === 'string' && value.githubTag) {
    release.githubTag = value.githubTag;
  }
  if (typeof value.githubHtmlUrl === 'string' && value.githubHtmlUrl) {
    release.githubHtmlUrl = value.githubHtmlUrl;
  }
  return release;
}

function sortNewestFirst(releases: GameRelease[]): GameRelease[] {
  return [...releases].sort((a, b) => {
    const byDate = (b.releaseDate || '').localeCompare(a.releaseDate || '');
    if (byDate !== 0) return byDate;
    return (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt);
  });
}

export async function fetchPublicReleases(): Promise<GameRelease[]> {
  try {
    const res = await fetch('/api/releases', {cache: 'no-store'});
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !type.includes('application/json')) return [];
    const data = (await res.json()) as {releases?: unknown};
    if (!Array.isArray(data?.releases)) return [];
    return data.releases
      .map(normalizeRelease)
      .filter((item): item is GameRelease => item !== null && item.status === 'published');
  } catch {
    return [];
  }
}

export async function fetchStudioReleases(): Promise<{
  ok: boolean;
  releases: GameRelease[];
  code?: string;
  error?: string;
}> {
  try {
    const res = await fetch('/api/studio/releases', {cache: 'no-store'});
    const type = (res.headers.get('content-type') || '').toLowerCase();
    const data = type.includes('application/json')
      ? ((await res.json()) as {releases?: unknown; code?: string; error?: string})
      : null;
    if (!res.ok) {
      return {
        ok: false,
        releases: [],
        code: data?.code || `HTTP_${res.status}`,
        error: data?.error || `Could not load releases (HTTP ${res.status}).`,
      };
    }
    const releases = Array.isArray(data?.releases)
      ? data.releases
          .map(normalizeRelease)
          .filter((item): item is GameRelease => item !== null)
      : [];
    return {ok: true, releases};
  } catch (err) {
    return {
      ok: false,
      releases: [],
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : 'Could not reach persistent storage.',
    };
  }
}

export async function saveStudioRelease(
  release: GameRelease,
): Promise<{ok: boolean; releases?: GameRelease[]; code?: string; error?: string}> {
  try {
    const res = await fetch('/api/studio/releases', {
      method: 'PUT',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({releases: [release]}),
    });
    const type = (res.headers.get('content-type') || '').toLowerCase();
    const data = type.includes('application/json')
      ? ((await res.json()) as {releases?: unknown; code?: string; error?: string})
      : null;
    if (!res.ok) {
      return {
        ok: false,
        code: data?.code || `HTTP_${res.status}`,
        error: data?.error || `Could not save the release (HTTP ${res.status}).`,
      };
    }
    const releases = Array.isArray(data?.releases)
      ? data.releases
          .map(normalizeRelease)
          .filter((item): item is GameRelease => item !== null)
      : undefined;
    return {ok: true, releases};
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : 'Could not save the release.',
    };
  }
}

export async function deleteStudioRelease(
  releaseId: string,
): Promise<{
  ok: boolean;
  releases?: GameRelease[];
  fileDeleted?: boolean;
  fileKeptByReference?: boolean;
  fileDeleteError?: string;
  code?: string;
  error?: string;
}> {
  try {
    const res = await fetch(
      `/api/studio/releases/${encodeURIComponent(releaseId)}?deleteFile=1`,
      {method: 'DELETE'},
    );
    const type = (res.headers.get('content-type') || '').toLowerCase();
    const data = type.includes('application/json')
      ? ((await res.json()) as {
          releases?: unknown;
          fileDeleted?: boolean;
          fileKeptByReference?: boolean;
          fileDeleteError?: string;
          code?: string;
          error?: string;
        })
      : null;
    if (!res.ok) {
      return {
        ok: false,
        code: data?.code || `HTTP_${res.status}`,
        error: data?.error || `Could not delete the release (HTTP ${res.status}).`,
      };
    }
    const releases = Array.isArray(data?.releases)
      ? data.releases
          .map(normalizeRelease)
          .filter((item): item is GameRelease => item !== null)
      : undefined;
    return {
      ok: true,
      releases,
      fileDeleted: data?.fileDeleted === true,
      fileKeptByReference: data?.fileKeptByReference === true,
      fileDeleteError:
        typeof data?.fileDeleteError === 'string' && data.fileDeleteError
          ? data.fileDeleteError
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error: err instanceof Error ? err.message : 'Could not delete the release.',
    };
  }
}

export async function publishStudioRelease(
  release: GameRelease,
): Promise<{ok: boolean; release?: GameRelease; error?: string}> {
  const published: GameRelease = {
    ...release,
    status: 'published',
    publishedAt: release.publishedAt || new Date().toISOString(),
  };
  const result = await saveStudioRelease(published);
  if (!result.ok) return {ok: false, error: result.error};
  const saved = result.releases?.find((item) => item.id === published.id) || published;
  return {ok: true, release: saved};
}

function githubReleaseFieldsFromGame(game: StudioGameRecord): Partial<GameRelease> {
  const fields: Partial<GameRelease> = {};
  if (game.storageProvider === 'github' || typeof game.githubReleaseId === 'number') {
    fields.storageProvider = 'github';
  }
  if (typeof game.githubReleaseId === 'number') fields.githubReleaseId = game.githubReleaseId;
  if (typeof game.githubAssetId === 'number') fields.githubAssetId = game.githubAssetId;
  if (game.githubTag) fields.githubTag = game.githubTag;
  if (game.githubHtmlUrl) fields.githubHtmlUrl = game.githubHtmlUrl;
  return fields;
}

function releaseFromGame(game: StudioGameRecord): GameRelease {
  return {
    id: makeReleaseId(),
    gameId: game.id,
    title: game.title,
    version: game.versionPlaceholder.trim() || '1.0.0',
    description: game.description || '',
    releaseDate: normalizeReleaseDate(game.releasePlaceholder) || todayIsoDate(),
    fileName: game.downloadPackageName || 'game.zip',
    sizeBytes: game.pwaBundle?.zipSizeBytes || 0,
    downloadUrl: game.downloadPackageUrl,
    storageKey: game.gcsObjectKey || '',
    contentType: 'application/zip',
    status: 'draft',
    createdAt: new Date().toISOString(),
    ...githubReleaseFieldsFromGame(game),
  };
}

export async function recordReleaseForUploadedGame(
  game: StudioGameRecord,
  meta?: {
    version?: string;
    description?: string;
    releaseDate?: string;
    fileName?: string;
    sizeBytes?: number;
  },
): Promise<{ok: boolean; release?: GameRelease; error?: string}> {
  if (!isPersistentStorageConnected()) return {ok: false};
  if (!game.downloadPackageUrl) {
    return {ok: false, error: 'The uploaded game has no download URL.'};
  }
  const release: GameRelease = {
    id: makeReleaseId(),
    gameId: game.id,
    title: game.title,
    version: (meta?.version || game.versionPlaceholder || '1.0.0').trim().replace(/^v/i, ''),
    description: meta?.description ?? game.description ?? '',
    releaseDate:
      normalizeReleaseDate(meta?.releaseDate || game.releasePlaceholder) || todayIsoDate(),
    fileName: meta?.fileName || game.downloadPackageName || 'game.zip',
    sizeBytes:
      typeof meta?.sizeBytes === 'number'
        ? meta.sizeBytes
        : game.pwaBundle?.zipSizeBytes || 0,
    downloadUrl: game.downloadPackageUrl,
    storageKey: game.gcsObjectKey || '',
    contentType: 'application/zip',
    status: 'draft',
    createdAt: new Date().toISOString(),
    ...githubReleaseFieldsFromGame(game),
  };
  const saved = await saveStudioRelease(release);
  if (!saved.ok) return {ok: false, error: saved.error};
  return {
    ok: true,
    release: saved.releases?.find((item) => item.id === release.id) || release,
  };
}

// Called when the owner publishes a game listing. It publishes the newest
// matching draft release, or creates a release from the uploaded ZIP if the
// game was uploaded before the Releases screen existed.
export async function publishReleaseForGame(
  game: StudioGameRecord,
): Promise<{ok: boolean; release?: GameRelease; error?: string}> {
  if (!isPersistentStorageConnected()) return {ok: false};
  const loaded = await fetchStudioReleases();
  if (!loaded.ok) return {ok: false, error: loaded.error};

  const matches = loaded.releases.filter(
    (item) =>
      item.gameId === game.id ||
      (item.title.trim().toLowerCase() === game.title.trim().toLowerCase() &&
        (!game.gcsObjectKey || !item.storageKey || item.storageKey === game.gcsObjectKey)),
  );
  const latestDraft = matches
    .filter((item) => item.status === 'draft')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (latestDraft) {
    return publishStudioRelease({
      ...latestDraft,
      gameId: latestDraft.gameId || game.id,
      title: latestDraft.title || game.title,
    });
  }
  if (!game.downloadPackageUrl) return {ok: true};
  const alreadyLinked = matches.some(
    (item) => item.downloadUrl === game.downloadPackageUrl,
  );
  if (alreadyLinked) {
    const latest = matches
      .filter((item) => item.downloadUrl === game.downloadPackageUrl)
      .sort((a, b) => (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt))[0];
    return latest ? {ok: true, release: latest} : {ok: true};
  }
  const created = releaseFromGame(game);
  return publishStudioRelease({
    ...created,
    status: 'published',
    publishedAt: new Date().toISOString(),
  });
}
