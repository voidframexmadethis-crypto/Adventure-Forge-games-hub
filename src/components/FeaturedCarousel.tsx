import {useEffect, useState} from 'react';
import {AnimatePresence, motion} from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Crown,
  ExternalLink,
  Play,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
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

  const activeIndex = index % slides.length;
  const active = slides[activeIndex];
  const safeCheckoutUrl = toSafeCheckoutHref(active.payhipCheckoutUrl);

  const prev = () => setIndex((i) => (i - 1 + slides.length) % slides.length);
  const next = () => setIndex((i) => (i + 1) % slides.length);

  return (
    <section aria-label="Featured games showcase" className="relative">
      <div className="relative overflow-hidden rounded-3xl border border-amber-400/35 bg-[#0C0E14] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.95),0_0_40px_-24px_rgba(245,196,81,0.35)]">
        <div className="relative aspect-[4/4.3] sm:aspect-[16/9] lg:aspect-[21/9] w-full">
          <AnimatePresence mode="wait">
            <motion.div
              key={active.id}
              initial={{opacity: 0, scale: 1.015}}
              animate={{opacity: 1, scale: 1}}
              exit={{opacity: 0}}
              transition={{duration: 0.45, ease: [0.22, 1, 0.36, 1]}}
              className="absolute inset-0"
            >
              <ResilientImage
                src={active.heroImage || active.coverImage}
                alt={`${active.title} featured key art`}
                fallbackTitle={active.title}
                priority
                className="w-full h-full object-cover"
              />
            </motion.div>
          </AnimatePresence>

          {/* Layered App Store cinematic scrims */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#06070A] via-[#06070A]/55 to-black/15" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#06070A]/92 via-[#06070A]/45 to-transparent" />

          {/* Left/Right hover navigation arrows on larger screens */}
          {slides.length > 1 && (
            <>
              <button
                type="button"
                onClick={prev}
                aria-label="Previous featured game"
                className="hidden md:flex absolute left-4 top-1/2 -translate-y-1/2 z-20 min-h-[42px] min-w-[42px] items-center justify-center rounded-full border border-white/15 bg-black/55 backdrop-blur-md text-zinc-200 hover:text-amber-200 hover:border-amber-400/50 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={next}
                aria-label="Next featured game"
                className="hidden md:flex absolute right-4 top-1/2 -translate-y-1/2 z-20 min-h-[42px] min-w-[42px] items-center justify-center rounded-full border border-white/15 bg-black/55 backdrop-blur-md text-zinc-200 hover:text-amber-200 hover:border-amber-400/50 transition-colors cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          {/* Editorial Overlay Content */}
          <div className="relative z-10 h-full flex flex-col justify-end p-5 sm:p-9 lg:p-12 lg:pl-14 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-300">
              {active.editorialBadge && active.editorialBadge !== 'none' ? (
                <span className="inline-flex items-center gap-1.5 text-amber-300 font-semibold">
                  <Crown className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {active.editorialBadge === 'game_of_the_year'
                      ? 'Game of the Year'
                      : active.editorialBadge === 'game_of_the_month'
                        ? 'Game of the Month'
                        : 'Game of the Week'}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-amber-300 font-semibold">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Featured Game</span>
                </span>
              )}
              <span aria-hidden="true">·</span>
              <span>{active.category}</span>
              {active.pricePlaceholder ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-amber-200 tabular-nums font-semibold">
                    {active.pricePlaceholder}
                  </span>
                </>
              ) : null}
            </div>

            <h1 className="mt-2 font-display text-3xl sm:text-5xl lg:text-[54px] font-extrabold tracking-tight text-white [text-wrap:balance] leading-[1.04] drop-shadow-[0_6px_18px_rgba(0,0,0,0.85)]">
              {active.title}
            </h1>

            <p className="mt-2.5 text-xs sm:text-base text-zinc-200/90 leading-relaxed max-w-xl line-clamp-2">
              {active.tagline}
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2.5 sm:gap-3">
              {safeCheckoutUrl ? (
                <a
                  href={safeCheckoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gold-pill-button min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full px-5 sm:px-6 py-2 text-xs sm:text-sm font-extrabold text-[#07080A] transition-all whitespace-nowrap shrink-0"
                >
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  <span>
                    {active.pricePlaceholder ? `Get It Now · ${active.pricePlaceholder}` : 'Get It Now'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelectGame(active.id)}
                  className="gold-pill-button min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full px-5 sm:px-6 py-2 text-xs sm:text-sm font-extrabold text-[#07080A] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  <span>
                    {active.pricePlaceholder ? `Get It Now · ${active.pricePlaceholder}` : 'Get It Now'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onSelectGame(active.id)}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full border border-white/20 bg-black/55 backdrop-blur-md hover:border-amber-300/60 hover:text-amber-200 px-5 py-2 text-xs sm:text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>View Details</span>
              </button>

              <button
                type="button"
                onClick={onWatchTrailers}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-black/45 backdrop-blur-md hover:border-amber-400/50 hover:text-amber-200 px-4 py-2 text-xs sm:text-sm font-medium text-zinc-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>Trailers</span>
              </button>
            </div>
          </div>

          {/* Slide Dots matching App Store Hero Banner */}
          {slides.length > 1 && (
            <div
              className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1 rounded-full bg-black/45 backdrop-blur-md border border-white/10"
              role="tablist"
              aria-label="Featured slides"
            >
              {slides.map((slide, idx) => {
                const isSelected = idx === activeIndex;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    aria-label={`Show ${slide.title}`}
                    onClick={() => setIndex(idx)}
                    className={`h-2 rounded-full transition-all cursor-pointer ${
                      isSelected
                        ? 'w-5 bg-amber-300 shadow-[0_0_8px_rgba(245,196,81,0.85)]'
                        : 'w-2 bg-white/35 hover:bg-white/60'
                    }`}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
