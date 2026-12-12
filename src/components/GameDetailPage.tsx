import {useEffect, useRef, useState} from 'react';
import {motion} from 'motion/react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Crown,
  Download,
  ExternalLink,
  Film,
  Gamepad2,
  HardDriveDownload,
  Lock,
  ShoppingBag,
  Smartphone,
  Star,
  X,
} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {reportAnalyticsEvent} from '../lib/analytics.ts';
import {computeRatingSummary, useReviewsStore} from '../lib/reviews.ts';
import {DeviceInstallGuide} from './DeviceInstallGuide.tsx';
import {GameReviewsSection} from './GameReviewsSection.tsx';
import {ResilientImage} from './ResilientImage.tsx';

interface GameDetailPageProps {
  game: PublicGameListing;
  onBack: () => void;
  onNavigateAccount: () => void;
  customerToken?: string | null;
  customerEmail?: string | null;
  customerDisplayName?: string | null;
  customerEmailVerified?: boolean;
}

interface ActionNoticeState {
  title: string;
  badge: string;
  body: string;
  payhipUrl?: string;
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

export function GameDetailPage({
  game,
  onBack,
  onNavigateAccount,
  customerToken,
  customerEmail,
  customerDisplayName,
  customerEmailVerified,
}: GameDetailPageProps) {
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [notice, setNotice] = useState<ActionNoticeState | null>(null);
  const [checkingDownload, setCheckingDownload] = useState(false);
  const trailerTrackedRef = useRef(false);

  const {reviews} = useReviewsStore();
  const ratingSummary = computeRatingSummary(reviews.filter((r) => r.gameId === game.id));

  useEffect(() => {
    trailerTrackedRef.current = false;
  }, [game.id]);

  const screenshots = game.screenshots.length > 0 ? game.screenshots : [game.heroImage];
  const downloadPlatforms =
    Array.isArray(game.downloadPlatforms) && game.downloadPlatforms.length > 0
      ? game.downloadPlatforms
      : [];
  const testedPlatforms = Array.isArray(game.testedInstallPlatforms)
    ? game.testedInstallPlatforms
    : [];
  const downloadFormat =
    game.downloadFormatLabel ||
    (game.pwaBundle
      ? 'PWA / Standalone ZIP (.zip)'
      : game.hasDownloadPackage
        ? 'Downloadable Package'
        : 'Not Attached');
  const storageLabel = game.storageProviderLabel || 'Owner-Managed External Storage';
  const hasPrice = Boolean(game.pricePlaceholder?.trim());
  const safeCheckoutUrl = toSafeCheckoutHref(game.payhipCheckoutUrl);

  const handleUnconfiguredCheckout = () => {
    setNotice({
      title: 'Store Checkout Configuration Pending',
      badge: 'Payhip Integration Pending',
      body: 'No valid Payhip checkout URL or product identifier is linked to this listing yet. Configure Payhip checkout details and external storage package URL inside Owner Studio before accepting live purchases.',
    });
  };

  const handleDownloadGame = async () => {
    setCheckingDownload(true);
    try {
      const headers: Record<string, string> = {};
      if (customerToken) {
        headers.Authorization = `Bearer ${customerToken}`;
      }
      const res = await fetch(`/api/library/download/${encodeURIComponent(game.id)}`, {
        headers,
        credentials: 'include',
      });
      const data = (await res.json()) as {
        entitled?: boolean;
        downloadUrl?: string;
        code?: string;
        message?: string;
      };
      if (res.ok && data.entitled && data.downloadUrl) {
        window.location.assign(data.downloadUrl);
        return;
      }
      let badge = game.hasDownloadPackage ? 'Verified Purchase Required' : 'Package Gate Active';
      if (data.code === 'CUSTOMER_AUTH_REQUIRED') badge = 'Sign In Required';
      else if (data.code === 'EMAIL_VERIFICATION_REQUIRED' || data.code === 'RECEIPT_CLAIM_REQUIRED') {
        badge = 'Verification Required';
      } else if (data.code === 'PACKAGE_NOT_ATTACHED') badge = 'Package Upload Pending';

      setNotice({
        title: `Protected Download — ${game.title}`,
        badge,
        body:
          data.message ||
          'Downloadable game archives remain stored securely in owner-managed external storage and require customer sign-in plus verified Payhip payment before issuing an authorized download URL.',
        payhipUrl:
          data.code === 'ENTITLEMENT_VERIFICATION_REQUIRED' && safeCheckoutUrl
            ? safeCheckoutUrl
            : undefined,
      });
    } catch {
      setNotice({
        title: `Protected Download — ${game.title}`,
        badge: 'Verification Unavailable',
        body: 'Unable to verify download entitlement right now.',
      });
    } finally {
      setCheckingDownload(false);
    }
  };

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
        className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-zinc-400 hover:text-amber-300 transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Storefront</span>
      </button>

      {/* Hero Artwork + Purchase & Authorized Download Module */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-stretch">
        <div className="lg:col-span-7 rounded-3xl border border-amber-400/25 bg-[#0C0E14] overflow-hidden relative min-h-[260px] sm:min-h-[400px] shadow-2xl">
          <ResilientImage
            src={game.heroImage || game.coverImage}
            alt={`${game.title} large cover artwork`}
            fallbackTitle={game.title}
            priority
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#06070A]/85 via-transparent to-transparent" />
        </div>

        <div className="lg:col-span-5 obsidian-surface rounded-3xl border border-amber-400/25 p-6 sm:p-8 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
              <div className="flex items-center gap-2">
                <span className="text-amber-300 font-semibold">{game.category}</span>
                <span aria-hidden="true">·</span>
                <span>{game.status === 'upcoming' ? 'Upcoming Release' : 'Download Release'}</span>
              </div>

              {ratingSummary.count > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-300 font-semibold tabular-nums">
                  <Star className="w-3.5 h-3.5 fill-amber-300 text-amber-300" />
                  <span>{ratingSummary.average.toFixed(1)}</span>
                  <span className="text-zinc-400 font-normal">({ratingSummary.count})</span>
                </span>
              )}
            </div>

            {game.editorialBadge && game.editorialBadge !== 'none' && (
              <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
                <Crown className="w-4 h-4 shrink-0" />
                <span>
                  {game.editorialBadge === 'game_of_the_year'
                    ? 'Game of the Year Award'
                    : game.editorialBadge === 'game_of_the_month'
                      ? 'Game of the Month Pick'
                      : 'Game of the Week Selection'}
                </span>
              </div>
            )}

            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white [text-wrap:balance]">
              {game.title}
            </h1>

            <p className="mt-2.5 text-sm sm:text-base text-zinc-300 leading-relaxed">
              {game.tagline}
            </p>

            <dl className="mt-6 grid grid-cols-1 gap-3 pt-5 border-t border-white/[0.07] text-sm">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-400">Price</dt>
                <dd className="font-mono text-sm font-bold text-amber-200 tabular-nums text-right">
                  {game.pricePlaceholder || 'Not set'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-400">Availability</dt>
                <dd className="font-mono text-xs text-zinc-300 text-right">
                  {game.availabilityPlaceholder || 'Not set'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-400">Package Format</dt>
                <dd className="text-xs text-zinc-200 text-right">{downloadFormat}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-400">File Delivery</dt>
                <dd className="text-xs text-emerald-300 text-right">{storageLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-zinc-400">Tested Install Targets</dt>
                <dd className="text-xs text-zinc-300 text-right">
                  {testedPlatforms.length > 0
                    ? testedPlatforms.join(' · ')
                    : 'Not yet tested on target devices'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-7 space-y-3">
            {/* Custom Gold Buy Now Button */}
            {safeCheckoutUrl ? (
              <a
                href={safeCheckoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  reportAnalyticsEvent({
                    type: 'checkout_click',
                    route: 'game',
                    gameId: game.id,
                  })
                }
                className="gold-pill-button w-full min-h-[50px] flex items-center justify-between gap-3 rounded-full px-5 py-3 text-[#07080A] transition-all"
              >
                <span className="inline-flex items-center gap-2 text-sm font-extrabold">
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  <span>Buy Now</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-75" />
                </span>
                <span className="font-mono text-xs font-extrabold tabular-nums px-2.5 py-0.5 rounded-full bg-[#07080A] text-amber-300">
                  {hasPrice ? game.pricePlaceholder : 'Checkout'}
                </span>
              </a>
            ) : (
              <button
                type="button"
                onClick={handleUnconfiguredCheckout}
                className="gold-pill-button w-full min-h-[50px] flex items-center justify-between gap-3 rounded-full px-5 py-3 text-[#07080A] transition-all cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 text-sm font-extrabold">
                  <ShoppingBag className="w-4 h-4 shrink-0" />
                  <span>Buy Now</span>
                </span>
                <span className="font-mono text-xs font-extrabold tabular-nums px-2.5 py-0.5 rounded-full bg-[#07080A] text-amber-300">
                  {hasPrice ? game.pricePlaceholder : 'Checkout Pending'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={handleDownloadGame}
              disabled={checkingDownload}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-60 px-4 py-2.5 text-sm font-semibold text-emerald-200 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {checkingDownload ? 'Verifying Entitlement...' : 'Download Game (Authorized Only)'}
              </span>
            </button>

            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Checkout runs through Payhip (payment processing only).{' '}
              {customerEmail
                ? customerEmailVerified
                  ? `Signed in as ${customerEmail} (Verified).`
                  : `Signed in as ${customerEmail} (Verify purchase receipt in Account or await Studio approval).`
                : 'Sign in with your Customer Account (passcode or Face ID passkey) to verify ownership and download.'}{' '}
              Package delivery: <span className="text-zinc-200">{storageLabel}</span>.
              {downloadPlatforms.length > 0 ? ` Targets: ${downloadPlatforms.join(', ')}.` : ''}
            </p>
          </div>
        </div>
      </section>

      {/* Per-Device Download & Installation Guide (Strict Tested-Platform Policy) */}
      <DeviceInstallGuide game={game} />

      {/* Description & Version / Release Metadata */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-7">
        <div className="lg:col-span-7 obsidian-surface rounded-3xl border border-white/[0.08] p-6 sm:p-8">
          <h2 className="font-display text-xl font-bold text-white">About {game.title}</h2>
          <p className="mt-3 text-sm sm:text-base text-zinc-300 leading-relaxed whitespace-pre-line">
            {game.description || 'No description added yet.'}
          </p>

          <h3 className="mt-8 font-display text-lg font-bold text-white">
            Supported Devices &amp; Controls
          </h3>
          {game.supportedDevices.length === 0 ? (
            <p className="mt-3 text-xs text-zinc-500">No supported device notes configured yet.</p>
          ) : (
            <div className="mt-4 divide-y divide-white/[0.07] border-t border-white/[0.07]">
              {game.supportedDevices.map((item, idx) => (
                <div
                  key={`${item.platform}-${idx}`}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                >
                  <div className="flex items-center gap-2.5 text-sm font-medium text-white">
                    {item.platform.toLowerCase().includes('iphone') ? (
                      <Smartphone className="w-4 h-4 text-amber-300 shrink-0" />
                    ) : (
                      <Gamepad2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    )}
                    <span>{item.platform}</span>
                  </div>
                  <span className="text-xs sm:text-sm text-zinc-400">{item.controls}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 obsidian-surface rounded-3xl border border-white/[0.08] p-6 sm:p-8">
          <h2 className="font-display text-xl font-bold text-white">
            Release &amp; Storage Details
          </h2>
          <dl className="mt-4 divide-y divide-white/[0.07] text-sm">
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-400">Version</dt>
              <dd className="font-mono text-xs text-zinc-200 tabular-nums text-right">
                {game.versionPlaceholder || 'Not set'}
              </dd>
            </div>
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-400">Release Window</dt>
              <dd className="font-mono text-xs text-zinc-200 tabular-nums text-right">
                {game.releasePlaceholder || 'Not set'}
              </dd>
            </div>
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-400">Game Identifier</dt>
              <dd className="font-mono text-xs text-amber-300 tabular-nums text-right">
                {game.id}
              </dd>
            </div>
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-400">Download Package</dt>
              <dd className="font-mono text-xs text-zinc-300 text-right truncate max-w-[200px]">
                {game.downloadPackageName || 'None attached'}
              </dd>
            </div>
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-400 flex items-center gap-1.5">
                <HardDriveDownload className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>External Storage</span>
              </dt>
              <dd className="text-xs text-zinc-300 text-right">
                {game.hasDownloadPackage ? `${storageLabel} (Protected)` : 'Not Configured'}
              </dd>
            </div>
            <div className="py-3.5 flex items-center justify-between gap-4">
              <dt className="text-zinc-400">Payhip Checkout</dt>
              <dd className="text-xs text-zinc-300 text-right">
                {game.hasPayhipConfig ? 'Linked (Payment Only)' : 'Pending Studio Setup'}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Trailer / Video Section */}
      <section
        aria-labelledby="trailer-section-title"
        className="obsidian-surface rounded-3xl border border-white/[0.08] p-6 sm:p-8"
      >
        <div className="flex items-center justify-between gap-4 mb-5">
          <div>
            <p className="text-xs font-semibold text-amber-300">Trailer &amp; Footage</p>
            <h2
              id="trailer-section-title"
              className="mt-1 font-display text-xl font-bold text-white"
            >
              Official Game Trailer
            </h2>
          </div>
          <Film className="w-5 h-5 text-amber-300/70" />
        </div>

        {game.trailerUrl.trim() ? (
          <div className="aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-black">
            <video
              src={game.trailerUrl}
              poster={game.trailerPoster || game.heroImage}
              controls
              playsInline
              onPlay={() => {
                if (!trailerTrackedRef.current) {
                  trailerTrackedRef.current = true;
                  reportAnalyticsEvent({
                    type: 'trailer_play',
                    route: 'game',
                    gameId: game.id,
                  });
                }
              }}
              className="w-full h-full object-contain"
            />
          </div>
        ) : (
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-white/10 bg-[#07080A] flex items-center justify-center">
            <ResilientImage
              src={game.trailerPoster || game.heroImage}
              alt={`${game.title} trailer poster`}
              fallbackTitle={game.title}
              className="absolute inset-0 w-full h-full object-cover opacity-40"
            />
            <div className="relative z-10 text-center max-w-md p-6 rounded-2xl border border-amber-400/20 bg-[#0D1017]/90 backdrop-blur-md mx-4">
              <p className="text-xs font-semibold text-amber-300">Trailer Slot Ready</p>
              <p className="mt-2 text-sm text-zinc-300 leading-relaxed">
                Upload an MP4/WebM trailer or attach a video stream URL inside Owner Studio Uploader to display gameplay footage here.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Screenshots Gallery */}
      <section aria-labelledby="gallery-title">
        <h2 id="gallery-title" className="font-display text-xl font-bold text-white mb-4">
          Screenshots Gallery
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {screenshots.map((src, idx) => (
            <button
              key={`${src}-${idx}`}
              type="button"
              onClick={() => setLightboxIdx(idx)}
              className="group relative aspect-[4/3] overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0D1017] cursor-pointer hover:border-amber-400/45 transition-colors"
            >
              <ResilientImage
                src={src}
                alt={`${game.title} screenshot ${idx + 1}`}
                fallbackTitle={`${game.title} Screenshot ${idx + 1}`}
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              />
            </button>
          ))}
        </div>
      </section>

      {/* Five-Star Customer Ratings, Written Reviews & Developer Replies */}
      <GameReviewsSection
        gameId={game.id}
        gameTitle={game.title}
        customerEmail={customerEmail}
        customerDisplayName={customerDisplayName}
      />

      {/* Screenshot Lightbox Modal */}
      {lightboxIdx !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4"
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
              className="absolute -top-12 right-0 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-300 hover:text-white cursor-pointer"
            >
              <X className="w-6 h-6" />
            </button>
            <div className="aspect-video rounded-2xl overflow-hidden border border-amber-400/25 bg-[#0D1017]">
              <ResilientImage
                src={screenshots[lightboxIdx]}
                alt={`${game.title} screenshot ${lightboxIdx + 1}`}
                className="w-full h-full object-contain"
              />
            </div>
            {screenshots.length > 1 && (
              <div className="mt-4 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIdx((lightboxIdx - 1 + screenshots.length) % screenshots.length)
                  }
                  className="min-h-[44px] px-4 rounded-full border border-white/15 bg-white/5 text-sm text-white flex items-center gap-2 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  Previous
                </button>
                <span className="font-mono text-xs text-zinc-400 tabular-nums">
                  {lightboxIdx + 1} / {screenshots.length}
                </span>
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx + 1) % screenshots.length)}
                  className="min-h-[44px] px-4 rounded-full border border-white/15 bg-white/5 text-sm text-white flex items-center gap-2 cursor-pointer"
                >
                  Next
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Honest Action / Protection Modal */}
      {notice && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="action-notice-title"
          onClick={() => setNotice(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-amber-400/25 bg-[#0D1017] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  <span>{notice.badge}</span>
                </p>
                <h3
                  id="action-notice-title"
                  className="mt-1 font-display text-lg font-bold text-white"
                >
                  {notice.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Close notice"
                className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center rounded-xl text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="mt-3 text-sm text-zinc-300 leading-relaxed">{notice.body}</p>

            <div className="mt-6 flex flex-col sm:flex-row gap-3">
              {notice.payhipUrl ? (
                <a
                  href={notice.payhipUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="gold-pill-button flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full px-4 text-sm font-extrabold text-[#07080A] transition-all"
                >
                  <span>Proceed to Payhip</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setNotice(null);
                    onNavigateAccount();
                  }}
                  className="flex-1 min-h-[44px] rounded-full bg-emerald-600 hover:bg-emerald-500 px-4 text-sm font-semibold text-white cursor-pointer"
                >
                  Customer Account Status
                </button>
              )}
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="min-h-[44px] px-4 rounded-full border border-white/10 hover:bg-white/5 text-sm font-medium text-zinc-300 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}
