import {useState} from 'react';
import type {FormEvent} from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  KeyRound,
  Library,
  Lock,
  ShieldAlert,
  Sparkles,
  User,
} from 'lucide-react';
import type {IntegrationReadiness} from '../../shared/types.ts';
import {
  auth,
  formatFirebaseAuthError,
  isOwnerEmail,
  signInOwnerWithGoogle,
  signOutCustomer,
} from '../firebase.ts';

export interface StudioSessionPayload {
  token: string;
  expiresAt: number;
  idleExpiresAt: number;
  idleTimeoutMs: number;
  rememberMe?: boolean;
}

interface OwnerLoginPageProps {
  integrations: IntegrationReadiness | null;
  sessionNotice: string | null;
  onLoginSuccess: (session: StudioSessionPayload) => Promise<void> | void;
  onBackToStorefront: () => void;
  onNavigateToCustomerLibrary?: () => void;
  onNavigateToAccount?: () => void;
}

export function OwnerLoginPage({
  integrations,
  sessionNotice,
  onLoginSuccess,
  onBackToStorefront,
  onNavigateToCustomerLibrary,
  onNavigateToAccount,
}: OwnerLoginPageProps) {
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [rememberMe, setRememberMe] = useState(true);

  // Customer account notice if authenticated user is not an authorized owner
  const [customerNotice, setCustomerNotice] = useState<{
    email: string;
    displayName?: string;
  } | null>(null);

  // Collapsible Emergency / Secondary Passcode & Recovery drawer
  const [showEmergency, setShowEmergency] = useState(false);
  const [emergencyMode, setEmergencyMode] = useState<'passcode' | 'recover'>('passcode');
  const [emergencyPassword, setEmergencyPassword] = useState('');
  const [showEmergencyPassword, setShowEmergencyPassword] = useState(false);
  const [emergencyBusy, setEmergencyBusy] = useState(false);
  const [emergencyError, setEmergencyError] = useState<string | null>(null);

  // Password Recovery state
  const [ownerEmail, setOwnerEmail] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [recoveryStatus, setRecoveryStatus] = useState<string | null>(null);

  const activeOwnerUser =
    auth.currentUser &&
    auth.currentUser.emailVerified &&
    isOwnerEmail(auth.currentUser.email)
      ? auth.currentUser
      : null;

  const verifyGoogleTokenForOwnerStudio = async (
    idToken: string,
    email?: string | null,
    displayName?: string | null,
  ) => {
    const res = await fetch('/api/studio/google-login', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({idToken, rememberMe}),
    });

    const data = (await res.json()) as Partial<StudioSessionPayload> & {
      isOwner?: boolean;
      role?: string;
      email?: string;
      error?: string;
      message?: string;
      code?: string;
    };

    if (res.ok && data.isOwner && data.token && typeof data.expiresAt === 'number') {
      await onLoginSuccess({
        token: data.token,
        expiresAt: data.expiresAt,
        idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
        idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
        rememberMe: data.rememberMe ?? rememberMe,
      });
      return;
    }

    if (res.status === 403 && (data.code === 'OWNER_ACCESS_DENIED' || data.isOwner === false)) {
      setCustomerNotice({
        email: data.email || email || 'customer',
        displayName: displayName || undefined,
      });
      return;
    }

    setGoogleError(data.error || 'Authentication verification failed.');
  };

  const handleContinueSignedInOwner = async () => {
    if (!activeOwnerUser) return;
    setGoogleBusy(true);
    setGoogleError(null);
    setCustomerNotice(null);
    try {
      const idToken = await activeOwnerUser.getIdToken(true);
      await verifyGoogleTokenForOwnerStudio(
        idToken,
        activeOwnerUser.email,
        activeOwnerUser.displayName,
      );
    } catch (err) {
      setGoogleError(formatFirebaseAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setGoogleBusy(true);
    setGoogleError(null);
    setCustomerNotice(null);

    try {
      const cred = await signInOwnerWithGoogle();
      const idToken = await cred.user.getIdToken();
      await verifyGoogleTokenForOwnerStudio(
        idToken,
        cred.user.email,
        cred.user.displayName,
      );
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as {code?: unknown}).code || '')
          : '';
      if (code === 'auth/redirect-initiated') return;
      setGoogleError(formatFirebaseAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleEmergencyPasscodeSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setEmergencyBusy(true);
    setEmergencyError(null);

    try {
      const res = await fetch('/api/studio/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({password: emergencyPassword, rememberMe}),
      });

      const data = (await res.json()) as Partial<StudioSessionPayload> & {
        error?: string;
        code?: string;
      };

      if (!res.ok || !data.token || typeof data.expiresAt !== 'number') {
        setEmergencyError(data.error || 'Emergency password did not match.');
        return;
      }

      setEmergencyPassword('');
      await onLoginSuccess({
        token: data.token,
        expiresAt: data.expiresAt,
        idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
        idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
        rememberMe: data.rememberMe ?? rememberMe,
      });
    } catch {
      setEmergencyError('Unable to reach the authentication server.');
    } finally {
      setEmergencyBusy(false);
    }
  };

  const handleEmergencyRecovery = async (e: FormEvent) => {
    e.preventDefault();
    setRecoveryStatus(null);
    setEmergencyError(null);

    if (newPassword.trim().length < 6) {
      setEmergencyError('New owner password must be at least 6 characters.');
      return;
    }

    setEmergencyBusy(true);
    try {
      const res = await fetch('/api/studio/recover', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          ownerEmail: ownerEmail.trim(),
          recoveryKey: recoveryKey.trim(),
          newPassword: newPassword.trim(),
        }),
      });
      const data = (await res.json()) as {recovered?: boolean; message?: string; error?: string};
      if (!res.ok || !data.recovered) {
        setEmergencyError(data.error || 'Owner password recovery failed.');
        return;
      }
      setRecoveryStatus(data.message || 'Owner password updated. You can now sign in.');
      setOwnerEmail('');
      setRecoveryKey('');
      setNewPassword('');
      setEmergencyMode('passcode');
    } catch {
      setEmergencyError('Unable to contact password recovery endpoint.');
    } finally {
      setEmergencyBusy(false);
    }
  };

  const handleSignOutCustomerAndRetry = async () => {
    try {
      await signOutCustomer();
      setCustomerNotice(null);
      setGoogleError(null);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="max-w-md mx-auto py-6 sm:py-12 px-4 sm:px-0 space-y-6">
      {/* Return Navigation */}
      <button
        type="button"
        onClick={onBackToStorefront}
        className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4 shrink-0" />
        <span>Return to Storefront</span>
      </button>

      {/* Main Header */}
      <div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-amber-400/35 bg-amber-400/10 text-xs font-semibold text-amber-300 mb-3">
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>Unified Google Authentication</span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white [text-wrap:balance]">
          Sign In with Google
        </h1>
        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          One sign-in for all of Adventure Forge. Authorized studio owners enter Owner Studio; gamers and customers access their library and game downloads.
        </p>
      </div>

      {/* System Notice Banners */}
      {sessionNotice && (
        <div
          role="status"
          className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 flex items-start gap-3 text-xs sm:text-sm text-amber-200"
        >
          <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>{sessionNotice}</span>
        </div>
      )}

      {recoveryStatus && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex items-start gap-3 text-xs sm:text-sm text-emerald-200"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{recoveryStatus}</span>
        </div>
      )}

      {/* Verified Customer Account Notice (when Google account is not an authorized owner) */}
      {customerNotice ? (
        <section className="rounded-2xl border-2 border-emerald-500/40 bg-[#0E1116] p-6 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <User className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-white">
                Customer Account Active
              </h2>
              <p className="text-xs text-zinc-300 mt-1 leading-relaxed">
                Signed in as <span className="font-semibold text-emerald-300">{customerNotice.email}</span>.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 leading-relaxed space-y-1">
            <p>
              Your Google account is now active as a customer. You have access to your Customer Library and Payhip downloads.
            </p>
            <p className="text-zinc-400 text-[11px] pt-1 border-t border-emerald-500/20">
              (Owner Studio administration is restricted to authorized studio owner emails.)
            </p>
          </div>

          <div className="space-y-2 pt-2">
            {onNavigateToCustomerLibrary && (
              <button
                type="button"
                onClick={onNavigateToCustomerLibrary}
                className="w-full min-h-[48px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07080A] text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Library className="w-4 h-4 shrink-0" />
                <span>Open My Customer Library</span>
              </button>
            )}

            {onNavigateToAccount && (
              <button
                type="button"
                onClick={onNavigateToAccount}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <User className="w-4 h-4 shrink-0" />
                <span>View Customer Account</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSignOutCustomerAndRetry}
              className="w-full min-h-[44px] rounded-xl border border-white/10 text-xs font-medium text-zinc-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
            >
              Sign out &amp; switch Google account
            </button>
          </div>
        </section>
      ) : (
        /* Primary Login Card: Prominent Google Sign-In */
        <section className="obsidian-surface rounded-3xl border border-amber-400/25 p-6 sm:p-7 space-y-5 shadow-2xl">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-300 shrink-0" />
              <h2 className="font-display text-lg font-bold text-white">
                Continue with Google
              </h2>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Fast, secure authentication. No passwords to enter or manage. Works on all desktop and mobile browsers.
            </p>
          </div>

          {googleError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200 leading-relaxed"
            >
              {googleError}
            </div>
          )}

          {activeOwnerUser && (
            <button
              type="button"
              disabled={googleBusy}
              onClick={handleContinueSignedInOwner}
              className="w-full min-h-[48px] rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-60 text-amber-100 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <KeyRound className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="truncate">
                Continue to Owner Studio ({activeOwnerUser.email})
              </span>
            </button>
          )}

          {/* Prominent Google Sign-In Action Button */}
          <button
            type="button"
            disabled={googleBusy}
            onClick={handleGoogleSignIn}
            className="w-full min-h-[52px] rounded-xl bg-white hover:bg-zinc-100 disabled:opacity-60 text-[#1F1F1F] font-semibold text-sm sm:text-base flex items-center justify-center gap-3 transition-all shadow-lg hover:shadow-xl cursor-pointer active:scale-[0.99]"
            aria-label="Continue with Google"
          >
            {/* Official Google 'G' icon */}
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
            <span>
              {googleBusy
                ? 'Connecting to Google...'
                : activeOwnerUser
                  ? 'Switch Google Account'
                  : 'Continue with Google'}
            </span>
          </button>

          {/* Persistent Device Session Checkbox */}
          <div className="pt-2">
            <label className="inline-flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="w-4 h-4 accent-amber-400 rounded"
              />
              <span>Remember me on this device (stays signed in)</span>
            </label>
          </div>

          {/* Role Explanation Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-3 border-t border-white/[0.08] text-xs">
            <div className="rounded-xl border border-amber-400/20 bg-amber-500/5 p-3">
              <span className="font-semibold text-amber-300 block mb-1">Studio Owner</span>
              <p className="text-zinc-400 leading-relaxed text-[11px]">
                Authorized owner accounts automatically open the full Owner Studio administration dashboard.
              </p>
            </div>
            <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/5 p-3">
              <span className="font-semibold text-emerald-300 block mb-1">Gamers &amp; Customers</span>
              <p className="text-zinc-400 leading-relaxed text-[11px]">
                Customer accounts unlock purchases, Payhip downloads, and your personalized games library.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Emergency Passcode & Recovery Drawer (Unobtrusive & Collapsible) */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116]/80 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowEmergency((prev) => !prev)}
          className="w-full min-h-[48px] px-5 py-3 flex items-center justify-between text-xs font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <KeyRound className="w-3.5 h-3.5 text-zinc-500" />
            <span>Owner Emergency Passcode &amp; Recovery</span>
          </span>
          {showEmergency ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </button>

        {showEmergency && (
          <div className="p-5 pt-2 border-t border-white/[0.06] space-y-4">
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              If Google Sign-In is unavailable or you need to recover administrative credentials via server secrets (<code className="font-mono text-zinc-300">STUDIO_OWNER_EMAIL</code> and <code className="font-mono text-zinc-300">STUDIO_RECOVERY_SECRET</code>), use the emergency options below.
            </p>

            {emergencyError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200"
              >
                {emergencyError}
              </div>
            )}

            {emergencyMode === 'passcode' ? (
              <form onSubmit={handleEmergencyPasscodeSignIn} className="space-y-3">
                <div>
                  <label
                    htmlFor="emergency-owner-passcode"
                    className="block text-xs font-medium text-zinc-300 mb-1"
                  >
                    Emergency Owner Passcode
                  </label>
                  <div className="relative">
                    <input
                      id="emergency-owner-passcode"
                      type={showEmergencyPassword ? 'text' : 'password'}
                      value={emergencyPassword}
                      onChange={(e) => setEmergencyPassword(e.target.value)}
                      required
                      placeholder="Enter owner passcode"
                      className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] pl-3.5 pr-12 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowEmergencyPassword((p) => !p)}
                      aria-label={showEmergencyPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
                    >
                      {showEmergencyPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={emergencyBusy}
                    className="min-h-[42px] px-4 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/40 text-amber-200 text-xs font-semibold disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {emergencyBusy ? 'Verifying...' : 'Sign In with Passcode'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEmergencyError(null);
                      setEmergencyMode('recover');
                    }}
                    className="text-xs text-sky-400 hover:text-sky-300 min-h-[44px] px-2 flex items-center cursor-pointer"
                  >
                    Recover Passcode
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleEmergencyRecovery} className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    Emergency Owner Recovery
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEmergencyError(null);
                      setEmergencyMode('passcode');
                    }}
                    className="text-xs text-zinc-400 hover:text-white min-h-[44px] px-2 flex items-center cursor-pointer"
                  >
                    Back to Passcode
                  </button>
                </div>

                <input
                  type="email"
                  required
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  placeholder="Configured Owner Email (STUDIO_OWNER_EMAIL)"
                  className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                />

                <input
                  type="password"
                  required
                  value={recoveryKey}
                  onChange={(e) => setRecoveryKey(e.target.value)}
                  placeholder="Recovery Secret (STUDIO_RECOVERY_SECRET)"
                  className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                />

                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New Owner Passcode (min 6 characters)"
                  className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                />

                <button
                  type="submit"
                  disabled={emergencyBusy}
                  className="w-full min-h-[42px] rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-xs font-semibold disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {emergencyBusy ? 'Resetting...' : 'Reset Passcode via Server Secret'}
                </button>
              </form>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
