import {useEffect, useMemo, useState} from 'react';
import {motion} from 'motion/react';
import {Compass, Search, X} from 'lucide-react';
import type {GameCategory, PublicGameListing} from '../../shared/types.ts';
import {GameCard} from './GameCard.tsx';

interface DiscoverPageProps {
  games: PublicGameListing[];
  initialCategory?: GameCategory | 'All';
  onSelectGame: (gameId: string) => void;
}

type FilterKey = 'all' | 'published' | 'upcoming' | 'vault';

const CATEGORY_OPTIONS: Array<GameCategory | 'All'> = [
  'All',
  'Simulation',
  'Survival Adventure',
  'Upcoming Release',
  'Exclusive Vault',
];

export function DiscoverPage({
  games,
  initialCategory = 'All',
  onSelectGame,
}: DiscoverPageProps) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [selectedCategory, setSelectedCategory] = useState<GameCategory | 'All'>(initialCategory);
  const [query, setQuery] = useState('');

  useEffect(() => {
    setSelectedCategory(initialCategory);
  }, [initialCategory]);

  const filtered = useMemo(() => {
    return games.filter((g) => {
      if (filter === 'published' && g.status !== 'published') return false;
      if (filter === 'upcoming' && g.status !== 'upcoming') return false;
      if (filter === 'vault' && !g.vaultExclusive) return false;
      if (selectedCategory !== 'All' && g.category !== selectedCategory) return false;
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return `${g.title} ${g.tagline} ${g.category} ${g.description}`.toLowerCase().includes(q);
    });
  }, [games, filter, selectedCategory, query]);

  const filterTabs: Array<{id: FilterKey; label: string}> = [
    {id: 'all', label: 'All Titles'},
    {id: 'published', label: 'Available Now'},
    {id: 'upcoming', label: 'Upcoming'},
    {id: 'vault', label: 'Exclusive Vault'},
  ];

  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1]}}
      className="space-y-7"
    >
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div>
          <p className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5" />
            <span>Complete Marketplace Catalog</span>
          </p>
          <h1 className="mt-1 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Discover Games
          </h1>
          <p className="mt-2 text-sm text-zinc-400 max-w-2xl">
            Browse every Adventure Forge game release, category, and collector edition. Filter by genre, release status, or search directly.
          </p>
        </div>

        <div className="w-full lg:w-80 relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by title or genre..."
            aria-label="Filter catalog games"
            className="w-full min-h-[44px] rounded-full border border-white/10 bg-[#10131A] pl-11 pr-10 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search filter"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Segmented Release + Category Filter Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl border border-white/[0.08] bg-[#0D1017] w-fit">
          {filterTabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`min-h-[38px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'gold-pill-button text-[#07080A]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORY_OPTIONS.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-[36px] px-3.5 rounded-full border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                    : 'border-white/10 bg-[#0D1017] text-zinc-400 hover:text-white hover:border-white/25'
                }`}
              >
                {cat === 'All' ? 'All Categories' : cat}
              </button>
            );
          })}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="obsidian-surface rounded-3xl border border-white/[0.08] p-10 text-center">
          <p className="font-display text-lg font-semibold text-white">No matching titles found</p>
          <p className="mt-1.5 text-sm text-zinc-400">
            Adjust your category or search query, or publish additional releases inside Owner Studio.
          </p>
          {(selectedCategory !== 'All' || filter !== 'all' || query) && (
            <button
              type="button"
              onClick={() => {
                setFilter('all');
                setSelectedCategory('All');
                setQuery('');
              }}
              className="mt-5 min-h-[42px] px-5 rounded-full border border-amber-400/45 bg-amber-400/10 hover:bg-amber-400/20 text-xs font-semibold text-amber-200 cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
          {filtered.map((game) => (
            <GameCard key={game.id} game={game} onSelect={onSelectGame} />
          ))}
        </div>
      )}
    </motion.div>
  );
}
