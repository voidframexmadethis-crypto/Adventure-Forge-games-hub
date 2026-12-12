import {useEffect, useState} from 'react';
import type {FormEvent} from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  HardDrive,
  Link2,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  ShoppingBag,
} from 'lucide-react';
import type {IntegrationReadiness, StudioGameRecord} from '../../shared/types.ts';

interface StudioPayhipConfigSectionProps {
  studioToken: string;
  games: StudioGameRecord[];
  integrations: IntegrationReadiness | null;
  onRefreshAll: () => Promise<void>;
  onGameSaved?: (game: StudioGameRecord) => Promise<void> | void;
  onStatusMessage: (msg: string) => void;
  onUnauthorized: () => void;
}

interface GamePayhipDraft {
  title: string;
  externalStoragePath: string;
  payhipProductId: string;
  payhipCheckoutUrl: string;
  pricePlaceholder: string;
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

function ownerAuthHeaders(studioToken: string, includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (studioToken && studioToken !== 'cookie_session') {
    headers.Authorization = `Bearer ${studioToken}`;
  }
  return headers;
}

export function StudioPayhipConfigSection({
  studioToken,
  games,
  integrations,
  onRefreshAll,
  onGameSaved,
  onStatusMessage,
  onUnauthorized,
}: StudioPayhipConfigSectionProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedLibraryKey, setCopiedLibraryKey] = useState<string | null>(null);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [savingGameId, setSavingGameId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, GamePayhipDraft>>({});

  // Quick-add separate Payhip game configuration when starting empty or adding a new title
  const [showAddForm, setShowAddForm] = useState(games.length === 0);
  const [creatingGame, setCreatingGame] = useState(false);
  const [newGameDraft, setNewGameDraft] = useState<GamePayhipDraft>({
    title: '',
    externalStoragePath: '',
    payhipProductId: '',
    payhipCheckoutUrl: '',
    pricePlaceholder: '',
  });

  useEffect(() => {
    setDrafts((prev) => {
      const next: Record<string, GamePayhipDraft> = {};
      for (const game of games) {
        next[game.id] = prev[game.id] ?? {
          title: game.title,
          externalStoragePath: game.externalStoragePath || game.downloadPackageUrl || '',
          payhipProductId: game.payhipProductId || '',
          payhipCheckoutUrl: game.payhipCheckoutUrl || '',
          pricePlaceholder: game.pricePlaceholder || '',
        };
      }
      return next;
    });
    if (games.length === 0) {
      setShowAddForm(true);
    }
  }, [games]);

  const webhookPath = integrations?.payhipWebhookPath || '/api/webhooks/payhip';
  const generatedWebhookUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${webhookPath}` : webhookPath;

  const webhookStatus = integrations?.webhookTestStatus ?? {
    tested: false,
    verified: false,
    localSelfCheckPassed: false,
    liveDeliveryReceived: false,
    lastTestedAt: null,
    lastEventType: null,
    lastMessage:
      'Webhook endpoint ready (/api/webhooks/payhip). Local handler self-check has not been run yet.',
  };

  const handleCopyText = async (text: string, key: string, label: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const input = document.createElement('textarea');
        input.value = text;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopiedLibraryKey(key);
      onStatusMessage(`Copied ${label} to clipboard.`);
      window.setTimeout(() => setCopiedLibraryKey(null), 2500);
    } catch {
      onStatusMessage('Unable to copy automatically — tap and select the text directly.');
    }
  };

  const handleCopyWebhookUrl = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(generatedWebhookUrl);
      } else {
        const input = document.createElement('input');
        input.value = generatedWebhookUrl;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopiedUrl(true);
      onStatusMessage('Copied Payhip webhook URL to clipboard.');
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      onStatusMessage('Unable to copy automatically — select and copy the URL text directly.');
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    try {
      const res = await fetch('/api/studio/payhip/test-webhook', {
        method: 'POST',
        headers: ownerAuthHeaders(studioToken),
        credentials: 'include',
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = (await res.json()) as {
        webhookTestStatus?: IntegrationReadiness['webhookTestStatus'];
        error?: string;
      };
      await onRefreshAll();
      if (!res.ok) {
        onStatusMessage(data.error || 'Webhook self-check could not complete.');
        return;
      }
      onStatusMessage(
        data.webhookTestStatus?.lastMessage || 'Local webhook handler self-check completed.',
      );
    } catch {
      onStatusMessage('Network error running Payhip webhook handler self-check.');
    } finally {
      setTestingWebhook(false);
    }
  };

  const updateGameDraft = (
    gameId: string,
    field: keyof GamePayhipDraft,
    value: string,
  ) => {
    setDrafts((prev) => ({
      ...prev,
      [gameId]: {
        ...(prev[gameId] || {
          title: '',
          externalStoragePath: '',
          payhipProductId: '',
          payhipCheckoutUrl: '',
          pricePlaceholder: '',
        }),
        [field]: value,
      },
    }));
  };

  const handleSaveGameConfig = async (e: FormEvent, game: StudioGameRecord) => {
    e.preventDefault();
    const draft = drafts[game.id];
    if (!draft) return;
    setSavingGameId(game.id);
    try {
      const storageTrimmed = draft.externalStoragePath.trim();
      const res = await fetch(`/api/studio/games/${encodeURIComponent(game.id)}`, {
        method: 'PUT',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
        body: JSON.stringify({
          title: draft.title.trim() || game.title,
          externalStoragePath: storageTrimmed,
          payhipProductId: draft.payhipProductId.trim(),
          payhipCheckoutUrl: draft.payhipCheckoutUrl.trim(),
          pricePlaceholder: draft.pricePlaceholder.trim(),
        }),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = (await res.json()) as {game?: StudioGameRecord; error?: string};
      if (!res.ok || !data.game) {
        onStatusMessage(data.error || `Failed to save Payhip configuration for ${game.title}.`);
        return;
      }
      setDrafts((prev) => ({
        ...prev,
        [game.id]: {
          title: data.game!.title,
          externalStoragePath:
            data.game!.externalStoragePath || data.game!.downloadPackageUrl || '',
          payhipProductId: data.game!.payhipProductId || '',
          payhipCheckoutUrl: data.game!.payhipCheckoutUrl || '',
          pricePlaceholder: data.game!.pricePlaceholder || '',
        },
      }));
      if (onGameSaved) {
        await onGameSaved(data.game);
      }
      await onRefreshAll();
      onStatusMessage(`Saved Payhip & URL configuration for “${data.game.title}”.`);
    } catch {
      onStatusMessage('Network error saving Payhip game configuration.');
    } finally {
      setSavingGameId(null);
    }
  };

  const handleCreateGameConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!newGameDraft.title.trim()) {
      onStatusMessage('Game name is required.');
      return;
    }
    setCreatingGame(true);
    try {
      const res = await fetch('/api/studio/games', {
        method: 'POST',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
        body: JSON.stringify({
          title: newGameDraft.title.trim(),
          status: 'draft',
          externalStoragePath: newGameDraft.externalStoragePath.trim(),
          payhipProductId: newGameDraft.payhipProductId.trim(),
          payhipCheckoutUrl: newGameDraft.payhipCheckoutUrl.trim(),
          pricePlaceholder: newGameDraft.pricePlaceholder.trim(),
        }),
      });
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      const data = (await res.json()) as {game?: StudioGameRecord; error?: string};
      if (!res.ok || !data.game) {
        onStatusMessage(data.error || 'Could not create game Payhip configuration.');
        return;
      }
      setNewGameDraft({
        title: '',
        externalStoragePath: '',
        payhipProductId: '',
        payhipCheckoutUrl: '',
        pricePlaceholder: '',
      });
      setShowAddForm(false);
      if (onGameSaved) {
        await onGameSaved(data.game);
      }
      await onRefreshAll();
      onStatusMessage(
        `Created Payhip configuration for “${data.game.title}” (saved as Draft until you publish).`,
      );
    } catch {
      onStatusMessage('Network error creating game configuration.');
    } finally {
      setCreatingGame(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Payhip Webhook Connection & Payload Validation */}
      <section className="obsidian-surface rounded-3xl border border-amber-400/20 p-5 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-amber-300 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Checkout &amp; Payment Webhook Integration</span>
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
              Payhip Connection &amp; Webhook URL
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-2xl">
              Payhip handles payment checkout and <span className="font-mono text-zinc-200">paid</span> / <span className="font-mono text-zinc-200">refunded</span> webhooks only. Never upload game ZIP files to Payhip—keep all packages in your external download storage URLs.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleTestWebhook()}
            disabled={testingWebhook}
            className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-sky-400/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-60 px-4 text-sm font-semibold text-sky-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${testingWebhook ? 'animate-spin' : ''}`} />
            <span>{testingWebhook ? 'Running Self-Check...' : 'Test Webhook Handler'}</span>
          </button>
        </div>

