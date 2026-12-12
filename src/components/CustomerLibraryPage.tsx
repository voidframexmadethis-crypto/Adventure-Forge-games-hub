import {useState} from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Library,
  Lock,
} from 'lucide-react';
import type {
  CustomerAccountRecord,
  CustomerPurchaseMatch,
  PublicGameListing,
} from '../../shared/types.ts';
import {DeviceInstallGuide} from './DeviceInstallGuide.tsx';
import {ResilientImage} from './ResilientImage.tsx';

interface CustomerLibraryPageProps {
  unlockedGames: PublicGameListing[];
  customerPurchases: CustomerPurchaseMatch[];
  customerUser: CustomerAccountRecord | null;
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
  initialGameId,
  onSelectGame,
  onOpenAccount,
  onBrowseDiscover,
}: CustomerLibraryPageProps) {
  const [expandedInstallId, setExpandedInstallId] = useState<string | null>(initialGameId || null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);

  const isSignedIn = Boolean(customerUser);
  const targetedUnlockedGame =
    isSignedIn && initialGameId
      ? unlockedGames.find((g) => g.id === initialGameId) || null
      : null;

  const nonUnlockedOrders = customerPurchases.filter((p) => !p.downloadAvailable);

  const handleAuthorizedDownload = async (game: PublicGameListing) => {
    setDownloadingId(game.id);
    setDownloadMessage(null);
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
        message?: string;
      };
      if (res.ok && data.entitled && data.downloadUrl) {
        window.location.assign(data.downloadUrl);
        return;
      }
      setDownloadMessage(
        data.message || `Download authorization failed for "${game.title}". Verify your Payhip purchase receipt in Customer Account.`,
      );
    } catch {
      setDownloadMessage('Unable to initiate authorized download right now.');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="space-y-8 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-amber-300">Your Games Library</p>
          <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Installed &amp; Unlocked Titles
          </h1>
          <p className="mt-2 text-sm text-zinc-400 max-w-xl">
            Download authorized installers, packages, and PWA offline game builds for your verified Payhip purchases.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenAccount}
            className="min-h-[44px] px-5 rounded-full border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-bold text-amber-200 transition-colors cursor-pointer"
          >
            {isSignedIn ? `Customer Account (${customerUser?.email})` : 'Sign In / Register'}
          </button>
        </div>
      </div>

      {downloadMessage && (
        <div
          role="status"
          className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-4 text-xs sm:text-sm text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span>{downloadMessage}</span>
          <button
            type="button"
            onClick={onOpenAccount}
            className="min-h-[36px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-xs font-bold text-[#07080A] shrink-0 cursor-pointer"
          >
            Open Customer Account
          </button>
        </div>
      )}

      {/* Targeted Initial Game Detail Banner if navigated with ?game=id */}
      {targetedUnlockedGame && (
        <section className="obsidian-surface rounded-3xl border-2 border-amber-400/50 p-6 sm:p-7 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
            <Library className="w-4 h-4 shrink-0" />
            <span>Targeted Game Download &amp; Install Guide</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">{targetedUnlockedGame.title}</h2>
              <p className="text-xs text-zinc-400 mt-1">{targetedUnlockedGame.tagline || targetedUnlockedGame.description}</p>
            </div>
            <button
              type="button"
              disabled={downloadingId === targetedUnlockedGame.id}
              onClick={() => void handleAuthorizedDownload(targetedUnlockedGame)}
              className="gold-pill-button min-h-[48px] px-6 rounded-full text-sm font-extrabold text-[#07080A] inline-flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Download {targetedUnlockedGame.downloadPackageName || 'Package'}</span>
            </button>
          </div>
          <div className="pt-2 border-t border-white/[0.08]">
            <DeviceInstallGuide game={targetedUnlockedGame} />
          </div>
        </section>
      )}

      {/* Main Library Listing */}
      {!isSignedIn ? (
        <div className="obsidian-surface rounded-3xl border border-white/[0.08] p-10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-400/10 border border-amber-400/20 text-amber-300 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="font-display text-2xl font-bold text-white">Sign In Required to View Library</h2>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            Access your customer account using your custom passcode or Face ID / Touch ID passkey to view your unlocked games and download installers.
          </p>
          <button
            type="button"
            onClick={onOpenAccount}
            className="gold-pill-button min-h-[48px] px-8 rounded-full text-sm font-extrabold text-[#07080A] cursor-pointer"
          >
            Sign In / Create Account
          </button>
        </div>
      ) : unlockedGames.length === 0 ? (
        <div className="obsidian-surface rounded-3xl border border-white/[0.08] p-10 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-400/10 border border-amber-400/20 text-amber-300 flex items-center justify-center mx-auto">
            <Library className="w-6 h-6" />
          </div>
          <h2 className="font-display text-2xl font-bold text-white">No Unlocked Games Yet</h2>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            No games are currently unlocked for <span className="font-mono text-zinc-200">{customerUser?.email}</span>. If you already paid via Payhip, claim your receipt Transaction ID in Customer Account or explore the store catalog.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onOpenAccount}
              className="min-h-[46px] px-6 rounded-full border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 text-sm font-bold text-amber-200 cursor-pointer"
            >
              Verify Payhip Receipt
            </button>
            <button
              type="button"
              onClick={onBrowseDiscover}
              className="gold-pill-button min-h-[46px] px-7 rounded-full text-sm font-extrabold text-[#07080A] cursor-pointer"
            >
              Discover Games
            </button>
          </div>
        </div>
      ) : (
        <section className="space-y-4">
          <h2 className="font-display text-xl font-bold text-white">Unlocked Releases ({unlockedGames.length})</h2>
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
        </section>
      )}

      {isSignedIn && nonUnlockedOrders.length > 0 && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5 space-y-3">
          <p className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
            Other Recorded Orders
          </p>
          <div className="divide-y divide-white/[0.06] text-xs">
            {nonUnlockedOrders.map((order) => (
              <div
                key={order.id}
                className="py-2.5 flex items-center justify-between gap-4"
              >
                <div>
                  <span className="font-medium text-white">{order.gameTitle}</span>
                  <span className="text-zinc-500 font-mono ml-2">
                    Txn: {order.payhipTransactionId || 'Manual'}
                  </span>
                </div>
                <span
                  className={
                    order.status === 'refunded'
                      ? 'text-rose-300 font-semibold'
                      : order.status === 'verified'
                        ? 'text-sky-300 font-semibold'
                        : 'text-amber-300 font-semibold'
                  }
                >
                  {order.status === 'refunded'
                    ? 'Refunded'
                    : order.status === 'verified'
                      ? 'Verify Receipt in Account'
                      : 'Pending Verification'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
