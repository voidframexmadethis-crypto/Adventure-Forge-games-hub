import {useEffect, useState} from 'react';
import type {FormEvent} from 'react';
import type {User} from 'firebase/auth';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Library,
  LogOut,
  Mail,
  MailCheck,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type {
  CustomerPurchaseMatch,
  IntegrationReadiness,
  PublicGameListing,
} from '../../shared/types.ts';
import {
  formatFirebaseAuthError,
  isOwnerEmail,
  registerCustomerWithEmail,
  reloadCustomerSession,
  resendCustomerVerificationEmail,
  sendCustomerPasswordReset,
  signInCustomerWithEmail,
  signInCustomerWithGoogle,
  signOutCustomer,
} from '../firebase.ts';
import {useDeviceCompatibility} from '../hooks/useDeviceCompatibility.ts';

interface CustomerAccountPageProps {
  integrations: IntegrationReadiness | null;
  customerUser: User | null;
  customerToken: string | null;
  customerPurchases: CustomerPurchaseMatch[];
  unlockedGames: PublicGameListing[];
  purchasesLoading: boolean;
  cloudProfileSynced: boolean;
  onRefreshCustomer: (overrideToken?: string) => Promise<void>;
  onOpenLibrary: () => void;
  onOpenOwnerStudio?: () => Promise<void> | void;
  onSelectGame: (gameId: string) => void;
}

type AccountTab =
  | 'signin'
  | 'register'
  | 'recovery'
  | 'library'
  | 'history'
  | 'settings';

