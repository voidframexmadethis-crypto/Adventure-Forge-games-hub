import {motion} from 'motion/react';
import {
  ArrowRight,
  ChevronRight,
  Compass,
  Crown,
  Gem,
  Lock,
  Smartphone,
  Star,
  Trophy,
} from 'lucide-react';
import type {GameCategory, PublicGameListing} from '../../shared/types.ts';
import {PWAInstallButton} from '../hooks/usePWAInstall.tsx';
import {computeRatingSummary, useReviewsStore} from '../lib/reviews.ts';
import {FeaturedCarousel} from './FeaturedCarousel.tsx';
import {GameCard} from './GameCard.tsx';
import {ResilientImage} from './ResilientImage.tsx';

interface StorefrontHomeProps {
  games: PublicGameListing[];
  onSelectGame: (gameId: string) => void;
  onNavigate: (
    route: 'discover' | 'trailers' | 'vault' | 'about' | 'account',
  ) => void;
  onBrowseCategory?: (category: GameCategory | 'All') => void;
}

const COLLECTION_DEFINITIONS: Array<{
  category: GameCategory;
  title: string;
  tagline: string;
}> = [
  {
    category: 'Simulation',
    title: 'Simulation',
    tagline: 'Build. Customize. Master.',
  },
  {
    category: 'Survival Adventure',
    title: 'Adventure',
    tagline: 'Explore. Survive. Thrive.',
  },
  {
    category: 'Upcoming Release',
    title: 'Upcoming',
    tagline: 'In Development. Next Up.',
  },
  {
    category: 'Exclusive Vault',
    title: 'Exclusive Vault',
    tagline: 'Collector. Direct. Verified.',
  },
];

