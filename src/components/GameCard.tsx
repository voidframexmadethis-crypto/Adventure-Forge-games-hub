import {ArrowUpRight, ExternalLink, ShoppingBag} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface GameCardProps {
  game: PublicGameListing;
  onSelect: (gameId: string) => void;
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

export function GameCard({game, onSelect}: GameCardProps) {
  const hasPrice = Boolean(game.pricePlaceholder?.trim());
  const safeCheckoutUrl = toSafeCheckoutHref(game.payhipCheckoutUrl);

  return (
    <article className="group flex flex-col rounded-2xl border border-white/[0.08] bg-[#0E1116] overflow-hidden transition-transform duration-200 hover:-translate-y-0.5 hover:border-white/20">
      <button
        type="button"
        onClick={() => onSelect(game.id)}
        className="text-left flex flex-col flex-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#151921]">
          <ResilientImage
            src={game.coverImage}
            alt={`${game.title} cover artwork`}
            fallbackTitle={game.title}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          {game.editorialBadge && game.editorialBadge !== 'none' && (
            <div className="absolute top-3 left-3 z-10 px-3 py-1 rounded-full border border-amber-400/50 bg-black/75 backdrop-blur-md text-[11px] font-bold text-amber-300 flex items-center gap-1.5 shadow-lg">
              <span>{game.editorialBadge === 'game_of_the_year' ? '👑 GotY' : game.editorialBadge === 'game_of_the_month' ? '◆ GotM' : '★ GotW'}</span>
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0E1116]/75 via-transparent to-transparent" />
        </div>

        <div className="flex flex-col flex-1 p-5 pb-4">
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span>{game.category}</span>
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
              {game.status === 'upcoming' ? 'Upcoming' : 'Catalog'}
            </span>
          </div>

          <div className="mt-2 flex items-start justify-between gap-3">
            <h3 className="font-display text-xl font-semibold text-white tracking-tight leading-snug">
              {game.title}
            </h3>
            <ArrowUpRight className="w-4 h-4 text-zinc-500 group-hover:text-sky-400 transition-colors shrink-0 mt-1" />
          </div>

          <p className="mt-2 text-sm text-zinc-400 leading-relaxed line-clamp-2 flex-1">
            {game.tagline}
          </p>
        </div>
      </button>

      {/* Custom Store-Designed Buy Now Bar */}
      <div className="px-5 pb-5 pt-3 border-t border-white/[0.07] flex items-center justify-between gap-3">
        <span className="text-xs text-zinc-400 truncate">
          {game.downloadFormatLabel || 'Protected Download'}
        </span>

        {safeCheckoutUrl ? (
          <a
            href={safeCheckoutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/50 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 hover:brightness-105 px-3.5 py-1.5 text-xs font-bold text-[#07080A] shadow-sm transition-all whitespace-nowrap shrink-0"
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
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-400/50 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 hover:brightness-105 px-3.5 py-1.5 text-xs font-bold text-[#07080A] shadow-sm transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
            <span>{hasPrice ? `Buy Now · ${game.pricePlaceholder}` : 'Buy Now'}</span>
          </button>
        )}
      </div>
    </article>
  );
}
