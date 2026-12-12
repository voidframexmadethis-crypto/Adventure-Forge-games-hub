import {ArrowUpRight, Crown, ExternalLink, ShoppingBag, Star} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {computeRatingSummary, useReviewsStore} from '../lib/reviews.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface GameCardProps {
  game: PublicGameListing;
  onSelect: (gameId: string) => void;
  variant?: 'default' | 'chart' | 'wide';
  rank?: number;
}

function toSafeCheckoutHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function GameCard({
  game,
  onSelect,
  variant = 'default',
  rank,
}: GameCardProps) {
  const {reviews} = useReviewsStore();
  const ratingSummary = computeRatingSummary(reviews.filter((r) => r.gameId === game.id));
  const hasPrice = Boolean(game.pricePlaceholder?.trim());
  const safeCheckoutUrl = toSafeCheckoutHref(game.payhipCheckoutUrl);

  if (variant === 'chart') {
    return (
      <article className="group obsidian-card-depth flex flex-col rounded-2xl border border-white/[0.09] overflow-hidden">
        <button
          type="button"
          onClick={() => onSelect(game.id)}
          className="text-left flex flex-col flex-1 cursor-pointer focus-visible:outline-none"
        >
          <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#141822]">
            <ResilientImage
              src={game.coverImage}
              alt={`${game.title} cover artwork`}
              fallbackTitle={game.title}
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D13] via-transparent to-transparent" />
            {typeof rank === 'number' && (
              <span
                aria-label={`Chart rank ${rank}`}
                className="absolute bottom-2.5 left-3 z-10 w-8 h-8 rounded-full gold-pill-button text-[#07080A] font-display text-sm font-extrabold flex items-center justify-center tabular-nums"
              >
                {rank}
              </span>
            )}
          </div>

          <div className="p-3.5 pt-2.5 flex flex-col flex-1 justify-between gap-2">
            <div>
              <h3 className="font-display text-sm sm:text-base font-bold text-white leading-snug line-clamp-1 group-hover:text-amber-200 transition-colors">
                {game.title}
              </h3>
              <p className="text-[11px] text-zinc-400 truncate mt-0.5">{game.category}</p>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 text-xs">
              {ratingSummary.count > 0 ? (
                <span className="inline-flex items-center gap-1 text-amber-300 font-semibold tabular-nums">
                  <Star className="w-3.5 h-3.5 fill-amber-300 text-amber-300 shrink-0" />
                  <span>{ratingSummary.average.toFixed(1)}</span>
                  <span className="text-zinc-500 font-normal">({ratingSummary.count})</span>
                </span>
              ) : (
                <span className="text-[11px] text-zinc-500">
                  {game.status === 'upcoming' ? 'Upcoming' : 'No reviews yet'}
                </span>
              )}

              <span className="font-mono font-bold text-white tabular-nums">
                {hasPrice ? game.pricePlaceholder : 'Details'}
              </span>
            </div>
          </div>
        </button>
      </article>
    );
  }

  if (variant === 'wide') {
    return (
      <article className="group obsidian-card-depth relative rounded-2xl border border-white/[0.09] overflow-hidden">
        <button
          type="button"
          onClick={() => onSelect(game.id)}
          className="w-full text-left block cursor-pointer focus-visible:outline-none"
        >
          <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#141822]">
            <ResilientImage
              src={game.heroImage || game.coverImage}
              alt={`${game.title} artwork`}
              fallbackTitle={game.title}
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#07080C] via-[#07080C]/40 to-transparent" />

            <div className="absolute inset-x-0 bottom-0 p-4 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base sm:text-lg font-bold text-white truncate group-hover:text-amber-200 transition-colors">
                  {game.title}
                </h3>
                <ArrowUpRight className="w-4 h-4 text-amber-300/70 group-hover:text-amber-300 shrink-0 transition-colors" />
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-zinc-300 truncate">
                  {ratingSummary.count > 0 ? (
                    <>
                      <Star className="w-3.5 h-3.5 fill-amber-300 text-amber-300 shrink-0" />
                      <span className="font-semibold text-amber-200 tabular-nums">
                        {ratingSummary.average.toFixed(1)}
                      </span>
                      <span className="text-zinc-400">({ratingSummary.count})</span>
                      <span aria-hidden="true">·</span>
                    </>
                  ) : null}
                  <span className="text-zinc-300 truncate">{game.category}</span>
                </span>

                <span className="font-mono font-bold text-white tabular-nums shrink-0">
                  {hasPrice ? game.pricePlaceholder : 'View'}
                </span>
              </div>
            </div>
          </div>
        </button>
      </article>
    );
  }

  // Default full catalog card (zero static pill clutter, clear price/rating/CTA)
  return (
    <article className="group obsidian-card-depth flex flex-col rounded-2xl border border-white/[0.09] overflow-hidden">
      <button
        type="button"
        onClick={() => onSelect(game.id)}
        className="text-left flex flex-col flex-1 cursor-pointer focus-visible:outline-none"
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#151921]">
          <ResilientImage
            src={game.coverImage}
            alt={`${game.title} cover artwork`}
            fallbackTitle={game.title}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D13]/90 via-transparent to-transparent" />
        </div>

        <div className="flex flex-col flex-1 p-5 pb-4">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <div className="flex items-center gap-2 min-w-0 truncate">
              <span className="truncate">{game.category}</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  game.status === 'upcoming'
                    ? 'text-amber-300'
                    : game.vaultExclusive
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }
              >
                {game.status === 'upcoming' ? 'Upcoming' : 'Available'}
              </span>
            </div>

            {game.editorialBadge && game.editorialBadge !== 'none' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300 shrink-0">
                <Crown className="w-3 h-3 shrink-0" />
                <span>
                  {game.editorialBadge === 'game_of_the_year'
                    ? 'GotY'
                    : game.editorialBadge === 'game_of_the_month'
                      ? 'GotM'
                      : 'GotW'}
                </span>
              </span>
            )}
          </div>

          <div className="mt-2 flex items-start justify-between gap-3">
            <h3 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight leading-snug group-hover:text-amber-200 transition-colors">
              {game.title}
            </h3>
            <ArrowUpRight className="w-4 h-4 text-zinc-500 group-hover:text-amber-300 transition-colors shrink-0 mt-1" />
          </div>

          <p className="mt-1.5 text-sm text-zinc-400 leading-relaxed line-clamp-2 flex-1">
            {game.tagline}
          </p>

          <div className="mt-3 flex items-center justify-between gap-2 text-xs">
            {ratingSummary.count > 0 ? (
              <span className="inline-flex items-center gap-1 text-amber-300 font-semibold tabular-nums">
                <Star className="w-3.5 h-3.5 fill-amber-300 text-amber-300 shrink-0" />
                <span>{ratingSummary.average.toFixed(1)}</span>
                <span className="text-zinc-500 font-normal">
                  ({ratingSummary.count} {ratingSummary.count === 1 ? 'review' : 'reviews'})
                </span>
              </span>
            ) : (
              <span className="text-zinc-500">No reviews yet</span>
            )}
          </div>
        </div>
      </button>

      {/* Buy Now Bar */}
      <div className="px-5 pb-5 pt-3 border-t border-white/[0.07] flex items-center justify-between gap-3">
        <span className="text-xs text-zinc-400 truncate">
          {game.downloadFormatLabel || 'Protected Download'}
        </span>

        {safeCheckoutUrl ? (
          <a
            href={safeCheckoutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="gold-pill-button min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-extrabold text-[#07080A] transition-all whitespace-nowrap shrink-0"
          >
            <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
            <span>Buy Now</span>
            {hasPrice ? (
              <span className="font-mono tabular-nums">· {game.pricePlaceholder}</span>
            ) : null}
            <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
          </a>
        ) : (
          <button
            type="button"
            onClick={() => onSelect(game.id)}
            className="gold-pill-button min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-extrabold text-[#07080A] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
            <span>{hasPrice ? `Buy Now · ${game.pricePlaceholder}` : 'View Release'}</span>
          </button>
        )}
      </div>
    </article>
  );
}
