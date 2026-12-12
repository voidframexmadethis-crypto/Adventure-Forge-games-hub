import {useState} from 'react';
import {
  Compass,
  Crown,
  Film,
  Gamepad2,
  Home,
  Info,
  Library,
  MoreHorizontal,
  Search,
  Sparkles,
  UploadCloud,
  User,
  X,
} from 'lucide-react';

export type AppRoute =
  | 'home'
  | 'discover'
  | 'trailers'
  | 'library'
  | 'vault'
  | 'about'
  | 'account'
  | 'owner-login'
  | 'studio'
  | 'game';

export type StudioLaunchTab =
  | 'listings'
  | 'uploader'
  | 'reviews'
  | 'analytics'
  | 'payhip'
  | 'library_urls'
  | 'editor'
  | 'purchases'
  | 'security';

interface NavbarCustomerSummary {
  email?: string | null;
  displayName?: string | null;
  emailVerified?: boolean;
}

interface NavbarProps {
  activeRoute: AppRoute;
  activeStudioTab?: StudioLaunchTab;
  isStudioSignedIn?: boolean;
  onNavigate: (route: AppRoute) => void;
  onOpenStudioTab?: (tab: StudioLaunchTab) => void;
  onOpenSearch: () => void;
  customerUser?: NavbarCustomerSummary | null;
}

