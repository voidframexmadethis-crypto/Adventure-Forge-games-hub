import {Download, ExternalLink, MonitorSmartphone, ShoppingBag, Star} from 'lucide-react';
import {
  DELIVERY_TYPE_LABELS,
  resolveDeliveryType,
  type PublicGameListing,
} from '../../shared/types.ts';
import {computeRatingSummary, useReviewsStore} from '../lib/reviews.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface GameCardProps {
  game: PublicGameListing;
  onSelect: (gameId: string) => void;
  variant?: 'default' | 'tile';
}

export function toSafeCheckoutHref(rawUrl: string): string | null {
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

const DELIVERY_ICON = {
  pwa: MonitorSmartphone,
  browser: ExternalLink,
  download: Download,
} as const;

export function GameCard({game, onSelect, variant = 'default'}: GameCardProps) {
  const {reviews} = useReviewsStore();
  const ratingSummary = computeRatingSummary(reviews.filter((r) => r.gameId === game.id));
  const hasPrice = Boolean(game.pricePlaceholder?.trim());
  const safeCheckoutUrl = toSafeCheckoutHref(game.payhipCheckoutUrl);
  const deliveryType = resolveDeliveryType(game);
  const DeliveryIcon = DELIVERY_ICON[deliveryType];

  if (variant === 'tile') {
    return (
      <button
        type="button"
        onClick={() => onSelect(game.id)}
        className="group flex w-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0e0f13] text-left transition-colors hover:border-[#ff5f28]/55 cursor-pointer"
      >
        <div className="relative aspect-square w-full overflow-hidden bg-[#15161b]">
          <ResilientImage
            src={game.coverImage || game.heroImage}
            alt={`${game.title} cover artwork`}
            fallbackTitle={game.title}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
          {game.featured && (
            <span className="absolute left-2.5 top-2.5 rounded-full bg-[#ff5f28] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#0a0a0c]">
              Featured
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-1 p-3">
          <h3 className="line-clamp-1 text-sm font-bold text-white transition-colors group-hover:text-[#ffa47c]">
            {game.title}
          </h3>
          <p className="line-clamp-1 text-[11px] text-zinc-500">
            {game.category} · {DELIVERY_TYPE_LABELS[deliveryType]}
          </p>
          <div className="mt-1 flex items-center justify-between gap-2">
            {hasPrice && (
              <span className="font-mono text-sm font-bold tabular-nums text-white">
                {game.pricePlaceholder}
              </span>
            )}
            {ratingSummary.count > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#ffa47c]">
                <Star className="h-3 w-3 fill-[#ff8a5c] text-[#ff8a5c]" />
                {ratingSummary.average.toFixed(1)}
              </span>
            )}
          </div>
        </div>
      </button>
    );
  }

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0e0f13] transition-colors hover:border-[#ff5f28]/45">
      <button
        type="button"
        onClick={() => onSelect(game.id)}
        className="flex flex-1 cursor-pointer flex-col text-left focus-visible:outline-none"
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#15161b]">
          <ResilientImage
            src={game.coverImage || game.heroImage}
            alt={`${game.title} cover artwork`}
            fallbackTitle={game.title}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b0c10]/85 via-transparent to-transparent" />
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 p-3.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-md">
              <DeliveryIcon className="h-3 w-3 shrink-0 text-[#ffa47c]" />
              {DELIVERY_TYPE_LABELS[deliveryType]}
            </span>
            {game.status === 'upcoming' && (
              <span className="rounded-full bg-[#ff5f28] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#0a0a0c]">
                Soon
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-1 flex-col p-4">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-zinc-500">
            {game.category}
          </p>
          <h3 className="mt-1 line-clamp-1 text-base font-bold text-white transition-colors group-hover:text-[#ffa47c]">
            {game.title}
          </h3>
          {game.tagline && (
            <p className="mt-1 line-clamp-2 flex-1 text-xs leading-relaxed text-zinc-400">
              {game.tagline}
            </p>
          )}

          <div className="mt-3 flex items-center justify-between gap-2">
            {hasPrice && (
              <span className="font-mono text-base font-bold tabular-nums text-white">
                {game.pricePlaceholder}
              </span>
            )}
            {ratingSummary.count > 0 && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#ffa47c]">
                <Star className="h-3.5 w-3.5 fill-[#ff8a5c] text-[#ff8a5c]" />
                {ratingSummary.average.toFixed(1)}
                <span className="font-normal text-zinc-500">({ratingSummary.count})</span>
              </span>
            )}
          </div>
        </div>
      </button>

      <div className="flex items-center gap-2 border-t border-white/[0.07] p-3">
        <button
          type="button"
          onClick={() => onSelect(game.id)}
          className="min-h-[38px] flex-1 cursor-pointer rounded-full border border-white/12 px-3 text-xs font-semibold text-zinc-200 transition-colors hover:border-[#ff5f28]/60 hover:text-white"
        >
          Details
        </button>
        {safeCheckoutUrl ? (
          <a
            href={safeCheckoutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="af-primary inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold"
          >
            <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
            <span>Buy</span>
            <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
          </a>
        ) : (
          <button
            type="button"
            onClick={() => onSelect(game.id)}
            className="af-primary inline-flex min-h-[38px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold"
          >
            <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
            <span>Get app</span>
          </button>
        )}
      </div>
    </article>
  );
}
