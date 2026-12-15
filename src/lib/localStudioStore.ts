// Local-first Owner Studio storage.
// Games and uploaded files stay in this browser until the owner downloads a
// site update zip and adds it to the repository. No backend or sign-in service
// is used.
import {
  normalizeGameCategory,
  type GameRelease,
  type PwaBundleInfo,
  type PublicGameListing,
  type StudioGameRecord,
} from '../../shared/types.ts';
import {encodeBase64, encodeBase85} from './fileEncoding.ts';
import {createStoredZip, type ZipEntry} from './zipStore.ts';

const DB_NAME = 'adventure-forge-studio';
const DB_VERSION = 2;
const GAMES = 'games';
const FILES = 'files';
const RELEASES = 'releases';

export interface UploadProgress {
  percent: number;
  label: string;
}

export interface LocalFileRecord {
  path: string;
  name: string;
  type: string;
  size: number;
  blob: Blob;
  createdAt: string;
}

const objectUrls = new Map<string, string>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser does not support local storage (IndexedDB).'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(GAMES)) {
        db.createObjectStore(GAMES, {keyPath: 'id'});
      }
      if (!db.objectStoreNames.contains(FILES)) {
        db.createObjectStore(FILES, {keyPath: 'path'});
      }
      if (!db.objectStoreNames.contains(RELEASES)) {
        db.createObjectStore(RELEASES, {keyPath: 'id'});
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local storage.'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Local storage request failed.'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Local storage write failed.'));
    tx.onabort = () => reject(tx.error || new Error('Local storage write was canceled.'));
  });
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

function safeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(-90);
  return cleaned || 'file';
}

export function resolveMediaUrl(url: string): string {
  if (!url) return url;
  if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('http')) return url;
  const path = url.replace(/^\/+/, '').split('?')[0].split('#')[0];
  if (path.startsWith('api/media/')) {
    const localPath = path.slice('api/media/'.length);
    return objectUrls.get(localPath) || url;
  }
  if (!path.startsWith('uploads/')) return url;
  return objectUrls.get(path) || url;
}

export async function primeLocalMediaUrls(): Promise<void> {
  try {
    const files = await listLocalFiles();
    for (const file of files) {
      if (!objectUrls.has(file.path)) {
        objectUrls.set(file.path, URL.createObjectURL(file.blob));
      }
    }
  } catch {
    // Private browsing or blocked storage: the storefront still loads.
  }
}

export async function listLocalFiles(): Promise<LocalFileRecord[]> {
  const db = await openDb();
  try {
    const tx = db.transaction(FILES, 'readonly');
    const result = await requestResult(tx.objectStore(FILES).getAll() as IDBRequest<LocalFileRecord[]>);
    return result.sort((a, b) => a.path.localeCompare(b.path));
  } finally {
    db.close();
  }
}

export function createLocalFilePath(file: File, kind: 'media' | 'package'): string {
  return `uploads/${kind}/${Date.now()}-${randomId()}-${safeFileName(file.name)}`;
}

export function setLocalPreviewUrl(path: string, blob: Blob): void {
  if (!objectUrls.has(path)) {
    objectUrls.set(path, URL.createObjectURL(blob));
  }
}

export async function deleteLocalFile(path: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(FILES, 'readwrite');
    tx.objectStore(FILES).delete(path);
    await transactionDone(tx);
  } finally {
    db.close();
  }
  const url = objectUrls.get(path);
  if (url) {
    URL.revokeObjectURL(url);
    objectUrls.delete(path);
  }
}

export async function saveLocalFile(
  file: File,
  kind: 'media' | 'package',
): Promise<{path: string; url: string; name: string; size: number; type: string}> {
  const path = createLocalFilePath(file, kind);
  const record: LocalFileRecord = {
    path,
    name: file.name,
    type: file.type || 'application/octet-stream',
    size: file.size,
    blob: file,
    createdAt: new Date().toISOString(),
  };
  const db = await openDb();
  try {
    const tx = db.transaction(FILES, 'readwrite');
    tx.objectStore(FILES).put(record);
    await transactionDone(tx);
  } finally {
    db.close();
  }
  objectUrls.set(path, URL.createObjectURL(file));
  return {
    path,
    url: `/${path}`,
    name: file.name,
    size: file.size,
    type: record.type,
  };
}

export async function listLocalReleases(): Promise<GameRelease[]> {
  const db = await openDb();
  try {
    const tx = db.transaction(RELEASES, 'readonly');
    const result = await requestResult(
      tx.objectStore(RELEASES).getAll() as IDBRequest<GameRelease[]>,
    );
    return [...result].sort((a, b) => {
      const byDate = (b.releaseDate || '').localeCompare(a.releaseDate || '');
      if (byDate !== 0) return byDate;
      return (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt);
    });
  } finally {
    db.close();
  }
}

