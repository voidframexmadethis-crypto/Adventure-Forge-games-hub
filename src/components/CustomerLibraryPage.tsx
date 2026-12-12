import {useState} from 'react';
import type {User} from 'firebase/auth';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Library,
  Lock,
  MailCheck,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import type {CustomerPurchaseMatch, PublicGameListing} from '../../shared/types.ts';
import {
  formatFirebaseAuthError,
  reloadCustomerSession,
  resendCustomerVerificationEmail,
} from '../firebase.ts';
import {DeviceInstallGuide} from './DeviceInstallGuide.tsx';
import {ResilientImage} from './ResilientImage.tsx';

interface CustomerLibraryPageProps {
  unlockedGames: PublicGameListing[];
  customerPurchases: CustomerPurchaseMatch[];
  customerUser: User | null;
  customerToken: string | null;
  purchasesLoading: boolean;
  initialGameId?: string | null;
  onRefreshCustomer: (overrideToken?: string) => Promise<void>;
  onSelectGame: (gameId: string) => void;
  onOpenAccount: () => void;
  onBrowseDiscover: () => void;
}

export function CustomerLibraryPage({
  unlockedGames,
  customerPurchases,
  customerUser,
  customerToken,
  purchasesLoading,
  initialGameId,
  onRefreshCustomer,
  onSelectGame,
  onOpenAccount,
  onBrowseDiscover,
}: CustomerLibraryPageProps) {
  const [expandedInstallId, setExpandedInstallId] = useState<string | null>(initialGameId || null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);
  const [verificationNotice, setVerificationNotice] = useState<string | null>(null);
  const [checkingVerification, setCheckingVerification] = useState(false);

  const isSignedIn = Boolean(customerUser);
  const isVerified = Boolean(customerUser?.emailVerified);
  const targetedUnlockedGame =
    isSignedIn && isVerified && initialGameId
      ? unlockedGames.find((g) => g.id === initialGameId) || null
      : null;

  const nonVerifiedPurchases = customerPurchases.filter((p) => p.status !== 'verified');

  const handleAuthorizedDownload = async (game: PublicGameListing) => {
    if (!customerToken) {
      setDownloadMessage('Sign in with your verified customer account to download this game.');
      return;
    }
    setDownloadingId(game.id);
    setDownloadMessage(null);
    try {
      const res = await fetch(`/api/library/download/${encodeURIComponent(game.id)}`, {
        headers: {Authorization: `Bearer ${customerToken}`},
      });
      const data = (await res.json()) as {
        entitled?: boolean;
        downloadUrl?: string;
        message?: string;
      };
      if (res.ok && data.entitled && data.downloadUrl) {
        window.location.assign(data.downloadUrl);
        return;
      }
      setDownloadMessage(
        data.message || `Download could not be authorized for "${game.title}".`,
      );
    } catch {
      setDownloadMessage('Unable to verify server download authorization right now.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleResendVerification = async () => {
    setCheckingVerification(true);
    setVerificationNotice(null);
    try {
      await resendCustomerVerificationEmail();
      setVerificationNotice(
        `Verification email sent to ${customerUser?.email || 'your inbox'}. Open the link, then click "I've Verified — Check Status".`,
      );
    } catch (err) {
      setVerificationNotice(formatFirebaseAuthError(err));
    } finally {
      setCheckingVerification(false);
    }
  };

  const handleRefreshStatus = async () => {
    setCheckingVerification(true);
    setVerificationNotice(null);
    try {
      const {user, token} = await reloadCustomerSession();
      if (user?.emailVerified && token) {
        await onRefreshCustomer(token);
        setVerificationNotice('Email verified and Payhip library refreshed.');
      } else {
        setVerificationNotice(
          'Email is still unverified. Click the verification link sent to your inbox first, then check again.',
        );
      }
    } catch (err) {
      setVerificationNotice(formatFirebaseAuthError(err));
    } finally {
      setCheckingVerification(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-amber-300">
            Cross-Device Downloads &amp; Verified Library Delivery
          </p>
          <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            My Library
          </h1>
          <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
            Only games purchased using your verified email address appear here with authorized ZIP/PWA downloads across iPhone, iPad, Android, Windows, Mac, and Xbox.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          {isSignedIn && isVerified && (
            <button
              type="button"
              disabled={purchasesLoading}
              onClick={() => void onRefreshCustomer()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] hover:border-amber-400/40 px-4 text-xs sm:text-sm font-medium text-zinc-200 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${purchasesLoading ? 'animate-spin' : ''}`} />
              <span>{purchasesLoading ? 'Syncing...' : 'Sync Purchases'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenAccount}
            className="gold-pill-button min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full px-5 text-sm font-extrabold text-[#07080A] transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserCheck className="w-4 h-4 shrink-0" />
            <span>{isSignedIn ? 'Manage Account' : 'Customer Sign In'}</span>
          </button>
        </div>
      </div>

      {/* Unauthenticated Gate */}
      {!isSignedIn && (
        <div className="obsidian-surface rounded-3xl border border-amber-400/30 p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-2xl border border-amber-400/35 bg-amber-400/10 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5 text-amber-300" />
            </div>
            <div className="space-y-2">
              <h2 className="font-display text-xl font-bold text-white">
                Sign In to Access Your Purchased Games
              </h2>
              <p className="text-sm text-zinc-300 leading-relaxed max-w-2xl">
                For your security, Adventure Forge only displays and authorizes downloads for games verified against your signed-in customer account. Sign in or create an account with the email address you used during Payhip checkout.
              </p>
              <div className="pt-2 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={onOpenAccount}
                  className="gold-pill-button min-h-[48px] px-6 rounded-full text-sm font-extrabold text-[#07080A] transition-all cursor-pointer"
                >
                  Sign In / Create Account
                </button>
                <button
                  type="button"
                  onClick={onBrowseDiscover}
                  className="min-h-[48px] px-5 rounded-full border border-white/15 bg-white/[0.04] hover:border-amber-400/40 text-sm font-medium text-zinc-300 hover:text-amber-200 transition-colors cursor-pointer"
                >
                  Browse Storefront Catalog
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Email Verification Required Gate */}
      {isSignedIn && !isVerified && (
        <div className="rounded-3xl border border-amber-400/35 bg-[#0E1116] p-6 sm:p-8 space-y-4">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-2xl border border-amber-400/35 bg-amber-400/10 flex items-center justify-center shrink-0">
              <MailCheck className="w-5 h-5 text-amber-300" />
            </div>
            <div className="space-y-2 flex-1">
              <h2 className="font-display text-xl font-semibold text-white">
                Verify Your Email to Unlock Purchased Games
              </h2>
              <p className="text-sm text-zinc-300 leading-relaxed max-w-2xl">
                Signed in as <span className="font-mono text-white">{customerUser?.email}</span>. Email ownership must be verified before Payhip purchases and protected downloads are unlocked.
              </p>
              {verificationNotice && (
                <p className="text-xs font-medium text-sky-300 pt-1">{verificationNotice}</p>
              )}
              <div className="pt-2 flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={checkingVerification}
                  onClick={() => void handleRefreshStatus()}
                  className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-sm font-semibold text-white cursor-pointer"
                >
                  {checkingVerification ? 'Checking...' : "I've Verified — Check Status"}
                </button>
                <button
                  type="button"
                  disabled={checkingVerification}
                  onClick={() => void handleResendVerification()}
                  className="min-h-[44px] px-4 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 disabled:opacity-60 text-sm font-medium text-zinc-200 cursor-pointer"
                >
                  Resend Verification Email
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Signed In & Verified Library Content */}
      {isSignedIn && isVerified && (
        <>
          <div className="rounded-2xl border border-emerald-500/30 bg-[#0E1116] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="text-xs sm:text-sm">
                <span className="font-semibold text-white">Verified Customer Session: </span>
                <span className="font-mono text-emerald-300">{customerUser?.email}</span>
              </div>
            </div>
            <span className="font-mono text-xs text-zinc-400 tabular-nums">
              {unlockedGames.length} Verified Game{unlockedGames.length === 1 ? '' : 's'}
            </span>
          </div>

          {downloadMessage && (
            <div
              role="status"
              className="rounded-xl border border-amber-400/35 bg-amber-400/10 p-4 text-sm text-amber-200 flex items-start gap-2.5"
            >
              <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>{downloadMessage}</span>
            </div>
          )}

          {/* Targeted Game Spotlight (when opened via Payhip Library URL for an actually purchased title) */}
          {targetedUnlockedGame && (
            <section
              aria-label="Targeted purchased game"
              className="rounded-3xl border-2 border-emerald-500/50 bg-[#0E1116] p-6 sm:p-8 space-y-6"
            >
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-400 uppercase tracking-wider">
                <CheckCircle2 className="w-4 h-4" />
                <span>Verified Payhip Purchase · Ready to Download</span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                <div className="lg:col-span-5 aspect-video sm:aspect-[16/10] rounded-2xl overflow-hidden border border-white/10 bg-[#151921]">
                  <ResilientImage
                    src={targetedUnlockedGame.coverImage}
                    alt={`${targetedUnlockedGame.title} cover artwork`}
                    fallbackTitle={targetedUnlockedGame.title}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="lg:col-span-7 space-y-3">
                  <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                    {targetedUnlockedGame.title}
                  </h2>
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    {targetedUnlockedGame.description ||
                      targetedUnlockedGame.tagline ||
                      'Verified purchase unlocked for authorized download.'}
                  </p>
                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={downloadingId === targetedUnlockedGame.id}
                      onClick={() => void handleAuthorizedDownload(targetedUnlockedGame)}
                      className="min-h-[48px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-sm font-bold text-white shadow-lg inline-flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>
                        {downloadingId === targetedUnlockedGame.id
                          ? 'Authorizing...'
                          : 'Download Authorized Package'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectGame(targetedUnlockedGame.id)}
                      className="min-h-[48px] px-5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-sm font-medium text-zinc-200 cursor-pointer"
                    >
                      View Install Guide &amp; Details
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {initialGameId && !targetedUnlockedGame && !purchasesLoading && (
            <div className="rounded-2xl border border-amber-400/25 bg-[#0E1116] p-5 text-sm text-amber-200 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-white">Purchase Not Found for This Title</p>
                <p className="mt-1 text-xs text-zinc-300">
                  No active verified Payhip purchase for <span className="font-mono">{initialGameId}</span> is linked to{' '}
                  <span className="font-mono text-white">{customerUser?.email}</span>. If you checked out with a different email or just completed checkout, verify your order in Account Purchase History.
                </p>
              </div>
            </div>
          )}

          {/* Owned Games Only */}
          <section aria-labelledby="owned-library-title">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2
                id="owned-library-title"
                className="font-display text-xl font-semibold text-white flex items-center gap-2"
              >
                <Library className="w-5 h-5 text-emerald-400" />
                <span>Your Purchased Games</span>
              </h2>
              <span className="text-xs text-zinc-400">
                Server-verified Payhip entitlements
              </span>
            </div>

            {purchasesLoading && unlockedGames.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-8 text-center text-sm text-zinc-400">
                Verifying your Payhip purchases...
              </div>
            ) : unlockedGames.length === 0 ? (
              <div className="obsidian-surface rounded-3xl border border-white/[0.08] p-8 text-center space-y-4">
                <p className="text-base font-semibold text-white">
                  No verified game purchases found for {customerUser?.email} yet
                </p>
                <p className="text-xs sm:text-sm text-zinc-400 max-w-lg mx-auto leading-relaxed">
                  Only games confirmed as paid through Payhip under this verified email address appear here. Browse the storefront to purchase a release, or check Purchase History for pending/refunded orders.
                </p>
                <div className="pt-1 flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={onBrowseDiscover}
                    className="gold-pill-button min-h-[44px] px-6 rounded-full text-sm font-extrabold text-[#07080A] cursor-pointer"
                  >
                    Discover Games
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAccount}
                    className="min-h-[44px] px-5 rounded-full border border-white/15 bg-white/5 hover:border-amber-400/40 text-sm font-medium text-zinc-200 cursor-pointer"
                  >
                    View Purchase History
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.07] obsidian-surface rounded-3xl border border-white/[0.08] overflow-hidden">
                {unlockedGames.map((game) => {
                  const tested = Array.isArray(game.testedInstallPlatforms)
                    ? game.testedInstallPlatforms
                    : [];
                  const isExpanded = expandedInstallId === game.id;

                  return (
                    <div key={game.id} className="p-4 sm:p-6 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="flex items-center gap-4 min-w-0">
                          <div className="w-24.5 h-16 rounded-xl overflow-hidden border border-white/10 shrink-0 bg-[#151921]">
                            <ResilientImage
                              src={game.coverImage}
                              alt={game.title}
                              fallbackTitle={game.title}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => onSelectGame(game.id)}
                              className="font-display text-lg font-bold text-white hover:text-amber-300 transition-colors text-left truncate block cursor-pointer"
                            >
                              {game.title}
                            </button>
                            <p className="text-xs text-zinc-400 truncate">
                              {game.category}
                              {game.downloadPackageName ? ` · ${game.downloadPackageName}` : ''}
                            </p>
                            <p className="text-[11px] text-emerald-400/90 truncate mt-0.5">
                              Verified Purchase ·{' '}
                              {tested.length > 0
                                ? `Tested Install: ${tested.join(', ')}`
                                : 'Install guide available'}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setExpandedInstallId(isExpanded ? null : game.id)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 rounded-full border border-white/15 hover:border-amber-400/45 text-xs font-semibold text-zinc-200 hover:text-amber-200 cursor-pointer"
                          >
                            <span>Install Guide</span>
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={downloadingId === game.id}
                            onClick={() => void handleAuthorizedDownload(game)}
                            className="gold-pill-button min-h-[44px] inline-flex items-center gap-2 px-5 rounded-full disabled:opacity-60 text-xs font-extrabold text-[#07080A] cursor-pointer transition-all"
                          >
                            <Download className="w-4 h-4 shrink-0" />
                            <span>
                              {downloadingId === game.id
                                ? 'Authorizing...'
                                : 'Download Authorized Package'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {isExpanded && <DeviceInstallGuide game={game} compact />}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {nonVerifiedPurchases.length > 0 && (
            <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5 space-y-3">
              <p className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
                Other Recorded Payhip Orders (Not Downloadable)
              </p>
              <div className="divide-y divide-white/[0.06] text-xs">
                {nonVerifiedPurchases.map((order) => (
                  <div
                    key={order.id}
                    className="py-2.5 flex items-center justify-between gap-4"
                  >
                    <div>
                      <span className="font-medium text-white">{order.gameTitle}</span>
                      <span className="text-zinc-500 font-mono ml-2">
                        Txn: {order.payhipTransactionId || 'Pending'}
                      </span>
                    </div>
                    <span
                      className={
                        order.status === 'refunded'
                          ? 'text-rose-300 font-semibold'
                          : 'text-amber-300 font-semibold'
                      }
                    >
                      {order.status === 'refunded' ? 'Refunded (Revoked)' : 'Pending Verification'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
