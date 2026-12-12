import {motion} from 'motion/react';
import {ArrowRight, Grid2X2} from 'lucide-react';
import {
  APP_CATEGORIES,
  type GameCategory,
  type PublicGameListing,
} from '../../shared/types.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface CategoriesPageProps {
  games: PublicGameListing[];
  onBrowseCategory: (category: GameCategory) => void;
  onSelectGame: (gameId: string) => void;
}

const CATEGORY_BLURB: Partial<Record<GameCategory, string>> = {
  'Adventure Games': 'Story-driven quests, exploration and action.',
  'Simulation Games': 'Build, manage and grow your own world.',
  'Racing Games': 'Speed, tracks and time trials.',
  'Survival Games': 'Craft, gather and stay alive.',
  'Casual Games': 'Short sessions, easy pick-up-and-play.',
  'Productivity Apps': 'Tools that help you plan, focus and finish.',
  'Creative Apps': 'Make art, music, video and ideas.',
  'Other Applications': 'Everything else worth installing.',
};

export function CategoriesPage({games, onBrowseCategory, onSelectGame}: CategoriesPageProps) {
  const activeCategories = APP_CATEGORIES.filter((category) =>
    games.some((game) => game.category === category),
  );

  if (activeCategories.length === 0) {
    return (
      <div className="flex min-h-[55vh] items-center justify-center">
        <p className="text-sm text-zinc-500">No categories yet.</p>
      </div>
    );
  }

  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1]}}
      className="space-y-7"
    >
      <div>
        <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ff8a5c]">
          <Grid2X2 className="h-3.5 w-3.5" />
          Browse
        </p>
        <h1 className="mt-1.5 font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
          Categories
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">
          Pick a category to see every game, PWA and tool inside it.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {activeCategories.map((category) => {
          const inCategory = games.filter((g) => g.category === category);
          const cover = (inCategory.find((g) => g.coverImage) ?? inCategory[0])?.coverImage || '';
          return (
            <article
              key={category}
              className="group flex flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0e0f13]"
            >
              <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#14151a]">
                {cover ? (
                  <ResilientImage
                    src={cover}
                    alt=""
                    className="h-full w-full object-cover opacity-80 transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <span className="absolute inset-0 bg-[radial-gradient(circle_at_25%_25%,rgba(255,95,40,0.2),transparent_65%)]" />
                )}
                <span className="absolute inset-0 bg-gradient-to-t from-[#0b0c10] via-[#0b0c10]/40 to-transparent" />
                <span className="absolute bottom-3 left-3 rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-md">
                  {inCategory.length} {inCategory.length === 1 ? 'app' : 'apps'}
                </span>
              </div>

              <div className="flex flex-1 flex-col p-4">
                <h2 className="text-sm font-bold text-white">{category}</h2>
                <p className="mt-1 flex-1 text-xs leading-relaxed text-zinc-400">
                  {CATEGORY_BLURB[category] ?? 'More apps in this category.'}
                </p>

                {inCategory.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {inCategory.slice(0, 3).map((game) => (
                      <button
                        key={game.id}
                        type="button"
                        onClick={() => onSelectGame(game.id)}
                        className="max-w-full cursor-pointer truncate rounded-full border border-white/10 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-[#ff5f28]/50 hover:text-white"
                      >
                        {game.title}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onBrowseCategory(category)}
                  className="mt-4 inline-flex min-h-[38px] cursor-pointer items-center justify-between gap-2 rounded-full border border-white/10 px-3.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-[#ff5f28]/60 hover:text-white"
                >
                  <span>Explore category</span>
                  <ArrowRight className="h-3.5 w-3.5 text-[#ff8a5c]" />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </motion.div>
  );
}
