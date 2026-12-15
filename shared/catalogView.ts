// Shared public views for the persistent Adventure Forge library.
import type {GameRelease, PublicGameListing, StudioGameRecord} from './types.ts';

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

export function buildPublicReleases(releases: GameRelease[]): {
  version: number;
  generatedAt: string;
  releases: GameRelease[];
} {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    releases: releases
      .filter((release) => release.status === 'published')
      .sort((a, b) => {
        const byDate = (b.releaseDate || '').localeCompare(a.releaseDate || '');
        if (byDate !== 0) return byDate;
        return (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt);
      }),
  };
}