export function CustomerAccountPage({
  integrations,
  customerUser,
  customerToken,
  customerPurchases,
  unlockedGames,
  purchasesLoading,
  cloudProfileSynced,
  onRefreshCustomer,
  onOpenLibrary,
  onOpenOwnerStudio,
  onSelectGame,
}: CustomerAccountPageProps) {
  const device = useDeviceCompatibility();
  const [tab, setTab] = useState<AccountTab>(() => (customerUser ? 'library' : 'signin'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [showPasswordFallback, setShowPasswordFallback] = useState(false);
  const isSignedIn = Boolean(customerUser);
  const isVerified = Boolean(customerUser?.emailVerified);
  const isOwner = Boolean(customerUser && isOwnerEmail(customerUser.email));
  const providerId = customerUser?.providerData?.[0]?.providerId || 'password';
  const providerLabel =
    providerId === 'google.com' ? 'Google Sign-In' : 'Email & Password';

  useEffect(() => {
    if (customerUser && (tab === 'signin' || tab === 'register')) {
      setTab('library');
    } else if (!customerUser && (tab === 'library' || tab === 'history')) {
      setTab('signin');
    }
  }, [customerUser, tab]);

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const cred = await signInCustomerWithEmail(email, password);
      const token = await cred.user.getIdToken();
      await onRefreshCustomer(token);
      setPassword('');
      setStatusMessage({
        tone: cred.user.emailVerified ? 'success' : 'info',
        text: cred.user.emailVerified
          ? `Signed in as ${cred.user.email}. Your Payhip purchase entitlements are synced.`
          : `Signed in as ${cred.user.email}. Please verify your email address to unlock Payhip downloads.`,
      });
      setTab('library');
    } catch (err) {
      setStatusMessage({tone: 'error', text: formatFirebaseAuthError(err)});
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const {user, verificationSent} = await registerCustomerWithEmail(
        displayName,
        email,
        password,
      );
      const token = await user.getIdToken();
      await onRefreshCustomer(token);
      setPassword('');
      setStatusMessage({
        tone: 'info',
        text: verificationSent
          ? `Account created for ${user.email}. A verification email has been sent — open the link in your inbox, then click "I've Verified — Check Status" to unlock Payhip downloads.`
          : `Account created for ${user.email}. Click "Resend Verification Email" below to verify your address and unlock Payhip downloads.`,
      });
      setTab('library');
    } catch (err) {
      setStatusMessage({tone: 'error', text: formatFirebaseAuthError(err)});
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const cred = await signInCustomerWithGoogle();
      const token = await cred.user.getIdToken();
      await onRefreshCustomer(token);
      setStatusMessage({
        tone: 'success',
        text: `Signed in with Google (${cred.user.email}). Your Payhip purchases are synced.`,
      });
      setTab('library');
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as {code?: unknown}).code || '')
          : '';
      if (code === 'auth/redirect-initiated') return;
      setStatusMessage({tone: 'error', text: formatFirebaseAuthError(err)});
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecovery = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const targetEmail = (email || customerUser?.email || '').trim();
      await sendCustomerPasswordReset(targetEmail);
      setStatusMessage({
        tone: 'success',
        text: `If an account exists for ${targetEmail}, a password reset link has been sent. Check your inbox and spam folder.`,
      });
    } catch (err) {
      setStatusMessage({tone: 'error', text: formatFirebaseAuthError(err)});
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      await resendCustomerVerificationEmail();
      setStatusMessage({
        tone: 'info',
        text: `Verification email sent to ${customerUser?.email}. Click the link in your inbox, then press "I've Verified — Check Status".`,
      });
    } catch (err) {
      setStatusMessage({tone: 'error', text: formatFirebaseAuthError(err)});
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerification = async () => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const {user, token} = await reloadCustomerSession();
      if (user?.emailVerified && token) {
        await onRefreshCustomer(token);
        setStatusMessage({
          tone: 'success',
          text: `Email verified for ${user.email}. Your account record and Payhip purchases are active.`,
        });
      } else {
        setStatusMessage({
          tone: 'info',
          text: 'Your email is still pending verification. Open the verification email link first, then check again.',
        });
      }
    } catch (err) {
      setStatusMessage({tone: 'error', text: formatFirebaseAuthError(err)});
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      await signOutCustomer();
      setTab('signin');
      setStatusMessage({
        tone: 'info',
        text: 'You have signed out of your customer account.',
      });
    } catch (err) {
      setStatusMessage({tone: 'error', text: formatFirebaseAuthError(err)});
    } finally {
      setSubmitting(false);
    }
  };

  const handleAuthorizedDownload = async (game: PublicGameListing) => {
    if (!customerToken) return;
    setDownloadingId(game.id);
    setStatusMessage(null);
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
      setStatusMessage({
        tone: 'error',
        text: data.message || `Download unavailable for "${game.title}".`,
      });
    } catch {
      setStatusMessage({
        tone: 'error',
        text: 'Unable to authorize download right now.',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const tabs: Array<{id: AccountTab; label: string}> = isSignedIn
    ? [
        {id: 'library', label: `My Library (${unlockedGames.length})`},
        {id: 'history', label: `Purchase History (${customerPurchases.length})`},
        {id: 'settings', label: 'Account Settings'},
      ]
    : [
        {id: 'signin', label: 'Sign In with Google'},
        {id: 'settings', label: 'Account Info'},
      ];

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      <div>
        <p className="text-xs font-semibold text-amber-300">Customer Portal</p>
        <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
          Customer Account
        </h1>
        <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
          Sign in with Google to view your purchased Adventure Forge titles and download authorized releases across any device.
        </p>
      </div>

      {/* Signed-in Session Summary Card OR Readiness Banner */}
      {isSignedIn && customerUser ? (
        <div
          className={`rounded-2xl border p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            isVerified
              ? 'border-emerald-500/35 bg-[#0E1116]'
              : 'border-amber-400/35 bg-[#0E1116]'
          }`}
        >
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${
                isVerified
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-400/40 bg-amber-400/10 text-amber-300'
              }`}
            >
              {isVerified ? (
                <UserCheck className="w-5 h-5" />
              ) : (
                <MailCheck className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-white truncate">
                  {customerUser.displayName || customerUser.email}
                </p>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                    isVerified
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                      : 'bg-amber-400/15 text-amber-200 border border-amber-400/30'
                  }`}
                >
                  {isVerified ? 'Google Verified' : 'Verification Pending'}
                </span>
                {isOwner && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-400/20 text-amber-200 border border-amber-400/40">
                    Studio Owner
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-zinc-400 font-mono truncate">
                {customerUser.email} · {providerLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {isOwner && (
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  if (!onOpenOwnerStudio) {
                    window.location.hash = '#/owner-studio';
                    return;
                  }
                  setSubmitting(true);
                  setStatusMessage(null);
                  try {
                    await onOpenOwnerStudio();
                  } catch (err) {
                    setStatusMessage({
                      tone: 'error',
                      text:
                        err instanceof Error
                          ? err.message
                          : 'Unable to open Owner Studio right now.',
                    });
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="min-h-[40px] px-3.5 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-60 text-xs font-bold text-amber-200 inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Open Owner Studio</span>
              </button>
            )}
            {isVerified && (
              <button
                type="button"
                disabled={purchasesLoading}
                onClick={() => void onRefreshCustomer()}
                className="min-h-[40px] px-3.5 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${purchasesLoading ? 'animate-spin' : ''}`} />
                <span>Sync</span>
              </button>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSignOut()}
              className="min-h-[40px] px-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-emerald-500/25 bg-[#0E1116] p-4 sm:p-5 flex items-start gap-3.5">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            <span className="font-semibold text-white">Customer Authentication Active: </span>
            Register with email verification, sign in with Google, or recover your password. Payhip checkout matching unlocks your purchased games strictly on the server.
          </div>
        </div>
      )}

      {/* Email Verification Required Banner (for signed-in unverified users) */}
      {isSignedIn && customerUser && !isVerified && (
        <div className="rounded-2xl border border-amber-400/35 bg-amber-400/[0.07] p-5 space-y-3">
          <div className="flex items-start gap-3">
            <MailCheck className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Confirm Your Email Address to Unlock Payhip Purchases
              </h2>
              <p className="mt-1 text-xs text-zinc-300 leading-relaxed">
                Open the verification link sent to{' '}
                <span className="font-mono text-white">{customerUser.email}</span>, then click{' '}
                <span className="font-semibold text-white">I&apos;ve Verified — Check Status</span>.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2.5 pl-8">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleCheckVerification()}
              className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-semibold text-white cursor-pointer"
            >
              I&apos;ve Verified — Check Status
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleResendVerification()}
              className="min-h-[40px] px-4 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 disabled:opacity-60 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              Resend Verification Email
            </button>
          </div>
        </div>
      )}

      {/* Segmented Account Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl border border-amber-400/15 bg-[#0D1017]">
        {tabs.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setStatusMessage(null);
              }}
              className={`min-h-[40px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'gold-pill-button text-[#07080A]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Active Panel */}
      <div className="obsidian-surface rounded-3xl border border-amber-400/20 p-6 sm:p-8">
        {statusMessage && (
          <div
            role="status"
            className={`mb-6 rounded-xl border p-4 text-sm ${
              statusMessage.tone === 'error'
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                : statusMessage.tone === 'success'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-amber-400/35 bg-amber-400/10 text-amber-200'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        {tab === 'signin' && !isSignedIn && (
          <div className="space-y-6 max-w-lg">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-amber-400/35 bg-amber-400/10 text-xs font-semibold text-amber-300">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>One-Click Customer Access</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                Continue with Google
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                Sign in or register in seconds using your Google account. Your customer session persists across visits, and any games purchased on Payhip with this email are immediately unlocked.
              </p>
            </div>

            {/* Prominent Google Sign-In Action Button */}
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={submitting}
              className="w-full min-h-[52px] rounded-xl bg-white hover:bg-zinc-100 disabled:opacity-60 text-[#1F1F1F] font-semibold text-sm sm:text-base transition-all shadow-lg hover:shadow-xl cursor-pointer flex items-center justify-center gap-3 active:scale-[0.99]"
              aria-label="Continue with Google"
            >
              <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.98 0 12s.45 3.82 1.25 5.42l4.03-3.15Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98Z"
                />
              </svg>
              <span>{submitting ? 'Connecting to Google...' : 'Continue with Google'}</span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs">
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-1">
                <span className="font-semibold text-emerald-300 block">Instant Payhip Sync</span>
                <p className="text-zinc-400 text-[11px] leading-relaxed">
                  Google accounts are verified automatically—no waiting for confirmation links to download games.
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3.5 space-y-1">
                <span className="font-semibold text-sky-300 block">Cross-Device Cloud Sync</span>
                <p className="text-zinc-400 text-[11px] leading-relaxed">
                  Your library, purchases, and device progress remain persistent across sessions.
                </p>
              </div>
            </div>

            {/* Collapsible legacy password / recovery fallback */}
            <div className="pt-4 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={() => setShowPasswordFallback((p) => !p)}
                className="text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <span>Have an existing email/password account or need reset?</span>
                <span className="text-sky-400 underline">{showPasswordFallback ? 'Hide' : 'Show options'}</span>
              </button>

              {showPasswordFallback && (
                <div className="mt-4 p-4 rounded-xl border border-white/10 bg-[#07080A] space-y-4">
                  <form onSubmit={handleSignIn} className="space-y-3">
                    <p className="text-xs font-semibold text-white">Sign In with Email &amp; Password</p>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="player@example.com"
                      className="w-full min-h-[40px] rounded-xl border border-white/10 bg-black/40 px-3 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                    />
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Password"
                        className="w-full min-h-[40px] rounded-xl border border-white/10 bg-black/40 pl-3 pr-10 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <div className="flex gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
                      >
                        Sign In
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('recovery')}
                        className="min-h-[38px] px-3 text-xs text-zinc-400 hover:text-white cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'recovery' && (
          <form onSubmit={handleRecovery} className="space-y-5 max-w-md">
            <div className="flex items-center gap-2.5">
              <Mail className="w-5 h-5 text-sky-400" />
              <h2 className="font-display text-xl font-semibold text-white">
                Password Recovery
              </h2>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Enter your registered email address to receive a secure password reset link.
            </p>
            <div>
              <label htmlFor="rec-email" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Account Email
              </label>
              <input
                id="rec-email"
                type="email"
                required
                value={email || customerUser?.email || ''}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="player@example.com"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] px-5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-sm font-semibold text-[#07080A] transition-colors cursor-pointer"
            >
              {submitting ? 'Sending...' : 'Send Password Reset Email'}
            </button>
          </form>
        )}

        {tab === 'library' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Library className="w-5 h-5 text-emerald-400" />
                <h2 className="font-display text-xl font-semibold text-white">
                  My Purchased Games
                </h2>
              </div>
              <button
                type="button"
                onClick={onOpenLibrary}
                className="min-h-[40px] px-4 rounded-xl border border-white/15 hover:border-sky-400/40 text-xs font-semibold text-zinc-200 cursor-pointer self-start sm:self-auto"
              >
                Open Full Library View
              </button>
            </div>

            {!isSignedIn ? (
              <p className="text-sm text-zinc-400">
                Sign in with your Payhip checkout email to view your unlocked games.
              </p>
            ) : !isVerified ? (
              <p className="text-sm text-amber-200">
                Verify your email address first to unlock Payhip purchase matching and downloads.
              </p>
            ) : unlockedGames.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-[#07080A] p-6 text-sm text-zinc-400">
                No verified Payhip purchases found for{' '}
                <span className="font-mono text-zinc-200">{customerUser?.email}</span> yet. Once an order for this email is confirmed via Payhip webhook or Owner Studio, your downloads appear here automatically.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.07] bg-[#07080A] overflow-hidden">
                {unlockedGames.map((game) => (
                  <div
                    key={game.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectGame(game.id)}
                        className="font-display text-base font-bold text-white hover:text-sky-300 text-left cursor-pointer"
                      >
                        {game.title}
                      </button>
                      <p className="text-xs text-zinc-400 truncate mt-0.5">
                        {game.downloadPackageName || game.category} · Verified Purchase
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={downloadingId === game.id}
                      onClick={() => void handleAuthorizedDownload(game)}
                      className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-bold text-white inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>
                        {downloadingId === game.id ? 'Authorizing...' : 'Download Package'}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'history' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Receipt className="w-5 h-5 text-amber-300" />
                <h2 className="font-display text-xl font-semibold text-white">
                  Purchase History
                </h2>
              </div>
              {isSignedIn && isVerified && (
                <button
                  type="button"
                  disabled={purchasesLoading}
                  onClick={() => void onRefreshCustomer()}
                  className="min-h-[38px] px-3.5 rounded-xl border border-white/10 text-xs font-medium text-zinc-300 hover:text-white cursor-pointer"
                >
                  {purchasesLoading ? 'Refreshing...' : 'Refresh'}
                </button>
              )}
            </div>

            {!isSignedIn || !isVerified ? (
              <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-5 text-xs text-zinc-400">
                Sign in with a verified email address to inspect matched Payhip orders.
              </div>
            ) : customerPurchases.length === 0 ? (
              <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-5 text-xs text-zinc-400">
                No Payhip orders matched to <span className="font-mono text-zinc-200">{customerUser?.email}</span> yet.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.07] bg-[#07080A] overflow-hidden">
                {customerPurchases.map((order) => (
                  <div
                    key={order.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-white">{order.gameTitle}</p>
                      <p className="mt-0.5 font-mono text-xs text-zinc-400 tabular-nums">
                        Txn: {order.payhipTransactionId || 'Manual'} ·{' '}
                        {new Date(order.recordedAt).toLocaleDateString()} ·{' '}
                        {order.source === 'payhip_webhook' ? 'Payhip Webhook' : 'Studio Ledger'}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold w-fit ${
                        order.status === 'verified'
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                          : order.status === 'refunded'
                            ? 'bg-rose-500/15 text-rose-300 border border-rose-400/30'
                            : 'bg-amber-400/15 text-amber-200 border border-amber-400/30'
                      }`}
                    >
                      {order.status === 'verified'
                        ? 'Verified'
                        : order.status === 'refunded'
                          ? 'Refunded'
                          : 'Pending Verification'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'settings' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <Settings className="w-5 h-5 text-sky-400" />
              <h2 className="font-display text-xl font-semibold text-white">
                Account Settings &amp; Cross-Device Session
              </h2>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Verified Payhip purchases are linked server-side by verified email so your library follows you across iPhone &amp; iPad Safari, Android, Windows, Mac, and Xbox browsers.
            </p>
            <dl className="divide-y divide-white/[0.07] border-t border-white/[0.07] text-sm">
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Session Status</dt>
                <dd className={isSignedIn ? 'text-emerald-300 font-medium' : 'text-zinc-200'}>
                  {isSignedIn
                    ? isVerified
                      ? `Authenticated (${customerUser?.email})`
                      : `Authenticated — Verification Required (${customerUser?.email})`
                    : 'Guest (Unauthenticated)'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Auth Provider</dt>
                <dd className="text-zinc-200 text-right">
                  {isSignedIn
                    ? providerLabel
                    : integrations?.customerAuthProvider || 'Firebase Authentication'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Email Verification</dt>
                <dd
                  className={
                    !isSignedIn
                      ? 'text-zinc-400'
                      : isVerified
                        ? 'text-emerald-400 flex items-center gap-1.5'
                        : 'text-amber-300'
                  }
                >
                  {isSignedIn ? (
                    isVerified ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Verified</span>
                      </>
                    ) : (
                      'Pending Verification'
                    )
                  ) : (
                    'Required Upon Registration'
                  )}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Cloud Account Record</dt>
                <dd className={cloudProfileSynced ? 'text-emerald-400' : 'text-zinc-400'}>
                  {isSignedIn
                    ? isVerified
                      ? cloudProfileSynced
                        ? 'Synced to Cloud Firestore'
                        : 'Syncing on Next Refresh'
                      : 'Unlocked After Email Verification'
                    : 'Not Signed In'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Payhip Email Sync</dt>
                <dd className={isVerified ? 'text-emerald-400' : 'text-amber-300'}>
                  {isVerified
                    ? `Active (${customerUser?.email})`
                    : integrations?.payhipWebhookEndpointReady !== false
                      ? 'Webhook Ready (Sign In & Verify Email)'
                      : 'Awaiting Verified Customer Sign-In'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Current Browser</dt>
                <dd className="text-zinc-200 text-right">
                  {device.platformLabel} ({device.browserFamily})
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Detected Input Capabilities</dt>
                <dd className="text-zinc-300 text-right">
                  {[
                    device.hasTouch ? 'Touchscreen' : null,
                    device.hasFinePointer ? 'Mouse / Trackpad' : null,
                    device.supportsGamepad ? 'Gamepad API' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Standard Browser Input'}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}
