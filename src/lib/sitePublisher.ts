// Builds the public site update and verifies that the live public website
// actually serves the games, releases, and uploaded files.
import type {
  GameRelease,
  PublicGameListing,
  StudioGameRecord,
} from '../../shared/types.ts';
import {encodeBase64, encodeBase85} from './fileEncoding.ts';
import {
  listLocalFiles,
  listLocalGames,
  listLocalReleases,
  saveLocalPublicationRecords,
  type LocalFileRecord,
  type LocalPublicationRecord,
} from './localStudioStore.ts';
import {createStoredZip, type ZipEntry} from './zipStore.ts';

export type PublicationMap = Record<string, LocalPublicationRecord>;

export interface ReferencedUploadFile {
  path: string;
  sizeBytes: number;
  contentType: string;
}

export interface SiteUpdateSnapshot {
  blob: Blob;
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

export function normalizeUploadPath(url: string): string | null {
  if (!url) return null;
  let clean = url.trim();
  if (!clean || clean.startsWith('blob:') || clean.startsWith('data:')) return null;
  if (/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean);
      if (typeof window !== 'undefined' && parsed.origin !== window.location.origin) return null;
      clean = parsed.pathname;
    } catch {
      return null;
    }
  }
  clean = clean.split('?')[0].split('#')[0].replace(/^\/+/, '');
  if (clean.startsWith('api/media/')) clean = clean.slice('api/media/'.length);
  if (!clean.startsWith('uploads/')) return null;
  return `/${clean}`;
}

