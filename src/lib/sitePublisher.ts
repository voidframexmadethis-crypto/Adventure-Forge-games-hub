// Store publication and verification for the persistent Adventure Forge library.
// The page no longer builds browser-local ZIP packages. Persistent files are
// stored by the first-party storage server and served from the same library.
import type {GameRelease, PublicGameListing, StudioGameRecord} from '../../shared/types.ts';
import {buildPublicCatalog, buildPublicReleases} from '../../shared/catalogView.ts';
import type {LocalPublicationRecord} from './localStudioStore.ts';
import {
  listStudioGamesRemote,
  listStudioReleasesRemote,
  listStoredFiles,
  listPublicationsRemote,
  savePublicationsRemote,
  getStorageIntegrity,
  getStorageHealth,
  publishStorageLibrary,
} from './storageClient.ts';

export type PublicationMap = Record<string, LocalPublicationRecord>;

export interface ReferencedUploadFile {
  path: string;
  url: string;
  sizeBytes: number;
  contentType: string;
  sha256?: string;
}

export interface SiteUpdateSnapshot {
  generatedAt: string;
  allLocalGames: StudioGameRecord[];
  allLocalReleases: GameRelease[];
  includedGames: StudioGameRecord[];
  includedReleases: GameRelease[];
  localFileCount: number;
  encodedFileCount: number;
  existingPublicGamesKept: number;
  existingPublicReleasesKept: number;
  referencedFiles: ReferencedUploadFile[];
  catalog: {
    version: number;
    generatedAt: string;
    games: PublicGameListing[];
  };
  releases: {
    version: number;
    generatedAt: string;
    releases: GameRelease[];
  };
}

export interface PublicationFileCheck {
  path: string;
  url: string;
  ok: boolean;
  status?: number;
  expectedBytes: number;
  actualBytes?: number;
  sha256?: string;
  detail?: string;
}

export interface PublicationVerificationResult {
  ok: boolean;
  checkedAt: string;
  origin: string;
  liveGameCount: number;
  liveReleaseCount: number;
  checkedGames: number;
  checkedReleases: number;
  fileChecks: PublicationFileCheck[];
  errors: string[];
}

export function gamePublicationFingerprint(game: StudioGameRecord): string {
  return JSON.stringify({
    id: game.id,
    slug: game.slug,
    title: game.title,
    tagline: game.tagline,
    category: game.category,
    status: game.status,
    featured: game.featured,
    vaultExclusive: game.vaultExclusive,
    editorialBadge: game.editorialBadge,
    description: game.description,
    coverImage: game.coverImage,
    heroImage: game.heroImage,
    screenshots: game.screenshots,
    trailerUrl: game.trailerUrl,
    trailerPoster: game.trailerPoster,
    pricePlaceholder: game.pricePlaceholder,
    availabilityPlaceholder: game.availabilityPlaceholder,
    versionPlaceholder: game.versionPlaceholder,
    releasePlaceholder: game.releasePlaceholder,
    supportedDevices: game.supportedDevices,
    payhipProductId: game.payhipProductId,
    payhipCheckoutUrl: game.payhipCheckoutUrl,
    hasPayhipConfig: game.hasPayhipConfig,
    hasDownloadPackage: game.hasDownloadPackage,
    downloadPackageName: game.downloadPackageName,
    downloadPackageUrl: game.downloadPackageUrl,
    externalStoragePath: game.externalStoragePath,
    gcsObjectKey: game.gcsObjectKey || '',
    packageSha256: game.packageSha256 || '',
    downloadPlatforms: game.downloadPlatforms || [],
    testedInstallPlatforms: game.testedInstallPlatforms || [],
    downloadFormatLabel: game.downloadFormatLabel || '',
    storageProviderLabel: game.storageProviderLabel || '',
    pwaBundle: game.pwaBundle || null,
    deliveryType: game.deliveryType || '',
    installNotes: game.installNotes || '',
    updatedAt: game.updatedAt,
  });
}

