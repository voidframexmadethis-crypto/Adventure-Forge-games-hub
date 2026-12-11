import {useRef, useState} from 'react';
import {ArrowRight, Film, Play, X} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {reportAnalyticsEvent} from '../lib/analytics.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface TrailersPageProps {
  games: PublicGameListing[];
  onSelectGame: (gameId: string) => void;
}

export function TrailersPage({games, onSelectGame}: TrailersPageProps) {
  const [activeTrailerGame, setActiveTrailerGame] = useState<PublicGameListing | null>(null);
  const playedTrailersRef = useRef<Set<string>>(new Set());

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium text-sky-400">Cinematics & Previews</p>
        <h1 className="mt-1 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Game Trailers
        </h1>
        <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
          Watch uploaded gameplay reels and preview key art across the Adventure Forge catalog. Trailers uploaded in Owner Studio stream directly here.
        </p>
      </div>

      {games.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-10 text-center">
          <p className="font-display text-lg font-semibold text-white">
            No game trailers uploaded yet
          </p>
          <p className="mt-2 text-sm text-zinc-400 max-w-md mx-auto">
            Add a game and attach an MP4/WebM trailer in Owner Studio to showcase trailers here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {games.map((game) => {
          const hasVideo = Boolean(game.trailerUrl.trim());
          return (
            <article
              key={game.id}
              className="rounded-2xl border border-white/[0.08] bg-[#0E1116] overflow-hidden flex flex-col"
            >
              <div className="relative aspect-video w-full bg-[#151921] overflow-hidden group">
                <ResilientImage
                  src={game.trailerPoster || game.heroImage}
                  alt={`${game.title} trailer preview`}
                  fallbackTitle={game.title}
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
                <button
                  type="button"
                  onClick={() => setActiveTrailerGame(game)}
                  aria-label={`Preview trailer for ${game.title}`}
                  className="absolute inset-0 flex flex-col items-center justify-center gap-3 cursor-pointer"
                >
                  <span className="w-14 h-14 rounded-full border border-white/25 bg-black/65 backdrop-blur-md flex items-center justify-center text-white group-hover:bg-emerald-600 group-hover:border-emerald-400 transition-colors">
                    <Play className="w-6 h-6 ml-0.5" />
                  </span>
                  <span className="text-xs font-medium text-zinc-200 px-3 py-1 rounded-lg bg-black/60 backdrop-blur-sm">
                    {hasVideo ? 'Play Trailer Video' : 'Preview Trailer Stage (Upload in Studio)'}
                  </span>
                </button>
              </div>

              <div className="p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <span>{game.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{hasVideo ? 'Video Ready' : 'Trailer Slot Ready'}</span>
                  </div>
                  <h2 className="mt-1 font-display text-lg font-semibold text-white truncate">
                    {game.title}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => onSelectGame(game.id)}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border border-white/10 hover:border-sky-400/40 text-xs font-medium text-zinc-200 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Game Page</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </article>
          );
        })}
        </div>
      )}

      {/* Theater Modal */}
      {activeTrailerGame && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${activeTrailerGame.title} trailer player`}
          onClick={() => setActiveTrailerGame(null)}
        >
          <div
            className="w-full max-w-4xl rounded-2xl border border-white/10 bg-[#0E1116] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.08]">
              <div className="flex items-center gap-2.5 min-w-0">
                <Film className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="font-display text-base font-semibold text-white truncate">
                  {activeTrailerGame.title} — Trailer Showcase
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTrailerGame(null)}
                aria-label="Close trailer modal"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {activeTrailerGame.trailerUrl.trim() ? (
              <div className="aspect-video bg-black">
                <video
                  src={activeTrailerGame.trailerUrl}
                  poster={activeTrailerGame.trailerPoster || activeTrailerGame.heroImage}
                  controls
                  autoPlay
                  playsInline
                  onPlay={() => {
                    if (!playedTrailersRef.current.has(activeTrailerGame.id)) {
                      playedTrailersRef.current.add(activeTrailerGame.id);
                      reportAnalyticsEvent({
                        type: 'trailer_play',
                        route: 'trailers',
                        gameId: activeTrailerGame.id,
                      });
                    }
                  }}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="relative aspect-video bg-[#07080A] flex flex-col items-center justify-center p-6 text-center">
                <ResilientImage
                  src={activeTrailerGame.trailerPoster || activeTrailerGame.heroImage}
                  alt={activeTrailerGame.title}
                  fallbackTitle={activeTrailerGame.title}
                  className="absolute inset-0 w-full h-full object-cover opacity-30"
                />
                <div className="relative z-10 max-w-md rounded-2xl border border-white/10 bg-[#0E1116]/90 backdrop-blur-md p-6">
                  <p className="text-xs font-medium text-amber-300">Trailer Media Not Attached Yet</p>
                  <h3 className="mt-2 font-display text-xl font-bold text-white">
                    {activeTrailerGame.title}
                  </h3>
                  <p className="mt-2 text-sm text-zinc-300 leading-relaxed">
                    Upload an MP4 or WebM trailer file (or paste a hosted video URL) inside Owner Studio to stream this title’s trailer directly in the theater.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const id = activeTrailerGame.id;
                      setActiveTrailerGame(null);
                      onSelectGame(id);
                    }}
                    className="mt-5 min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white cursor-pointer"
                  >
                    Open Game Page
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