export async function saveLocalRelease(release: GameRelease): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(RELEASES, 'readwrite');
    tx.objectStore(RELEASES).put(release);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function deleteLocalRelease(id: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(RELEASES, 'readwrite');
    tx.objectStore(RELEASES).delete(id);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function listLocalGames(): Promise<StudioGameRecord[]> {
  const db = await openDb();
  try {
    const tx = db.transaction(GAMES, 'readonly');
    const result = await requestResult(tx.objectStore(GAMES).getAll() as IDBRequest<StudioGameRecord[]>);
    return result.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  } finally {
    db.close();
  }
}

export async function getLocalGame(id: string): Promise<StudioGameRecord | null> {
  const db = await openDb();
  try {
    const tx = db.transaction(GAMES, 'readonly');
    const result = await requestResult(
      tx.objectStore(GAMES).get(id) as IDBRequest<StudioGameRecord | undefined>,
    );
    return result || null;
  } finally {
    db.close();
  }
}

export async function saveLocalGame(game: StudioGameRecord): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(GAMES, 'readwrite');
    tx.objectStore(GAMES).put(game);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function deleteLocalGame(id: string): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(GAMES, 'readwrite');
    tx.objectStore(GAMES).delete(id);
    await transactionDone(tx);
  } finally {
    db.close();
  }
}

export async function saveLocalGamePatch(
  id: string | null,
  patch: Partial<StudioGameRecord> & {title?: string},
): Promise<StudioGameRecord> {
  const existing = id ? await getLocalGame(id) : null;
  const now = new Date().toISOString();
  const title = (patch.title ?? existing?.title ?? 'Untitled').trim() || 'Untitled';
  const base: StudioGameRecord = existing || {
    id: `${slugify(title)}-${randomId()}`,
    slug: `${slugify(title)}-${randomId()}`,
    title,
    tagline: '',
    category: 'Other Applications',
    status: 'draft',
    featured: false,
    vaultExclusive: false,
    editorialBadge: 'none',
    description: '',
    coverImage: '',
    heroImage: '',
    screenshots: [],
    trailerUrl: '',
    trailerPoster: '',
    pricePlaceholder: '',
    availabilityPlaceholder: '',
    versionPlaceholder: '',
    releasePlaceholder: '',
    supportedDevices: [],
    payhipCheckoutUrl: '',
    hasPayhipConfig: false,
    hasDownloadPackage: false,
    downloadPackageName: '',
    downloadPlatforms: [],
    testedInstallPlatforms: [],
    downloadFormatLabel: '',
    storageProviderLabel: 'Static site',
    pwaBundle: null,
    deliveryType: 'browser',
    installNotes: '',
    updatedAt: now,
    payhipProductId: '',
    externalStoragePath: '',
    downloadPackageUrl: '',
    gcsObjectKey: '',
    launchUrl: '',
  };
  const merged: StudioGameRecord = {
    ...base,
    ...patch,
    id: base.id,
    slug: base.slug || `${slugify(title)}-${randomId()}`,
    title,
    category: normalizeGameCategory(patch.category ?? base.category),
    status: patch.status ?? base.status,
    updatedAt: now,
  };
  merged.storageProviderLabel =
    (patch.storageProviderLabel ?? '').trim() || base.storageProviderLabel || 'Static site';
  merged.hasPayhipConfig = Boolean(merged.payhipCheckoutUrl || merged.payhipProductId);
  merged.hasDownloadPackage = Boolean(
    merged.downloadPackageUrl || merged.externalStoragePath || merged.gcsObjectKey,
  );
  await saveLocalGame(merged);
  return merged;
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

export function toPublicListing(game: StudioGameRecord): PublicGameListing {
  return {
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
}

export function buildPublicCatalog(games: StudioGameRecord[]): {
  version: number;
  generatedAt: string;
  games: PublicGameListing[];
} {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    games: games
      .filter((game) => game.status !== 'draft')
      .map(toPublicListing)
      .sort((a, b) => a.title.localeCompare(b.title)),
  };
}

export async function buildSiteUpdateZip(games?: StudioGameRecord[]): Promise<Blob> {
  const allGames = games || (await listLocalGames());
  const files = await listLocalFiles();
  const releases = await listLocalReleases();
  const publishedReleases = releases.filter((release) => release.status === 'published');
  const encoder = new TextEncoder();
  const entries: ZipEntry[] = [];
  const encodedFiles: Array<{
    path: string;
    sizeBytes: number;
    base64: string;
    base85: string;
  }> = [];

  entries.push({
    path: 'public/catalog.json',
    data: encoder.encode(JSON.stringify(buildPublicCatalog(allGames), null, 2)),
  });

  entries.push({
    path: 'public/releases.json',
    data: encoder.encode(
      JSON.stringify(
        {version: 1, generatedAt: new Date().toISOString(), releases: publishedReleases},
        null,
        2,
      ),
    ),
  });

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
          exportedAt: new Date().toISOString(),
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
        {version: 1, exportedAt: new Date().toISOString(), games: allGames, releases},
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
        '1. Download this zip from Owner Studio.',
        '2. Upload it to the GitHub repository as content/site-update.zip.',
        '3. The publish workflow decodes the Base64 and Base85 files into public/uploads/*.',
        '   It also copies public/catalog.json and public/releases.json into the site.',
        '',
        'Uploaded files are carried in both formats: encoded/base64/*.b64 and encoded/base85/*.b85.',
        'The publish workflow checks that both formats decode to the same bytes.',
        '',
        'The repository keeps existing games, storefront data, and uploads. Nothing is deleted.',
        '',
      ].join('\n'),
    ),
  });

  const zip = createStoredZip(entries);
  return new Blob([zip as unknown as BlobPart], {type: 'application/zip'});
}