export function releasePublicationFingerprint(release: GameRelease): string {
  return JSON.stringify({
    id: release.id,
    gameId: release.gameId || '',
    title: release.title,
    version: release.version,
    description: release.description,
    releaseDate: release.releaseDate,
    fileName: release.fileName,
    sizeBytes: release.sizeBytes,
    downloadUrl: release.downloadUrl,
    storageKey: release.storageKey,
    sha256: release.sha256 || '',
    contentType: release.contentType,
    status: release.status,
    createdAt: release.createdAt,
    publishedAt: release.publishedAt || '',
  });
}

export function toPublicationMap(records: LocalPublicationRecord[]): PublicationMap {
  const map: PublicationMap = {};
  for (const record of records) map[record.key] = record;
  return map;
}

export function isGameLive(game: StudioGameRecord, publications: PublicationMap): boolean {
  if (game.status === 'draft') return false;
  const record = publications[`game:${game.id}`];
  return Boolean(record && record.fingerprint === gamePublicationFingerprint(game));
}

export function isReleaseLive(release: GameRelease, publications: PublicationMap): boolean {
  if (release.status !== 'published') return false;
  const record = publications[`release:${release.id}`];
  return Boolean(record && record.fingerprint === releasePublicationFingerprint(release));
}

function parseFileSha(url: string): string | null {
  const match = /\/api\/storage\/files\/([a-f0-9]{64})(?:\/|$|\?)/i.exec(url);
  return match ? match[1].toLowerCase() : null;
}

