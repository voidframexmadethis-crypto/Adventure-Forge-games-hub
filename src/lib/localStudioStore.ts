// Owner Studio library client backed by Adventure Forge Storage.
// Browser IndexedDB is no longer used as permanent storage for games or files.
import type {GameRelease, PwaBundleInfo, StudioGameRecord} from '../../shared/types.ts';
import {buildPublicCatalog, toPublicListing} from '../../shared/catalogView.ts';
import type {PublicationRecord} from '../../shared/storageTypes.ts';
import {
  deleteStudioGameRemote,
  deleteStudioReleaseRemote,
  getStudioGameRemote,
  listPublicationsRemote,
  listStudioGamesRemote,
  listStudioReleasesRemote,
  savePublicationsRemote,
  saveStudioGameRemote,
  saveStudioReleaseRemote,
  uploadFileResumable,
} from './storageClient.ts';

export type LocalPublicationRecord = PublicationRecord;

export interface UploadProgress {
  percent: number;
  label: string;
}

export function resolveMediaUrl(url: string): string {
  if (!url) return url;
  if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('http')) return url;
  return url;
}

// Kept as a safe no-op for old callers. Persistent media is served directly
// from Adventure Forge Storage URLs.
export async function primeLocalMediaUrls(): Promise<void> {}

export function setLocalPreviewUrl(_path: string, _blob: Blob): void {}

export async function listLocalGames(): Promise<StudioGameRecord[]> {
  return listStudioGamesRemote();
}

export async function getLocalGame(id: string): Promise<StudioGameRecord | null> {
  return getStudioGameRemote(id);
}

export async function saveLocalGame(game: StudioGameRecord): Promise<void> {
  await saveStudioGameRemote(game);
}

export async function deleteLocalGame(id: string): Promise<void> {
  // Removes the game listing only. Stored files and releases are preserved.
  await deleteStudioGameRemote(id);
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  }
  return Math.random().toString(36).slice(2, 12);
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'release';
}

export async function saveLocalGamePatch(
  id: string | null,
  patch: Partial<StudioGameRecord> & {title?: string},
): Promise<StudioGameRecord> {
  const title = (patch.title ?? '').trim() || 'Untitled';
  const existing = id ? await getLocalGame(id) : null;
  if (existing && patch.title === undefined) {
    // Preserve the stored title when a patch does not include one.
    patch.title = existing.title;
  }
  const gameId = id || `${slugify(title)}-${randomId()}`;
  const record = {
    ...patch,
    id: gameId,
    ...(patch.slug || existing?.slug ? {slug: patch.slug || existing?.slug} : {slug: gameId}),
    ...(patch.title !== undefined ? {title: patch.title || existing?.title || 'Untitled'} : {}),
    updatedAt: new Date().toISOString(),
  } as StudioGameRecord;
  return saveStudioGameRemote(record);
}

export async function listLocalReleases(): Promise<GameRelease[]> {
  return listStudioReleasesRemote();
}

export async function saveLocalRelease(release: GameRelease): Promise<void> {
  await saveStudioReleaseRemote(release);
}

export async function deleteLocalRelease(id: string): Promise<void> {
  // Remove the release record only. Stored file bytes stay available.
  await deleteStudioReleaseRemote(id);
}

export async function listLocalPublications(): Promise<LocalPublicationRecord[]> {
  return listPublicationsRemote();
}

export async function saveLocalPublicationRecords(
  records: LocalPublicationRecord[],
): Promise<void> {
  if (records.length === 0) return;
  await savePublicationsRemote(records);
}

export async function saveLocalFile(
  file: File,
  kind: 'package' | 'media',
  onProgress?: (progress: UploadProgress) => void,
): Promise<{path: string; url: string; name: string; size: number; type: string; sha256: string}> {
  const record = await uploadFileResumable(file, {
    kind,
    onProgress: onProgress
      ? (progress) => onProgress({percent: progress.percent, label: progress.label})
      : undefined,
  });
  return {
    path: record.sha256,
    url: record.downloadUrl,
    name: record.fileName,
    size: record.sizeBytes,
    type: record.contentType,
    sha256: record.sha256,
  };
}

export function buildPwaBundle(file: File): PwaBundleInfo {
  return {
    entryFile: file.name,
    manifestFound: false,
    manifestName: '',
    manifestShortName: '',
    fileCount: 1,
    totalSizeBytes: file.size,
    zipSizeBytes: file.size,
    publishedAt: new Date().toISOString(),
  };
}

export {toPublicListing, buildPublicCatalog};
