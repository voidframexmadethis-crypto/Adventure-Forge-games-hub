import {motion} from 'motion/react';
import {
  ArrowRight,
  BadgeCheck,
  ChevronRight,
  Download,
  Flame,
  MonitorSmartphone,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
} from 'lucide-react';
import {
  APP_CATEGORIES,
  DELIVERY_TYPE_LABELS,
  resolveDeliveryType,
  type GameCategory,
  type GameRelease,
  type PublicGameListing,
} from '../../shared/types.ts';
import {ReleasesList} from './ReleasesList.tsx';
import {computeRatingSummary, useReviewsStore} from '../lib/reviews.ts';
import {GameCard, toSafeCheckoutHref} from './GameCard.tsx';
import {ResilientImage} from './ResilientImage.tsx';

interface StorefrontHomeProps {
  games: PublicGameListing[];
  releases?: GameRelease[];
  onSelectGame: (gameId: string) => void;
  onNavigate: (
    route: 'discover' | 'categories' | 'featured' | 'new' | 'access' | 'about',
  ) => void;
  onBrowseCategory?: (category: GameCategory) => void;
}

function SectionHeader({
  eyebrow,
  title,
  action,
  onAction,
}: {
  eyebrow: string;
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ff8a5c]">
          {eyebrow}
        </p>
        <h2 className="mt-1 font-display text-xl font-bold tracking-tight text-white sm:text-2xl">
          {title}
        </h2>
      </div>
      {action && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-zinc-400 transition-colors hover:text-[#ffa47c] sm:text-sm"
        >
          <span>{action}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function StorefrontHome({
  games,
  releases = [],
  onSelectGame,
  onNavigate,
  onBrowseCategory,
}: StorefrontHomeProps) {
  const {reviews} = useReviewsStore();

  const featured = games.filter((g) => g.featured);
  const hero = featured[0] ?? games[0] ?? null;
  const heroCheckout = hero ? toSafeCheckoutHref(hero.payhipCheckoutUrl) : null;
  const heroDelivery = hero ? resolveDeliveryType(hero) : 'browser';

  const featuredApps = (featured.length > 0 ? featured : games).slice(0, 5);

  const newReleases = [...games]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 4);

  const popular = [...games]
    .sort((a, b) => {
      const aRating = computeRatingSummary(reviews.filter((r) => r.gameId === a.id));
      const bRating = computeRatingSummary(reviews.filter((r) => r.gameId === b.id));
      if (bRating.count !== aRating.count) return bRating.count - aRating.count;
      if (bRating.average !== aRating.average) return bRating.average - aRating.average;
      return Number(b.featured) - Number(a.featured);
    })
    .slice(0, 4);

  const categories = APP_CATEGORIES.map((category) => {
    const inCategory = games.filter((g) => g.category === category);
    return {
      category,
      count: inCategory.length,
      cover: (inCategory.find((g) => g.coverImage) ?? inCategory[0])?.coverImage || '',
    };
  }).filter((item) => item.count > 0);

  const openCategory = (category: GameCategory) => {
    if (onBrowseCategory) {
      onBrowseCategory(category);
      return;
    }
    onNavigate('discover');
  };

  if (games.length === 0 && releases.length === 0) {
    return (
      <motion.div
        initial={{opacity: 0}}
        animate={{opacity: 1}}
        transition={{duration: 0.3}}
        className="flex min-h-[55vh] items-center justify-center"
      >
        <p className="text-sm text-zinc-500">No apps yet.</p>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{opacity: 0, y: 10}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.35, ease: [0.22, 1, 0.36, 1]}}
      className="space-y-12 sm:space-y-16"
    >
      {/* Hero */}
      <section className="overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0c0d11]">
        <div className="grid lg:grid-cols-[1.05fr_0.95fr]">
          <div className="flex flex-col justify-center p-6 sm:p-10 lg:p-12">
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#ff5f28]/35 bg-[#ff5f28]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#ffa47c]">
              <Flame className="h-3.5 w-3.5" />
              Adventure Forge Marketplace
            </span>
            <h1 className="mt-4 font-display text-3xl font-extrabold leading-[1.05] tracking-tight text-white [text-wrap:balance] sm:text-5xl">
              Games, PWAs and tools. Built to install and play.
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-zinc-400 sm:text-base">
              Discover hand-picked browser games and installable apps on phones, tablets,
              computers, Xbox One, Xbox One S, Xbox Series S, Xbox Series X, Xbox Scorpio,
              and Wii U. Buy once, get your launch link or download straight away. No account
              needed.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('discover')}
                className="af-primary inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full px-6 text-sm font-bold"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Browse apps</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('access')}
                className="af-outline inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full px-5 text-sm font-semibold"
              >
                <Receipt className="h-4 w-4 text-[#ff8a5c]" />
                <span>Get my purchase</span>
              </button>
            </div>

            <dl className="mt-8 grid grid-cols-3 gap-3 border-t border-white/[0.07] pt-5 text-xs">
              <div>
                <dt className="flex items-center gap-1.5 font-semibold text-white">
                  <BadgeCheck className="h-3.5 w-3.5 text-[#ff8a5c]" />
                  Instant
                </dt>
                <dd className="mt-0.5 text-zinc-500">Delivery after payment</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 font-semibold text-white">
                  <MonitorSmartphone className="h-3.5 w-3.5 text-[#ff8a5c]" />
                  Installable
                </dt>
                <dd className="mt-0.5 text-zinc-500">Phone, tablet, desktop, Xbox, Wii U</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 font-semibold text-white">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#ff8a5c]" />
                  No account
                </dt>
                <dd className="mt-0.5 text-zinc-500">Buy and leave</dd>
              </div>
            </dl>
          </div>

          {hero ? (
            <div className="relative min-h-[260px] border-t border-white/[0.07] lg:min-h-[420px] lg:border-l lg:border-t-0">
              <ResilientImage
                src={hero.heroImage || hero.coverImage}
                alt={`${hero.title} key artwork`}
                fallbackTitle={hero.title}
                priority
                className="absolute inset-0 h-full w-full object-cover"
              />
              <div className="af-hero-scrim absolute inset-0" />
              <div className="absolute inset-x-0 bottom-0 p-5 sm:p-7">
                <p className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#ffa47c]">
                  <Sparkles className="h-3.5 w-3.5" />
                  Featured app
                  <span className="text-zinc-500">·</span>
                  <span className="text-zinc-300 normal-case tracking-normal">
                    {DELIVERY_TYPE_LABELS[heroDelivery]}
                  </span>
                </p>
                <h2 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                  {hero.title}
                </h2>
                <p className="mt-1 line-clamp-2 max-w-lg text-sm text-zinc-300">
                  {hero.tagline}
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  {heroCheckout ? (
                    <a
                      href={heroCheckout}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="af-primary inline-flex min-h-[42px] items-center gap-2 rounded-full px-5 text-sm font-bold"
                    >
                      <ShoppingBag className="h-4 w-4" />
                      <span>{hero.pricePlaceholder || 'Buy now'}</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectGame(hero.id)}
                      className="af-primary inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-full px-5 text-sm font-bold"
                    >
                      <ArrowRight className="h-4 w-4" />
                      <span>View app</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectGame(hero.id)}
                    className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-full border border-white/20 bg-black/50 px-4 text-sm font-semibold text-white backdrop-blur-md transition-colors hover:border-[#ff5f28]/60"
                  >
                    Details
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Category chips */}
      <section aria-labelledby="browse-categories" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2
            id="browse-categories"
            className="font-display text-lg font-bold tracking-tight text-white"
          >
            Browse categories
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('categories')}
            className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 text-xs font-semibold text-zinc-400 hover:text-[#ffa47c]"
          >
            All categories
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          {categories.map((item) => (
            <button
              key={item.category}
              type="button"
              onClick={() => openCategory(item.category)}
              className="af-chip inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-2 rounded-full px-3.5 text-xs font-semibold"
            >
              <span>{item.category}</span>
              <span className="rounded-full bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                {item.count}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Featured apps */}
      {featuredApps.length > 0 && (
        <section aria-labelledby="featured-apps" className="space-y-4">
          <SectionHeader
            eyebrow="Hand picked"
            title="Featured apps"
            action="See all featured"
            onAction={() => onNavigate('featured')}
          />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 sm:gap-4">
            {featuredApps.map((game) => (
              <GameCard key={game.id} game={game} onSelect={onSelectGame} variant="tile" />
            ))}
          </div>
        </section>
      )}

      {/* New releases */}
      {newReleases.length > 0 && (
        <section aria-labelledby="new-releases" className="space-y-4">
          <SectionHeader
            eyebrow="Just added"
            title="New releases"
            action="See all new"
            onAction={() => onNavigate('new')}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {newReleases.map((game) => (
              <GameCard key={game.id} game={game} onSelect={onSelectGame} />
            ))}
          </div>
        </section>
      )}

      {/* Published releases */}
      {releases.length > 0 && (
        <section aria-labelledby="published-releases" className="space-y-4">
          <SectionHeader
            eyebrow="Download now"
            title="Latest releases"
          />
          <ReleasesList releases={releases} onSelectGame={onSelectGame} />
        </section>
      )}

      {/* Category artwork tiles */}
      <section aria-labelledby="shop-by-category" className="space-y-4">
        <SectionHeader
          eyebrow="Explore"
          title="Shop by category"
          action="Browse all"
          onAction={() => onNavigate('categories')}
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {categories.map((item) => (
            <button
              key={item.category}
              type="button"
              onClick={() => openCategory(item.category)}
              className="group relative aspect-[16/9] cursor-pointer overflow-hidden rounded-2xl border border-white/[0.08] bg-[#101116] text-left"
            >
              {item.cover ? (
                <ResilientImage
                  src={item.cover}
                  alt=""
                  className="absolute inset-0 h-full w-full object-cover opacity-70 transition-transform duration-300 group-hover:scale-105"
                />
              ) : (
                <span className="absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(255,95,40,0.22),transparent_65%)]" />
              )}
              <span className="absolute inset-0 bg-gradient-to-t from-[#08090c] via-[#08090c]/55 to-transparent" />
              <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-3">
                <span>
                  <span className="block text-sm font-bold text-white">{item.category}</span>
                  <span className="block text-[11px] text-zinc-400">
                    {item.count} {item.count === 1 ? 'app' : 'apps'}
                  </span>
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-full border border-white/20 text-white transition-colors group-hover:border-[#ff5f28] group-hover:text-[#ffa47c]">
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Popular */}
      {popular.length > 0 && (
        <section aria-labelledby="popular-apps" className="space-y-4">
          <SectionHeader
            eyebrow="Most reviewed"
            title="Popular on Adventure Forge"
            action="Discover apps"
            onAction={() => onNavigate('discover')}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {popular.map((game) => (
              <GameCard key={game.id} game={game} onSelect={onSelectGame} />
            ))}
          </div>
        </section>
      )}

      {/* Delivery explainer */}
      <section className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="af-panel rounded-3xl p-6 sm:p-8">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ff8a5c]">
            How delivery works
          </p>
          <h2 className="mt-1.5 font-display text-xl font-bold text-white sm:text-2xl">
            Buy once. Get your app in three steps.
          </h2>
          <ol className="mt-5 space-y-4">
            {[
              {
                icon: ShoppingBag,
                title: 'Pay securely',
                body: 'Checkout opens on Payhip. Your payment and receipt are handled there.',
              },
              {
                icon: Download,
                title: 'Receive access',
                body: 'Payhip emails your receipt. Use the transaction ID on the My Purchase page to get your launch link or download.',
              },
              {
                icon: MonitorSmartphone,
                title: 'Play or install',
                body: 'Installable PWAs can be added to your home screen from the browser. Downloads arrive as a package.',
              },
            ].map((step, index) => {
              const Icon = step.icon;
              return (
                <li key={step.title} className="flex gap-3.5">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#ff5f28]/30 bg-[#ff5f28]/10">
                    <Icon className="h-4 w-4 text-[#ffa47c]" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-white">
                      <span className="mr-1.5 font-mono text-xs text-[#ff8a5c]">
                        0{index + 1}
                      </span>
                      {step.title}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">{step.body}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="af-panel flex flex-col justify-between rounded-3xl p-6 sm:p-8">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">
              <Star className="h-3 w-3 text-[#ff8a5c]" />
              Delivery types
            </span>
            <h3 className="mt-3 font-display text-lg font-bold text-white">
              Every app says exactly what you get.
            </h3>
            <ul className="mt-4 space-y-3 text-xs text-zinc-400">
              <li>
                <span className="font-semibold text-white">Installable PWA</span> — opens in
                the browser and installs to your home screen on iPhone, Android, tablet or
                desktop.
              </li>
              <li>
                <span className="font-semibold text-white">Browser app</span> — plays right
                away from a launch link. Nothing to install.
              </li>
              <li>
                <span className="font-semibold text-white">Download package</span> — a
                verified download link for your device.
              </li>
            </ul>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('access')}
            className="af-outline mt-6 inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold"
          >
            <Receipt className="h-4 w-4 text-[#ff8a5c]" />
            <span>Recover a purchase</span>
          </button>
        </div>
      </section>

      {/* Full catalog */}
      <section aria-labelledby="all-apps" className="space-y-4">
        <SectionHeader
          eyebrow="Everything"
          title="All apps and games"
          action="Open discover"
          onAction={() => onNavigate('discover')}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {games.map((game) => (
            <GameCard key={game.id} game={game} onSelect={onSelectGame} />
          ))}
        </div>
      </section>
    </motion.div>
  );
}