export async function prepareSiteUpdate(): Promise<SiteUpdateSnapshot> {
  const [games, releases, files] = await Promise.all([
    listStudioGamesRemote(),
    listStudioReleasesRemote(),
    listStoredFiles(),
  ]);
  const filesBySha = new Map(files.map((file) => [file.sha256, file]));
  const includedGames = games
    .filter((game) => game.status !== 'draft')
    .sort((a, b) => a.title.localeCompare(b.title));
  const includedReleases = releases.filter((release) => release.status === 'published');
  const catalog = buildPublicCatalog(games);
  const releasesDoc = buildPublicReleases(releases);

  const referencedShas = new Set<string>();
  const addUrl = (url: string | undefined) => {
    if (!url) return;
    const sha = parseFileSha(url);
    if (sha) referencedShas.add(sha);
  };
  for (const game of includedGames) {
    addUrl(game.coverImage);
    addUrl(game.heroImage);
    addUrl(game.trailerUrl);
    addUrl(game.trailerPoster);
    addUrl(game.downloadPackageUrl);
    addUrl(game.externalStoragePath);
    for (const screenshot of game.screenshots || []) addUrl(screenshot);
  }
  for (const release of includedReleases) {
    addUrl(release.downloadUrl);
    if (release.sha256) referencedShas.add(release.sha256);
    else if (release.storageKey && /^[a-f0-9]{64}$/i.test(release.storageKey)) referencedShas.add(release.storageKey.toLowerCase());
  }
  const referencedFiles: ReferencedUploadFile[] = [];
  for (const sha of Array.from(referencedShas).sort()) {
    const file = filesBySha.get(sha);
    if (!file) continue;
    referencedFiles.push({
      path: `/api/storage/files/${sha}/${encodeURIComponent(file.fileName)}`,
      url: file.downloadUrl,
      sizeBytes: file.sizeBytes,
      contentType: file.contentType,
      sha256: sha,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    allLocalGames: games,
    allLocalReleases: releases,
    includedGames,
    includedReleases,
    localFileCount: files.length,
    encodedFileCount: 0,
    existingPublicGamesKept: catalog.games.length,
    existingPublicReleasesKept: releasesDoc.releases.length,
    referencedFiles,
    catalog,
    releases: releasesDoc,
  };
}

async function fetchJsonChecked<T>(
  url: string,
): Promise<{ok: true; data: T} | {ok: false; error: string}> {
  try {
    const res = await fetch(url, {cache: 'no-store'});
    if (!res.ok) return {ok: false, error: `HTTP ${res.status}`};
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (!type.includes('application/json')) {
      return {ok: false, error: `expected JSON but got ${type || 'unknown content type'}`};
    }
    return {ok: true, data: (await res.json()) as T};
  } catch (err) {
    return {ok: false, error: err instanceof Error ? err.message : 'request failed'};
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

async function checkStoredFile(origin: string, file: ReferencedUploadFile, integrityOk: boolean, integrityDetail: string | null): Promise<PublicationFileCheck> {
  const url = `${origin}${file.url}`;
  const base = {
    path: file.path,
    url,
    expectedBytes: file.sizeBytes,
    ...(file.sha256 ? {sha256: file.sha256} : {}),
  };
  try {
    const res = await fetch(`${url}?v=${Date.now()}`, {method: 'HEAD', cache: 'no-store'});
    if (!res.ok) {
      return {...base, ok: false, status: res.status, detail: `HTTP ${res.status}`};
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      return {...base, ok: false, status: res.status, detail: 'site returned HTML instead of the stored file'};
    }
    const lengthHeader = res.headers.get('content-length');
    const actualBytes = lengthHeader === null ? undefined : Number(lengthHeader);
    if (Number.isFinite(actualBytes) && actualBytes !== file.sizeBytes) {
      return { ...base, ok: false, status: res.status, actualBytes, detail: `expected ${file.sizeBytes} bytes but the site returned ${actualBytes}` };
    }
    if (!integrityOk) {
      return {...base, ok: false, status: res.status, detail: integrityDetail || 'stored file integrity check failed'};
    }
    return {...base, ok: true, status: res.status, ...(Number.isFinite(actualBytes) ? {actualBytes} : {})};
  } catch (err) {
    return {...base, ok: false, detail: err instanceof Error ? err.message : 'request failed'};
  }
}

export async function verifyPublishedSite(
  snapshot: SiteUpdateSnapshot,
  originOverride?: string,
): Promise<PublicationVerificationResult> {
  const origin = (originOverride || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
  const checkedAt = new Date().toISOString();
  const errors: string[] = [];

  if (snapshot.includedGames.length === 0 && snapshot.includedReleases.length === 0) {
    errors.push('No public-ready games or published releases exist in Adventure Forge Storage yet.');
  }

  const liveCatalog = await fetchJsonChecked<{games?: unknown[]}>(`${origin}/catalog.json?v=${Date.now()}`);
  const liveReleases = await fetchJsonChecked<{releases?: unknown[]}>(`${origin}/releases.json?v=${Date.now()}`);
  const liveGamesById = new Map<string, PublicGameListing>();
  if (!liveCatalog.ok) {
    errors.push(`Public catalog.json is not reachable: ${liveCatalog.error}.`);
  } else {
    for (const raw of liveCatalog.data.games || []) {
      if (!raw || typeof raw !== 'object') continue;
      const game = raw as PublicGameListing;
      if (game.id) liveGamesById.set(game.id, game);
    }
  }
  const liveReleasesById = new Map<string, Partial<GameRelease>>();
  if (!liveReleases.ok) {
    errors.push(`Public releases.json is not reachable: ${liveReleases.error}.`);
  } else {
    for (const raw of liveReleases.data.releases || []) {
      if (!raw || typeof raw !== 'object') continue;
      const release = raw as Partial<GameRelease>;
      if (typeof release.id === 'string' && release.id) liveReleasesById.set(release.id, release);
    }
  }

  for (const game of snapshot.includedGames) {
    const liveGame = liveGamesById.get(game.id);
    if (!liveGame) {
      errors.push(`"${game.title}" is not in the public catalog yet.`);
      continue;
    }
    const expected = snapshot.catalog.games.find((item) => item.id === game.id);
    if (!expected) continue;
    const mismatches = [
      'title', 'slug', 'category', 'status', 'description', 'coverImage', 'heroImage',
      'screenshots', 'trailerUrl', 'versionPlaceholder', 'releasePlaceholder',
      'testedInstallPlatforms', 'downloadPlatforms', 'downloadPackageName',
      'hasDownloadPackage', 'deliveryType', 'pwaBundle', 'updatedAt',
    ].filter((key) => !sameJson((liveGame as unknown as Record<string, unknown>)[key], (expected as unknown as Record<string, unknown>)[key]));
    if (mismatches.length > 0) {
      errors.push(`The public catalog entry for "${game.title}" is older than the stored record (${mismatches.join(', ')}).`);
    }
  }

  for (const release of snapshot.includedReleases) {
    const liveRelease = liveReleasesById.get(release.id);
    if (!liveRelease) {
      errors.push(`Release "${release.title}" v${release.version} is not in the public releases.json yet.`);
      continue;
    }
    const mismatches: string[] = [];
    if (liveRelease.status !== 'published') mismatches.push('status');
    if (liveRelease.title !== release.title) mismatches.push('title');
    if (liveRelease.version !== release.version) mismatches.push('version');
    if (liveRelease.fileName !== release.fileName) mismatches.push('fileName');
    if (liveRelease.downloadUrl !== release.downloadUrl) mismatches.push('downloadUrl');
    if ((liveRelease.sha256 || '') !== (release.sha256 || '')) mismatches.push('sha256');
    if (release.sizeBytes > 0 && Number(liveRelease.sizeBytes || 0) !== release.sizeBytes) mismatches.push('sizeBytes');
    if (mismatches.length > 0) {
      errors.push(`The public release entry for "${release.title}" v${release.version} is missing or stale (${mismatches.join(', ')}).`);
    }
  }

  let integrityErrors = new Map<string, string>();
  let integrityError: string | null = null;
  try {
    const integrity = await getStorageIntegrity();
    if (!integrity.ok) {
      for (const issue of integrity.errors) {
        if (issue.sha256) integrityErrors.set(issue.sha256, issue.error);
      }
      if (integrity.errors.length > 0 && integrityErrors.size === 0) {
        integrityError = integrity.errors[0].error;
      }
    }
  } catch (err) {
    integrityError = err instanceof Error ? err.message : 'integrity check failed';
  }

  try {
    const publishResult = await publishStorageLibrary();
    if (!publishResult.ok) {
      errors.push(`Public library has ${publishResult.missingFiles.length} missing stored file(s).`);
    }
  } catch (err) {
    errors.push(`Could not check public library files: ${err instanceof Error ? err.message : 'request failed'}.`);
  }

  const fileChecks: PublicationFileCheck[] = [];
  for (const file of snapshot.referencedFiles) {
    const detail = file.sha256
      ? integrityErrors.get(file.sha256) || integrityError
      : integrityError;
    fileChecks.push(await checkStoredFile(origin, file, !detail, detail));
  }
  for (const check of fileChecks) {
    if (!check.ok) errors.push(`Stored file ${check.path} is not verified (${check.detail || 'check failed'}).`);
  }

  return {
    ok: errors.length === 0,
    checkedAt,
    origin,
    liveGameCount: liveGamesById.size,
    liveReleaseCount: liveReleasesById.size,
    checkedGames: snapshot.includedGames.length,
    checkedReleases: snapshot.includedReleases.length,
    fileChecks,
    errors,
  };
}

export async function recordVerifiedPublication(
  snapshot: SiteUpdateSnapshot,
  verifiedAt: string,
): Promise<void> {
  const records: LocalPublicationRecord[] = [];
  for (const game of snapshot.includedGames) {
    records.push({
      key: `game:${game.id}`,
      verifiedAt,
      fingerprint: gamePublicationFingerprint(game),
    });
  }
  for (const release of snapshot.includedReleases) {
    records.push({
      key: `release:${release.id}`,
      verifiedAt,
      fingerprint: releasePublicationFingerprint(release),
    });
  }
  if (records.length > 0) await savePublicationsRemote(records);
}

export async function listPublicationRecords(): Promise<LocalPublicationRecord[]> {
  try {
    return await listPublicationsRemote();
  } catch {
    return [];
  }
}

export async function getStorageStatusForStudio(): Promise<Awaited<ReturnType<typeof getStorageHealth>>> {
  return getStorageHealth();
}
