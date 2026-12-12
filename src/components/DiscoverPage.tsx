import {useEffect, useMemo, useState} from 'react';
import {motion} from 'motion/react';
import {Compass, Filter, Search, SlidersHorizontal, X} from 'lucide-react';
import {
  APP_CATEGORIES,
  DELIVERY_TYPE_LABELS,
  resolveDeliveryType,
  type AppDeliveryType,
  type GameCategory,
  type PublicGameListing,
} from '../../shared/types.ts';
import {GameCard} from './GameCard.tsx';

export type DiscoverMode = 'all' | 'featured' | 'new';

interface DiscoverPageProps {
  games: PublicGameListing[];
  initialCategory?: GameCategory | 'All';
  mode?: DiscoverMode;
  onSelectGame: (gameId: string) => void;
  onBrowseCategory?: (category: GameCategory | 'All') => void;
}

type SortKey = 'recent' | 'price' | 'name';

const DELIVERY_FILTERS: Array<{id: AppDeliveryType | 'all'; label: string}> = [
  {id: 'all', label: 'All types'},
  {id: 'pwa', label: DELIVERY_TYPE_LABELS.pwa},
  {id: 'browser', label: DELIVERY_TYPE_LABELS.browser},
  {id: 'download', label: DELIVERY_TYPE_LABELS.download},
];

function priceValue(game: PublicGameListing): number {
  const match = (game.pricePlaceholder || '').replace(/,/g, '').match(/\d+(\.\d+)?/);
  return match ? Number(match[0]) : Number.POSITIVE_INFINITY;
}

export function DiscoverPage({
  games,
  initialCategory = 'All',
  mode = 'all',
  onSelectGame,
  onBrowseCategory,
}: DiscoverPageProps) {
  const [selectedCategory, setSelectedCategory] = useState<GameCategory | 'All'>(initialCategory);
  const [deliveryFilter, setDeliveryFilter] = useState<AppDeliveryType | 'all'>('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [query, setQuery] = useState('');

  useEffect(() => {
    setSelectedCategory(initialCategory);
  }, [initialCategory]);

  const heading =
    mode === 'featured'
      ? 'Featured apps'
      : mode === 'new'
        ? 'New releases'
        : 'Discover apps';
  const subheading =
    mode === 'featured'
      ? 'Editor picks and stand-out releases from the Adventure Forge catalog.'
      : mode === 'new'
        ? 'The newest additions to the store, sorted by update time.'
        : 'Browse every game, PWA and installable tool in the catalog.';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = games.filter((game) => {
      if (mode === 'featured' && !game.featured) return false;
      if (selectedCategory !== 'All' && game.category !== selectedCategory) return false;
      if (deliveryFilter !== 'all' && resolveDeliveryType(game) !== deliveryFilter) return false;
      if (!q) return true;
      return `${game.title} ${game.tagline} ${game.category} ${game.description}`
        .toLowerCase()
        .includes(q);
    });

    return list.sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title);
      if (sort === 'price') return priceValue(a) - priceValue(b);
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    });
  }, [games, mode, selectedCategory, deliveryFilter, query, sort]);

  const activeFilters =
    selectedCategory !== 'All' || deliveryFilter !== 'all' || query.trim().length > 0;

  if (games.length === 0) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center">
        <p className="text-sm text-zinc-500">No apps yet.</p>
      </div>
    );
  }

  const reset = () => {
    setSelectedCategory('All');
    setDeliveryFilter('all');
    setQuery('');
    onBrowseCategory?.('All');
  };

  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1]}}
      className="space-y-7"
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ff8a5c]">
            <Compass className="h-3.5 w-3.5" />
            Adventure Forge catalog
          </p>
          <h1 className="mt-1.5 font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            {heading}
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-zinc-400">{subheading}</p>
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search apps..."
            aria-label="Search apps"
            className="min-h-[44px] w-full rounded-full border border-white/10 bg-[#101116] pl-11 pr-10 text-sm text-white placeholder:text-zinc-600 focus:border-[#ff5f28] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 flex min-h-[36px] min-w-[36px] -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-zinc-500 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="space-y-3">
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('All');
              onBrowseCategory?.('All');
            }}
            aria-pressed={selectedCategory === 'All'}
            className="af-chip inline-flex min-h-[38px] shrink-0 cursor-pointer items-center rounded-full px-3.5 text-xs font-semibold"
          >
            All categories
          </button>
          {APP_CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => {
                setSelectedCategory(category);
                onBrowseCategory?.(category);
              }}
              aria-pressed={selectedCategory === category}
              className="af-chip inline-flex min-h-[38px] shrink-0 cursor-pointer items-center rounded-full px-3.5 text-xs font-semibold"
            >
              {category}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-500">
            <Filter className="h-3.5 w-3.5" />
            Type
          </span>
          {DELIVERY_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              onClick={() => setDeliveryFilter(filter.id)}
              aria-pressed={deliveryFilter === filter.id}
              className="af-chip inline-flex min-h-[34px] shrink-0 cursor-pointer items-center rounded-full px-3 text-[11px] font-semibold"
            >
              {filter.label}
            </button>
          ))}

          <label className="ml-auto inline-flex min-h-[34px] items-center gap-2 rounded-full border border-white/10 bg-[#101116] px-3 text-[11px] text-zinc-400">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span className="sr-only">Sort apps</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className="cursor-pointer bg-transparent pr-1 text-[11px] font-semibold text-zinc-200 focus:outline-none"
            >
              <option value="recent">Newest first</option>
              <option value="price">Price: low to high</option>
              <option value="name">Name A–Z</option>
            </select>
          </label>
        </div>
      </div>

      <p className="text-xs text-zinc-500">
        {filtered.length} {filtered.length === 1 ? 'app' : 'apps'}
        {activeFilters && (
          <button
            type="button"
            onClick={reset}
            className="ml-2 cursor-pointer font-semibold text-[#ff8a5c] hover:underline"
          >
            Clear filters
          </button>
        )}
      </p>

      {filtered.length === 0 ? (
        <div className="af-panel rounded-3xl p-10 text-center">
          <p className="font-display text-lg font-semibold text-white">
            {games.length === 0 ? 'No apps yet.' : 'No apps found.'}
          </p>
          {activeFilters && (
            <button
              type="button"
              onClick={reset}
              className="af-outline mt-5 inline-flex min-h-[42px] cursor-pointer items-center rounded-full px-5 text-xs font-semibold"
            >
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((game) => (
            <GameCard key={game.id} game={game} onSelect={onSelectGame} />
          ))}
        </div>
      )}
    </motion.div>
  );
}
