import {useState} from 'react';
import type {FormEvent} from 'react';
import {
  AlertCircle,
  Library,
  Mail,
  Receipt,
  Settings,
  UserPlus,
} from 'lucide-react';
import type {IntegrationReadiness} from '../../shared/types.ts';
import {useDeviceCompatibility} from '../hooks/useDeviceCompatibility.ts';

interface CustomerAccountPageProps {
  integrations: IntegrationReadiness | null;
  onOpenLibrary: () => void;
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
  onOpenLibrary,
}: CustomerAccountPageProps) {
  const device = useDeviceCompatibility();
  const [tab, setTab] = useState<AccountTab>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const callAuthEndpoint = async (endpoint: string, payload: Record<string, string>) => {
    setSubmitting(true);
    setStatusMessage(null);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {message?: string};
      setStatusMessage(
        data.message || 'Customer authentication provider is not yet configured.',
      );
    } catch {
      setStatusMessage('Unable to reach the server authentication endpoint.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignIn = (e: FormEvent) => {
    e.preventDefault();
    void callAuthEndpoint('/api/auth/login', {email, password});
  };

  const handleRegister = (e: FormEvent) => {
    e.preventDefault();
    void callAuthEndpoint('/api/auth/register', {displayName, email, password});
  };

  const handleRecovery = (e: FormEvent) => {
    e.preventDefault();
    void callAuthEndpoint('/api/auth/recover', {email});
  };

  const handleGooglePlaceholder = () => {
    void callAuthEndpoint('/api/auth/google', {});
  };

  const tabs: Array<{id: AccountTab; label: string}> = [
    {id: 'signin', label: 'Sign In'},
    {id: 'register', label: 'Register'},
    {id: 'recovery', label: 'Password Recovery'},
    {id: 'library', label: 'My Library'},
    {id: 'history', label: 'Purchase History'},
    {id: 'settings', label: 'Account Settings'},
  ];

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      <div>
        <p className="text-xs font-medium text-sky-400">Customer Portal</p>
        <h1 className="mt-1 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Customer Account
        </h1>
        <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
          Guests can browse the entire Adventure Forge storefront without signing in. Customer authentication and Payhip purchase syncing will be connected in the next milestone.
        </p>
      </div>

      {/* Integration Status Summary */}
      <div className="rounded-2xl border border-amber-400/25 bg-[#0E1116] p-4 sm:p-5 flex items-start gap-3.5">
        <AlertCircle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
        <div className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
          <span className="font-semibold text-white">Integration Configuration Needed: </span>
          Customer sign-in ({integrations?.customerAuthConfigured ? 'Configured' : 'Pending Identity Provider'}), Google Sign-In (Pending OAuth Client), and Payhip purchase verification (
          {integrations?.payhipWebhookSecretConfigured ? 'Webhook Secret Set' : 'Pending Server Secret'}) are scaffolded cleanly and never simulate fake logins.
        </div>
      </div>

      {/* Segmented Account Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl border border-white/[0.08] bg-[#0E1116]">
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
              className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-emerald-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Active Panel */}
      <div className="rounded-3xl border border-white/[0.08] bg-[#0E1116] p-6 sm:p-8">
        {statusMessage && (
          <div
            role="status"
            className="mb-6 rounded-xl border border-sky-400/30 bg-sky-500/10 p-4 text-sm text-sky-200"
          >
            {statusMessage}
          </div>
        )}

        {tab === 'signin' && (
          <form onSubmit={handleSignIn} className="space-y-5 max-w-md">
            <div>
              <h2 className="font-display text-xl font-semibold text-white">
                Sign In with Email
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Access your verified Payhip purchases and authorized ZIP/PWA downloads across any device.
              </p>
            </div>

            <div>
              <label htmlFor="login-email" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Email Address
              </label>
              <input
                id="login-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="player@example.com"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-5 text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                {submitting ? 'Checking...' : 'Sign In'}
              </button>
              <button
                type="button"
                onClick={() => setTab('recovery')}
                className="min-h-[44px] px-4 rounded-xl border border-white/10 hover:bg-white/5 text-xs font-medium text-zinc-300 cursor-pointer"
              >
                Forgot Password?
              </button>
            </div>

            <div className="pt-5 border-t border-white/[0.08]">
              <p className="text-xs text-zinc-400 mb-3">Or continue with social authentication</p>
              <button
                type="button"
                onClick={handleGooglePlaceholder}
                disabled={submitting}
                className="w-full min-h-[44px] rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] px-4 text-sm font-medium text-white transition-colors cursor-pointer flex items-center justify-center gap-2"
              >
                <span>Google Sign-In (Integration Placeholder)</span>
              </button>
            </div>
          </form>
        )}

        {tab === 'register' && (
          <form onSubmit={handleRegister} className="space-y-5 max-w-md">
            <div className="flex items-center gap-2.5">
              <UserPlus className="w-5 h-5 text-emerald-400" />
              <h2 className="font-display text-xl font-semibold text-white">
                Create Customer Account
              </h2>
            </div>
            <p className="text-xs text-zinc-400">
              Use the same email address you enter during Payhip checkout so verified purchases link to your library.
            </p>

            <div>
              <label htmlFor="reg-name" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Display Name
              </label>
              <input
                id="reg-name"
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label htmlFor="reg-email" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Email Address
              </label>
              <input
                id="reg-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="player@example.com"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label htmlFor="reg-password" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Password
              </label>
              <input
                id="reg-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-5 text-sm font-semibold text-white transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Create Account'}
            </button>
          </form>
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
              Enter your account email to request a password reset link once email authentication is configured.
            </p>
            <div>
              <label htmlFor="rec-email" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Account Email
              </label>
              <input
                id="rec-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="player@example.com"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-sky-400"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] px-5 rounded-xl bg-sky-500 hover:bg-sky-400 text-sm font-semibold text-[#07080A] transition-colors cursor-pointer"
            >
              Send Recovery Email
            </button>
          </form>
        )}

        {tab === 'library' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <Library className="w-5 h-5 text-emerald-400" />
              <h2 className="font-display text-xl font-semibold text-white">My Library</h2>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              No verified games are loaded because customer authentication is not yet active. Sign in once configured to access your authorized game downloads from owner-managed storage on any device.
            </p>
            <button
              type="button"
              onClick={onOpenLibrary}
              className="min-h-[44px] px-4 rounded-xl border border-white/10 hover:border-sky-400/40 text-sm font-medium text-zinc-200 cursor-pointer"
            >
              Open Full Library View
            </button>
          </div>
        )}

        {tab === 'history' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <Receipt className="w-5 h-5 text-amber-300" />
              <h2 className="font-display text-xl font-semibold text-white">
                Purchase History
              </h2>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Payhip order receipts, transaction IDs, and refund statuses appear here after signing in with an authenticated customer account.
            </p>
            <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-5 text-xs text-zinc-500">
              No purchase records loaded for guest session.
            </div>
          </div>
        )}

        {tab === 'settings' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <Settings className="w-5 h-5 text-sky-400" />
              <h2 className="font-display text-xl font-semibold text-white">
                Account Settings & Cross-Device Session
              </h2>
            </div>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Verified Payhip purchases are linked server-side by account email so your library follows you across iPhone & iPad Safari, Android, Windows, Mac, and Xbox browsers once customer authentication is configured.
            </p>
            <dl className="divide-y divide-white/[0.07] border-t border-white/[0.07] text-sm">
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Session Status</dt>
                <dd className="text-zinc-200">Guest (Unauthenticated)</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Payhip Email Sync</dt>
                <dd className="text-amber-300">Awaiting Auth & Webhook Setup</dd>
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
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Fullscreen / PWA API</dt>
                <dd className="text-zinc-300 text-right">
                  {device.supportsFullscreen ? 'Fullscreen Ready' : 'Viewport Fill Fallback'} ·{' '}
                  {device.supportsServiceWorker ? 'Service Worker Ready' : 'Standard Web'}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </div>
    </div>
  );
}
