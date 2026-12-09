import {useMemo, useState} from 'react';
import {Search, X} from 'lucide-react';
import type {PublicGameListing} from '../../shared/types.ts';
import {GameCard} from './GameCard.tsx';

interface DiscoverPageProps {
  games: PublicGameListing[];
  onSelectGame: (gameId: string) => void;
}

type FilterKey = 'all' | 'published' | 'upcoming' | 'vault';

export function DiscoverPage({games, onSelectGame}: DiscoverPageProps) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    return games.filter((g) => {
      if (filter === 'published' && g.status !== 'published') return false;
      if (filter === 'upcoming' && g.status !== 'upcoming') return false;
      if (filter === 'vault' && !g.vaultExclusive) return false;
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return `${g.title} ${g.tagline} ${g.category} ${g.description}`.toLowerCase().includes(q);
    });
  }, [games, filter, query]);

  const filterTabs: Array<{id: FilterKey; label: string}> = [
    {id: 'all', label: 'All Titles'},
    {id: 'published', label: 'Catalog'},
    {id: 'upcoming', label: 'Upcoming'},
    {id: 'vault', label: 'Exclusive Vault'},
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div>
          <p className="text-xs font-medium text-sky-400">Complete Storefront</p>
          <h1 className="mt-1 font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
            Discover Games
          </h1>
          <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
            Browse every published and upcoming Adventure Forge title. All pricing, availability, and release details are managed directly in the Owner Studio.
          </p>
        </div>

        <div className="w-full lg:w-80 relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by title or genre..."
            aria-label="Filter catalog games"
            className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#0E1116] pl-10 pr-10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search filter"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Segmented Filter Controls */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-white/[0.08] bg-[#0E1116]">
        {filterTabs.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-emerald-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-10 text-center">
          <p className="text-base font-medium text-zinc-200">No matching listings found</p>
          <p className="mt-1 text-sm text-zinc-400">
            Adjust your filter or add new listings from the private Owner Studio.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((game) => (
            <GameCard key={game.id} game={game} onSelect={onSelectGame} />
          ))}
        </div>
      )}
    </div>
  );
}