export function StorefrontHome({
  games,
  onSelectGame,
  onNavigate,
  onBrowseCategory,
}: StorefrontHomeProps) {
  const {reviews} = useReviewsStore();

  const awardedGame = games.find((g) => g.editorialBadge && g.editorialBadge !== 'none');

  // Top Charts ordered by real average rating + featured priority (no fake scores)
  const topCharts = [...games]
    .sort((a, b) => {
      const aSummary = computeRatingSummary(reviews.filter((r) => r.gameId === a.id));
      const bSummary = computeRatingSummary(reviews.filter((r) => r.gameId === b.id));
      if (bSummary.average !== aSummary.average) return bSummary.average - aSummary.average;
      if (bSummary.count !== aSummary.count) return bSummary.count - aSummary.count;
      return Number(b.featured) - Number(a.featured);
    })
    .slice(0, 5);

  const newReleases = [...games]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 4);

  // Only show Featured Collections for categories that actually contain the owner's games
  const activeCollections = COLLECTION_DEFINITIONS.map((col) => {
    const categoryGames = games.filter((g) => g.category === col.category);
    if (categoryGames.length === 0) return null;
    const leadGame = categoryGames.find((g) => g.heroImage || g.coverImage) || categoryGames[0];
    return {
      ...col,
      count: categoryGames.length,
      coverSrc: leadGame.heroImage || leadGame.coverImage || '',
    };
  }).filter((item): item is NonNullable<typeof item> => item !== null);

  const openCategoryCollection = (category: GameCategory) => {
    if (onBrowseCategory) {
      onBrowseCategory(category);
      return;
    }
    onNavigate('discover');
  };

  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.35, ease: [0.22, 1, 0.36, 1]}}
      className="space-y-10 sm:space-y-12"
    >
      {/* 1. Large Featured Game Banner */}
      {games.length > 0 ? (
        <FeaturedCarousel
          games={games}
          onSelectGame={onSelectGame}
          onWatchTrailers={() => onNavigate('trailers')}
        />
      ) : (
        <section
          aria-label="Storefront overview"
          className="obsidian-surface rounded-3xl border border-amber-400/25 p-7 sm:p-12 lg:p-16"
        >
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
              <Crown className="w-3.5 h-3.5" />
              <span>Adventure Forge Games Marketplace</span>
            </p>
            <h1 className="mt-3 font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white [text-wrap:balance] leading-[1.06]">
              Your official game releases will appear here.
            </h1>
            <p className="mt-4 text-sm sm:text-base text-zinc-400 leading-relaxed">
              No games are currently published in the store. Sign in to Owner Studio to upload and publish your games, or sign in with your customer account to access your Library.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('account')}
                className="gold-pill-button min-h-[44px] inline-flex items-center justify-center rounded-full px-6 py-2.5 text-sm font-bold text-[#07080A] transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                Customer Sign In
              </button>
              <PWAInstallButton />
            </div>
          </div>
        </section>
      )}

      {/* Optional Awarded Highlight Strip when an Editor Award badge is active */}
      {awardedGame && (
        <div className="obsidian-surface rounded-2xl border border-amber-400/40 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl border border-amber-400/45 bg-amber-400/15 flex items-center justify-center shrink-0 text-amber-300">
              <Crown className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-amber-300 uppercase tracking-wider">
                {awardedGame.editorialBadge === 'game_of_the_year'
                  ? 'Game of the Year Award'
                  : awardedGame.editorialBadge === 'game_of_the_month'
                    ? 'Game of the Month Pick'
                    : 'Game of the Week Selection'}
              </p>
              <h2 className="font-display text-lg sm:text-xl font-bold text-white truncate">
                {awardedGame.title}
              </h2>
              <p className="text-xs text-zinc-400 truncate">{awardedGame.tagline}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectGame(awardedGame.id)}
            className="gold-pill-button min-h-[42px] px-5 rounded-full text-xs font-extrabold text-[#07080A] transition-all cursor-pointer shrink-0 whitespace-nowrap"
          >
            View Awarded Game
          </button>
        </div>
      )}

      {/* 2. Top Charts Section */}
      {topCharts.length > 0 && (
        <section aria-labelledby="top-charts-heading" className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Trophy className="w-5 h-5 text-amber-300 shrink-0" />
              <h2
                id="top-charts-heading"
                className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white"
              >
                Top Charts
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('discover')}
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-zinc-300 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>See All</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {topCharts.map((game, idx) => (
              <GameCard
                key={game.id}
                game={game}
                variant="chart"
                rank={idx + 1}
                onSelect={onSelectGame}
              />
            ))}
          </div>
        </section>
      )}

      {/* 3. New Releases Section */}
      {newReleases.length > 0 && (
        <section aria-labelledby="new-releases-heading" className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Star className="w-5 h-5 fill-amber-300 text-amber-300 shrink-0" />
              <h2
                id="new-releases-heading"
                className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white"
              >
                New Releases
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('discover')}
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-zinc-300 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>See All</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
            {newReleases.map((game) => (
              <GameCard
                key={game.id}
                game={game}
                variant="wide"
                onSelect={onSelectGame}
              />
            ))}
          </div>
        </section>
      )}

      {/* 4. Featured Collections / Categories (only categories with real published games) */}
      {activeCollections.length > 0 && (
        <section aria-labelledby="featured-collections-heading" className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Gem className="w-5 h-5 text-sky-400 shrink-0" />
              <h2
                id="featured-collections-heading"
                className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white"
              >
                Featured Collections
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('discover')}
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-zinc-300 hover:text-amber-300 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>See All</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {activeCollections.map((col) => (
              <button
                key={col.category}
                type="button"
                onClick={() => openCategoryCollection(col.category)}
                className="group obsidian-card-depth relative rounded-2xl border border-white/[0.09] overflow-hidden text-left cursor-pointer"
              >
                <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#121620]">
                  <ResilientImage
                    src={col.coverSrc}
                    alt={`${col.title} collection artwork`}
                    fallbackTitle={col.title}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.05]"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#06070A] via-[#06070A]/45 to-black/15" />

                  <div className="absolute inset-x-0 bottom-0 p-4 flex items-end justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-display text-lg font-bold text-white truncate group-hover:text-amber-200 transition-colors">
                        {col.title}
                      </h3>
                      <p className="text-[11px] text-zinc-300 truncate">
                        {col.tagline} · {col.count}
                      </p>
                    </div>
                    <span className="w-8 h-8 rounded-full border border-white/25 bg-black/55 backdrop-blur-md flex items-center justify-center text-white group-hover:border-amber-300 group-hover:text-amber-300 transition-colors shrink-0">
                      <ChevronRight className="w-4 h-4" />
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 5. Complete Storefront Catalog Grid */}
      {games.length > 0 && (
        <section aria-labelledby="catalog-heading" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-amber-300">Direct Downloads</p>
              <h2
                id="catalog-heading"
                className="mt-0.5 font-display text-xl sm:text-2xl font-bold tracking-tight text-white"
              >
                All Available Games
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('discover')}
              className="min-h-[40px] inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-zinc-300 hover:text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
            >
              <span>Browse Full Store</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
            {games.map((game) => (
              <GameCard key={game.id} game={game} onSelect={onSelectGame} />
            ))}
          </div>
        </section>
      )}

      {/* 6. Exclusive Vault & Cross-Device Direct Delivery Split (only shown alongside published games) */}
      {games.length > 0 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <div className="lg:col-span-8 obsidian-surface rounded-3xl border border-white/[0.09] p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                <Lock className="w-3.5 h-3.5" />
                <span>Direct Delivery &amp; Tested Platform Guides</span>
              </div>
              <h2 className="mt-2.5 font-display text-2xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
                Secure Payhip checkout with instant cross-device Library access.
              </h2>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed max-w-2xl">
                Every Adventure Forge title includes authorized owner-storage downloads across iPhone, iPad, Android, Windows, Mac, and Xbox—unlocked automatically after customer account sign-in and Payhip checkout verification.
              </p>
            </div>

            <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-5 border-t border-white/[0.07]">
              <div className="flex items-start gap-3">
                <Smartphone className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-white">Tested Device Install Guides</p>
                  <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
                    Platform-specific installation steps displayed strictly for verified hardware targets.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Compass className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-white">Verified Cloud Entitlements</p>
                  <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
                    Re-download owned ZIP and PWA archives anytime from your verified customer Library.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('vault')}
                className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 px-5 py-2 text-xs sm:text-sm font-semibold text-amber-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Exclusive Vault
              </button>
              <PWAInstallButton />
            </div>
          </div>

          <div className="lg:col-span-4 obsidian-surface rounded-3xl border border-amber-400/20 p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <p className="text-xs font-semibold text-amber-300">Collector Access</p>
              <h3 className="mt-2 font-display text-2xl font-bold text-white">
                Exclusive Vault
              </h3>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">
                Limited collector editions, early release previews, and vault-marked downloads.
              </p>
            </div>

            <div className="mt-6 pt-5 border-t border-white/[0.07] flex items-center justify-between text-xs text-zinc-400">
              <span>Vault &amp; Upcoming Titles</span>
              <span className="font-mono font-bold text-amber-200 tabular-nums">
                {games.filter((g) => g.vaultExclusive || g.status === 'upcoming').length} listed
              </span>
            </div>
          </div>
        </section>
      )}
    </motion.div>
  );
}