function releaseFromGameWithLocalFile(
  game: StudioGameRecord,
  localFilesByPath: Map<string, LocalFileRecord>,
): GameRelease | null {
  const uploadPath = normalizeUploadPath(game.downloadPackageUrl);
  if (!uploadPath) return null;
  const file = localFilesByPath.get(uploadPath.replace(/^\//, ''));
  if (!file) return null;
  const now = new Date().toISOString();
  return {
    id: `game-package-${game.id}`,
    gameId: game.id,
    title: game.title,
    version: game.versionPlaceholder.trim().replace(/^v/i, '') || '1.0.0',
    description: game.description || '',
    releaseDate: game.releasePlaceholder || now.slice(0, 10),
    fileName: game.downloadPackageName || file.name || 'game.zip',
    sizeBytes: file.size || game.pwaBundle?.zipSizeBytes || 0,
    downloadUrl: game.downloadPackageUrl,
    storageKey: game.gcsObjectKey || file.path,
    contentType: file.type || 'application/zip',
    status: 'published',
    createdAt: now,
    publishedAt: now,
  };
}

function hasReleaseForGame(
  game: StudioGameRecord,
  releasesById: Map<string, GameRelease>,
): boolean {
  const gamePackagePath = normalizeUploadPath(game.downloadPackageUrl);
  for (const release of releasesById.values()) {
    if (release.status !== 'published') continue;
    if (release.gameId === game.id) return true;
    if (gamePackagePath && normalizeUploadPath(release.downloadUrl) === gamePackagePath) {
      return true;
    }
    if (
      release.title.trim().toLowerCase() === game.title.trim().toLowerCase() &&
      (!game.gcsObjectKey || !release.storageKey || release.storageKey === game.gcsObjectKey)
    ) {
      return true;
    }
  }
  return false;
}

function normalizeRemoteRelease(raw: unknown): GameRelease | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = typeof value.id === 'string' ? value.id : '';
  const title = typeof value.title === 'string' ? value.title : '';
  const version = typeof value.version === 'string' ? value.version : '';
  const downloadUrl = typeof value.downloadUrl === 'string' ? value.downloadUrl : '';
  if (!id || !title || !version || !downloadUrl) return null;
  if (value.status !== 'published') return null;
  return {
    id,
    ...(typeof value.gameId === 'string' && value.gameId ? {gameId: value.gameId} : {}),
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
    status: 'published',
    createdAt:
      typeof value.createdAt === 'string' && value.createdAt
        ? value.createdAt
        : new Date().toISOString(),
    ...(typeof value.publishedAt === 'string' && value.publishedAt
      ? {publishedAt: value.publishedAt}
      : {}),
  };
}

async function fetchRemoteJson<T>(path: string): Promise<T | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const res = await fetch(`${path}?v=${Date.now()}`, {cache: 'no-store'});
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (!type.includes('application/json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function collectReferencedFiles(
  games: StudioGameRecord[],
  releases: GameRelease[],
  files: LocalFileRecord[],
): ReferencedUploadFile[] {
  const localFilesByPath = new Map(files.map((file) => [file.path, file]));
  const urls = new Set<string>();

  for (const game of games) {
    urls.add(game.coverImage);
    urls.add(game.heroImage);
    urls.add(game.trailerUrl);
    urls.add(game.trailerPoster);
    urls.add(game.downloadPackageUrl);
    urls.add(game.externalStoragePath);
    for (const screenshot of game.screenshots || []) urls.add(screenshot);
  }
  for (const release of releases) {
    urls.add(release.downloadUrl);
    if (release.storageKey) urls.add(release.storageKey);
  }

  const referenced: ReferencedUploadFile[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    const uploadPath = normalizeUploadPath(url);
    if (!uploadPath || seen.has(uploadPath)) continue;
    const file = localFilesByPath.get(uploadPath.replace(/^\//, ''));
    if (!file) continue;
    seen.add(uploadPath);
    referenced.push({
      path: uploadPath,
      sizeBytes: file.size,
      contentType: file.type || 'application/octet-stream',
    });
  }
  return referenced.sort((a, b) => a.path.localeCompare(b.path));
}

export async function prepareSiteUpdate(): Promise<SiteUpdateSnapshot> {
  const [allGames, localReleases, files, remoteCatalog, remoteReleases] = await Promise.all([
    listLocalGames(),
    listLocalReleases(),
    listLocalFiles(),
    fetchRemoteJson<{games?: unknown[]}>('/catalog.json'),
    fetchRemoteJson<{releases?: unknown[]}>('/releases.json'),
  ]);

  const generatedAt = new Date().toISOString();
  const localFilesByPath = new Map(files.map((file) => [file.path, file]));
  const includedGames = allGames
    .filter((game) => game.status !== 'draft')
    .sort((a, b) => a.title.localeCompare(b.title));
  const localPublishedReleases = localReleases.filter((release) => release.status === 'published');

  const existingGamesById = new Map<string, PublicGameListing>();
  for (const raw of remoteCatalog?.games || []) {
    if (!raw || typeof raw !== 'object') continue;
    const game = raw as PublicGameListing;
    if (!game.id || !game.title || game.status === 'draft') continue;
    existingGamesById.set(game.id, game);
  }
  const existingReleasesById = new Map<string, GameRelease>();
  for (const raw of remoteReleases?.releases || []) {
    const release = normalizeRemoteRelease(raw);
    if (release) existingReleasesById.set(release.id, release);
  }

  const mergedGamesById = new Map(existingGamesById);
  for (const game of includedGames) {
    const publicGame: PublicGameListing = {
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
      payhipCheckoutUrl: game.payhipCheckoutUrl,
      hasPayhipConfig: game.hasPayhipConfig,
      hasDownloadPackage: game.hasDownloadPackage,
      downloadPackageName: game.downloadPackageName,
      downloadPlatforms: game.downloadPlatforms,
      testedInstallPlatforms: game.testedInstallPlatforms,
      downloadFormatLabel: game.downloadFormatLabel,
      storageProviderLabel: game.storageProviderLabel,
      pwaBundle: game.pwaBundle,
      deliveryType: game.deliveryType,
      installNotes: game.installNotes,
      updatedAt: game.updatedAt,
    };
    mergedGamesById.set(game.id, publicGame);
  }

  const mergedReleasesById = new Map<string, GameRelease>();
  for (const release of existingReleasesById.values()) mergedReleasesById.set(release.id, release);
  for (const release of localPublishedReleases) mergedReleasesById.set(release.id, release);

  // Ensure every public-ready game that has an uploaded local ZIP has a public
  // release record so visitors can download it from the storefront.
  const includedReleases = [...localPublishedReleases];
  for (const game of includedGames) {
    if (hasReleaseForGame(game, mergedReleasesById)) continue;
    const synthetic = releaseFromGameWithLocalFile(game, localFilesByPath);
    if (!synthetic) continue;
    mergedReleasesById.set(synthetic.id, synthetic);
    includedReleases.push(synthetic);
  }

  const catalog = {
    version: 1,
    generatedAt,
    games: Array.from(mergedGamesById.values()).sort((a, b) => a.title.localeCompare(b.title)),
  };
  const releases = {
    version: 1,
    generatedAt,
    releases: Array.from(mergedReleasesById.values()).sort((a, b) => {
      const byDate = (b.releaseDate || '').localeCompare(a.releaseDate || '');
      if (byDate !== 0) return byDate;
      return (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt);
    }),
  };

  const encoder = new TextEncoder();
  const entries: ZipEntry[] = [
    {path: 'public/catalog.json', data: encoder.encode(JSON.stringify(catalog, null, 2))},
    {path: 'public/releases.json', data: encoder.encode(JSON.stringify(releases, null, 2))},
  ];
  const encodedFiles: Array<{
    path: string;
    sizeBytes: number;
    base64: string;
    base85: string;
  }> = [];

  for (const file of files) {
    const bytes = new Uint8Array(await file.blob.arrayBuffer());
    const base64Path = `encoded/base64/public/${file.path}.b64`;
    const base85Path = `encoded/base85/public/${file.path}.b85`;
    entries.push({path: base64Path, data: encoder.encode(encodeBase64(bytes))});
    entries.push({path: base85Path, data: encoder.encode(encodeBase85(bytes))});
    encodedFiles.push({
      path: `public/${file.path}`,
      sizeBytes: bytes.length,
      base64: base64Path,
      base85: base85Path,
    });
  }

  entries.push({
    path: 'encoded-manifest.json',
    data: encoder.encode(
      JSON.stringify(
        {
          version: 1,
          exportedAt: generatedAt,
          encodings: ['base64', 'base85'],
          files: encodedFiles,
        },
        null,
        2,
      ),
    ),
  });
  entries.push({
    path: 'adventure-forge-studio-backup.json',
    data: encoder.encode(
      JSON.stringify(
        {version: 1, exportedAt: generatedAt, games: allGames, releases: localReleases},
        null,
        2,
      ),
    ),
  });
  entries.push({
    path: 'README-publish.txt',
    data: encoder.encode(
      [
        'Adventure Forge static site update',
        '',
        '1. In Owner Studio, press Publish to Store. This downloads the site update ZIP.',
        '2. Upload this ZIP to the GitHub repository as content/site-update.zip.',
        '3. The publish workflow merges public/catalog.json and public/releases.json with',
        '   the existing repository copies, so existing games and older releases are kept.',
        '4. The workflow decodes Base64 and Base85 uploads into public/uploads/* and',
        '   verifies both encodings match. Nothing in public/ is deleted.',
        '5. Deploy or rebuild the public site from the repository if your host does not',
        '   deploy automatically.',
        '6. Open Owner Studio and press Verify Live Store. The site is marked live only',
        '   after the public catalog, releases, and uploaded ZIP files are served.',
        '',
        'Uploaded files are carried in both formats: encoded/base64/*.b64 and encoded/base85/*.b85.',
        'GitHub manual upload accepts content/site-update.zip up to 25 MB.',
        '',
      ].join('\n'),
    ),
  });

  const zip = createStoredZip(entries);
  const blob = new Blob([zip as unknown as BlobPart], {type: 'application/zip'});
  const referencedFiles = collectReferencedFiles(includedGames, includedReleases, files);

  return {
    blob,
    generatedAt,
    allLocalGames: allGames,
    allLocalReleases: localReleases,
    includedGames,
    includedReleases,
    localFileCount: files.length,
    encodedFileCount: encodedFiles.length,
    existingPublicGamesKept: existingGamesById.size,
    existingPublicReleasesKept: existingReleasesById.size,
    referencedFiles,
    catalog,
    releases,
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
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'request failed',
    };
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

async function checkUploadedFile(
  origin: string,
  file: ReferencedUploadFile,
): Promise<PublicationFileCheck> {
  const url = `${origin}${file.path}?v=${Date.now()}`;
  const base = {
    path: file.path,
    url,
    expectedBytes: file.sizeBytes,
  };
  try {
    let res = await fetch(url, {method: 'HEAD', cache: 'no-store'});
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, {method: 'GET', cache: 'no-store'});
    }
    if (!res.ok) {
      return {...base, ok: false, status: res.status, detail: `HTTP ${res.status}`};
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const lengthHeader = res.headers.get('content-length');
    let actualBytes = lengthHeader === null ? undefined : Number(lengthHeader);
    if (!Number.isFinite(actualBytes)) actualBytes = undefined;

    if (contentType.includes('text/html')) {
      return {
        ...base,
        ok: false,
        status: res.status,
        actualBytes,
        detail: 'site returned HTML instead of the uploaded file',
      };
    }
    if (actualBytes === undefined) {
      const blob = await res.blob();
      actualBytes = blob.size;
    }
    if (file.sizeBytes >= 0 && actualBytes !== file.sizeBytes) {
      return {
        ...base,
        ok: false,
        status: res.status,
        actualBytes,
        detail: `expected ${file.sizeBytes} bytes but the site returned ${actualBytes}`,
      };
    }
    return {...base, ok: true, status: res.status, actualBytes};
  } catch (err) {
    return {
      ...base,
      ok: false,
      detail: err instanceof Error ? err.message : 'request failed',
    };
  }
}

export async function verifyPublishedSite(
  snapshot: SiteUpdateSnapshot,
  originOverride?: string,
): Promise<PublicationVerificationResult> {
  const origin = (
    originOverride ||
    (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/+$/, '');
  const checkedAt = new Date().toISOString();
  const errors: string[] = [];

  if (snapshot.includedGames.length === 0 && snapshot.includedReleases.length === 0) {
    errors.push(
      'No local public-ready games or published releases exist to verify. Save a game as Published or Upcoming, or publish a release first.',
    );
  }

  const liveCatalog = await fetchJsonChecked<{games?: unknown[]}>(
    `${origin}/catalog.json?v=${Date.now()}`,
  );
  const liveReleases = await fetchJsonChecked<{releases?: unknown[]}>(
    `${origin}/releases.json?v=${Date.now()}`,
  );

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
      'title',
      'slug',
      'category',
      'status',
      'description',
      'coverImage',
      'heroImage',
      'screenshots',
      'trailerUrl',
      'versionPlaceholder',
      'releasePlaceholder',
      'testedInstallPlatforms',
      'downloadPlatforms',
      'downloadPackageName',
      'hasDownloadPackage',
      'deliveryType',
      'pwaBundle',
      'updatedAt',
    ].filter((key) =>
      !sameJson(
        (liveGame as unknown as Record<string, unknown>)[key],
        (expected as unknown as Record<string, unknown>)[key],
      ),
    );
    if (mismatches.length > 0) {
      errors.push(
        `The public catalog entry for "${game.title}" is older than this browser (${mismatches.join(', ')}).`,
      );
    }
  }

  for (const release of snapshot.includedReleases) {
    const liveRelease = liveReleasesById.get(release.id);
    if (!liveRelease) {
      errors.push(
        `Release "${release.title}" v${release.version} is not in the public releases.json yet.`,
      );
      continue;
    }
    const mismatches: string[] = [];
    if (liveRelease.status !== 'published') mismatches.push('status');
    if (liveRelease.title !== release.title) mismatches.push('title');
    if (liveRelease.version !== release.version) mismatches.push('version');
    if (liveRelease.fileName !== release.fileName) mismatches.push('fileName');
    if (liveRelease.downloadUrl !== release.downloadUrl) mismatches.push('downloadUrl');
    if (release.sizeBytes > 0 && Number(liveRelease.sizeBytes || 0) !== release.sizeBytes) {
      mismatches.push('sizeBytes');
    }
    if (mismatches.length > 0) {
      errors.push(
        `The public release entry for "${release.title}" v${release.version} is missing or stale (${mismatches.join(', ')}).`,
      );
    }
  }

  const fileChecks: PublicationFileCheck[] = [];
  for (let i = 0; i < snapshot.referencedFiles.length; i += 4) {
    const batch = snapshot.referencedFiles.slice(i, i + 4);
    const results = await Promise.all(
      batch.map((file) => checkUploadedFile(origin, file)),
    );
    fileChecks.push(...results);
  }
  for (const check of fileChecks) {
    if (!check.ok) {
      errors.push(`Uploaded file ${check.path} is not served by the public site (${check.detail || 'check failed'}).`);
    }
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
  await saveLocalPublicationRecords(records);
}
