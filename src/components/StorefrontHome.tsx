import {ArrowRight, Compass, Lock, Smartphone} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {FeaturedCarousel} from './FeaturedCarousel.tsx';
import {GameCard} from './GameCard.tsx';
import {PWAInstallButton} from '../hooks/usePWAInstall.tsx';

interface StorefrontHomeProps {
  games: PublicGameListing[];
  onSelectGame: (gameId: string) => void;
  onNavigate: (
    route: 'discover' | 'trailers' | 'vault' | 'about' | 'account',
  ) => void;
}

export function StorefrontHome({
  games,
  onSelectGame,
  onNavigate,
}: StorefrontHomeProps) {
  const awardedGame = games.find((g) => g.editorialBadge && g.editorialBadge !== 'none');

  return (
    <div className="space-y-12 sm:space-y-16">
      {awardedGame && (
        <div className="rounded-2xl border border-amber-400/40 bg-gradient-to-r from-amber-500/15 via-[#0E1116] to-amber-500/10 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl border border-amber-400/40 bg-amber-400/20 flex items-center justify-center shrink-0 text-amber-300 font-bold text-lg">
              {awardedGame.editorialBadge === 'game_of_the_year' ? '👑' : awardedGame.editorialBadge === 'game_of_the_month' ? '◆' : '★'}
            </div>
            <div>
              <p className="text-xs font-bold text-amber-300 uppercase tracking-wider">
                {awardedGame.editorialBadge === 'game_of_the_year'
                  ? 'Game of the Year Award'
                  : awardedGame.editorialBadge === 'game_of_the_month'
                    ? 'Game of the Month Pick'
                    : 'Game of the Week Selection'}
              </p>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white mt-0.5">
                {awardedGame.title}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5 line-clamp-1">{awardedGame.tagline}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectGame(awardedGame.id)}
            className="min-h-[44px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-xs font-bold text-[#07080A] transition-colors cursor-pointer shrink-0"
          >
            View Awarded Game
          </button>
        </div>
      )}

      {/* 1. Hero Featured Carousel or Clean Blank Storefront Hero */}
      {games.length > 0 ? (
        <FeaturedCarousel
          games={games}
          onSelectGame={onSelectGame}
          onWatchTrailers={() => onNavigate('trailers')}
        />
      ) : (
        <section
          aria-label="Storefront overview"
          className="rounded-3xl border border-white/[0.08] bg-gradient-to-br from-[#0E1116] via-[#0B0E14] to-[#07080A] p-7 sm:p-12 lg:p-16"
        >
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-amber-300">Adventure Forge Games Hub</p>
            <h1 className="mt-3 font-display text-3xl sm:text-5xl font-bold tracking-tight text-white [text-wrap:balance] leading-[1.08]">
              Independent games built for direct download and play.
            </h1>
            <p className="mt-4 text-sm sm:text-base text-zinc-400 leading-relaxed">
              No releases are published in the storefront catalog right now. Explore trailers, upcoming vault editions, and customer library access across iPhone, iPad, Android, Windows, Mac, and Xbox.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('discover')}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-6 py-2.5 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Compass className="w-4 h-4 shrink-0" />
                <span>Discover Games</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('account')}
                className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-white/15 bg-white/[0.03] hover:border-sky-400/50 hover:text-sky-300 px-5 py-2.5 text-sm font-medium text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Customer Sign In
              </button>
            </div>
          </div>
        </section>
      )}

      {/* 2. Catalog Showcase Grid */}
      <section aria-labelledby="catalog-heading">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <div>
            <p className="text-xs font-medium text-amber-300">Adventure Forge Storefront</p>
            <h2
              id="catalog-heading"
              className="mt-1 font-display text-2xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]"
            >
              Game Catalog
            </h2>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('discover')}
            className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
          >
            <span>Open Discover</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {games.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-10 text-center">
            <p className="font-display text-lg font-semibold text-white">
              Catalog is currently empty
            </p>
            <p className="mt-2 text-sm text-zinc-400 max-w-md mx-auto">
              New game releases will appear here once published to the Adventure Forge catalog.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {games.map((game) => (
              <GameCard key={game.id} game={game} onSelect={onSelectGame} />
            ))}
          </div>
        )}
      </section>

      {/* 3. Exclusive Vault & PWA Delivery Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 rounded-3xl border border-white/[0.08] bg-[#0E1116] p-6 sm:p-10 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
              <Lock className="w-3.5 h-3.5" />
              <span>Exclusive Vault & Direct Distribution</span>
            </div>
            <h2 className="mt-3 font-display text-2xl sm:text-3xl font-bold tracking-tight text-white [text-wrap:balance]">
              Purchase cleanly via Payhip and download from owner-managed storage.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-zinc-400 leading-relaxed max-w-2xl">
              Adventure Forge operates as a strict download-and-install storefront for iPhone, iPad, Android, Windows, Mac, and Xbox. Payhip processes checkout and webhook verification while all game ZIP and PWA packages remain securely in owner-managed external storage.
            </p>
          </div>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-6 border-t border-white/[0.07]">
            <div className="flex items-start gap-3">
              <Smartphone className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-white">Tested Device Install Guides</p>
                <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
                  Per-platform installation and Add to Home Screen instructions appear only for devices tested by the owner.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Compass className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-white">Authorized Storage Downloads</p>
                <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
                  Verified customer accounts retain cross-device access to authorized downloads from external storage.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('vault')}
              className="min-h-[44px] inline-flex items-center justify-center rounded-xl border border-amber-400/35 bg-amber-400/10 hover:bg-amber-400/20 px-5 py-2 text-sm font-semibold text-amber-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Exclusive Vault
            </button>
            <PWAInstallButton />
          </div>
        </div>

        <div className="lg:col-span-5 rounded-3xl border border-white/[0.08] bg-[#0E1116] p-6 sm:p-10 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-amber-300">Collector Access</p>
            <h3 className="mt-2 font-display text-2xl font-bold text-white">
              Exclusive Vault
            </h3>
            <p className="mt-3 text-sm text-zinc-400 leading-relaxed">
              Dedicated space for collector-marked editions and upcoming Adventure Forge releases.
            </p>
          </div>

          <div className="mt-8 pt-6 border-t border-white/[0.07] flex items-center justify-between text-xs text-zinc-400">
            <span>Vault Releases</span>
            <span className="font-mono text-zinc-200 tabular-nums">
              {games.filter((g) => g.vaultExclusive || g.status === 'upcoming').length} listed
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
