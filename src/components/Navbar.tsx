import {useState} from 'react';
import {
  Compass,
  Film,
  Home,
  Info,
  Library,
  Menu,
  Search,
  Sparkles,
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

interface NavbarCustomerSummary {
  email?: string | null;
  displayName?: string | null;
  emailVerified?: boolean;
}

interface NavbarProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onOpenSearch: () => void;
  customerUser?: NavbarCustomerSummary | null;
}

const DESKTOP_LINKS: Array<{id: AppRoute; label: string}> = [
  {id: 'home', label: 'Home'},
  {id: 'discover', label: 'Discover Games'},
  {id: 'trailers', label: 'Game Trailers'},
  {id: 'library', label: 'My Library'},
  {id: 'vault', label: 'Exclusive Vault'},
  {id: 'about', label: 'About'},
];

const MOBILE_TABS: Array<{id: AppRoute; label: string; icon: typeof Home}> = [
  {id: 'home', label: 'Home', icon: Home},
  {id: 'discover', label: 'Discover', icon: Compass},
  {id: 'trailers', label: 'Trailers', icon: Film},
  {id: 'library', label: 'Library', icon: Library},
  {id: 'vault', label: 'Vault', icon: Sparkles},
];

export function Navbar({
  activeRoute,
  onNavigate,
  onOpenSearch,
  customerUser,
}: NavbarProps) {
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  const accountLabel = customerUser
    ? (customerUser.displayName || customerUser.email?.split('@')[0] || 'Account').slice(0, 16)
    : 'Sign In';

  const go = (route: AppRoute) => {
    onNavigate(route);
    setMobileSheetOpen(false);
  };

  return (
    <>
      {/* Desktop & Mobile Top Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#07080A]/90 backdrop-blur-xl pt-safe pl-safe pr-safe">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-12 lg:h-16 flex items-center justify-between gap-4 lg:gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => go('home')}
            className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 hover:text-emerald-400 transition-colors cursor-pointer min-h-[44px] flex items-center"
          >
            Adventure Forge
          </button>

          {/* Zone 2: Desktop Single-Line Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-6 text-sm font-medium"
          >
            {DESKTOP_LINKS.map((item) => {
              const isActive = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => go(item.id)}
                  className={`relative py-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    isActive ? 'text-white' : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-sky-400 rounded-full" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Search Trigger + Primary Action */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Search games"
              className="min-h-[44px] min-w-[44px] lg:min-w-0 lg:px-3.5 rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white hover:border-sky-400/40 transition-colors flex items-center justify-center gap-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="hidden lg:inline">Search</span>
            </button>

            <button
              type="button"
              onClick={() => go('account')}
              className={`hidden sm:inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                customerUser
                  ? 'border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              <User className="w-4 h-4 shrink-0" />
              <span>{accountLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              aria-label="Open menu"
              className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-300 hover:text-white hover:bg-white/5 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Thumb-Zone Tab Bar (56px compact, strictly <= 15% aggregate mobile sticky cap) */}
      <nav
        aria-label="Mobile navigation"
        className="mobile-bottom-nav lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-white/[0.08] bg-[#07080A]/95 backdrop-blur-xl pb-safe pl-safe pr-safe"
      >
        <div className="grid grid-cols-5 h-12">
          {MOBILE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeRoute === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => go(tab.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                  isActive ? 'text-emerald-400' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="text-[10px] font-medium tracking-tight leading-none whitespace-nowrap">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile Navigation & Studio Drawer Sheet */}
      {mobileSheetOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end"
          role="dialog"
          aria-modal="true"
          aria-label="Storefront menu"
        >
          <div className="w-full rounded-t-3xl border-t border-white/10 bg-[#0E1116] px-5 pt-3 pb-8 pb-safe">
            <div className="w-10 h-1 rounded-full bg-white/15 mx-auto mb-4" />
            <div className="flex items-center justify-between mb-4">
              <span className="font-display text-base font-semibold text-white">
                Adventure Forge Menu
              </span>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white cursor-pointer"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => go('about')}
                className="w-full min-h-[48px] flex items-center justify-between rounded-xl px-4 bg-white/[0.03] hover:bg-white/[0.06] text-sm font-medium text-zinc-100 cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <Info className="w-4 h-4 text-sky-400" />
                  About Adventure Forge
                </span>
              </button>
              <button
                type="button"
                onClick={() => go('account')}
                className="w-full min-h-[48px] flex items-center justify-between rounded-xl px-4 bg-emerald-600/15 border border-emerald-500/25 text-sm font-semibold text-emerald-300 cursor-pointer"
              >
                <span className="flex items-center gap-3">
                  <User className="w-4 h-4" />
                  {customerUser
                    ? `Customer Account (${customerUser.email || accountLabel})`
                    : 'Customer Sign In & Account'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
