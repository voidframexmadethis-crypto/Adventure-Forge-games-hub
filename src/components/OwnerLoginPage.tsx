import {useState} from 'react';
import type {FormEvent} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  LifeBuoy,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {IntegrationReadiness} from '../../shared/types.ts';
import {
  isWebAuthnSupported,
  loginOwnerWithPasscode,
  loginOwnerWithPasskey,
  openOwnerStudioWithName,
  recoverOwnerPasscode,
  setupOwnerPasscode,
  type StudioSessionPayload,
} from '../lib/localAuth.ts';

export type {StudioSessionPayload};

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
  const needsInitialSetup = Boolean(
    integrations && !integrations.studioPasswordConfigured && !integrations.studioEnvOverride,
  );
  const [mode, setMode] = useState<'login' | 'setup' | 'recover'>(() =>
    needsInitialSetup ? 'setup' : 'login',
  );
  const [ownerName, setOwnerName] = useState('');
  const [showPasscodeForm, setShowPasscodeForm] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [recoveryNewPassword, setRecoveryNewPassword] = useState('');
  const [setupRecoveryCode, setSetupRecoveryCode] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const webAuthnAvailable = isWebAuthnSupported();
  const effectiveMode = needsInitialSetup && mode === 'login' ? 'setup' : mode;

  const handleNameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessNotice(null);
    if (!ownerName.trim()) {
      setError('Enter your name to open Owner Studio.');
      return;
    }
    setBusy(true);
    try {
      const session = await openOwnerStudioWithName(ownerName.trim());
      await onLoginSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open Owner Studio.');
    } finally {
      setBusy(false);
    }
  };

  const handlePasscodeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessNotice(null);

    if (effectiveMode === 'setup') {
      if (passcode.trim().length < 6) {
        setError('Choose an owner passcode of at least 6 characters.');
        return;
      }
      if (passcode !== confirmPasscode) {
        setError('Passcodes do not match.');
        return;
      }
      if (setupRecoveryCode.trim() && setupRecoveryCode.trim().length < 6) {
        setError('Recovery passphrase must be at least 6 characters (or leave blank to auto-generate one).');
        return;
      }
    } else if (!passcode) {
      setError('Enter your Owner Studio passcode.');
      return;
    }

    setBusy(true);
    try {
      const session =
        effectiveMode === 'setup'
          ? await setupOwnerPasscode(
              passcode.trim(),
              rememberMe,
              setupRecoveryCode.trim() || undefined,
            )
          : await loginOwnerWithPasscode(passcode, rememberMe);
      setPasscode('');
      setConfirmPasscode('');
      setSetupRecoveryCode('');
      await onLoginSuccess(session);
    } catch (err) {
      const errWithCode = err as Error & {code?: string};
      if (errWithCode?.code === 'OWNER_PASSWORD_NOT_SET') {
        setMode('setup');
        setError(null);
        setSuccessNotice('No Owner passcode has been set yet. Create your passcode below.');
        return;
      }
      setError(err instanceof Error ? err.message : 'Owner Studio sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePasskeySignIn = async () => {
    setError(null);
    setSuccessNotice(null);
    setBusy(true);
    try {
      const session = await loginOwnerWithPasskey(rememberMe);
      await onLoginSuccess(session);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Face ID / Touch ID passkey sign-in failed.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessNotice(null);
    setBusy(true);
    try {
      const message = await recoverOwnerPasscode({
        ownerEmail: recoveryEmail.trim(),
        recoveryKey: recoveryKey.trim(),
        newPassword: recoveryNewPassword.trim(),
      });
      setRecoveryEmail('');
      setRecoveryKey('');
      setRecoveryNewPassword('');
      setSuccessNotice(message);
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Owner passcode recovery failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-6 sm:py-12 px-4 sm:px-0 space-y-6">
      <button
        type="button"
        onClick={onBackToStorefront}
        className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4 shrink-0" />
        <span>Return to Storefront</span>
      </button>

      <div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-amber-400/35 bg-amber-400/10 text-xs font-semibold text-amber-300 mb-3">
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>Owner Studio Portal</span>
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
          {!showPasscodeForm
            ? 'Owner Studio'
            : effectiveMode === 'setup'
              ? 'Configure Owner Passcode'
              : effectiveMode === 'recover'
                ? 'Recover Owner Access'
                : 'Owner Studio Sign In'}
        </h1>
        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          {!showPasscodeForm
            ? 'Type your name and open your studio. No email and no password.'
            : effectiveMode === 'setup'
              ? 'Create your Owner Studio passcode directly here—no server setup or API variables required.'
              : effectiveMode === 'recover'
                ? 'Enter your Owner recovery passphrase or backup key to set a new Owner passcode and revoke older sessions.'
                : 'Sign in with your Owner Passcode or iPhone Face ID / Touch ID Passkey.'}
        </p>
      </div>

      {sessionNotice && (
        <div
          role="status"
          className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 text-xs sm:text-sm text-amber-200"
        >
          {sessionNotice}
        </div>
      )}

      {successNotice && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs sm:text-sm text-emerald-200 flex items-start gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span>{successNotice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs sm:text-sm text-rose-200 flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {!showPasscodeForm && (
        <section className="obsidian-surface rounded-3xl border border-amber-400/30 p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-300 shrink-0" />
            <h2 className="font-display text-lg font-bold text-white">Your name</h2>
          </div>

          <form onSubmit={handleNameSubmit} className="space-y-4">
            <div>
              <label htmlFor="owner-name" className="block text-xs font-medium text-zinc-300 mb-1">
                Owner name
              </label>
              <input
                id="owner-name"
                type="text"
                required
                maxLength={60}
                autoComplete="name"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="Your name"
                className="w-full min-h-[46px] rounded-xl border border-amber-400/40 bg-[#07080A] px-4 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[50px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-[#07080A] font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg"
            >
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>{busy ? 'Opening...' : 'Enter Owner Studio'}</span>
            </button>
          </form>

          <p className="text-[11px] text-zinc-500 leading-relaxed">
            This opens your studio on this device and keeps you signed in for 30 days.
            Anyone with this link can enter, so keep it to yourself.
          </p>

          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowPasscodeForm(true);
            }}
            className="text-xs font-medium text-amber-300 hover:text-amber-200 cursor-pointer min-h-[44px]"
          >
            Use a passcode instead
          </button>
        </section>
      )}

      {showPasscodeForm && (effectiveMode !== 'recover' ? (
        <section className="obsidian-surface rounded-3xl border border-amber-400/30 p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-300 shrink-0" />
              <h2 className="font-display text-lg font-bold text-white">
                {effectiveMode === 'setup' ? 'First-Time Owner Setup' : 'Owner Verification'}
              </h2>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>HttpOnly Session</span>
            </span>
          </div>

          <form onSubmit={handlePasscodeSubmit} className="space-y-4">
            <div>
              <label htmlFor="owner-passcode" className="block text-xs font-medium text-zinc-300 mb-1">
                {effectiveMode === 'setup' ? 'New Owner Passcode (min 6 characters)' : 'Owner Passcode'}
              </label>
              <div className="relative">
                <input
                  id="owner-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  required
                  minLength={effectiveMode === 'setup' ? 6 : 1}
                  autoComplete={effectiveMode === 'setup' ? 'new-password' : 'current-password'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder={
                    effectiveMode === 'setup' ? 'Choose a strong passcode' : 'Enter your Owner passcode'
                  }
                  className="w-full min-h-[46px] rounded-xl border border-amber-400/40 bg-[#07080A] pl-4 pr-12 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {effectiveMode === 'setup' && (
              <>
                <div>
                  <label
                    htmlFor="owner-passcode-confirm"
                    className="block text-xs font-medium text-zinc-300 mb-1"
                  >
                    Confirm Owner Passcode
                  </label>
                  <input
                    id="owner-passcode-confirm"
                    type={showPasscode ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    placeholder="Re-enter Owner passcode"
                    className="w-full min-h-[46px] rounded-xl border border-amber-400/40 bg-[#07080A] px-4 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
                <div>
                  <label
                    htmlFor="owner-recovery-phrase"
                    className="block text-xs font-medium text-zinc-300 mb-1"
                  >
                    Recovery Passphrase (optional — auto-generated if blank)
                  </label>
                  <input
                    id="owner-recovery-phrase"
                    type="text"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={setupRecoveryCode}
                    onChange={(e) => setSetupRecoveryCode(e.target.value)}
                    placeholder="Optional phrase (min 6 chars) to reset passcode later"
                    className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#07080A] px-4 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
              </>
            )}

            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 accent-amber-400 rounded"
                />
                <span>Keep me signed in (30 days)</span>
              </label>

              {effectiveMode === 'login' && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('recover');
                  }}
                  className="text-xs font-medium text-amber-300 hover:text-amber-200 cursor-pointer min-h-[44px]"
                >
                  Recover passcode
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[50px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-[#07080A] font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg"
            >
              <KeyRound className="w-4 h-4 shrink-0" />
              <span>
                {busy
                  ? 'Verifying...'
                  : effectiveMode === 'setup'
                    ? 'Save Passcode & Open Studio'
                    : 'Sign In to Owner Studio'}
              </span>
            </button>
          </form>

          {effectiveMode === 'login' && (
            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <button
                type="button"
                disabled={busy || !webAuthnAvailable}
                onClick={() => void handlePasskeySignIn()}
                className="w-full min-h-[48px] rounded-xl border border-sky-400/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-50 text-sky-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Fingerprint className="w-4 h-4 shrink-0" />
                <span>
                  {integrations?.studioPasskeyEnrolled
                    ? 'Sign In with Face ID / Touch ID Passkey'
                    : 'Sign In with Enrolled Passkey'}
                </span>
              </button>
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                {webAuthnAvailable
                  ? integrations?.studioPasskeyEnrolled
                    ? 'WebAuthn ECDSA / RSA signature challenges are verified cryptographically by the server.'
                    : 'Enroll an iPhone Face ID or Touch ID passkey inside Studio → Security after signing in.'
                  : 'WebAuthn passkeys are unavailable in this browser; use your Owner passcode.'}
              </p>
            </div>
          )}
        </section>
      ) : (
        <section className="obsidian-surface rounded-3xl border border-amber-400/30 p-6 space-y-5">
          <div className="flex items-center gap-2">
            <LifeBuoy className="w-4 h-4 text-amber-300 shrink-0" />
            <h2 className="font-display text-lg font-bold text-white">Reset Owner Passcode</h2>
          </div>

          <form onSubmit={handleRecoverySubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                Recovery Passphrase or Backup Key
              </label>
              <input
                type="password"
                required
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                placeholder="Enter your recovery passphrase or AF-XXXX key"
                className="w-full min-h-[44px] rounded-xl border border-white/15 bg-[#07080A] px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">
                New Owner Passcode (min 6 characters)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={recoveryNewPassword}
                onChange={(e) => setRecoveryNewPassword(e.target.value)}
                placeholder="New Owner passcode"
                className="w-full min-h-[44px] rounded-xl border border-white/15 bg-[#07080A] px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1">
                Owner Email (only if using optional server email recovery)
              </label>
              <input
                type="email"
                value={recoveryEmail}
                onChange={(e) => setRecoveryEmail(e.target.value)}
                placeholder="Optional"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="flex gap-2.5">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[46px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-[#07080A] font-bold text-sm cursor-pointer"
              >
                {busy ? 'Resetting...' : 'Reset Owner Passcode'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setMode('login');
                }}
                className="min-h-[46px] px-4 rounded-xl border border-white/15 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
              >
                Back
              </button>
            </div>
          </form>
        </section>
      ))}

      {showPasscodeForm && (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setMode('login');
            setShowPasscodeForm(false);
          }}
          className="text-xs font-medium text-zinc-400 hover:text-white cursor-pointer min-h-[44px]"
        >
          Back to name entry
        </button>
      )}

      {(onNavigateToAccount || onNavigateToCustomerLibrary) && (
        <div className="text-center text-xs text-zinc-500">
          Bought an app before?{' '}
          <button
            type="button"
            onClick={onNavigateToAccount || onNavigateToCustomerLibrary}
            className="text-amber-300 hover:text-amber-200 underline cursor-pointer"
          >
            Get your purchase
          </button>
        </div>
      )}
    </div>
  );
}
