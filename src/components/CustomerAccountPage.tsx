import {useEffect, useState} from 'react';
import type {FormEvent} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Library,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  User,
  UserCheck,
} from 'lucide-react';
import type {
  CustomerAccountRecord,
  CustomerPurchaseMatch,
  IntegrationReadiness,
  PublicGameListing,
} from '../../shared/types.ts';
import {
  updateCustomerProfile,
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

type AccountTab = 'library' | 'history' | 'profile';

export function CustomerAccountPage({
  customerUser,
  customerToken,
  customerPurchases,
  unlockedGames,
  purchasesLoading,
  onRefreshCustomer,
  onCustomerAuthenticated,
  onOpenLibrary,
  onSelectGame,
}: CustomerAccountPageProps) {
  const device = useDeviceCompatibility();

  const [tab, setTab] = useState<AccountTab>('library');
  const [editingDisplayName, setEditingDisplayName] = useState(
    customerUser?.displayName || 'Player',
  );
  const [editingEmail, setEditingEmail] = useState(
    customerUser?.email && !customerUser.email.endsWith('@adventureforge.local')
      ? customerUser.email
      : '',
  );

  const [txnClaimInput, setTxnClaimInput] = useState('');
  const [claimingTxn, setClaimingTxn] = useState(false);

  const [statusMessage, setStatusMessage] = useState<{
    tone: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  useEffect(() => {
    if (customerUser) {
      if (customerUser.displayName) setEditingDisplayName(customerUser.displayName);
      if (customerUser.email && !customerUser.email.endsWith('@adventureforge.local')) {
        setEditingEmail(customerUser.email);
      }
    }
  }, [customerUser]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setStatusMessage(null);
    try {
      const updated = await updateCustomerProfile(
        {
          displayName: editingDisplayName.trim() || 'Player',
          email: editingEmail.trim() || undefined,
        },
        customerToken,
      );
      await onCustomerAuthenticated({
        customer: updated,
        token: customerToken || 'cust_auto_session',
        passkeys: [],
      });
      await onRefreshCustomer();
      setStatusMessage({
        tone: 'success',
        text: `Player profile updated for "${updated.displayName}".`,
      });
    } catch (err) {
      setStatusMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not save profile.',
      });
    } finally {
      setSavingProfile(false);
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
        text: `Payhip receipt verified! "${res.gameTitle}" is now unlocked in your library.`,
      });
      setTab('library');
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
      };
      if (res.ok && data.entitled && data.downloadUrl) {
        window.location.assign(data.downloadUrl);
        return;
      }
      setStatusMessage({
        tone: 'error',
        text:
          data.message ||
          `Download authorization failed for "${game.title}". Enter your Payhip receipt Transaction ID below to unlock.`,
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

  const tabs: Array<{id: AccountTab; label: string}> = [
    {id: 'library', label: `My Library (${unlockedGames.length})`},
    {id: 'history', label: `Purchase History (${customerPurchases.length})`},
    {id: 'profile', label: 'Player Profile & Settings'},
  ];

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      <div>
        <p className="text-xs font-semibold text-amber-300">Customer Portal</p>
        <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
          Customer Account &amp; Library
        </h1>
        <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
          Automatic 1-click access to your purchased games, downloads, and Payhip receipts. No login passwords or secrets required.
        </p>
      </div>

      {/* Customer Status Banner */}
      <div className="rounded-2xl border border-emerald-500/35 bg-[#0E1116] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-2xl border border-emerald-400/40 bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
            <UserCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold text-white truncate">
                {customerUser?.displayName || 'Player Account'}
              </p>
              <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold border bg-emerald-500/15 text-emerald-300 border-emerald-400/30">
                Active Player Account (Instant Access)
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400 font-mono truncate">
              {customerUser?.email && !customerUser.email.endsWith('@adventureforge.local')
                ? customerUser.email
                : 'Direct Browser Session'} · {unlockedGames.length} unlocked game
              {unlockedGames.length === 1 ? '' : 's'}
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
            onClick={() => setTab('profile')}
            className="min-h-[40px] px-3.5 rounded-xl border border-amber-400/35 bg-amber-400/10 hover:bg-amber-400/20 text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <User className="w-3.5 h-3.5" />
            <span>Adjust Profile</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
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

      {/* Tab Contents */}
      <div className="obsidian-surface rounded-3xl border border-amber-400/20 p-6 sm:p-8">
        {statusMessage && (
          <div
            role="status"
            className={`mb-6 rounded-xl border p-4 text-sm flex items-start gap-2.5 ${
              statusMessage.tone === 'error'
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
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

        {/* TAB: My Library */}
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

            {/* Payhip Receipt Verification Form */}
            <form
              onSubmit={handleClaimPurchaseTxn}
              className="rounded-2xl border border-amber-400/30 bg-[#07080A] p-4 sm:p-5 space-y-3"
            >
              <p className="text-xs font-semibold text-amber-300">
                Unlock Game with Payhip Transaction ID
              </p>
              <p className="text-xs text-zinc-400">
                Paste the Transaction ID from your Payhip purchase email receipt to immediately unlock your game package for download.
              </p>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  required
                  value={txnClaimInput}
                  onChange={(e) => setTxnClaimInput(e.target.value)}
                  placeholder="Payhip Transaction ID (e.g. tx_abc123)"
                  className="flex-1 min-h-[44px] rounded-xl border border-white/15 bg-[#0E1116] px-3.5 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={claimingTxn}
                  className="min-h-[44px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-xs font-bold text-[#07080A] shrink-0 cursor-pointer"
                >
                  {claimingTxn ? 'Checking...' : 'Unlock Game'}
                </button>
              </div>
            </form>

            {unlockedGames.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.07] bg-[#07080A] p-6 text-sm text-zinc-400">
                No games unlocked in your library yet. Paste your Payhip Transaction ID above or complete a purchase from the catalog.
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

        {/* TAB: Purchase History */}
        {tab === 'history' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5">
              <Receipt className="w-5 h-5 text-amber-300" />
              <h2 className="font-display text-xl font-semibold text-white">Purchase History</h2>
            </div>
            {customerPurchases.length === 0 ? (
              <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-5 text-xs text-zinc-400">
                No purchases recorded yet. Enter your Payhip Transaction ID in My Library to claim an existing order.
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
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                          : order.status === 'refunded'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                      }`}
                    >
                      {order.status === 'verified' ? 'Unlocked' : order.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB: Player Profile & Settings */}
        {tab === 'profile' && (
          <div className="space-y-6">
            <div className="flex items-center gap-2.5">
              <Settings className="w-5 h-5 text-amber-300" />
              <h2 className="font-display text-xl font-semibold text-white">
                Player Profile &amp; Preferences
              </h2>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              Adjust your player display name or associated Payhip purchase email below. No passwords, credentials, or secrets required.
            </p>

            <form onSubmit={handleSaveProfile} className="space-y-4 max-w-md">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Player Display Name
                </label>
                <input
                  type="text"
                  required
                  value={editingDisplayName}
                  onChange={(e) => setEditingDisplayName(e.target.value)}
                  placeholder="e.g. Player, Legend77"
                  className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#07080A] px-4 text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Payhip Order Email (Optional)
                </label>
                <input
                  type="email"
                  value={editingEmail}
                  onChange={(e) => setEditingEmail(e.target.value)}
                  placeholder="email@example.com used during Payhip checkout"
                  className="w-full min-h-[46px] rounded-xl border border-white/15 bg-[#07080A] px-4 text-sm text-white focus:outline-none focus:border-amber-400"
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  If set, any Payhip order matching this email can automatically bind to your library.
                </p>
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="gold-pill-button min-h-[46px] px-6 rounded-xl text-xs font-extrabold text-[#07080A] cursor-pointer"
              >
                {savingProfile ? 'Saving...' : 'Save Profile'}
              </button>
            </form>

            <dl className="divide-y divide-white/[0.07] border-t border-b border-white/[0.07] text-sm pt-2">
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Account Access</dt>
                <dd className="text-emerald-300 font-medium">Automatic / Zero Login</dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Current Device</dt>
                <dd className="text-zinc-200 text-right">
                  {device.platformLabel} ({device.browserFamily})
                </dd>
              </div>
            </dl>

            <div className="rounded-2xl border border-emerald-500/25 bg-[#0E1116] p-4 flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs text-zinc-300 leading-relaxed">
                <span className="font-semibold text-white">Direct Customer Access: </span>
                Your customer account is immediately accessible. To unlock downloaded packages for your purchases, simply paste your Payhip receipt Transaction ID in the library view above.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
