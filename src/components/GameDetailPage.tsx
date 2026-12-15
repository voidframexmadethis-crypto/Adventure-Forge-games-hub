import {useEffect, useRef, useState} from 'react';
import {motion} from 'motion/react';
import {
  ArrowLeft,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  MonitorSmartphone,
  Play,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import {
  DELIVERY_TYPE_LABELS,
  resolveDeliveryType,
  type AppDeliveryType,
  type GameRelease,
  type PublicGameListing,
} from '../../shared/types.ts';
import {reportAnalyticsEvent} from '../lib/analytics.ts';
import {resolveMediaUrl} from '../lib/localStudioStore.ts';
import {computeRatingSummary, useReviewsStore} from '../lib/reviews.ts';
import {GameReviewsSection} from './GameReviewsSection.tsx';
import {ResilientImage} from './ResilientImage.tsx';
import {ReleasesList} from './ReleasesList.tsx';
import {toSafeCheckoutHref} from './GameCard.tsx';

interface GameDetailPageProps {
  game: PublicGameListing;
  releases?: GameRelease[];
  onBack: () => void;
  onOpenAccess: () => void;
}

const DELIVERY_DESCRIPTION: Record<AppDeliveryType, string> = {
  pwa: 'This is an installable app. After purchase you get a launch link. Open it in your browser and choose Add to Home Screen or Install app to keep it on your device.',
  browser: 'This app runs in your browser. After purchase you get a launch link that works on phone, tablet and desktop. Nothing to install.',
  download: 'This app ships as a downloadable package. After purchase you get a time-limited download link for your device.',
};

const DELIVERY_TITLE: Record<AppDeliveryType, string> = {
  pwa: 'Installable PWA',
  browser: 'Browser app',
  download: 'Download package',
};

export function GameDetailPage({game, releases = [], onBack, onOpenAccess}: GameDetailPageProps) {
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const trailerTrackedRef = useRef(false);

  const {reviews} = useReviewsStore();
  const ratingSummary = computeRatingSummary(reviews.filter((r) => r.gameId === game.id));

  useEffect(() => {
    trailerTrackedRef.current = false;
  }, [game.id]);

  const gallery = [game.heroImage, ...game.screenshots].filter(Boolean);
  const screenshots = gallery.length > 0 ? gallery : [game.coverImage].filter(Boolean);
  const hasPrice = Boolean(game.pricePlaceholder?.trim());
  const safeCheckoutUrl = toSafeCheckoutHref(game.payhipCheckoutUrl);
  const deliveryType = resolveDeliveryType(game);
  const testedPlatforms = Array.isArray(game.testedInstallPlatforms)
    ? game.testedInstallPlatforms
    : [];

  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1]}}
      className="space-y-9"
    >
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-zinc-400 transition-colors hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back to catalog</span>
      </button>

      <section className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        {/* Artwork */}
        <div className="overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0c0d11]">
          <div className="relative aspect-[16/10] w-full bg-[#14151a]">
            <ResilientImage
              src={game.heroImage || game.coverImage}
              alt={`${game.title} artwork`}
              fallbackTitle={game.title}
              priority
              className="h-full w-full object-cover"
            />
            {game.status === 'upcoming' && (
              <span className="absolute left-4 top-4 rounded-full bg-[#ff5f28] px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-[#0a0a0c]">
                Coming soon
              </span>
            )}
          </div>

          {screenshots.length > 1 && (
            <div className="no-scrollbar flex gap-2 overflow-x-auto p-3">
              {screenshots.map((src, idx) => (
                <button
                  key={`${src}-${idx}`}
                  type="button"
                  onClick={() => setLightboxIdx(idx)}
                  aria-label={`Open screenshot ${idx + 1}`}
                  className="h-16 w-24 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-white/10 transition-colors hover:border-[#ff5f28]/60"
                >
                  <ResilientImage
                    src={src}
                    alt={`${game.title} screenshot ${idx + 1}`}
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Purchase panel */}
        <div className="af-panel flex flex-col rounded-3xl p-5 sm:p-7">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="rounded-full border border-[#ff5f28]/35 bg-[#ff5f28]/10 px-2.5 py-1 text-[#ffa47c]">
              {game.category}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2.5 py-1 text-zinc-300">
              {deliveryType === 'download' ? (
                <Download className="h-3 w-3 text-[#ff8a5c]" />
              ) : (
                <MonitorSmartphone className="h-3 w-3 text-[#ff8a5c]" />
              )}
              {DELIVERY_TYPE_LABELS[deliveryType]}
            </span>
            {game.featured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 text-white">
                <Sparkles className="h-3 w-3 text-[#ff8a5c]" />
                Featured
              </span>
            )}
          </div>

          <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-white [text-wrap:balance] sm:text-4xl">
            {game.title}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-zinc-300 sm:text-base">
            {game.tagline}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
            {ratingSummary.count > 0 ? (
              <span className="inline-flex items-center gap-1 font-semibold text-[#ffa47c]">
                <Star className="h-3.5 w-3.5 fill-[#ff8a5c] text-[#ff8a5c]" />
                {ratingSummary.average.toFixed(1)}
                <span className="font-normal text-zinc-500">
                  ({ratingSummary.count} {ratingSummary.count === 1 ? 'review' : 'reviews'})
                </span>
              </span>
            ) : null}
            {game.versionPlaceholder && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{game.versionPlaceholder}</span>
              </>
            )}
          </div>

          {hasPrice && (
            <div className="mt-6 flex items-end justify-between gap-3 border-t border-white/[0.07] pt-5">
              <div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">Price</p>
                <p className="font-mono text-3xl font-bold tabular-nums text-white">
                  {game.pricePlaceholder}
                </p>
              </div>
              <p className="max-w-[42%] text-right text-[11px] leading-relaxed text-zinc-500">
                One-time payment. No subscription.
              </p>
            </div>
          )}

          <div className="mt-5 space-y-2.5">
            {safeCheckoutUrl ? (
              <a
                href={safeCheckoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  reportAnalyticsEvent({type: 'checkout_click', route: 'game', gameId: game.id})
                }
                className="af-primary inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-bold"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>{hasPrice ? `Buy for ${game.pricePlaceholder}` : 'Buy now'}</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-70" />
              </a>
            ) : null}

            <button
              type="button"
              onClick={onOpenAccess}
              className="af-outline inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold"
            >
              <Receipt className="h-4 w-4 text-[#ff8a5c]" />
              <span>Already bought? Get access</span>
            </button>
          </div>

          <div className="mt-5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              {DELIVERY_TITLE[deliveryType]} delivery
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              {DELIVERY_DESCRIPTION[deliveryType]}
            </p>
            <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-zinc-500">
              <BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#ff8a5c]" />
              Pay on Payhip. Your receipt email includes the transaction ID used on the My
              Purchase page. No Adventure Forge account needed.
            </p>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-white/[0.07] pt-4 text-xs">
            {game.releasePlaceholder && (
              <div>
                <dt className="text-zinc-500">Released</dt>
                <dd className="mt-0.5 font-medium text-zinc-200">
                  {game.releasePlaceholder}
                </dd>
              </div>
            )}
            {game.availabilityPlaceholder && (
              <div>
                <dt className="text-zinc-500">Availability</dt>
                <dd className="mt-0.5 font-medium text-zinc-200">
                  {game.availabilityPlaceholder}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-zinc-500">Package</dt>
              <dd className="mt-0.5 font-medium text-zinc-200">
                {game.downloadFormatLabel || DELIVERY_TYPE_LABELS[deliveryType]}
              </dd>
            </div>
            {testedPlatforms.length > 0 && (
              <div>
                <dt className="text-zinc-500">Tested on</dt>
                <dd className="mt-0.5 font-medium text-zinc-200">
                  {testedPlatforms.join(', ')}
                </dd>
              </div>
            )}
          </dl>
        </div>
      </section>

      {/* Install & device guidance */}
      <section className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        {game.description && (
          <div className="af-panel rounded-3xl p-6 sm:p-7">
            <h2 className="font-display text-xl font-bold text-white">About this app</h2>
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-zinc-300">
              {game.description}
            </p>
          </div>
        )}

        <div className="af-panel rounded-3xl p-6 sm:p-7">
          <h2 className="flex items-center gap-2 font-display text-xl font-bold text-white">
            <MonitorSmartphone className="h-5 w-5 text-[#ff8a5c]" />
            Install on your device
          </h2>
          <ul className="mt-4 space-y-3 text-xs leading-relaxed text-zinc-400">
            <li>
              <span className="font-semibold text-white">iPhone &amp; iPad</span> — open the
              launch link in Safari, tap Share, then Add to Home Screen.
            </li>
            <li>
              <span className="font-semibold text-white">Android</span> — open the launch link
              in Chrome, then choose Install app or Add to Home screen.
            </li>
            <li>
              <span className="font-semibold text-white">Desktop</span> — open the launch link
              and use the install icon in the address bar, or Safari’s Add to Dock.
            </li>
            <li>
              <span className="font-semibold text-white">Xbox</span> — open the store in
              Microsoft Edge on Xbox One, Xbox One S, Xbox Series S, Xbox Series X, or Xbox
              Scorpio, then use Releases &amp; downloads to get the game ZIP.
            </li>
            <li>
              <span className="font-semibold text-white">Wii U</span> — open the store in the
              Wii U Internet Browser and use Releases &amp; downloads, or open the same game
              page on a phone, tablet, or computer if the legacy browser cannot load it.
            </li>
          </ul>

          {game.supportedDevices.length > 0 && (
            <div className="mt-5 border-t border-white/[0.07] pt-4">
              <p className="text-xs font-semibold text-white">Supported devices</p>
              <div className="mt-2 space-y-1.5">
                {game.supportedDevices.map((item, idx) => (
                  <div
                    key={`${item.platform}-${idx}`}
                    className="flex items-start justify-between gap-3 text-xs"
                  >
                    <span className="flex items-center gap-1.5 text-zinc-200">
                      <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#ff8a5c]" />
                      {item.platform}
                    </span>
                    <span className="text-right text-zinc-500">{item.controls}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Trailer */}
      {game.trailerUrl.trim() && (
        <section className="af-panel rounded-3xl p-5 sm:p-7">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 font-display text-xl font-bold text-white">
              <Play className="h-4 w-4 fill-[#ff8a5c] text-[#ff8a5c]" />
              Preview
            </h2>
          </div>
          <div className="aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-black">
            <video
              src={resolveMediaUrl(game.trailerUrl)}
              poster={resolveMediaUrl(game.trailerPoster || game.heroImage)}
              controls
              playsInline
              onPlay={() => {
                if (!trailerTrackedRef.current) {
                  trailerTrackedRef.current = true;
                  reportAnalyticsEvent({type: 'trailer_play', route: 'game', gameId: game.id});
                }
              }}
              className="h-full w-full object-contain"
            />
          </div>
        </section>
      )}

      {/* Screenshots */}
      {screenshots.length > 0 && (
        <section aria-labelledby="screenshots-heading">
          <h2 id="screenshots-heading" className="mb-4 font-display text-xl font-bold text-white">
            Screenshots
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {screenshots.map((src, idx) => (
              <button
                key={`${src}-${idx}`}
                type="button"
                onClick={() => setLightboxIdx(idx)}
                className="group relative aspect-[4/3] cursor-pointer overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0e0f13] transition-colors hover:border-[#ff5f28]/55"
              >
                <ResilientImage
                  src={src}
                  alt={`${game.title} screenshot ${idx + 1}`}
                  fallbackTitle={`Screenshot ${idx + 1}`}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
              </button>
            ))}
          </div>
        </section>
      )}

      {releases.length > 0 && (
        <section aria-labelledby="game-releases-heading">
          <h2
            id="game-releases-heading"
            className="mb-4 font-display text-xl font-bold text-white"
          >
            Releases &amp; downloads
          </h2>
          <ReleasesList releases={releases} showGameTitle={false} />
        </section>
      )}

      <GameReviewsSection gameId={game.id} gameTitle={game.title} />

      {lightboxIdx !== null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/92 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="Screenshot viewer"
          onClick={() => setLightboxIdx(null)}
        >
          <div className="relative w-full max-w-5xl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxIdx(null)}
              aria-label="Close screenshot viewer"
              className="absolute -top-12 right-0 flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl text-zinc-300 hover:text-white"
            >
              <X className="h-6 w-6" />
            </button>
            <div className="aspect-video overflow-hidden rounded-2xl border border-white/10 bg-[#0e0f13]">
              <ResilientImage
                src={screenshots[lightboxIdx]}
                alt={`${game.title} screenshot ${lightboxIdx + 1}`}
                className="h-full w-full object-contain"
              />
            </div>
            {screenshots.length > 1 && (
              <div className="mt-4 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIdx((lightboxIdx - 1 + screenshots.length) % screenshots.length)
                  }
                  className="af-outline inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full px-4 text-sm"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Previous
                </button>
                <span className="font-mono text-xs tabular-nums text-zinc-400">
                  {lightboxIdx + 1} / {screenshots.length}
                </span>
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx + 1) % screenshots.length)}
                  className="af-outline inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full px-4 text-sm"
                >
                  Next
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </motion.div>
  );
}
