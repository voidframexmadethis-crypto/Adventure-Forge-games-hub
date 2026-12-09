import {useState} from 'react';
import {ChevronDown, ChevronUp, Download, Library, Lock, ShieldAlert, UserCheck} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {DeviceInstallGuide} from './DeviceInstallGuide.tsx';
import {ResilientImage} from './ResilientImage.tsx';

interface CustomerLibraryPageProps {
  games: PublicGameListing[];
  initialGameId?: string | null;
  onSelectGame: (gameId: string) => void;
  onOpenAccount: () => void;
  onBrowseDiscover: () => void;
}

export function CustomerLibraryPage({
  games,
  initialGameId,
  onSelectGame,
  onOpenAccount,
  onBrowseDiscover,
}: CustomerLibraryPageProps) {
  const [expandedInstallId, setExpandedInstallId] = useState<string | null>(initialGameId || null);

  const targetedGame = initialGameId ? games.find((g) => g.id === initialGameId) : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-emerald-400">Cross-Device Downloads & Library URL Delivery</p>
          <h1 className="mt-1 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
            My Library
          </h1>
          <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
            Verified Payhip purchases unlock authorized game downloads stored in owner-managed external storage across iPhone, iPad, Android, Windows, Mac, and Xbox.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenAccount}
          className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
        >
          <UserCheck className="w-4 h-4 shrink-0" />
          <span>Customer Sign In</span>
        </button>
      </div>

      {/* Targeted Game Spotlight (if opened via Payhip Library URL) */}
      {targetedGame && (
        <section aria-label="Targeted purchased game" className="rounded-3xl border-2 border-emerald-500/50 bg-[#0E1116] p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-400 uppercase tracking-wider">
            <span>Payhip Delivery Unlocked · Purchased Game</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-5 aspect-video sm:aspect-[16/10] rounded-2xl overflow-hidden border border-white/10 bg-[#151921]">
              <ResilientImage
                src={targetedGame.coverImage}
                alt={`${targetedGame.title} cover artwork`}
                fallbackTitle={targetedGame.title}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="lg:col-span-7 space-y-3">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                {targetedGame.title}
              </h2>
              <p className="text-sm text-zinc-300 leading-relaxed">
                {targetedGame.description || targetedGame.tagline || 'No description provided.'}
              </p>
              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onSelectGame(targetedGame.id)}
                  className="min-h-[48px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-bold text-white shadow-lg inline-flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Authorized Package</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectGame(targetedGame.id)}
                  className="min-h-[48px] px-5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-sm font-medium text-zinc-200 cursor-pointer"
                >
                  View Install Guide & Devices
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Honest Unauthenticated & Integration Notice */}
      <div className="rounded-2xl border border-amber-400/25 bg-[#0E1116] p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-2xl border border-amber-400/25 bg-amber-400/10 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5 text-amber-300" />
          </div>
          <div className="space-y-2">
            <h2 className="font-display text-lg font-semibold text-white">
              Secure Server-Side Purchase Verification
            </h2>
            <p className="text-sm text-zinc-300 leading-relaxed max-w-2xl">
              Game downloads from owner-managed storage are strictly gated on the server. Payhip handles secure checkout and payment webhooks, while Adventure Forge verifies successful payments and issues authorized download URLs.
            </p>
            <div className="pt-2 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onOpenAccount}
                className="min-h-[48px] px-5 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-medium text-white transition-colors cursor-pointer"
              >
                Customer Sign In & Account
              </button>
              <button
                type="button"
                onClick={onBrowseDiscover}
                className="min-h-[48px] px-5 rounded-xl border border-white/10 hover:border-sky-400/40 text-sm font-medium text-zinc-300 hover:text-sky-300 transition-colors cursor-pointer"
              >
                Browse Storefront Catalog
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Delivery & Install Instructions Matrix */}
      <section aria-labelledby="delivery-preview-title">
        <div className="flex items-center justify-between gap-4 mb-4">
          <h2
            id="delivery-preview-title"
            className="font-display text-xl font-semibold text-white flex items-center gap-2"
          >
            <Library className="w-5 h-5 text-sky-400" />
            <span>Protected Download Catalog</span>
          </h2>
          <span className="text-xs text-zinc-500">Verified purchase or sign-in required</span>
        </div>

        {games.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-8 text-center">
            <p className="text-sm font-medium text-zinc-200">No games in catalog yet</p>
            <p className="mt-1 text-xs text-zinc-400">
              Published Adventure Forge releases will appear here once unlocked.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#0E1116] overflow-hidden">
            {games.map((game) => {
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
                          className="font-display text-lg font-bold text-white hover:text-sky-300 transition-colors text-left truncate block cursor-pointer"
                        >
                          {game.title}
                        </button>
                        <p className="text-xs text-zinc-400 truncate">
                          {game.category}
                          {game.downloadPackageName ? ` · ${game.downloadPackageName}` : ''}
                        </p>
                        <p className="text-[11px] text-zinc-500 truncate mt-0.5">
                          {tested.length > 0
                            ? `Tested Install: ${tested.join(', ')}`
                            : 'Tested install platforms not yet verified'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedInstallId(isExpanded ? null : game.id)
                        }
                        className="min-h-[48px] inline-flex items-center gap-1.5 px-4 rounded-xl border border-white/10 hover:border-sky-400/40 text-xs font-semibold text-zinc-200 hover:text-white cursor-pointer"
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
                        onClick={() => onSelectGame(game.id)}
                        className="min-h-[48px] inline-flex items-center gap-2 px-5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-bold text-emerald-200 cursor-pointer transition-colors"
                      >
                        <Lock className="w-4 h-4 text-amber-300 shrink-0" />
                        <Download className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span>Download Package</span>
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
    </div>
  );
}
