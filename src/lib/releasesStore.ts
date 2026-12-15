// Local releases store. Releases stay in this browser and are published by the
// Owner Studio site update ZIP through public/releases.json and public/uploads/*.
import type {GameRelease, StudioGameRecord} from '../../shared/types.ts';
import {
  deleteLocalFile,
  listLocalGames,
  listLocalReleases,
  resolveMediaUrl,
  saveLocalRelease,
  deleteLocalRelease,
} from './localStudioStore.ts';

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
  try {
    for (const release of await listLocalReleases()) {
      const normalized = normalizeRelease(release);
      if (normalized && normalized.status === 'published') {
        byId.set(normalized.id, normalized);
      }
    }
  } catch {
    // Browser storage may be blocked; static releases still work.
  }
  return sortReleasesNewestFirst(
    Array.from(byId.values()).filter((item) => item.status === 'published'),
  );
}

export async function fetchStudioReleases(): Promise<{
  ok: boolean;
  releases: GameRelease[];
  code?: string;
  error?: string;
}> {
  try {
    const releases = (await listLocalReleases())
      .map(normalizeRelease)
      .filter((item): item is GameRelease => item !== null);
    return {ok: true, releases: sortReleasesNewestFirst(releases)};
  } catch (err) {
    return {
      ok: false,
      releases: [],
      code: 'LOCAL_STORAGE_ERROR',
      error: err instanceof Error ? err.message : 'Could not read releases in this browser.',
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
    await saveLocalRelease(normalized);
    return {ok: true, releases: sortReleasesNewestFirst(await listLocalReleases())};
  } catch (err) {
    return {
      ok: false,
      code: 'LOCAL_STORAGE_ERROR',
      error: err instanceof Error ? err.message : 'Could not save the release in this browser.',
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
    const existing = await listLocalReleases();
    const target = existing.find((item) => item.id === releaseId);
    if (!target) {
      return {ok: false, code: 'RELEASE_NOT_FOUND', error: 'Release not found.'};
    }
    const remaining = existing.filter((item) => item.id !== releaseId);
    await deleteLocalRelease(releaseId);
    let fileDeleted = false;
    let fileKeptByReference = false;
    if (target.storageKey) {
      const referencedByRelease = remaining.some(
        (item) =>
          item.storageKey === target.storageKey ||
          (Boolean(target.downloadUrl) && item.downloadUrl === target.downloadUrl),
      );
      let referencedByGame = false;
      if (!referencedByRelease) {
        const games: StudioGameRecord[] = await listLocalGames().catch(() => []);
        referencedByGame = games.some(
          (game) =>
            game.gcsObjectKey === target.storageKey ||
            (Boolean(target.downloadUrl) && game.downloadPackageUrl === target.downloadUrl),
        );
      }
      if (referencedByRelease || referencedByGame) {
        fileKeptByReference = true;
      } else {
        await deleteLocalFile(target.storageKey);
        fileDeleted = true;
      }
    }
    return {
      ok: true,
      releases: sortReleasesNewestFirst(remaining),
      fileDeleted,
      fileKeptByReference,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'LOCAL_STORAGE_ERROR',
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
