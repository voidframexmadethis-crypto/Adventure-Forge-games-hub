import {useState} from 'react';
import {
  Bell,
  Compass,
  Flame,
  Grid2X2,
  Home,
  Lock,
  Menu,
  Receipt,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';

export type AppRoute =
  | 'home'
  | 'discover'
  | 'categories'
  | 'featured'
  | 'new'
  | 'access'
  | 'about'
  | 'owner-login'
  | 'studio'
  | 'game';

export type StudioLaunchTab =
  | 'listings'
  | 'uploader'
  | 'releases'
  | 'reviews'
  | 'analytics'
  | 'payhip'
  | 'library_urls'
  | 'editor'
  | 'purchases'
  | 'security';

interface NavbarProps {
  activeRoute: AppRoute;
  activeStudioTab?: StudioLaunchTab;
  isStudioSignedIn?: boolean;
  onNavigate: (route: AppRoute) => void;
  onOpenStudioTab?: (tab: StudioLaunchTab) => void;
  onOpenSearch: () => void;
  onOpenDropAlerts?: () => void;
  dropUnreadCount?: number;
  dropAlertsOn?: boolean;
}

const NAV_ITEMS: Array<{route: AppRoute; label: string; icon: typeof Home}> = [
  {route: 'home', label: 'Home', icon: Home},
  {route: 'discover', label: 'Discover Apps', icon: Compass},
  {route: 'categories', label: 'Categories', icon: Grid2X2},
  {route: 'featured', label: 'Featured', icon: Sparkles},
  {route: 'new', label: 'New Releases', icon: Star},
];

export function Navbar({
  activeRoute,
  onNavigate,
  onOpenStudioTab,
  onOpenSearch,
  onOpenDropAlerts,
  dropUnreadCount = 0,
  dropAlertsOn = false,
}: NavbarProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const go = (route: AppRoute) => {
    onNavigate(route);
    setMenuOpen(false);
  };

  const openStudio = () => {
    setMenuOpen(false);
    if (onOpenStudioTab) {
      onOpenStudioTab('listings');
      return;
    }
    onNavigate('owner-login');
  };

  const isActive = (route: AppRoute) =>
    activeRoute === route || (route === 'discover' && activeRoute === 'game');
  const unreadLabel = dropUnreadCount > 9 ? '9+' : String(dropUnreadCount);

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#08090c]/88 backdrop-blur-xl pt-safe pl-safe pr-safe">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-3 px-4 sm:gap-6 sm:px-6">
          <button
            type="button"
            onClick={() => go('home')}
            className="flex min-h-[44px] shrink-0 cursor-pointer items-center gap-2.5"
            aria-label="Adventure Forge home"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ff5f28] shadow-[0_8px_24px_-10px_rgba(255,95,40,0.9)]">
              <Flame className="h-5 w-5 text-[#0a0a0c]" strokeWidth={2.6} />
            </span>
            <span className="flex flex-col leading-none">
              <span className="font-display text-[15px] font-extrabold tracking-tight text-white">
                Adventure Forge
              </span>
              <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                App Marketplace
              </span>
            </span>
          </button>

          <nav aria-label="Marketplace" className="hidden xl:flex items-center gap-1">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.route}
                type="button"
                onClick={() => go(item.route)}
                aria-current={isActive(item.route) ? 'page' : undefined}
                className={`min-h-[40px] cursor-pointer rounded-full px-3.5 text-sm font-medium transition-colors ${
                  isActive(item.route)
                    ? 'bg-white/[0.07] text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Search apps"
              className="flex min-h-[40px] w-10 items-center justify-center gap-2 rounded-full border border-white/10 bg-white/[0.03] text-zinc-400 transition-colors hover:border-white/25 hover:text-white lg:w-auto lg:justify-start lg:px-3.5"
            >
              <Search className="h-4 w-4 shrink-0" />
              <span className="hidden lg:inline text-sm">Search apps</span>
              <kbd className="ml-2 hidden rounded border border-white/10 bg-black/40 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500 xl:inline">
                ⌘K
              </kbd>
            </button>

            {onOpenDropAlerts && (
              <button
                type="button"
                onClick={onOpenDropAlerts}
                aria-label={`Game drop alerts${
                  dropUnreadCount > 0 ? `, ${dropUnreadCount} unread` : ''
                }`}
                title="Game Drop Alerts"
                className={`relative hidden min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors md:inline-flex ${
                  dropAlertsOn
                    ? 'border-amber-400/40 bg-amber-400/10 text-amber-200 hover:bg-amber-400/20'
                    : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/25 hover:text-white'
                }`}
              >
                <Bell className="h-4 w-4 shrink-0" />
                <span>Drop Alerts</span>
                {dropUnreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 inline-flex min-h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#ff5f28] px-1 text-[10px] font-extrabold leading-none text-[#07080A]">
                    {unreadLabel}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => go('access')}
              className={`hidden min-h-[40px] items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors sm:inline-flex ${
                activeRoute === 'access'
                  ? 'bg-[#ff5f28] text-[#0a0a0c]'
                  : 'border border-white/10 bg-white/[0.03] text-zinc-300 hover:border-white/25 hover:text-white'
              }`}
            >
              <Receipt className="h-4 w-4 shrink-0" />
              <span>My Purchase</span>
            </button>

            <button
              type="button"
              onClick={openStudio}
              aria-label="Owner Studio sign in (private)"
              title="Owner Studio (private)"
              className="hidden min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-white/10 text-zinc-500 transition-colors hover:border-[#ff5f28]/60 hover:text-[#ffa47c] sm:flex"
            >
              <Lock className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
              className="flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center rounded-full border border-white/10 text-zinc-300 hover:text-white xl:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Mobile navigation"
        className="mobile-bottom-nav fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[#0a0b0e]/96 backdrop-blur-xl pb-safe pl-safe pr-safe lg:hidden"
      >
        <div className={`grid h-14 ${onOpenDropAlerts ? 'grid-cols-6' : 'grid-cols-5'}`}>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.route);
            return (
              <button
                key={item.route}
                type="button"
                onClick={() => go(item.route)}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-1 ${
                  active ? 'text-[#ff8a5c]' : 'text-zinc-500'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
                <span className="text-[10px] font-semibold leading-none">
                  {item.route === 'discover'
                    ? 'Discover'
                    : item.route === 'categories'
                      ? 'Categories'
                      : item.route === 'featured'
                        ? 'Featured'
                        : item.route === 'new'
                          ? 'New'
                          : 'Home'}
                </span>
              </button>
            );
          })}
          {onOpenDropAlerts && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                onOpenDropAlerts();
              }}
              aria-label={`Game drop alerts${
                dropUnreadCount > 0 ? `, ${dropUnreadCount} unread` : ''
              }`}
              className={`relative flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-1 ${
                dropAlertsOn ? 'text-amber-300' : 'text-zinc-400'
              }`}
            >
              <span className="relative">
                <Bell className="h-[18px] w-[18px]" />
                {dropUnreadCount > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 inline-flex min-h-[16px] min-w-[16px] items-center justify-center rounded-full bg-[#ff5f28] px-0.5 text-[9px] font-extrabold leading-none text-[#07080A]">
                    {unreadLabel}
                  </span>
                )}
              </span>
              <span className="text-[10px] font-semibold leading-none">Alerts</span>
            </button>
          )}
        </div>
      </nav>

      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-end bg-black/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Marketplace menu"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="h-full w-full max-w-sm overflow-y-auto border-l border-white/[0.08] bg-[#0c0d11] p-5 pt-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="font-display text-base font-bold text-white">Menu</span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl text-zinc-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-1.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.route}
                    type="button"
                    onClick={() => go(item.route)}
                    className="flex min-h-[48px] w-full items-center gap-3 rounded-xl border border-[#ff6b35] bg-black px-3.5 text-left text-sm font-medium text-white transition-colors hover:border-[#e11d2e] hover:bg-[#e11d2e] hover:text-white"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-white" />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              {onOpenDropAlerts && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenDropAlerts();
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 rounded-xl border border-[#ff6b35] bg-black px-3.5 text-left text-sm font-medium text-white transition-colors hover:border-[#e11d2e] hover:bg-[#e11d2e] hover:text-white"
                >
                  <Bell className="h-4 w-4 shrink-0 text-white" />
                  <span>Game Drop Alerts</span>
                  {dropUnreadCount > 0 && (
                    <span className="ml-auto rounded-full bg-[#ff5f28] px-2 py-0.5 text-[10px] font-extrabold text-[#07080A]">
                      {unreadLabel}
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => go('access')}
                className="flex min-h-[48px] w-full items-center gap-3 rounded-xl border border-[#ff6b35] bg-black px-3.5 text-left text-sm font-medium text-white transition-colors hover:border-[#e11d2e] hover:bg-[#e11d2e] hover:text-white"
              >
                <Receipt className="h-4 w-4 shrink-0 text-white" />
                <span>My Purchase / Delivery</span>
              </button>

              <button
                type="button"
                onClick={() => go('about')}
                className="flex min-h-[48px] w-full items-center gap-3 rounded-xl border border-[#ff6b35] bg-black px-3.5 text-left text-sm font-medium text-white transition-colors hover:border-[#e11d2e] hover:bg-[#e11d2e] hover:text-white"
              >
                <Compass className="h-4 w-4 shrink-0 text-white" />
                <span>About Adventure Forge</span>
              </button>
            </div>

            <div className="mt-6 border-t border-white/[0.07] pt-5">
              <button
                type="button"
                onClick={openStudio}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#ff6b35] bg-black text-xs font-semibold text-white transition-colors hover:border-[#e11d2e] hover:bg-[#e11d2e] hover:text-white"
              >
                <Lock className="h-3.5 w-3.5 shrink-0 text-white" />
                <span>Owner Studio (private)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
