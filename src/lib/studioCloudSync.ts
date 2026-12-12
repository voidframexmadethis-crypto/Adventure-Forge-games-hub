import {collection, getDocs, limit, query, Timestamp, where} from 'firebase/firestore';
import {normalizeGameCategory, type PublicGameListing} from '../../shared/types.ts';
import {db} from '../firebase.ts';

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

export async function fetchPublicGamesFromCloud(): Promise<PublicGameListing[]> {
  const path = 'public_games';
  try {
    const q = query(
      collection(db, path),
      where('status', 'in', ['published', 'upcoming']),
      limit(500),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        slug: String(data.slug || d.id),
        title: String(data.title || 'Untitled Game'),
        tagline: String(data.tagline || ''),
        category: normalizeGameCategory(data.category),
        status: data.status === 'upcoming' ? 'upcoming' : 'published',
        featured: Boolean(data.featured),
        vaultExclusive: Boolean(data.vaultExclusive),
        editorialBadge: data.editorialBadge || 'none',
        description: String(data.description || ''),
        coverImage: String(data.coverImage || ''),
        heroImage: String(data.heroImage || ''),
        screenshots: Array.isArray(data.screenshots) ? data.screenshots : [],
        trailerUrl: String(data.trailerUrl || ''),
        trailerPoster: String(data.trailerPoster || ''),
        pricePlaceholder: String(data.pricePlaceholder || ''),
        availabilityPlaceholder: String(data.availabilityPlaceholder || ''),
        versionPlaceholder: String(data.versionPlaceholder || ''),
        releasePlaceholder: String(data.releasePlaceholder || ''),
        supportedDevices: Array.isArray(data.supportedDevices) ? data.supportedDevices : [],
        payhipCheckoutUrl: String(data.payhipCheckoutUrl || ''),
        hasPayhipConfig: Boolean(data.hasPayhipConfig),
        hasDownloadPackage: Boolean(data.hasDownloadPackage),
        downloadPackageName: String(data.downloadPackageName || ''),
        downloadPlatforms: Array.isArray(data.downloadPlatforms) ? data.downloadPlatforms : [],
        testedInstallPlatforms: Array.isArray(data.testedInstallPlatforms)
          ? data.testedInstallPlatforms
          : [],
        downloadFormatLabel: String(data.downloadFormatLabel || ''),
        storageProviderLabel: String(data.storageProviderLabel || ''),
        pwaBundle: data.pwaBundle ?? null,
        deliveryType: data.deliveryType ?? undefined,
        installNotes: String(data.installNotes || ''),
        updatedAt: timestampToIso(data.updatedAt),
      } as PublicGameListing;
    });
  } catch (err) {
    console.warn('Public catalog cloud read fallback:', err);
    return [];
  }
}
