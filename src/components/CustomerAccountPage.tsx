import {useEffect, useState} from 'react';
import type {FormEvent} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Library,
  LogOut,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import type {
  CustomerAccountRecord,
  CustomerPurchaseMatch,
  IntegrationReadiness,
  PublicGameListing,
} from '../../shared/types.ts';
import {
  changeCustomerPasscode,
  deleteCustomerPasskey,
  enrollCustomerPasskey,
  isWebAuthnSupported,
  loginCustomerWithPasscode,
  loginCustomerWithPasskey,
  logoutCustomerSession,
  registerCustomerWithPasscode,
  revokeAllCustomerSessions,
  verifyCustomerPurchaseTxn,
  type PasskeyMeta,
} from '../lib/localAuth.ts';
import {useDeviceCompatibility} from '../hooks/useDeviceCompatibility.ts';

interface CustomerAccountPageProps {
  integrations: IntegrationReadiness | null;
  customerUser: CustomerAccountRecord | null;
  customerToken: string | null;
  customerPasskeys: PasskeyMeta[];
  customerPurchases: CustomerPurchaseMatch[];
  unlockedGames: PublicGameListing[];
  purchasesLoading: boolean;
  cloudProfileSynced: boolean;
  onRefreshCustomer: (overrideToken?: string) => Promise<void>;
  onCustomerAuthenticated: (payload: {
    customer: CustomerAccountRecord;
    token?: string;
    passkeys: PasskeyMeta[];
  }) => Promise<void>;
  onCustomerSignedOut: () => void;
  onPasskeysUpdated: (passkeys: PasskeyMeta[], customer?: CustomerAccountRecord) => void;
  onOpenLibrary: () => void;
  onSelectGame: (gameId: string) => void;
}

type AccountTab = 'signin' | 'library' | 'history' | 'settings';

