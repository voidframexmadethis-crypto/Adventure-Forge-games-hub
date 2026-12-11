import {useEffect, useState} from 'react';
import type {FormEvent} from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  Mail,
  ShieldAlert,
} from 'lucide-react';
import type {IntegrationReadiness} from '../../shared/types.ts';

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
}

function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const bin = atob(base64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

export function OwnerLoginPage({
  integrations,
  sessionNotice,
  onLoginSuccess,
  onBackToStorefront,
}: OwnerLoginPageProps) {
  const [mode, setMode] = useState<'login' | 'recover' | 'setup'>(() =>
    integrations && integrations.studioPasswordConfigured === false ? 'setup' : 'login',
  );
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [platformAuthAvailable, setPlatformAuthAvailable] = useState<boolean | null>(null);
  const [passkeyNotice, setPasskeyNotice] = useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);

  // Recovery form state
  const [ownerEmail, setOwnerEmail] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<string | null>(null);

  useEffect(() => {
    if (integrations && integrations.studioPasswordConfigured === false && mode === 'login') {
      setMode('setup');
    } else if (integrations && integrations.studioPasswordConfigured === true && mode === 'setup') {
      setMode('login');
    }
  }, [integrations, mode]);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable
    ) {
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
        .then((ok) => setPlatformAuthAvailable(ok))
        .catch(() => setPlatformAuthAvailable(false));
    } else {
      setPlatformAuthAvailable(false);
    }
  }, []);

  const handleFirstTimeSetup = async (e: FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    setPasskeyNotice(null);

    try {
      const res = await fetch('/api/studio/setup', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({password, rememberMe}),
      });
      const data = (await res.json()) as Partial<StudioSessionPayload> & {
        error?: string;
        code?: string;
      };
      if (res.status === 409 || data.code === 'OWNER_PASSWORD_ALREADY_SET') {
        setMode('login');
        setAuthError('An owner password is already saved. Sign in with it below.');
        return;
      }
      if (!res.ok || !data.token || typeof data.expiresAt !== 'number') {
        setAuthError(data.error || 'Could not save owner password.');
        return;
      }
      setPassword('');
      await onLoginSuccess({
        token: data.token,
        expiresAt: data.expiresAt,
        idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
        idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
        rememberMe: data.rememberMe ?? rememberMe,
      });
    } catch {
      setAuthError('Unable to reach the authentication server. Try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    setPasskeyNotice(null);

    try {
      const res = await fetch('/api/studio/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({password, rememberMe}),
      });
      const data = (await res.json()) as Partial<StudioSessionPayload> & {
        error?: string;
        code?: string;
      };
      if (data.code === 'OWNER_PASSWORD_NOT_SET') {
        setMode('setup');
        setAuthError(null);
        return;
      }
      if (!res.ok || !data.token || typeof data.expiresAt !== 'number') {
        setAuthError(data.error || 'Owner authentication failed.');
        return;
      }
      setPassword('');
      await onLoginSuccess({
        token: data.token,
        expiresAt: data.expiresAt,
        idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
        idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
        rememberMe: data.rememberMe ?? rememberMe,
      });
    } catch {
      setAuthError('Unable to reach the authentication server. Try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasskeySignIn = async () => {
    setPasskeyNotice(null);
    setAuthError(null);

    if (!window.PublicKeyCredential || !navigator.credentials) {
      setPasskeyNotice('WebAuthn Passkeys are not supported in this browser.');
      return;
    }

    setPasskeyBusy(true);
    try {
      const challengeRes = await fetch('/api/studio/webauthn/challenge', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({mode: 'authenticate'}),
      });
      const challengeData = (await challengeRes.json()) as {
        challengeId: string;
        challenge: string;
        rpId: string;
        allowCredentialIds: string[];
      };

      if (!Array.isArray(challengeData.allowCredentialIds) || challengeData.allowCredentialIds.length === 0) {
        setPasskeyNotice(
          'No Face ID or Touch ID passkey is enrolled yet. Sign in with your owner password first, then register your device passkey inside Studio Security.',
        );
        return;
      }

      const assertion = (await navigator.credentials.get({
        publicKey: {
          challenge: base64UrlToBuffer(challengeData.challenge),
          rpId: challengeData.rpId,
          allowCredentials: challengeData.allowCredentialIds.map((id) => ({
            id: base64UrlToBuffer(id),
            type: 'public-key',
          })),
          userVerification: 'required',
          timeout: 60000,
        },
      })) as PublicKeyCredential | null;

      if (!assertion) {
        setPasskeyNotice('Face ID / Passkey prompt was cancelled.');
        return;
      }

      const authResponse = assertion.response as AuthenticatorAssertionResponse;
      const verifyRes = await fetch('/api/studio/webauthn/verify', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          challengeId: challengeData.challengeId,
          credentialId: bufferToBase64Url(assertion.rawId),
          clientDataJSON: bufferToBase64Url(authResponse.clientDataJSON),
          authenticatorData: bufferToBase64Url(authResponse.authenticatorData),
          signature: bufferToBase64Url(authResponse.signature),
        }),
      });

      const verifyData = (await verifyRes.json()) as Partial<StudioSessionPayload> & {
        error?: string;
        message?: string;
      };
      if (!verifyRes.ok || !verifyData.token || typeof verifyData.expiresAt !== 'number') {
        setPasskeyNotice(
          verifyData.error || verifyData.message || 'Passkey cryptographic verification failed.',
        );
        return;
      }

      await onLoginSuccess({
        token: verifyData.token,
        expiresAt: verifyData.expiresAt,
        idleExpiresAt: verifyData.idleExpiresAt ?? verifyData.expiresAt,
        idleTimeoutMs: verifyData.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
        rememberMe: verifyData.rememberMe ?? true,
      });
    } catch (err) {
      setPasskeyNotice(
        err instanceof Error
          ? `Passkey sign-in did not complete: ${err.message}`
          : 'Passkey sign-in did not complete.',
      );
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handlePasswordRecovery = async (e: FormEvent) => {
    e.preventDefault();
    setRecoveryStatus(null);
    setAuthError(null);

    if (newPassword.trim().length < 6) {
      setAuthError('New owner password must be at least 6 characters.');
      return;
    }

    setRecoveryBusy(true);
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
        setAuthError(data.error || 'Owner password recovery failed.');
        return;
      }
      setRecoveryStatus(data.message || 'Owner password updated. Sign in with your new password.');
      setOwnerEmail('');
      setRecoveryKey('');
      setNewPassword('');
      setMode('login');
    } catch {
      setAuthError('Unable to contact password recovery endpoint.');
    } finally {
      setRecoveryBusy(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto py-4 sm:py-8 space-y-6">
      <button
        type="button"
        onClick={onBackToStorefront}
        className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4 shrink-0" />
        <span>Return to Storefront</span>
      </button>

      <div>
        <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span>Private Owner Authentication</span>
        </div>
        <h1 className="mt-1.5 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white [text-wrap:balance]">
          {mode === 'setup' ? 'Set Up Owner Studio' : 'Owner Studio Login'}
        </h1>
        <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
          {mode === 'setup'
            ? 'Create your Owner Studio password once. Your device stays signed in automatically so you can open Owner Studio quickly.'
            : 'Restricted administration gate for Adventure Forge. Keep me signed in stays active for 30 days on this device.'}
        </p>
      </div>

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

      {mode === 'setup' ? (
        <section className="rounded-2xl border-2 border-amber-400/40 bg-[#0E1116] p-5 sm:p-6">
          <form onSubmit={handleFirstTimeSetup} className="space-y-4">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-5 h-5 text-amber-300 shrink-0" />
              <h2 className="font-display text-lg font-semibold text-white">
                Create &amp; Save Owner Password
              </h2>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              No confirm box needed—tap the eye icon to double-check your password before saving. Your browser can save it for instant autofill next time.
            </p>

            {authError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200 leading-relaxed"
              >
                {authError}
              </div>
            )}

            <input
              type="text"
              name="username"
              autoComplete="username"
              value="owner@adventureforge.studio"
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />

            <div>
              <label htmlFor="owner-setup-password" className="block text-xs font-medium text-zinc-300 mb-1.5">
                New Owner Password (minimum 6 characters)
              </label>
              <div className="relative">
                <input
                  id="owner-setup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your chosen owner password"
                  className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] pl-3.5 pr-12 text-base sm:text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <label className="inline-flex items-center gap-2.5 text-xs sm:text-sm text-zinc-200 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="w-4 h-4 accent-amber-400"
              />
              <span>Keep me signed in on this device (no re-login on refresh)</span>
            </label>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full min-h-[50px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-sm sm:text-base font-bold text-[#07080A] transition-colors cursor-pointer"
            >
              {authBusy ? 'Saving & Signing In...' : 'Save Password & Enter Owner Studio'}
            </button>
          </form>
        </section>
      ) : mode === 'login' ? (
        <>
          {/* Face ID / Touch ID Passkey Card */}
          <section className="rounded-2xl border border-sky-400/25 bg-[#0E1116] p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl border border-sky-400/25 bg-sky-500/10 flex items-center justify-center shrink-0">
                <Fingerprint className="w-5 h-5 text-sky-400" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display text-base font-semibold text-white">
                  Face ID / Touch ID Passkey
                </h2>
                <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                  Cryptographic WebAuthn sign-in verified on-device via Secure Enclave. No biometric data is ever transmitted or stored.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
              <span>Authenticator:</span>
              <span className={platformAuthAvailable ? 'text-emerald-400 font-medium' : 'text-zinc-300'}>
                {platformAuthAvailable === null
                  ? 'Checking device...'
                  : platformAuthAvailable
                    ? 'Face ID / Touch ID Ready'
                    : 'Standard WebAuthn Browser'}
              </span>
              <span aria-hidden="true">·</span>
              <span className={integrations?.studioPasskeyEnrolled ? 'text-sky-300' : 'text-zinc-400'}>
                {integrations?.studioPasskeyEnrolled ? 'Passkey Enrolled' : 'Not Yet Enrolled'}
              </span>
            </div>

            {passkeyNotice && (
              <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3.5 text-xs text-amber-200 leading-relaxed">
                {passkeyNotice}
              </div>
            )}

            <button
              type="button"
              disabled={passkeyBusy}
              onClick={handlePasskeySignIn}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-sky-400/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-60 text-sm font-semibold text-sky-200 transition-colors cursor-pointer"
            >
              <Fingerprint className="w-4 h-4 shrink-0" />
              <span>{passkeyBusy ? 'Verifying Passkey...' : 'Sign In with Face ID / Passkey'}</span>
            </button>
          </section>

          {/* Password Authentication Card (Supports Browser AutoFill + Persistent Session) */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5 sm:p-6">
            <form onSubmit={handlePasswordSignIn} className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <KeyRound className="w-5 h-5 text-amber-300 shrink-0" />
                  <h2 className="font-display text-lg font-semibold text-white">
                    Owner Password Sign-In
                  </h2>
                </div>
              </div>

              {authError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200 leading-relaxed"
                >
                  {authError}
                </div>
              )}

              <input
                type="text"
                name="username"
                autoComplete="username"
                value="owner@adventureforge.studio"
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                className="sr-only"
              />

              <div>
                <label htmlFor="owner-login-password" className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Owner Password
                </label>
                <div className="relative">
                  <input
                    id="owner-login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter owner password"
                    className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] pl-3.5 pr-12 text-base sm:text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="inline-flex items-center gap-2.5 text-xs sm:text-sm text-zinc-200 cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 accent-amber-400"
                />
                <span>Keep me signed in on this device</span>
              </label>

              <button
                type="submit"
                disabled={authBusy}
                className="w-full min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-sm font-bold text-[#07080A] transition-colors cursor-pointer"
              >
                {authBusy ? 'Authenticating...' : 'Sign In to Owner Studio'}
              </button>

              <div className="pt-3 border-t border-white/[0.07] flex items-center justify-between gap-3 text-xs">
                <span className="text-zinc-500">Customer accounts cannot elevate to owner.</span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setMode('recover');
                  }}
                  className="min-h-[44px] px-2 font-medium text-sky-400 hover:text-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Recover Password
                </button>
              </div>
            </form>
          </section>
        </>
      ) : (
        /* Out-of-Band Owner Password Recovery Card */
        <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5 sm:p-6">
          <form onSubmit={handlePasswordRecovery} className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Mail className="w-5 h-5 text-sky-400 shrink-0" />
                <h2 className="font-display text-lg font-semibold text-white">
                  Owner Password Recovery
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  setMode('login');
                }}
                className="min-h-[44px] px-2 text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
              >
                Back to Sign In
              </button>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              {integrations?.studioEnvOverride
                ? 'Login is currently locked to the STUDIO_OWNER_PASSCODE server secret. Update STUDIO_OWNER_PASSCODE directly in your server Secrets settings to change it.'
                : integrations?.studioRecoveryConfigured
                  ? 'Verify your registered owner email and server recovery key to rotate your Owner Studio password and invalidate existing sessions.'
                  : 'Automated owner recovery uses STUDIO_OWNER_EMAIL and STUDIO_RECOVERY_SECRET configured in server Secrets. You can also set STUDIO_OWNER_PASSCODE in server Secrets at any time to regain immediate access.'}
            </p>

            {authError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200 leading-relaxed"
              >
                {authError}
              </div>
            )}

            <div>
              <label htmlFor="rec-owner-email" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Owner Email (matches STUDIO_OWNER_EMAIL)
              </label>
              <input
                id="rec-owner-email"
                type="email"
                required
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                placeholder="owner@yourdomain.com"
                className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label htmlFor="rec-secret-key" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Server Recovery Key (matches STUDIO_RECOVERY_SECRET)
              </label>
              <input
                id="rec-secret-key"
                type="password"
                required
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value)}
                placeholder="Enter server recovery secret"
                className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label htmlFor="rec-new-pass" className="block text-xs font-medium text-zinc-300 mb-1.5">
                New Owner Password (minimum 6 characters)
              </label>
              <div className="relative">
                <input
                  id="rec-new-pass"
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] pl-3.5 pr-12 text-base sm:text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={recoveryBusy}
              className="w-full min-h-[48px] rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-sm font-bold text-[#07080A] transition-colors cursor-pointer"
            >
              {recoveryBusy ? 'Verifying Recovery...' : 'Reset Owner Password'}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