export function Navbar({
  activeRoute,
  activeStudioTab,
  isStudioSignedIn,
  onNavigate,
  onOpenStudioTab,
  onOpenSearch,
  customerUser,
}: NavbarProps) {
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);

  const accountLabel = customerUser
    ? (customerUser.displayName || customerUser.email?.split('@')[0] || 'Account').slice(0, 14)
    : 'Sign In';

  const accountInitial = customerUser
    ? (customerUser.displayName || customerUser.email || 'A').charAt(0).toUpperCase()
    : null;

  const go = (route: AppRoute) => {
    onNavigate(route);
    setMoreSheetOpen(false);
  };

  const goStudio = (tab: StudioLaunchTab) => {
    setMoreSheetOpen(false);
    if (onOpenStudioTab) {
      onOpenStudioTab(tab);
      return;
    }
    onNavigate(isStudioSignedIn ? 'studio' : 'owner-login');
  };

  const sidebarItems: Array<{
    key: string;
    label: string;
    icon: typeof Home;
    active: boolean;
    onClick: () => void;
  }> = [
    {
      key: 'home',
      label: 'Home',
      icon: Home,
      active: activeRoute === 'home',
      onClick: () => go('home'),
    },
    {
      key: 'discover',
      label: 'Discover',
      icon: Compass,
      active: activeRoute === 'discover' || activeRoute === 'game',
      onClick: () => go('discover'),
    },
    {
      key: 'trailers',
      label: 'Trailers',
      icon: Film,
      active: activeRoute === 'trailers',
      onClick: () => go('trailers'),
    },
    {
      key: 'library',
      label: 'Library',
      icon: Library,
      active: activeRoute === 'library',
      onClick: () => go('library'),
    },
    {
      key: 'vault',
      label: 'Vault',
      icon: Sparkles,
      active: activeRoute === 'vault',
      onClick: () => go('vault'),
    },
    {
      key: 'studio',
      label: 'Owner Studio',
      icon: Crown,
      active:
        (activeRoute === 'studio' || activeRoute === 'owner-login') &&
        activeStudioTab !== 'uploader',
      onClick: () => goStudio('listings'),
      isBigYellow: true,
    },
    {
      key: 'uploader',
      label: 'Uploader',
      icon: UploadCloud,
      active: activeRoute === 'studio' && activeStudioTab === 'uploader',
      onClick: () => goStudio('uploader'),
    },
  ];

  const mobileTabs: Array<{
    key: string;
    label: string;
    icon: typeof Home;
    active: boolean;
    onClick: () => void;
  }> = [
    {
      key: 'home',
      label: 'Home',
      icon: Home,
      active: activeRoute === 'home',
      onClick: () => go('home'),
    },
    {
      key: 'discover',
      label: 'Discover',
      icon: Gamepad2,
      active: activeRoute === 'discover' || activeRoute === 'game',
      onClick: () => go('discover'),
    },
    {
      key: 'trailers',
      label: 'Trailers',
      icon: Film,
      active: activeRoute === 'trailers',
      onClick: () => go('trailers'),
    },
    {
      key: 'library',
      label: 'Library',
      icon: Library,
      active: activeRoute === 'library',
      onClick: () => go('library'),
    },
    {
      key: 'more',
      label: 'More',
      icon: MoreHorizontal,
      active:
        moreSheetOpen ||
        activeRoute === 'vault' ||
        activeRoute === 'about' ||
        activeRoute === 'account' ||
        activeRoute === 'studio' ||
        activeRoute === 'owner-login',
      onClick: () => setMoreSheetOpen(true),
    },
  ];

  return (
    <>
      {/* Top App Store Header Bar */}
      <header className="sticky top-0 z-40 border-b border-amber-400/15 bg-[#06070A]/90 backdrop-blur-xl pt-safe pl-safe pr-safe">
        <div className="mx-auto max-w-[1440px] px-3 sm:px-6 h-14 lg:h-[68px] flex items-center justify-between gap-2 sm:gap-5">
          {/* Brand Logo */}
          <button
            type="button"
            onClick={() => go('home')}
            className="flex items-center gap-2 sm:gap-3 shrink-0 cursor-pointer min-h-[44px] group"
            aria-label="Adventure Forge Home"
          >
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl border border-amber-400/45 bg-gradient-to-br from-amber-300/20 via-amber-500/10 to-transparent flex items-center justify-center shadow-[0_0_20px_-6px_rgba(245,196,81,0.5)] group-hover:border-amber-300 transition-colors">
              <Crown className="w-4 h-4 sm:w-5 sm:h-5 text-amber-300" />
            </div>
            <div className="flex flex-col text-left leading-none">
              <span className="font-brand text-[12px] sm:text-base font-bold tracking-[0.08em] gold-brand-text whitespace-nowrap">
                ADVENTURE
              </span>
              <span className="font-brand text-[10px] sm:text-xs font-bold tracking-[0.2em] text-amber-300/90 whitespace-nowrap mt-0.5">
                FORGE
              </span>
            </div>
          </button>

          {/* Center Search Bar Trigger */}
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search games"
            className="flex-1 min-w-0 max-w-md min-h-[38px] sm:min-h-[42px] px-2.5 sm:px-4 rounded-full border border-white/[0.1] bg-[#10131A]/90 hover:border-amber-400/40 hover:bg-[#141821] text-zinc-400 hover:text-zinc-200 transition-all flex items-center justify-between gap-2 text-xs sm:text-sm cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-zinc-400 shrink-0" />
              <span className="truncate">Search games...</span>
            </span>
            <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded border border-white/10 bg-black/40 font-mono text-[10px] text-zinc-500 shrink-0">
              ⌘K
            </kbd>
          </button>

          {/* Right Header Navigation: Big Yellow Owner Studio Button + Customer Account Button */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Big Yellow Owner Studio Button */}
            <button
              type="button"
              onClick={() => goStudio('listings')}
              className="min-h-[42px] px-4 sm:px-5 rounded-full bg-amber-400 hover:bg-amber-300 active:scale-95 text-black font-black text-xs sm:text-sm inline-flex items-center gap-2 border-2 border-amber-300 shadow-[0_0_22px_rgba(245,196,81,0.6)] transition-all cursor-pointer whitespace-nowrap shrink-0"
              aria-label="Owner Studio - Instant Direct Access"
            >
              <Crown className="w-4 h-4 text-black shrink-0 fill-black" />
              <span>Owner Studio</span>
            </button>

            {/* Customer Account & Library Button */}
            <button
              type="button"
              onClick={() => go('account')}
              className="min-h-[42px] px-3.5 sm:px-4 rounded-full border border-white/20 bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 hover:text-white font-semibold text-xs sm:text-sm inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0"
              aria-label="Customer Account & Library"
            >
              <User className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="hidden sm:inline">{accountLabel}</span>
              <span className="sm:hidden">Account</span>
            </button>
          </div>
        </div>
      </header>

      {/* Desktop Left Vertical Storefront Rail */}
      <aside
        aria-label="Primary marketplace navigation"
        className="hidden lg:flex fixed left-0 top-[68px] bottom-0 w-[108px] z-30 flex-col items-center py-5 px-2.5 border-r border-amber-400/15 bg-[#07090E]/95 backdrop-blur-xl overflow-y-auto no-scrollbar"
      >
        <div className="w-full space-y-2">
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            if (item.isBigYellow) {
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={item.active ? 'page' : undefined}
                  onClick={item.onClick}
                  className="w-full py-3 px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer bg-amber-400 hover:bg-amber-300 text-black font-extrabold border-2 border-amber-300 shadow-[0_0_24px_rgba(245,196,81,0.65)]"
                >
                  <Crown className="w-5 h-5 text-black shrink-0 fill-black" />
                  <span className="text-[11px] font-black leading-tight text-center text-black">
                    Owner Studio
                  </span>
                </button>
              );
            }
            return (
              <button
                key={item.key}
                type="button"
                aria-current={item.active ? 'page' : undefined}
                onClick={item.onClick}
                className={`w-full py-3 px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  item.active
                    ? 'border border-amber-300/70 bg-gradient-to-b from-amber-400/25 via-amber-500/15 to-amber-500/5 text-amber-200 shadow-[0_0_24px_-6px_rgba(245,196,81,0.55)]'
                    : 'border border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                }`}
              >
                <Icon
                  className={`w-5 h-5 shrink-0 ${
                    item.active ? 'text-amber-300' : 'text-zinc-400'
                  }`}
                />
                <span className="text-[11px] font-medium leading-tight text-center">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-auto pt-4 w-full border-t border-white/[0.06]">
          <button
            type="button"
            aria-current={activeRoute === 'about' ? 'page' : undefined}
            onClick={() => go('about')}
            className={`w-full py-2.5 px-1.5 rounded-2xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
              activeRoute === 'about'
                ? 'border border-amber-400/40 bg-amber-400/10 text-amber-200'
                : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.04]'
            }`}
          >
            <Info className="w-4 h-4 shrink-0" />
            <span className="text-[10px] font-medium">About</span>
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Thumb-Zone Navigation (56px compact, iOS Safari safe-area) */}
      <nav
        aria-label="Mobile navigation"
        className="mobile-bottom-nav lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-amber-400/25 bg-[#07080C]/95 backdrop-blur-xl pb-safe pl-safe pr-safe shadow-[0_-8px_30px_-10px_rgba(245,196,81,0.22)]"
      >
        <div className="grid grid-cols-5 h-14">
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.key}
                type="button"
                aria-current={tab.active ? 'page' : undefined}
                onClick={tab.onClick}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  tab.active ? 'text-amber-300' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.active && (
                  <span className="absolute top-0 inset-x-4 h-[2px] rounded-full bg-gradient-to-r from-transparent via-amber-300 to-transparent" />
                )}
                <Icon className="w-[18px] h-[18px] shrink-0" />
                <span className="text-[10px] font-semibold tracking-tight leading-none whitespace-nowrap">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile "More" Drawer Sheet */}
      {moreSheetOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end"
          role="dialog"
          aria-modal="true"
          aria-label="More marketplace destinations"
          onClick={() => setMoreSheetOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-amber-400/25 bg-[#0D1017] px-5 pt-3 pb-8 pb-safe shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-amber-400/30 mx-auto mb-4" />
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Crown className="w-4 h-4 text-amber-300" />
                <span className="font-display text-base font-bold text-white">
                  Adventure Forge Menu
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMoreSheetOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white cursor-pointer"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => go('vault')}
                className="w-full min-h-[48px] flex items-center gap-3 rounded-2xl px-4 border border-white/[0.08] bg-white/[0.03] hover:border-amber-400/35 text-sm font-medium text-zinc-100 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                <span>Exclusive Vault</span>
              </button>

              <button
                type="button"
                onClick={() => go('account')}
                className="w-full min-h-[48px] flex items-center gap-3 rounded-2xl px-4 border border-amber-400/25 bg-amber-400/10 text-sm font-semibold text-amber-200 cursor-pointer"
              >
                <User className="w-4 h-4 shrink-0" />
                <span>
                  {customerUser
                    ? `Customer Account (${customerUser.email || accountLabel})`
                    : 'Customer Sign In & Account'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => goStudio('listings')}
                className="w-full min-h-[50px] flex items-center justify-center gap-2.5 rounded-2xl px-4 bg-amber-400 hover:bg-amber-300 text-black font-black text-sm border-2 border-amber-300 shadow-[0_0_24px_rgba(245,196,81,0.65)] cursor-pointer"
              >
                <Crown className="w-5 h-5 text-black shrink-0 fill-black" />
                <span>Owner Studio (Instant Access)</span>
              </button>

              <button
                type="button"
                onClick={() => goStudio('uploader')}
                className="w-full min-h-[48px] flex items-center gap-3 rounded-2xl px-4 border border-white/[0.08] bg-white/[0.03] hover:border-amber-400/35 text-sm font-medium text-zinc-100 cursor-pointer"
              >
                <UploadCloud className="w-4 h-4 text-amber-300 shrink-0" />
                <span>Game Uploader</span>
              </button>

              <button
                type="button"
                onClick={() => go('about')}
                className="w-full min-h-[48px] flex items-center gap-3 rounded-2xl px-4 border border-white/[0.08] bg-white/[0.03] hover:border-amber-400/35 text-sm font-medium text-zinc-100 cursor-pointer"
              >
                <Info className="w-4 h-4 text-zinc-400 shrink-0" />
                <span>About Adventure Forge</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