export function CustomerAccountPage({
  customerUser,
  customerToken,
  customerPasskeys,
  customerPurchases,
  unlockedGames,
  purchasesLoading,
  onRefreshCustomer,
  onCustomerAuthenticated,
  onCustomerSignedOut,
  onPasskeysUpdated,
  onOpenLibrary,
  onSelectGame,
}: CustomerAccountPageProps) {
  const device = useDeviceCompatibility();
  const isSignedIn = Boolean(customerUser);

  const [tab, setTab] = useState<AccountTab>(() => (isSignedIn ? 'library' : 'signin'));
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  const [txnClaimInput, setTxnClaimInput] = useState('');
  const [claimingTxn, setClaimingTxn] = useState(false);

  const [passkeyLabel, setPasskeyLabel] = useState('iPhone Face ID Passkey');
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');

  const [statusMessage, setStatusMessage] = useState<{
    tone: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const webAuthnAvailable = isWebAuthnSupported();

  useEffect(() => {
    if (isSignedIn && tab === 'signin') {
      setTab('library');
    } else if (!isSignedIn && (tab === 'library' || tab === 'history')) {
      setTab('signin');
    }
  }, [isSignedIn, tab]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const session =
        authMode === 'register'
          ? await registerCustomerWithPasscode({
              displayName: displayName.trim(),
              email: email.trim(),
              passcode,
              rememberMe,
            })
          : await loginCustomerWithPasscode({
              email: email.trim(),
              passcode,
              rememberMe,
            });
      setDisplayName('');
      setEmail('');
      setPasscode('');
      await onCustomerAuthenticated({
        customer: session.customer,
        token: session.token,
        passkeys: session.passkeys || [],
      });
      setStatusMessage({
        tone: 'success',
        text:
          authMode === 'register'
            ? `Customer account created for ${session.customer.email}.`
            : `Signed in as ${session.customer.email}.`,
      });
      setTab('library');
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Customer authentication failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const session = await loginCustomerWithPasskey(email.trim() || undefined, rememberMe);
      setEmail('');
      setPasscode('');
      await onCustomerAuthenticated({
        customer: session.customer,
        token: session.token,
        passkeys: session.passkeys || [],
      });
      setStatusMessage({
        tone: 'success',
        text: `Face ID / Passkey verified for ${session.customer.email}.`,
      });
      setTab('library');
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Passkey sign-in failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      await logoutCustomerSession(customerToken);
      onCustomerSignedOut();
      setTab('signin');
      setStatusMessage({
        tone: 'info',
        text: 'Signed out of your customer account.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevokeAllDevices = async () => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      await revokeAllCustomerSessions(customerToken, false);
      onCustomerSignedOut();
      setTab('signin');
      setStatusMessage({
        tone: 'info',
        text: 'All customer sessions have been revoked across devices. Sign in again.',
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to revoke sessions.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaimPurchaseTxn = async (e: FormEvent) => {
    e.preventDefault();
    if (!txnClaimInput.trim()) return;
    setClaimingTxn(true);
    setStatusMessage(null);
    try {
      const res = await verifyCustomerPurchaseTxn(txnClaimInput.trim(), customerToken);
      setTxnClaimInput('');
      await onRefreshCustomer();
      setStatusMessage({
        tone: 'success',
        text: `Receipt verified! "${res.gameTitle}" is now unlocked in your library.`,
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not verify Payhip Transaction ID.',
      });
    } finally {
      setClaimingTxn(false);
    }
  };

  const handleAuthorizedDownload = async (game: PublicGameListing) => {
    setDownloadingId(game.id);
    setStatusMessage(null);
    try {
      const headers: Record<string, string> = {};
      if (customerToken) headers.Authorization = `Bearer ${customerToken}`;
      const res = await fetch(`/api/library/download/${encodeURIComponent(game.id)}`, {
        headers,
        credentials: 'include',
      });
      const data = (await res.json()) as {
        entitled?: boolean;
        downloadUrl?: string;
        message?: string;
        code?: string;
      };
      if (res.ok && data.entitled && data.downloadUrl) {
        window.location.assign(data.downloadUrl);
        return;
      }
      setStatusMessage({
        tone: 'error',
        text:
          data.message ||
          `Download authorization failed for "${game.title}". Verify your Payhip purchase receipt first.`,
      });
    } catch {
      setStatusMessage({
        tone: 'error',
        text: 'Unable to reach download authorization endpoint right now.',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleEnrollPasskey = async () => {
    if (!customerUser) return;
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const res = await enrollCustomerPasskey(customerUser, passkeyLabel, customerToken);
      onPasskeysUpdated(res.passkeys, res.customer);
      setStatusMessage({
        tone: 'success',
        text: 'Face ID / Touch ID passkey registered to your customer account.',
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Passkey registration failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePasskey = async (credentialId: string) => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const next = await deleteCustomerPasskey(credentialId, customerToken);
      onPasskeysUpdated(next);
      setStatusMessage({
        tone: 'info',
        text: 'Passkey removed from your customer account.',
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not remove passkey.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleChangePasscode = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const next = await changeCustomerPasscode(
        {currentPasscode, newPasscode: newPasscode.trim()},
        customerToken,
      );
      setCurrentPasscode('');
      setNewPasscode('');
      await onCustomerAuthenticated({
        customer: next.customer,
        token: next.token,
        passkeys: customerPasskeys,
      });
      setStatusMessage({
        tone: 'success',
        text: 'Customer passcode updated and older device sessions signed out.',
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not update passcode.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const unverifiedReceipts = customerPurchases.filter((p) => p.status === 'verified');
  const needsClaimPrompt =
    isSignedIn &&
    !customerUser?.emailVerified &&
    unverifiedReceipts.length > unlockedGames.length;

  const tabs: Array<{id: AccountTab; label: string}> = isSignedIn
    ? [
        {id: 'library', label: `My Library (${unlockedGames.length})`},
        {id: 'history', label: `Purchase History (${customerPurchases.length})`},
        {id: 'settings', label: 'Passkeys & Settings'},
      ]
    : [
        {id: 'signin', label: authMode === 'login' ? 'Customer Sign In' : 'Create Account'},
        {id: 'settings', label: 'Session Info'},
      ];

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      <div>
        <p className="text-xs font-semibold text-amber-300">Customer Portal</p>
        <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
          Customer Account &amp; Library
        </h1>
        <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
          Sign in with your verified customer passcode or iPhone Face ID / Touch ID passkey to access purchased games and Payhip receipts.
        </p>
      </div>

      {isSignedIn && customerUser ? (
        <div className="rounded-2xl border border-emerald-500/35 bg-[#0E1116] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl border border-emerald-400/40 bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
              <UserCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-white truncate">
                  {customerUser.displayName || customerUser.email}
                </p>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                    customerUser.emailVerified
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                      : 'bg-amber-400/15 text-amber-200 border-amber-400/30'
                  }`}
                >
                  {customerUser.emailVerified ? 'Verified Customer' : 'Passkey / Passcode Active'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-400 font-mono truncate">
                {customerUser.email} · {customerPasskeys.length} passkey
                {customerPasskeys.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={purchasesLoading}
              onClick={() => void onRefreshCustomer()}
              className="min-h-[40px] px-3.5 rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${purchasesLoading ? 'animate-spin' : ''}`} />
              <span>Sync Library</span>
            </button>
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
            <span className="font-semibold text-white">Protected Customer Access: </span>
            Accounts use server-verified scrypt passcodes, WebAuthn Face ID / Touch ID passkeys, and HttpOnly sessions. Paid game downloads unlock only with verified non-refunded Payhip entitlements.
          </div>
        </div>
      )}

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
                active ? 'gold-pill-button text-[#07080A]' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="obsidian-surface rounded-3xl border border-amber-400/20 p-6 sm:p-8">
        {statusMessage && (
          <div
            role="status"
            className={`mb-6 rounded-xl border p-4 text-sm flex items-start gap-2.5 ${
              statusMessage.tone === 'error'
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                : statusMessage.tone === 'success'
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-amber-400/35 bg-amber-400/10 text-amber-200'
            }`}
          >
            {statusMessage.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {tab === 'signin' && !isSignedIn && (
          <div className="space-y-6 max-w-lg">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-amber-400/35 bg-amber-400/10 text-xs font-semibold text-amber-300">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>{authMode === 'login' ? 'Sign In' : 'New Customer Account'}</span>
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  {authMode === 'login' ? 'Customer Sign-In' : 'Create Customer Account'}
                </h2>
              </div>

              <div className="inline-flex p-1 rounded-xl border border-white/10 bg-[#07080A]">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setStatusMessage(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    authMode === 'login' ? 'bg-emerald-500 text-[#07080A]' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setStatusMessage(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    authMode === 'register'
                      ? 'bg-emerald-500 text-[#07080A]'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Register
                </button>
              </div>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              {authMode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Display Name (optional)
                  </label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Player Name"
                    className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#07080A] px-4 text-sm text-white focus:outline-none focus:border-emerald-400"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="player@example.com"
                  className="w-full min-h-[46px] rounded-xl border border-emerald-400/40 bg-[#07080A] px-4 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  {authMode === 'register'
                    ? 'Create Passcode (minimum 8 characters)'
                    : 'Account Passcode'}
                </label>
                <div className="relative">
                  <input
                    type={showPasscode ? 'text' : 'password'}
                    required
                    minLength={authMode === 'register' ? 8 : 1}
                    autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder={
                      authMode === 'register' ? 'At least 8 characters' : 'Enter your passcode'
                    }
                    className="w-full min-h-[46px] rounded-xl border border-emerald-400/40 bg-[#07080A] pl-4 pr-12 text-base sm:text-sm text-white focus:outline-none focus:border-emerald-400"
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

              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer min-h-[40px]">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 accent-emerald-400 rounded"
                />
                <span>Keep me signed in on this device (30 days)</span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[50px] rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#07080A] font-extrabold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg"
              >
                {authMode === 'register' ? (
                  <UserPlus className="w-4 h-4 shrink-0" />
                ) : (
                  <KeyRound className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {submitting
                    ? 'Verifying...'
                    : authMode === 'register'
                      ? 'Create Account'
                      : 'Sign In'}
                </span>
              </button>
            </form>

            {authMode === 'login' && (
              <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
                <button
                  type="button"
                  disabled={submitting || !webAuthnAvailable}
                  onClick={() => void handlePasskeyLogin()}
                  className="w-full min-h-[48px] rounded-xl border border-sky-400/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-50 text-sky-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Fingerprint className="w-4 h-4 shrink-0" />
                  <span>Sign In with Face ID / Touch ID Passkey</span>
                </button>
                <p className="text-[11px] text-zinc-500">
                  {webAuthnAvailable
                    ? 'Enter your email above (optional) or tap directly to use a saved passkey on this device.'
                    : 'WebAuthn passkeys are unavailable in this browser; sign in with your email and passcode.'}
                </p>
              </div>
            )}
          </div>
        )}

        {tab === 'library' && (
          <div className="space-y-6">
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

            {needsClaimPrompt && (
              <div className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 text-xs sm:text-sm text-amber-100 leading-relaxed">
                A Payhip purchase exists for <span className="font-mono">{customerUser?.email}</span>. To unlock protected game ZIP downloads without email spoofing, enter your Payhip Transaction ID below or ask Owner Studio to verify your account.
              </div>
            )}

            <form
              onSubmit={handleClaimPurchaseTxn}
              className="rounded-2xl border border-white/[0.08] bg-[#07080A] p-4 sm:p-5 space-y-3"
            >
              <p className="text-xs font-semibold text-amber-300">
                Verify Payhip Purchase Receipt
              </p>
              <p className="text-xs text-zinc-400">
                Paste the Payhip Transaction ID from your Payhip receipt email to bind a verified order for{' '}
                <span className="font-mono text-zinc-200">{customerUser?.email}</span> to this account.
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  required
                  value={txnClaimInput}
                  onChange={(e) => setTxnClaimInput(e.target.value)}
                  placeholder="Payhip Transaction ID (e.g. tx_123abc)"
                  className="flex-1 min-h-[44px] rounded-xl border border-white/15 bg-[#0E1116] px-3.5 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={claimingTxn}
                  className="min-h-[44px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-xs font-bold text-[#07080A] shrink-0 cursor-pointer"
                >
                  {claimingTxn ? 'Checking...' : 'Verify Receipt'}
                </button>
              </div>
            </form>

            {unlockedGames.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-[#07080A] p-6 text-sm text-zinc-400">
                No unlocked games available yet for this account. Complete a Payhip checkout using{' '}
                <span className="font-mono text-zinc-200">{customerUser?.email}</span> or verify your receipt Transaction ID above.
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
                        {game.downloadPackageName || game.category} · Verified Entitlement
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
            <div className="flex items-center gap-2.5">
              <Receipt className="w-5 h-5 text-amber-300" />
              <h2 className="font-display text-xl font-semibold text-white">Purchase History</h2>
            </div>
            {customerPurchases.length === 0 ? (
              <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-5 text-xs text-zinc-400">
                No orders recorded yet for {customerUser?.email}.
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
                        {new Date(order.recordedAt).toLocaleDateString()}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold w-fit border ${
                        order.status === 'verified'
                          ? order.downloadAvailable
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                            : 'bg-sky-500/15 text-sky-300 border-sky-400/30'
                          : order.status === 'refunded'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                      }`}
                    >
                      {order.status === 'verified'
                        ? order.downloadAvailable
                          ? 'Unlocked'
                          : 'Verified (Claim Receipt)'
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
          <div className="space-y-6">
            <div className="flex items-center gap-2.5">
              <Settings className="w-5 h-5 text-sky-400" />
              <h2 className="font-display text-xl font-semibold text-white">
                Device, Passkeys &amp; Security Settings
              </h2>
            </div>

            <dl className="divide-y divide-white/[0.07] border-t border-b border-white/[0.07] text-sm">
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Session Status</dt>
                <dd className={isSignedIn ? 'text-emerald-300 font-medium' : 'text-zinc-200'}>
                  {isSignedIn ? `Authenticated (${customerUser?.email})` : 'Signed Out'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Session Storage</dt>
                <dd className="text-zinc-200 text-right">Server-Issued HttpOnly Cookie</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Current Browser</dt>
                <dd className="text-zinc-200 text-right">
                  {device.platformLabel} ({device.browserFamily})
                </dd>
              </div>
            </dl>

            {isSignedIn && customerUser && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                <div className="rounded-2xl border border-white/[0.08] bg-[#07080A] p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Fingerprint className="w-4 h-4 text-sky-400" />
                    <h3 className="font-display text-base font-semibold text-white">
                      Face ID / Touch ID Passkeys
                    </h3>
                  </div>
                  <input
                    type="text"
                    value={passkeyLabel}
                    onChange={(e) => setPasskeyLabel(e.target.value)}
                    placeholder="Device label (e.g. iPhone 16)"
                    className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#0E1116] px-3.5 text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    disabled={submitting || !webAuthnAvailable}
                    onClick={() => void handleEnrollPasskey()}
                    className="w-full min-h-[42px] rounded-xl border border-sky-400/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-50 text-xs font-semibold text-sky-200 inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Fingerprint className="w-4 h-4" />
                    <span>Register Device Passkey</span>
                  </button>

                  {customerPasskeys.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-white/[0.07]">
                      {customerPasskeys.map((pk) => (
                        <div
                          key={pk.credentialId}
                          className="rounded-xl border border-white/[0.07] bg-[#0E1116] px-3 py-2 text-xs flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">{pk.label}</p>
                            <p className="font-mono text-[11px] text-zinc-500 truncate">
                              {pk.credentialId}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleDeletePasskey(pk.credentialId)}
                            aria-label={`Delete passkey ${pk.label}`}
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-white/10 text-zinc-400 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#07080A] p-5 space-y-4">
                  <form onSubmit={handleChangePasscode} className="space-y-3">
                    <div className="flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-amber-300" />
                      <h3 className="font-display text-base font-semibold text-white">
                        Change Passcode
                      </h3>
                    </div>
                    <input
                      type="password"
                      required
                      value={currentPasscode}
                      onChange={(e) => setCurrentPasscode(e.target.value)}
                      placeholder="Current passcode"
                      className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#0E1116] px-3.5 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPasscode}
                      onChange={(e) => setNewPasscode(e.target.value)}
                      placeholder="New passcode (min 8 chars)"
                      className="w-full min-h-[42px] rounded-xl border border-white/10 bg-[#0E1116] px-3.5 text-xs text-white focus:outline-none focus:border-amber-400"
                    />
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[42px] rounded-xl border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 disabled:opacity-60 text-xs font-semibold text-amber-200 cursor-pointer"
                    >
                      Update Passcode
                    </button>
                  </form>

                  <div className="pt-3 border-t border-white/[0.07]">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleRevokeAllDevices()}
                      className="w-full min-h-[42px] rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 cursor-pointer"
                    >
                      Sign Out All Devices (Revoke Sessions)
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
