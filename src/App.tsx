import {useCallback, useEffect, useRef, useState} from 'react';
import {Gamepad2, Lock} from 'lucide-react';
import type {GameCategory, GameRelease, IntegrationReadiness, PublicGameListing} from '../shared/types.ts';
import {AccessPage} from './components/AccessPage.tsx';
import {AboutPage} from './components/AboutPage.tsx';
import {
  DropAlertToast,
  DropAlertsBanner,
  DropAlertsPanel,
} from './components/DropAlertsCenter.tsx';
import {CategoriesPage} from './components/CategoriesPage.tsx';
import {DiscoverPage} from './components/DiscoverPage.tsx';
import {GameDetailPage} from './components/GameDetailPage.tsx';
import {Navbar} from './components/Navbar.tsx';
import type {AppRoute, StudioLaunchTab} from './components/Navbar.tsx';
import {OwnerLoginPage} from './components/OwnerLoginPage.tsx';
import type {StudioSessionPayload} from './components/OwnerLoginPage.tsx';
import {OwnerStudioPage} from './components/OwnerStudioPage.tsx';
import {SearchOverlay} from './components/SearchOverlay.tsx';
import {StorefrontHome} from './components/StorefrontHome.tsx';
import {useDropAlerts, type StoreDrop} from './hooks/useDropAlerts.ts';
import {useGamepadNavigation} from './hooks/useGamepadNavigation.ts';
import {OfflineIndicator} from './hooks/usePWAInstall.tsx';
import {reportAnalyticsEvent} from './lib/analytics.ts';
import {fetchPublicReleases} from './lib/releasesStore.ts';
import {
  clearLocalOwnerSession,
  fetchOwnerSession,
  logoutOwnerSession,
} from './lib/localAuth.ts';
import {primeLocalMediaUrls} from './lib/localStudioStore.ts';

const PRIMARY_ROUTE_ORDER: AppRoute[] = [
  'home',
  'discover',
  'categories',
  'featured',
  'new',
];

const PUBLIC_ROUTES: AppRoute[] = [
  'home',
  'discover',
  'categories',
  'featured',
  'new',
  'access',
  'about',
];

