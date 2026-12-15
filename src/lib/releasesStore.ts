// Release records backed by Adventure Forge Storage.
// Public releases are read from /releases.json served by the persistent library.
import type {GameRelease, StudioGameRecord} from '../../shared/types.ts';
import {resolveMediaUrl} from './localStudioStore.ts';
import {
  deleteStudioReleaseRemote,
  listStudioReleasesRemote,
  saveStudioReleaseRemote,
} from './storageClient.ts';
import {StorageApiError} from '../../shared/storageTypes.ts';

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
  const base = resolveMediaUrl(release.downloadUrl);
  if (!base) return base;
  if (base.startsWith('blob:') || base.startsWith('data:')) return base;
  const separator = base.includes('?') ? '&' : '?';
  const filename = encodeURIComponent(release.fileName || 'release.zip');
  return `${base}${separator}download=1&filename=${filename}`;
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
    ...(typeof value.sha256 === 'string' && value.sha256 ? {sha256: value.sha256} : {}),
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
  return release;
}

export function sortReleasesNewestFirst(releases: GameRelease[]): GameRelease[] {
  return [...releases].sort((a, b) => {
    const byDate = (b.releaseDate || '').localeCompare(a.releaseDate || '');
    if (byDate !== 0) return byDate;
    return (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt);
  });
}

// Public storefront releases come from the persistent library API through
// /releases.json. Static fallback files are still read when no server is present.
export async function fetchPublicReleases(): Promise<GameRelease[]> {
  const byId = new Map<string, GameRelease>();
  try {
    const res = await fetch('/releases.json', {cache: 'no-store'});
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && type.includes('application/json')) {
      const data = (await res.json()) as {releases?: unknown};
      if (Array.isArray(data?.releases)) {
        for (const raw of data.releases) {
          const release = normalizeRelease(raw);
          if (release && release.status === 'published') byId.set(release.id, release);
        }
      }
    }
  } catch {
    // A missing static releases file is normal before the first publish.
  }
  return sortReleasesNewestFirst(Array.from(byId.values()));
}

export async function fetchStudioReleases(): Promise<{
  ok: boolean;
  releases: GameRelease[];
  code?: string;
  error?: string;
}> {
  try {
    const releases = (await listStudioReleasesRemote())
      .map(normalizeRelease)
      .filter((item): item is GameRelease => item !== null);
    return {ok: true, releases: sortReleasesNewestFirst(releases)};
  } catch (err) {
    return {
      ok: false,
      releases: [],
      code: err instanceof StorageApiError ? err.code : 'STORAGE_ERROR',
      error: err instanceof Error ? err.message : 'Could not read releases from Adventure Forge Storage.',
    };
  }
}

export async function saveStudioRelease(
  release: GameRelease,
): Promise<{ok: boolean; releases?: GameRelease[]; code?: string; error?: string}> {
  try {
    const normalized = normalizeRelease(release);
    if (!normalized) {
      return {ok: false, code: 'INVALID_RELEASE', error: 'The release data is incomplete.'};
    }
    await saveStudioReleaseRemote(normalized);
    const saves = await listStudioReleasesRemote();
    return {ok: true, releases: sortReleasesNewestFirst(saves)};
  } catch (err) {
    return {
      ok: false,
      code: err instanceof StorageApiError ? err.code : 'STORAGE_ERROR',
      error: err instanceof Error ? err.message : 'Could not save the release in Adventure Forge Storage.',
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
  code?: string;
  error?: string;
}> {
  try {
    await deleteStudioReleaseRemote(releaseId);
    const releases = (await listStudioReleasesRemote())
      .map(normalizeRelease)
      .filter((item): item is GameRelease => item !== null);
    return {
      ok: true,
      releases: sortReleasesNewestFirst(releases),
      fileDeleted: false,
      fileKeptByReference: true,
    };
  } catch (err) {
    return {
      ok: false,
      code: err instanceof StorageApiError ? err.code : 'STORAGE_ERROR',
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

function releaseFromGame(game: StudioGameRecord): GameRelease {
  const sha = game.packageSha256 || (game.gcsObjectKey && /^[a-f0-9]{64}$/i.test(game.gcsObjectKey) ? game.gcsObjectKey : '');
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
    storageKey: sha || game.gcsObjectKey || '',
    ...(sha ? {sha256: sha} : {}),
    contentType: 'application/zip',
    status: 'draft',
    createdAt: new Date().toISOString(),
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
  if (!game.downloadPackageUrl) {
    return {ok: false, error: 'The uploaded game has no download URL.'};
  }
  const sha = game.packageSha256 || (game.gcsObjectKey && /^[a-f0-9]{64}$/i.test(game.gcsObjectKey) ? game.gcsObjectKey : '');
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
    storageKey: sha || game.gcsObjectKey || '',
    ...(sha ? {sha256: sha} : {}),
    contentType: 'application/zip',
    status: 'draft',
    createdAt: new Date().toISOString(),
  };
  const result = await saveStudioRelease(release);
  if (!result.ok) return {ok: false, error: result.error};
  const saved = result.releases?.find((item) => item.id === release.id) || release;
  return {ok: true, release: saved};
}

// Called when the owner publishes a game listing. It publishes the newest
// matching draft release, or creates a release from the uploaded ZIP if the
// game was uploaded before the Releases screen existed.
export async function publishReleaseForGame(
  game: StudioGameRecord,
): Promise<{ok: boolean; release?: GameRelease; error?: string}> {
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