        {/* Generated Webhook URL + Mobile-Friendly Copy Button */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#07080A] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="generated-payhip-webhook-url"
              className="text-xs font-semibold text-zinc-200 flex items-center gap-2"
            >
              <Link2 className="w-4 h-4 text-sky-400 shrink-0" />
              <span>Generated Payhip Webhook URL (Paid &amp; Refunded)</span>
            </label>
            <span className="text-[11px] font-mono text-zinc-500">POST JSON / Form</span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              id="generated-payhip-webhook-url"
              type="text"
              readOnly
              value={generatedWebhookUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-h-[48px] rounded-xl border border-white/10 bg-[#0E1116] px-3.5 text-sm sm:text-xs font-mono text-sky-300 focus:outline-none focus:border-sky-400"
            />
            <button
              type="button"
              onClick={() => void handleCopyWebhookUrl()}
              className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedUrl ? (
                <>
                  <Check className="w-4 h-4 shrink-0" />
                  <span>Copied URL</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 shrink-0" />
                  <span>Copy URL</span>
                </>
              )}
            </button>
          </div>

          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Paste this URL into your Payhip webhook settings for <span className="font-mono text-zinc-300">paid</span> and <span className="font-mono text-zinc-300">refunded</span> events (also supports <span className="font-mono text-zinc-300">/api/webhooks/payhip/paid</span> and <span className="font-mono text-zinc-300">/api/webhooks/payhip/refunded</span>). No Payhip API key or signing secret is required.
          </p>
        </div>

        {/* Webhook Test & Validation Readiness Status */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div
            className={`rounded-2xl border p-4 sm:p-5 space-y-2 ${
              webhookStatus.liveDeliveryReceived
                ? 'border-emerald-500/35 bg-emerald-500/[0.06]'
                : webhookStatus.localSelfCheckPassed
                  ? 'border-sky-400/30 bg-sky-500/[0.05]'
                  : webhookStatus.tested
                    ? 'border-rose-500/35 bg-rose-500/[0.06]'
                    : 'border-amber-400/25 bg-[#07080A]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-400">Webhook Connection Status</span>
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                  webhookStatus.liveDeliveryReceived
                    ? 'text-emerald-400'
                    : webhookStatus.localSelfCheckPassed
                      ? 'text-sky-300'
                      : webhookStatus.tested
                        ? 'text-rose-300'
                        : 'text-amber-300'
                }`}
              >
                {webhookStatus.liveDeliveryReceived ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Live Webhook Received</span>
                  </>
                ) : webhookStatus.localSelfCheckPassed ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Local Handler Ready</span>
                  </>
                ) : webhookStatus.tested ? (
                  <>
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Self-Check Failed</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Awaiting First Test</span>
                  </>
                )}
              </span>
            </div>

            <p className="text-xs text-zinc-300 leading-relaxed">{webhookStatus.lastMessage}</p>
            {webhookStatus.lastTestedAt && (
              <p className="text-[11px] font-mono text-zinc-500">
                Last checked: {new Date(webhookStatus.lastTestedAt).toLocaleString()}
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#07080A] p-4 sm:p-5 space-y-2.5 text-xs">
            <p className="font-semibold text-white">Supported Payhip Verification &amp; Protections</p>
            <div className="flex items-center justify-between gap-3 py-1 border-b border-white/[0.06]">
              <span className="text-zinc-400">Webhook Receiver</span>
              <span className="text-emerald-400 font-medium">
                {integrations?.payhipWebhookEndpointReady !== false ? 'Ready' : 'Unavailable'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 py-1 border-b border-white/[0.06]">
              <span className="text-zinc-400">Active Guards</span>
              <span className="text-sky-300 font-medium text-right">
                Payload, Replay &amp; Product Match
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-zinc-400">Sender Cryptographic Signature</span>
              <span className="text-amber-300 font-medium text-right">
                Not Available on Payhip Account
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Your Payhip account does not expose an API key or standalone signing secret. The server enforces strict payload schema checks, 24h stale-replay and conflicting-transaction rejection, idempotent retries, rate limiting, catalog product matching, and verified customer email download locks, but cannot cryptographically verify sender identity without a Payhip API key.
            </p>
          </div>
        </div>
      </section>

      {/* 2. Per-Game Payhip & Storage URL Configuration */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-bold text-white">
              Per-Game Payhip &amp; Download URL Configuration
            </h3>
            <p className="text-xs sm:text-sm text-zinc-400">
              Every game maintains its own independent Payhip checkout link, Product ID, price, and external storage download URL.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="gold-pill-button min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full px-5 text-sm font-extrabold text-[#07080A] transition-all whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>{showAddForm ? 'Hide New Game Form' : 'New Game Payhip Config'}</span>
          </button>
        </div>

        {/* Create New Separate Game Configuration */}
        {showAddForm && (
          <form
            onSubmit={handleCreateGameConfig}
            className="obsidian-surface rounded-3xl border border-amber-400/30 p-5 sm:p-7 space-y-5"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
              <div>
                <p className="text-xs font-medium text-emerald-400">Add Separate Game Config</p>
                <h4 className="font-display text-lg font-semibold text-white">
                  New Payhip &amp; Storage Mapping
                </h4>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Game Name *
                </label>
                <input
                  type="text"
                  required
                  value={newGameDraft.title}
                  onChange={(e) =>
                    setNewGameDraft({...newGameDraft, title: e.target.value})
                  }
                  placeholder="Enter your game title"
                  className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Display Price
                </label>
                <input
                  type="text"
                  value={newGameDraft.pricePlaceholder}
                  onChange={(e) =>
                    setNewGameDraft({...newGameDraft, pricePlaceholder: e.target.value})
                  }
                  placeholder="e.g. $14.99"
                  className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Game Storage / Download URL (Owner Storage — Not Payhip)
                </label>
                <input
                  type="text"
                  value={newGameDraft.externalStoragePath}
                  onChange={(e) =>
                    setNewGameDraft({...newGameDraft, externalStoragePath: e.target.value})
                  }
                  placeholder="https://storage.yourdomain.com/games/title-v1.zip or releases/title.zip"
                  className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Payhip Product ID
                </label>
                <input
                  type="text"
                  value={newGameDraft.payhipProductId}
                  onChange={(e) =>
                    setNewGameDraft({...newGameDraft, payhipProductId: e.target.value})
                  }
                  placeholder="e.g. aBcDe"
                  className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm font-mono text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Payhip Checkout URL
                </label>
                <input
                  type="url"
                  value={newGameDraft.payhipCheckoutUrl}
                  onChange={(e) =>
                    setNewGameDraft({...newGameDraft, payhipCheckoutUrl: e.target.value})
                  }
                  placeholder="https://payhip.com/b/..."
                  className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <p className="text-xs text-zinc-400">
                Created listings start as Draft so you can attach artwork and mark tested platforms before publishing.
              </p>
              <button
                type="submit"
                disabled={creatingGame}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-6 text-sm font-semibold text-white cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>{creatingGame ? 'Creating...' : 'Create Game Config'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Existing Separate Game Configuration Cards */}
        {games.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-8 text-center">
            <p className="font-display text-base font-semibold text-white">
              No games configured yet
            </p>
            <p className="mt-1.5 text-xs sm:text-sm text-zinc-400">
              Use the form above to add your first game and generate its custom Buy Now button.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {games.map((game) => {
              const draft = drafts[game.id] ?? {
                title: game.title,
                externalStoragePath: game.externalStoragePath || game.downloadPackageUrl || '',
                payhipProductId: game.payhipProductId || '',
                payhipCheckoutUrl: game.payhipCheckoutUrl || '',
                pricePlaceholder: game.pricePlaceholder || '',
              };
              const safeCheckoutUrl = toSafeCheckoutHref(draft.payhipCheckoutUrl);
              const hasPrice = Boolean(draft.pricePlaceholder.trim());
              const hasStorage = Boolean(draft.externalStoragePath.trim());
              const hasProductId = Boolean(draft.payhipProductId.trim());
              const isReady = Boolean(safeCheckoutUrl && hasProductId && hasStorage);

              return (
                <form
                  key={game.id}
                  onSubmit={(e) => void handleSaveGameConfig(e, game)}
                  className="obsidian-surface rounded-3xl border border-white/[0.09] p-5 sm:p-7 space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-sky-300">{game.id}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            game.status === 'published' ? 'text-emerald-400' : 'text-zinc-400'
                          }
                        >
                          {game.status === 'published' ? 'Published' : game.status}
                        </span>
                      </div>
                      <h4 className="mt-1 font-display text-lg font-bold text-white truncate">
                        {draft.title || game.title}
                      </h4>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border ${
                          isReady
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                            : 'border-amber-400/30 bg-amber-400/10 text-amber-200'
                        }`}
                      >
                        {isReady ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>{isReady ? 'Checkout & Storage Linked' : 'Configuration Incomplete'}</span>
                      </span>
                    </div>
                  </div>

                  {/* Required Per-Game Fields */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Game Name
                      </label>
                      <input
                        type="text"
                        required
                        value={draft.title}
                        onChange={(e) => updateGameDraft(game.id, 'title', e.target.value)}
                        className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-sky-400"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Display Price
                      </label>
                      <input
                        type="text"
                        value={draft.pricePlaceholder}
                        onChange={(e) =>
                          updateGameDraft(game.id, 'pricePlaceholder', e.target.value)
                        }
                        placeholder="e.g. $14.99"
                        className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm font-mono text-white focus:outline-none focus:border-sky-400"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5 flex items-center gap-1.5">
                        <HardDrive className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>Game Storage / Download URL (External Storage Only — Do Not Upload ZIP to Payhip)</span>
                      </label>
                      <input
                        type="text"
                        value={draft.externalStoragePath}
                        onChange={(e) =>
                          updateGameDraft(game.id, 'externalStoragePath', e.target.value)
                        }
                        placeholder="https://storage.yourdomain.com/games/title-v1.zip or releases/title.zip"
                        className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm font-mono text-white focus:outline-none focus:border-sky-400"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Payhip Product ID
                      </label>
                      <input
                        type="text"
                        value={draft.payhipProductId}
                        onChange={(e) =>
                          updateGameDraft(game.id, 'payhipProductId', e.target.value)
                        }
                        placeholder="e.g. aBcDe"
                        className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm font-mono text-white focus:outline-none focus:border-sky-400"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Payhip Checkout URL
                      </label>
                      <input
                        type="url"
                        value={draft.payhipCheckoutUrl}
                        onChange={(e) =>
                          updateGameDraft(game.id, 'payhipCheckoutUrl', e.target.value)
                        }
                        placeholder="https://payhip.com/b/..."
                        className="w-full min-h-[48px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-sky-400"
                      />
                    </div>
                  </div>

                  {/* Automatic Adventure Forge Library Link for Payhip Beta Content Editor (Unlisted / Draft Safe) */}
                  {(() => {
                    const origin =
                      typeof window !== 'undefined' ? window.location.origin : '';
                    const libraryLink = `${origin}/#/library?game=${encodeURIComponent(game.id)}`;
                    const betaContentBlock = `Download "${draft.title || game.title}" in your Adventure Forge Customer Library:\n${libraryLink}\n\nSign in with the same email address used at checkout (or enter your Payhip Transaction ID in Customer Account) to unlock and download your verified ZIP release.`;
                    return (
                      <div className="rounded-2xl border border-amber-400/20 bg-[#07080A] p-4 space-y-2.5">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold text-amber-300">
                              Payhip Beta Content Editor Delivery Link (Auto-Generated)
                            </p>
                            <p className="text-[11px] text-zinc-400">
                              Paste into Payhip&apos;s Beta Content Editor for this Unlisted/Published product. Never upload ZIP files directly to Payhip.
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyText(
                                  libraryLink,
                                  `lib-${game.id}`,
                                  `Library link for ${draft.title || game.title}`,
                                )
                              }
                              className="min-h-[38px] px-3 rounded-xl border border-amber-400/40 bg-amber-400/15 hover:bg-amber-400/25 text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {copiedLibraryKey === `lib-${game.id}` ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>Copy Library URL</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyText(
                                  betaContentBlock,
                                  `beta-${game.id}`,
                                  `Payhip Beta Content message for ${draft.title || game.title}`,
                                )
                              }
                              className="min-h-[38px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {copiedLibraryKey === `beta-${game.id}` ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>Copy Beta Content Block</span>
                            </button>
                          </div>
                        </div>
                        <p className="font-mono text-xs text-sky-300 break-all select-all rounded-xl border border-white/[0.06] bg-[#0E1116] px-3 py-2">
                          {libraryLink}
                        </p>
                      </div>
                    );
                  })()}

                  {/* Generated Custom Buy Now Button Preview + Save Action */}
                  <div className="rounded-2xl border border-white/[0.07] bg-[#07080A] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-2 flex-1 min-w-0">
                      <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                        Generated Storefront Buy Now Button
                      </p>

                      {safeCheckoutUrl ? (
                        <a
                          href={safeCheckoutUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full sm:w-auto min-h-[48px] inline-flex items-center justify-between gap-3 rounded-xl border border-amber-400/60 bg-gradient-to-r from-amber-400 via-amber-300 to-amber-400 hover:brightness-105 px-4 py-2.5 text-[#07080A] shadow-md transition-all"
                        >
                          <span className="inline-flex items-center gap-2 text-sm font-bold">
                            <ShoppingBag className="w-4 h-4 shrink-0" />
                            <span>Buy Now</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-extrabold px-2.5 py-1 rounded-lg bg-[#07080A] text-amber-300 tabular-nums">
                            <span>{hasPrice ? draft.pricePlaceholder : 'Checkout'}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </span>
                        </a>
                      ) : (
                        <div className="min-h-[48px] inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-xs text-zinc-400">
                          <ShoppingBag className="w-4 h-4 text-zinc-500 shrink-0" />
                          <span>
                            Enter an <span className="font-mono text-zinc-200">https://</span> Payhip checkout URL &amp; display price to activate the custom Buy Now button.
                          </span>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={savingGameId === game.id}
                      className="gold-pill-button min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full disabled:opacity-60 px-6 text-sm font-extrabold text-[#07080A] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Save className="w-4 h-4 shrink-0" />
                      <span>
                        {savingGameId === game.id ? 'Saving...' : 'Save Game Config'}
                      </span>
                    </button>
                  </div>
                </form>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