function parseAppLocation(): {route: AppRoute; gameId: string | null} {
  const rawHash = window.location.hash.replace(/^#\/?/, '');
  const rawPath = window.location.pathname.replace(/^\/+|\/+$/g, '');

  // Support direct path entry for owner-only URLs (never bypasses server auth)
  if (!rawHash && rawPath) {
    if (rawPath === 'owner-login') return {route: 'owner-login', gameId: null};
    if (rawPath === 'owner-studio' || rawPath === 'studio') {
      return {route: 'studio', gameId: null};
    }
  }

  if (!rawHash || rawHash === 'home') return {route: 'home', gameId: null};
  if (rawHash === 'owner-login') return {route: 'owner-login', gameId: null};
  if (rawHash === 'owner-studio' || rawHash === 'studio') {
    return {route: 'studio', gameId: null};
  }
  if (rawHash.startsWith('game/')) {
    return {route: 'game', gameId: decodeURIComponent(rawHash.slice(5))};
  }
  // Legacy customer-library links (for example from older Payhip delivery
  // messages) now land on the account-free purchase page.
  if (rawHash === 'library' || rawHash.startsWith('library?')) {
    return {route: 'access', gameId: null};
  }
  if (PUBLIC_ROUTES.includes(rawHash as AppRoute)) {
    return {route: rawHash as AppRoute, gameId: null};
  }
  return {route: 'home', gameId: null};
}

export default function App() {
  const initial = parseAppLocation();
  const [route, setRoute] = useState<AppRoute>(initial.route);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(initial.gameId);
  const [discoverCategory, setDiscoverCategory] = useState<GameCategory | 'All'>('All');
  const [studioLaunchTab, setStudioLaunchTab] = useState<StudioLaunchTab>('listings');
  const [pendingStudioTab, setPendingStudioTab] = useState<StudioLaunchTab | null>(null);
  const [games, setGames] = useState<PublicGameListing[]>([]);
  const [releases, setReleases] = useState<GameRelease[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [dropAlertsOpen, setDropAlertsOpen] = useState(false);

  // Strictly server-verified Owner Studio state (zero localStorage secrets/tokens)
  const [studioSession, setStudioSession] = useState<StudioSessionPayload | null>(null);
  const [ownerSessionNotice, setOwnerSessionNotice] = useState<string | null>(null);
  const [generatedRecoveryCode, setGeneratedRecoveryCode] = useState<string | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const loadStorefront = useCallback(async () => {
    try {
      await primeLocalMediaUrls().catch(() => undefined);
      const [catRes, publicReleases] = await Promise.all([
        fetch('/catalog.json', {cache: 'no-store'}).catch(() => null),
        fetchPublicReleases().catch(() => []),
      ]);
      const readJson = async <T,>(res: Response | null): Promise<T | null> => {
        if (!res || !res.ok) return null;
        if (!(res.headers.get('content-type') || '').toLowerCase().includes('application/json')) {
          return null;
        }
        try {
          return (await res.json()) as T;
        } catch {
          return null;
        }
      };
      const catalogBody = await readJson<{games?: PublicGameListing[]}>(catRes);
      const staticGames = catalogBody?.games ?? [];
      const mergedById = new Map<string, PublicGameListing>();
      for (const sg of staticGames) {
        if (sg) mergedById.set(sg.id, sg);
      }
      // Local IndexedDB listings are private drafts until the public site
      // actually serves them from catalog.json and releases.json.
      setGames(Array.from(mergedById.values()));
      setReleases(Array.isArray(publicReleases) ? publicReleases : []);
      setIntegrations(null);
    } catch {
      // Keep existing games or fallback gracefully without blocking the storefront
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadStorefront();
    void fetchOwnerSession()
      .then((sess) => {
        if (!cancelled && sess) {
          lastActivityRef.current = Date.now();
          setStudioSession(sess);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const navigate = useCallback((nextRoute: AppRoute, gameId?: string) => {
    if (nextRoute === 'game' && gameId) {
      window.location.hash = `#/game/${encodeURIComponent(gameId)}`;
      setRoute('game');
      setSelectedGameId(gameId);
    } else if (nextRoute === 'studio') {
      if (window.location.pathname !== '/' && !window.location.pathname.startsWith('/owner')) {
        window.history.replaceState(null, '', '/');
      }
      window.location.hash = '#/owner-studio';
      setRoute('studio');
      setSelectedGameId(null);
    } else if (nextRoute === 'owner-login') {
      window.location.hash = '#/owner-login';
      setRoute('owner-login');
      setSelectedGameId(null);
    } else {
      if (window.location.pathname !== '/') {
        window.history.replaceState(null, '', '/');
      }
      window.location.hash = nextRoute === 'home' ? '#/' : `#/${nextRoute}`;
      setRoute(nextRoute);
      setSelectedGameId(null);
    }
    window.scrollTo({top: 0, behavior: 'smooth'});
  }, []);

  const handleStudioLogout = useCallback(
    (reason?: string) => {
      // A device-only session has no server session to end. Keep it open so the
      // owner is not pushed back to the name form.
      if (studioSession?.offline && reason) {
        return;
      }
      const currentToken = studioSession?.token;
      clearLocalOwnerSession();
      setStudioSession(null);
      setGeneratedRecoveryCode(null);
      setOwnerSessionNotice(reason || 'You have signed out of Owner Studio.');
      void logoutOwnerSession(currentToken);
      if (route === 'studio' || route === 'owner-login') {
        navigate('owner-login');
      }
    },
    [studioSession, route, navigate],
  );

  useEffect(() => {
    const syncRoute = () => {
      const parsed = parseAppLocation();
      setRoute(parsed.route);
      setSelectedGameId(parsed.gameId);
    };
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
    };
  }, []);

  // Owner session expiration (respects 30-day trusted sessions vs 30m idle standard sessions)
  useEffect(() => {
    if (!studioSession) return;
    lastActivityRef.current = Date.now();

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, markActive, {passive: true}));

    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now >= studioSession.expiresAt) {
        handleStudioLogout('Your Owner Studio session expired. Sign in again to continue.');
        return;
      }
      if (
        studioSession.rememberMe === false &&
        now - lastActivityRef.current >= studioSession.idleTimeoutMs
      ) {
        handleStudioLogout(
          'Your Owner Studio session expired automatically due to 30 minutes of inactivity.',
        );
      }
    }, 15000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, markActive));
      window.clearInterval(timer);
    };
  }, [studioSession, handleStudioLogout]);

  const openGame = (gameId: string) => navigate('game', gameId);
  const selectedGame = games.find((g) => g.id === selectedGameId) || null;
  const dropAlerts = useDropAlerts({
    games,
    releases,
    loading,
    onOpenGame: openGame,
  });

  const openDropAlertsPanel = useCallback(() => {
    dropAlerts.markAllSeen();
    dropAlerts.dismissActiveDrop();
    setDropAlertsOpen(true);
  }, [dropAlerts]);

  const handleSelectDrop = useCallback(
    (drop: StoreDrop) => {
      dropAlerts.markDropSeen(drop.key);
      dropAlerts.dismissActiveDrop();
      setDropAlertsOpen(false);
      if (drop.gameId) openGame(drop.gameId);
    },
    [dropAlerts, openGame],
  );

  // Check for new public drops while the storefront stays open, including
  // while the tab is in the background so device notifications can fire.
  useEffect(() => {
    const refreshStorefront = () => {
      void loadStorefront();
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refreshStorefront();
    };
    const timer = window.setInterval(refreshStorefront, 60000);
    window.addEventListener('focus', refreshStorefront);
    window.addEventListener('online', refreshStorefront);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshStorefront);
      window.removeEventListener('online', refreshStorefront);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [loadStorefront]);

  const cyclePrimaryRoute = useCallback(
    (delta: number) => {
      const idx = PRIMARY_ROUTE_ORDER.indexOf(route);
      const baseIdx = idx >= 0 ? idx : 0;
      const next =
        PRIMARY_ROUTE_ORDER[
          (baseIdx + delta + PRIMARY_ROUTE_ORDER.length) % PRIMARY_ROUTE_ORDER.length
        ];
      navigate(next);
    },
    [route, navigate],
  );

  const gamepadNav = useGamepadNavigation({
    onPrevSection: () => cyclePrimaryRoute(-1),
    onNextSection: () => cyclePrimaryRoute(1),
    onBack: () => {
      if (searchOpen) {
        setSearchOpen(false);
      } else if (route === 'game') {
        navigate('discover');
      } else if (route !== 'home') {
        navigate('home');
      }
    },
  });

  useEffect(() => {
    if (gamepadNav.gamepadActive) {
      document.documentElement.setAttribute('data-gamepad-mode', 'true');
    } else {
      document.documentElement.removeAttribute('data-gamepad-mode');
    }
  }, [gamepadNav.gamepadActive]);

  const isOwnerRoute = route === 'owner-login' || route === 'studio';
  const lastTrackedVisitRef = useRef<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (isOwnerRoute) return;

    if (route === 'game') {
      if (!selectedGame) return;
      const visitKey = `game:${selectedGame.id}`;
      if (lastTrackedVisitRef.current === visitKey) return;
      lastTrackedVisitRef.current = visitKey;
      reportAnalyticsEvent({type: 'game_view', route: 'game', gameId: selectedGame.id});
      return;
    }

    const visitKey = `page:${route}`;
    if (lastTrackedVisitRef.current === visitKey) return;
    lastTrackedVisitRef.current = visitKey;
    reportAnalyticsEvent({type: 'page_view', route});
  }, [loading, route, selectedGame, isOwnerRoute]);

  const sessionValid =
    Boolean(studioSession?.token) && Boolean(studioSession && Date.now() < studioSession.expiresAt);

  const handleOpenStudioTab = useCallback(
    (tab: StudioLaunchTab) => {
      if (sessionValid) {
        setStudioLaunchTab(tab);
        navigate('studio');
      } else {
        setPendingStudioTab(tab);
        navigate('owner-login');
      }
    },
    [sessionValid, navigate],
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#08090c] text-[#f4f5f7]">
      <Navbar
        activeRoute={route}
        activeStudioTab={studioLaunchTab}
        isStudioSignedIn={sessionValid}
        onNavigate={(next) => navigate(next)}
        onOpenStudioTab={handleOpenStudioTab}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenDropAlerts={openDropAlertsPanel}
        dropUnreadCount={dropAlerts.unreadCount}
        dropAlertsOn={dropAlerts.deliveryMode === 'native'}
      />

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-24 pt-6 sm:px-6 sm:pt-8 lg:pb-16">
        {loading ? (
          <div className="space-y-6" aria-busy="true" aria-label="Loading storefront">
            <div className="h-[320px] animate-pulse rounded-3xl border border-white/[0.06] bg-[#0e0f13]" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-56 animate-pulse rounded-2xl border border-white/[0.06] bg-[#0e0f13]"
                />
              ))}
            </div>
          </div>
        ) : (
          <>
            {route === 'home' && (
              <div className="space-y-6">
                <DropAlertsBanner alerts={dropAlerts} onManage={openDropAlertsPanel} />
                <StorefrontHome
                  games={games}
                  releases={releases}
                  onSelectGame={openGame}
                  onNavigate={(next) => {
                    if (next === 'discover') setDiscoverCategory('All');
                    navigate(next);
                  }}
                  onBrowseCategory={(category) => {
                    setDiscoverCategory(category);
                    navigate('discover');
                  }}
                />
              </div>
            )}

            {route === 'discover' && (
              <DiscoverPage
                games={games}
                initialCategory={discoverCategory}
                onSelectGame={openGame}
                onBrowseCategory={setDiscoverCategory}
              />
            )}

            {route === 'categories' && (
              <CategoriesPage
                games={games}
                onBrowseCategory={(category) => {
                  setDiscoverCategory(category);
                  navigate('discover');
                }}
                onSelectGame={openGame}
              />
            )}

            {route === 'featured' && (
              <DiscoverPage games={games} mode="featured" onSelectGame={openGame} />
            )}

            {route === 'new' && (
              <DiscoverPage games={games} mode="new" onSelectGame={openGame} />
            )}

            {route === 'access' && <AccessPage onSelectGame={openGame} />}

            {route === 'about' && (
              <AboutPage onBrowseCatalog={() => navigate('discover')} />
            )}

            {/* Dedicated Owner-Only Route Gate: direct URL entry never bypasses server login */}
            {isOwnerRoute &&
              (sessionValid && studioSession ? (
                <>
                  <OwnerStudioPage
                  key={studioSession.token}
                  studioToken={studioSession.token}
                  ownerName={studioSession.ownerName}
                  sessionExpiresAt={studioSession.expiresAt}
                  initialTab={studioLaunchTab}
                  onTabChange={setStudioLaunchTab}
                  onSessionUpdated={(next) => {
                    lastActivityRef.current = Date.now();
                    setStudioSession(next);
                  }}
                  onLogout={handleStudioLogout}
                  integrations={integrations}
                  onRefreshCatalog={loadStorefront}
                  generatedRecoveryCode={generatedRecoveryCode}
                  onDismissRecoveryCode={() => setGeneratedRecoveryCode(null)}
                />
                </>
              ) : (
                <OwnerLoginPage
                  sessionNotice={ownerSessionNotice}
                  onLoginSuccess={async (sess) => {
                    lastActivityRef.current = Date.now();
                    setOwnerSessionNotice(null);
                    const {generatedRecoveryCode: nextRecoveryCode, ...cleanSession} = sess;
                    setGeneratedRecoveryCode(nextRecoveryCode ?? null);
                    setStudioSession(cleanSession);
                    if (pendingStudioTab) {
                      setStudioLaunchTab(pendingStudioTab);
                      setPendingStudioTab(null);
                    }
                    await loadStorefront();
                    navigate('studio');
                  }}
                  onBackToStorefront={() => navigate('home')}
                />
              ))}

            {route === 'game' &&
              (selectedGame ? (
                <GameDetailPage
                  game={selectedGame}
                  releases={releases.filter(
                    (release) =>
                      release.gameId === selectedGame.id ||
                      release.title.trim().toLowerCase() ===
                        selectedGame.title.trim().toLowerCase(),
                  )}
                  onBack={() => navigate('discover')}
                  onOpenAccess={() => navigate('access')}
                />
              ) : (
                <div className="af-panel rounded-3xl p-10 text-center">
                  <h1 className="font-display text-2xl font-bold text-white">App not found</h1>
                  <p className="mt-2 text-sm text-zinc-400">
                    This app is not in the public catalog right now.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('discover')}
                    className="af-primary mt-5 inline-flex min-h-[44px] cursor-pointer items-center rounded-full px-6 text-sm font-bold"
                  >
                    Back to catalog
                  </button>
                </div>
              ))}
          </>
        )}
      </main>

      <footer className="border-t border-white/[0.07] bg-[#08090c] pb-20 pl-safe pr-safe lg:pb-0">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-6 px-4 py-8 sm:px-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-sm">
            <p className="font-display text-sm font-extrabold tracking-tight text-white">
              Adventure Forge
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-500">
              A marketplace for browser games, installable PWAs and application tools. Buy
              once, get your access, and leave. No account needed.
            </p>
            {gamepadNav.connectedCount > 0 && (
              <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-emerald-400">
                <Gamepad2 className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Controller active ({gamepadNav.controllerName || 'Gamepad'}) · D-Pad navigate ·
                  A select · B back
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-x-8 gap-y-2 text-xs text-zinc-400">
            {(
              [
                ['home', 'Home'],
                ['discover', 'Discover apps'],
                ['categories', 'Categories'],
                ['access', 'My purchase'],
                ['about', 'About'],
              ] as Array<[AppRoute, string]>
            ).map(([target, label]) => (
              <button
                key={target}
                type="button"
                onClick={() => navigate(target)}
                className="min-h-[32px] cursor-pointer transition-colors hover:text-white"
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col items-start gap-2">
            <button
              type="button"
              onClick={() => handleOpenStudioTab('listings')}
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border border-white/10 px-3 text-[11px] font-semibold text-zinc-500 transition-colors hover:border-[#ff5f28]/50 hover:text-[#ffa47c]"
            >
              <Lock className="h-3 w-3" />
              Owner Studio (private)
            </button>
            <p className="text-[11px] text-zinc-600">
              © {new Date().getFullYear()} Adventure Forge
            </p>
          </div>
        </div>
      </footer>

      <SearchOverlay
        open={searchOpen}
        games={games}
        onClose={() => setSearchOpen(false)}
        onSelectGame={openGame}
      />

      {!dropAlertsOpen && (
        <DropAlertToast
          drop={dropAlerts.activeDrop}
          onView={() => {
            if (dropAlerts.activeDrop) handleSelectDrop(dropAlerts.activeDrop);
          }}
          onDismiss={dropAlerts.dismissActiveDrop}
        />
      )}

      <DropAlertsPanel
        open={dropAlertsOpen}
        alerts={dropAlerts}
        onClose={() => setDropAlertsOpen(false)}
        onSelectDrop={handleSelectDrop}
      />

      <OfflineIndicator />
    </div>
  );
}
