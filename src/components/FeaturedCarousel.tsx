import {useEffect, useState} from 'react';
import {ChevronLeft, ChevronRight, ExternalLink, Play, ShoppingBag} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface FeaturedCarouselProps {
  games: PublicGameListing[];
  onSelectGame: (gameId: string) => void;
  onWatchTrailers: () => void;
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

export function FeaturedCarousel({
  games,
  onSelectGame,
  onWatchTrailers,
}: FeaturedCarouselProps) {
  const featured = games.filter((g) => g.featured);
  const slides = featured.length > 0 ? featured : games;
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (slides.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % slides.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  if (slides.length === 0) return null;

  const active = slides[index % slides.length];
  const safeCheckoutUrl = toSafeCheckoutHref(active.payhipCheckoutUrl);

  const prev = () => setIndex((i) => (i - 1 + slides.length) % slides.length);
  const next = () => setIndex((i) => (i + 1) % slides.length);

  return (
    <section aria-label="Featured games showcase" className="relative">
      <div className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0E1116]">
        <div className="relative aspect-[4/5] sm:aspect-[16/9] lg:aspect-[21/9] w-full">
          <ResilientImage
            src={active.heroImage}
            alt={`${active.title} featured key art`}
            fallbackTitle={active.title}
            priority
            className="w-full h-full object-cover transition-opacity duration-500"
          />

          {/* Measured multi-stop contrast scrim */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#07080A] via-[#07080A]/60 to-black/20" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#07080A]/90 via-[#07080A]/35 to-transparent" />

          {/* Editorial Content Overlay */}
          <div className="absolute inset-0 flex flex-col justify-end p-6 sm:p-10 lg:p-14 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-300">
              <span className="text-amber-300">Featured Release</span>
              <span aria-hidden="true">·</span>
              <span>{active.category}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-zinc-400">
                {active.pricePlaceholder || 'Price not set'}
              </span>
            </div>

            <h1 className="mt-3 font-display text-3xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-white [text-wrap:balance] leading-[1.06]">
              {active.title}
            </h1>

            <p className="mt-3 text-sm sm:text-base text-zinc-300 leading-relaxed max-w-xl">
              {active.tagline}
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {safeCheckoutUrl ? (
                <a
                  href={safeCheckoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 hover:brightness-105 px-6 py-2.5 text-sm font-bold text-[#07080A] transition-all whitespace-nowrap shrink-0"
                >
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  <span>
                    {active.pricePlaceholder
                      ? `Buy Now · ${active.pricePlaceholder}`
                      : 'Buy Now'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelectGame(active.id)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-amber-400/50 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 hover:brightness-105 px-6 py-2.5 text-sm font-bold text-[#07080A] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  <span>
                    {active.pricePlaceholder
                      ? `Buy Now · ${active.pricePlaceholder}`
                      : 'Buy Now'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onSelectGame(active.id)}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/50 backdrop-blur-md hover:border-white/35 px-5 py-2.5 text-sm font-medium text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Game Details</span>
              </button>

              <button
                type="button"
                onClick={onWatchTrailers}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-black/50 backdrop-blur-md hover:border-sky-400/50 hover:text-sky-300 px-5 py-2.5 text-sm font-medium text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Game Trailers</span>
              </button>
            </div>
          </div>

          {/* Carousel Controls */}
          {slides.length > 1 && (
            <div className="absolute bottom-6 right-6 hidden sm:flex items-center gap-2">
              <button
                type="button"
                onClick={prev}
                aria-label="Previous featured game"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-white/15 bg-black/50 backdrop-blur-md text-zinc-200 hover:text-white hover:border-white/30 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={next}
                aria-label="Next featured game"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-white/15 bg-black/50 backdrop-blur-md text-zinc-200 hover:text-white hover:border-white/30 transition-colors cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          )}
        </div>

        {/* Slide Switcher Bar */}
        {slides.length > 1 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] border-t border-white/[0.08] bg-[#0B0D12]">
            {slides.map((slide, idx) => {
              const isSelected = idx === index % slides.length;
              return (
                <button
                  key={slide.id}
                  type="button"
                  onClick={() => setIndex(idx)}
                  className={`min-h-[52px] px-5 py-3 text-left transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                    isSelected ? 'bg-white/[0.04]' : 'hover:bg-white/[0.02]'
                  }`}
                >
                  <div className="min-w-0">
                    <p
                      className={`text-sm font-semibold truncate ${
                        isSelected ? 'text-white' : 'text-zinc-400'
                      }`}
                    >
                      {slide.title}
                    </p>
                    <p className="text-xs text-zinc-500 truncate">{slide.category}</p>
                  </div>
                  <span
                    className={`h-1.5 w-6 rounded-full shrink-0 transition-colors ${
                      isSelected ? 'bg-emerald-400' : 'bg-white/10'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
