// Safe, browser-safe helpers that read a game package layout.
// The same rules run in the browser and on the server.

export const PACKAGE_COVER_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

export const PACKAGE_COVER_PREFERRED = [
  'icon-512',
  'icon-384',
  'icon-192',
  'icon',
  'apple-touch-icon',
  'logo',
  'cover',
  'banner',
  'hero',
  'splash',
  'thumbnail',
  'poster',
];

export interface PackageManifestIcon {
  src?: string;
  sizes?: string;
  type?: string;
}

export interface PackageManifest {
  name?: string;
  short_name?: string;
  description?: string;
  icons?: PackageManifestIcon[];
}

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, '/');
}

export function packageBasename(name: string): string {
  const normalized = normalizeSlashes(name);
  const slash = normalized.lastIndexOf('/');
  return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

export function packageExtension(name: string): string {
  const base = packageBasename(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

export function packageCoverContentType(ext: string): string {
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

// Rejects archive names that could escape the extraction root or break the store.
export function isUnsafePackagePath(rawName: string): boolean {
  if (!rawName) return true;
  if (rawName.length > 4096) return true;
  if (rawName.includes('\0')) return true;
  for (let i = 0; i < rawName.length; i++) {
    const code = rawName.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  const name = normalizeSlashes(rawName);
  if (name.startsWith('/')) return true;
  if (/^[a-zA-Z]:/.test(name)) return true;
  if (name.includes('..')) return true;
  return false;
}

// Chooses the image inside an uploaded package that best serves as the game cover art.
// Manifest icons win, then files with icon / logo / cover style names, then the shallowest image.
export function pickPackageCoverEntry(
  entryNames: string[],
  manifestIcons?: PackageManifestIcon[],
): string | null {
  const byLowerName = new Map(entryNames.map((name) => [name.toLowerCase(), name]));

  for (const icon of manifestIcons || []) {
    const rawSrc = typeof icon?.src === 'string' ? icon.src.trim() : '';
    if (!rawSrc) continue;
    const cleanSrc = rawSrc.split('?')[0]!.split('#')[0]!.replace(/^\.?\//, '');
    const match = byLowerName.get(normalizeSlashes(cleanSrc).toLowerCase());
    if (match && PACKAGE_COVER_EXTENSIONS.has(packageExtension(match))) {
      return match;
    }
  }

  const images = entryNames.filter((name) =>
    PACKAGE_COVER_EXTENSIONS.has(packageExtension(name)),
  );
  if (images.length === 0) return null;

  const rank = (name: string): number => {
    const base = packageBasename(name)
      .toLowerCase()
      .replace(/\.[^.]+$/, '');
    const index = PACKAGE_COVER_PREFERRED.findIndex(
      (token) =>
        base === token ||
        base.startsWith(`${token}-`) ||
        base.startsWith(`${token}_`) ||
        base.includes(token),
    );
    return index === -1 ? PACKAGE_COVER_PREFERRED.length : index;
  };

  const ranked = [...images].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    const byDepth = a.split('/').length - b.split('/').length;
    return byDepth !== 0 ? byDepth : a.localeCompare(b);
  });
  return ranked[0] ?? null;
}

// index.html wins; otherwise the shallowest HTML file is the playable entry point.
export function pickPackageEntryFile(htmlCandidates: string[]): string {
  const sorted = [...htmlCandidates].sort((a, b) => {
    const aIsIndex = packageBasename(a).toLowerCase() === 'index.html' ? 0 : 1;
    const bIsIndex = packageBasename(b).toLowerCase() === 'index.html' ? 0 : 1;
    if (aIsIndex !== bIsIndex) return aIsIndex - bIsIndex;
    return a.split('/').length - b.split('/').length;
  });
  return sorted[0] || '';
}

export function isPackageManifestPath(name: string): boolean {
  const lower = normalizeSlashes(name).toLowerCase();
  return (
    lower === 'manifest.webmanifest' ||
    lower === 'manifest.json' ||
    lower.endsWith('/manifest.webmanifest') ||
    lower.endsWith('/manifest.json')
  );
}

export function parsePackageManifest(raw: string): PackageManifest | null {
  try {
    const parsed = JSON.parse(raw) as PackageManifest;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}
