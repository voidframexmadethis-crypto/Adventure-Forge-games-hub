import {useEffect, useMemo, useRef, useState} from 'react';
import {ArrowRight, Search, Star, X} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {computeRatingSummary, useReviewsStore} from '../lib/reviews.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface SearchOverlayProps {
  open: boolean;
  games: PublicGameListing[];
  onClose: () => void;
  onSelectGame: (gameId: string) => void;
}

export function SearchOverlay({open, games, onClose, onSelectGame}: SearchOverlayProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const {reviews} = useReviewsStore();

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) onClose();
      }
      if (e.key === 'Escape' && open) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return games;
    return games.filter((g) => {
      const haystack = [
        g.title,
        g.tagline,
        g.category,
        g.description,
        g.supportedDevices.map((d) => d.platform).join(' '),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [games, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-start justify-center p-4 sm:pt-16"
      role="dialog"
      aria-modal="true"
      aria-label="Search Adventure Forge games"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-3xl border border-amber-400/30 bg-[#0D1017] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-white/[0.08]">
          <Search className="w-5 h-5 text-amber-300 shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search titles, genres, or supported devices..."
            className="w-full bg-transparent text-sm sm:text-base text-white placeholder:text-zinc-500 focus:outline-none min-h-[44px]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto divide-y divide-white/[0.06]">
          {results.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-zinc-300">
                {games.length === 0
                  ? 'No games are published yet'
                  : `No games matched “${query}”`}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {games.length === 0
                  ? 'Publish titles from Owner Studio to make them searchable here.'
                  : 'Try another title, category, or supported platform.'}
              </p>
            </div>
          ) : (
            results.map((game) => {
              const summary = computeRatingSummary(reviews.filter((r) => r.gameId === game.id));
              return (
                <button
                  key={game.id}
                  type="button"
                  onClick={() => {
                    onSelectGame(game.id);
                    onClose();
                  }}
                  className="w-full flex items-center gap-4 p-4 text-left hover:bg-amber-400/[0.05] transition-colors cursor-pointer min-h-[72px]"
                >
                  <div className="w-20 h-14 rounded-xl overflow-hidden border border-white/10 shrink-0 bg-[#151921]">
                    <ResilientImage
                      src={game.coverImage}
                      alt={game.title}
                      fallbackTitle={game.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <span className="text-amber-300 font-medium">{game.category}</span>
                      {summary.count > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-amber-200 tabular-nums">
                            <Star className="w-3 h-3 fill-amber-300 text-amber-300" />
                            {summary.average.toFixed(1)}
                          </span>
                        </>
                      )}
                      {game.pricePlaceholder && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-zinc-200">{game.pricePlaceholder}</span>
                        </>
                      )}
                    </div>
                    <p className="mt-0.5 font-display text-base font-bold text-white truncate">
                      {game.title}
                    </p>
                    <p className="text-xs text-zinc-400 truncate">{game.tagline}</p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-amber-300/70 shrink-0" />
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
