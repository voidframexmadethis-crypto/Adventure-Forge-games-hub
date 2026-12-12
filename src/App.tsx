import {useCallback, useEffect, useRef, useState} from 'react';
import {Gamepad2, KeyRound} from 'lucide-react';
import type {
  CustomerAccountRecord,
  CustomerPurchaseMatch,
  GameCategory,
  IntegrationReadiness,
  PublicGameListing,
} from '../shared/types.ts';
import {AboutPage} from './components/AboutPage.tsx';
import {CustomerAccountPage} from './components/CustomerAccountPage.tsx';
import {CustomerLibraryPage} from './components/CustomerLibraryPage.tsx';
import {DiscoverPage} from './components/DiscoverPage.tsx';
import {GameDetailPage} from './components/GameDetailPage.tsx';
import {Navbar} from './components/Navbar.tsx';
import type {AppRoute, StudioLaunchTab} from './components/Navbar.tsx';
import {OwnerLoginPage} from './components/OwnerLoginPage.tsx';
import type {StudioSessionPayload} from './components/OwnerLoginPage.tsx';
import {OwnerStudioPage} from './components/OwnerStudioPage.tsx';
import {SearchOverlay} from './components/SearchOverlay.tsx';
import {StorefrontHome} from './components/StorefrontHome.tsx';
import {TrailersPage} from './components/TrailersPage.tsx';
import {VaultPage} from './components/VaultPage.tsx';
import {useGamepadNavigation} from './hooks/useGamepadNavigation.ts';
import {OfflineIndicator, PWAInstallButton} from './hooks/usePWAInstall.tsx';
import {reportAnalyticsEvent} from './lib/analytics.ts';
import {fetchPublicGamesFromCloud} from './lib/studioCloudSync.ts';
import {
  fetchCustomerPurchasesFromServer,
  fetchCustomerSession,
  fetchOwnerSession,
  logoutOwnerSession,
  type PasskeyMeta,
} from './lib/localAuth.ts';

const PRIMARY_ROUTE_ORDER: AppRoute[] = [
  'home',
  'discover',
  'trailers',
  'library',
  'vault',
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
  if (rawHash === 'library' || rawHash.startsWith('library')) {
    const qIdx = rawHash.indexOf('?');
    let targetGameId = null;
    if (qIdx !== -1) {
      const searchParams = new URLSearchParams(rawHash.slice(qIdx + 1));
      targetGameId = searchParams.get('game') || searchParams.get('gameId');
    }
    return {route: 'library', gameId: targetGameId};
  }

  const valid: AppRoute[] = [
    'home',
    'discover',
    'trailers',
    'library',
    'vault',
    'about',
    'account',
    'owner-login',
    'studio',
  ];
  if (valid.includes(rawHash as AppRoute)) {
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
  const [integrations, setIntegrations] = useState<IntegrationReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  // Strictly server-verified Owner Studio state (zero localStorage secrets/tokens)
  const [studioSession, setStudioSession] = useState<StudioSessionPayload | null>(null);
  const [ownerSessionNotice, setOwnerSessionNotice] = useState<string | null>(null);
  const [generatedRecoveryCode, setGeneratedRecoveryCode] = useState<string | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  // Strictly server-verified Customer Session & Purchase Entitlements (zero localStorage secrets)
  const [customerUser, setCustomerUser] = useState<CustomerAccountRecord | null>(null);
  const [customerToken, setCustomerToken] = useState<string | null>(null);
  const [customerPasskeys, setCustomerPasskeys] = useState<PasskeyMeta[]>([]);
  const [customerPurchases, setCustomerPurchases] = useState<CustomerPurchaseMatch[]>([]);
  const [unlockedGames, setUnlockedGames] = useState<PublicGameListing[]>([]);
  const [purchasesLoading, setPurchasesLoading] = useState(false);

  const loadStorefront = useCallback(async () => {
    try {
      setError(null);
      const [catRes, intRes, cloudGames] = await Promise.all([
        fetch('/api/catalog').catch(() => null),
        fetch('/api/integrations/status').catch(() => null),
        fetchPublicGamesFromCloud().catch(() => []),
      ]);
      const serverGames =
        catRes && catRes.ok
          ? (((await catRes.json()) as {games?: PublicGameListing[]}).games ?? [])
          : [];
      const mergedById = new Map<string, PublicGameListing>();
      if (Array.isArray(cloudGames)) {
        for (const cg of cloudGames) {
          if (cg && cg.status !== 'draft') mergedById.set(cg.id, cg);
        }
      }
      for (const sg of serverGames) {
        if (sg) mergedById.set(sg.id, sg);
      }
      setGames(Array.from(mergedById.values()));
      if (intRes && intRes.ok) {
        setIntegrations((await intRes.json()) as IntegrationReadiness);
      }
    } catch {
      // Keep existing games or fallback gracefully without blocking the storefront
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshCustomerEntitlements = useCallback(
    async (overrideToken?: string) => {
      const effectiveToken = overrideToken ?? customerToken;
      setPurchasesLoading(true);
      try {
        const [sessionState, purchaseData] = await Promise.all([
          fetchCustomerSession(effectiveToken),
          fetchCustomerPurchasesFromServer(effectiveToken),
        ]);
        if (!sessionState || !sessionState.authenticated || !sessionState.customer) {
          setCustomerUser(null);
          setCustomerToken(null);
          setCustomerPasskeys([]);
          setCustomerPurchases([]);
          setUnlockedGames([]);
          return;
        }
        setCustomerUser(sessionState.customer);
        setCustomerPasskeys(sessionState.passkeys);
        if (overrideToken) {
          setCustomerToken(overrideToken);
        }
        if (purchaseData.authenticated) {
          setCustomerPurchases(purchaseData.purchases || []);
          setUnlockedGames(purchaseData.unlockedGames || []);
          if (purchaseData.customer) {
            setCustomerUser(purchaseData.customer);
          }
        } else {
          setCustomerPurchases([]);
          setUnlockedGames([]);
        }
      } catch {
        // Keep existing state gracefully on transient network hiccups
      } finally {
        setPurchasesLoading(false);
      }
    },
    [customerToken],
  );

  // Restore server-issued HttpOnly cookie sessions & storefront catalog on startup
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

    void refreshCustomerEntitlements();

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
      const currentToken = studioSession?.token;
      setStudioSession(null);
      setGeneratedRecoveryCode(null);
      setOwnerSessionNotice(reason || 'You have signed out of Owner Studio.');
      void logoutOwnerSession(currentToken);
      if (route === 'studio' || route === 'owner-login') {
        navigate('owner-login');
      }
    },
    [studioSession?.token, route, navigate],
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

  // Automatic Owner Session Expiration (respects 30-day persistent cookie sessions vs 30m idle standard sessions)
  useEffect(() => {
    if (!studioSession) return;
    lastActivityRef.current = Date.now();

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ];
    events.forEach((ev) => window.addEventListener(ev, markActive, {passive: true}));

    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now >= studioSession.expiresAt) {
        handleStudioLogout(
          'Your Owner Studio session expired. Sign in again to continue.',
        );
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
    if (loading || error) return;
    if (route === 'owner-login' || route === 'studio') return;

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
  }, [loading, error, route, selectedGame]);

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
    <div className="min-h-screen flex flex-col bg-[#06070A] text-[#F5F7FA]">
      <Navbar
        activeRoute={route}
        activeStudioTab={studioLaunchTab}
        isStudioSignedIn={sessionValid}
        onNavigate={(next) => navigate(next)}
        onOpenStudioTab={handleOpenStudioTab}
        onOpenSearch={() => setSearchOpen(true)}
        customerUser={
          customerUser
            ? {
                email: customerUser.email,
                displayName: customerUser.displayName,
                emailVerified: Boolean(customerUser.emailVerified),
              }
            : null
        }
      />

      <div className="lg:pl-[108px] flex-1 flex flex-col min-w-0">
        <main className="flex-1 mx-auto w-full max-w-[1340px] px-4 sm:px-6 lg:px-8 pl-safe pr-safe pt-5 sm:pt-8 pb-24 lg:pb-16">
          {loading ? (
            <div className="space-y-8" aria-busy="true" aria-label="Loading storefront">
              <div className="h-80 sm:h-[440px] rounded-3xl bg-[#0D1017] border border-amber-400/15 animate-pulse" />
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-72 rounded-2xl bg-[#0D1017] border border-white/[0.06] animate-pulse"
                  />
                ))}
              </div>
            </div>
          ) : error ? (
            <div className="obsidian-surface rounded-3xl border border-rose-500/30 p-8 text-center">
              <p className="text-base font-semibold text-white">{error}</p>
              <button
                type="button"
                onClick={() => void loadStorefront()}
                className="gold-pill-button mt-4 min-h-[44px] px-6 rounded-full text-sm font-extrabold text-[#07080A] cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {route === 'home' && (
                <StorefrontHome
                  games={games}
                  onSelectGame={openGame}
                  onNavigate={(next) => {
                    if (next === 'discover') {
                      setDiscoverCategory('All');
                    }
                    navigate(next);
                  }}
                  onBrowseCategory={(category) => {
                    setDiscoverCategory(category);
                    navigate('discover');
                  }}
                />
              )}

              {route === 'discover' && (
                <DiscoverPage
                  games={games}
                  initialCategory={discoverCategory}
                  onSelectGame={openGame}
                />
              )}

              {route === 'trailers' && (
                <TrailersPage games={games} onSelectGame={openGame} />
              )}

              {route === 'library' && (
                <CustomerLibraryPage
                  unlockedGames={unlockedGames}
                  customerPurchases={customerPurchases}
                  customerUser={customerUser}
                  customerToken={customerToken}
                  purchasesLoading={purchasesLoading}
                  initialGameId={selectedGameId}
                  onRefreshCustomer={refreshCustomerEntitlements}
                  onSelectGame={openGame}
                  onOpenAccount={() => navigate('account')}
                  onBrowseDiscover={() => navigate('discover')}
                />
              )}

              {route === 'vault' && (
                <VaultPage games={games} onSelectGame={openGame} />
              )}

              {route === 'about' && (
                <AboutPage onBrowseCatalog={() => navigate('discover')} />
              )}

              {route === 'account' && (
                <CustomerAccountPage
                  integrations={integrations}
                  customerUser={customerUser}
                  customerToken={customerToken}
                  customerPasskeys={customerPasskeys}
                  customerPurchases={customerPurchases}
                  unlockedGames={unlockedGames}
                  purchasesLoading={purchasesLoading}
                  cloudProfileSynced={true}
                  onRefreshCustomer={refreshCustomerEntitlements}
                  onCustomerAuthenticated={async (payload) => {
                    setCustomerUser(payload.customer);
                    setCustomerToken(payload.token ?? null);
                    setCustomerPasskeys(payload.passkeys);
                    await refreshCustomerEntitlements(payload.token);
                  }}
                  onCustomerSignedOut={() => {
                    setCustomerUser(null);
                    setCustomerToken(null);
                    setCustomerPasskeys([]);
                    setCustomerPurchases([]);
                    setUnlockedGames([]);
                  }}
                  onPasskeysUpdated={(nextPasskeys, updatedCustomer) => {
                    setCustomerPasskeys(nextPasskeys);
                    if (updatedCustomer) {
                      setCustomerUser(updatedCustomer);
                    }
                  }}
                  onOpenLibrary={() => navigate('library')}
                  onSelectGame={openGame}
                />
              )}

              {/* Dedicated Owner-Only Route Gate: direct URL entry never bypasses server login */}
              {isOwnerRoute &&
                (sessionValid && studioSession ? (
                  <OwnerStudioPage
                    studioToken={studioSession.token}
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
                ) : (
                  <OwnerLoginPage
                    integrations={integrations}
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
                    onNavigateToCustomerLibrary={() => navigate('library')}
                    onNavigateToAccount={() => navigate('account')}
                  />
                ))}

              {route === 'game' &&
                (selectedGame ? (
                  <GameDetailPage
                    game={selectedGame}
                    onBack={() => navigate('discover')}
                    onNavigateAccount={() => navigate('account')}
                    customerToken={customerToken}
                    customerEmail={customerUser?.email}
                    customerDisplayName={customerUser?.displayName}
                    customerEmailVerified={Boolean(customerUser?.emailVerified)}
                  />
                ) : (
                  <div className="obsidian-surface rounded-3xl border border-white/[0.08] p-8 text-center">
                    <h1 className="font-display text-2xl font-bold text-white">Title Not Found</h1>
                    <p className="mt-2 text-sm text-zinc-400">
                      This release is currently unavailable in the public catalog.
                    </p>
                    <button
                      type="button"
                      onClick={() => navigate('discover')}
                      className="gold-pill-button mt-5 min-h-[44px] px-6 rounded-full text-sm font-extrabold text-[#07080A] cursor-pointer"
                    >
                      Return to Discover Games
                    </button>
                  </div>
                ))}
            </>
          )}
        </main>

        {/* Obsidian & Gold Marketplace Footer */}
        <footer className="border-t border-amber-400/15 bg-[#06070A] pb-20 lg:pb-8 pl-safe pr-safe">
          <div className="mx-auto max-w-[1340px] px-4 sm:px-6 lg:px-8 py-7 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <p className="font-brand text-sm font-bold tracking-[0.06em] gold-brand-text">
                  ADVENTURE FORGE
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  © {new Date().getFullYear()} Adventure Forge. Direct Storefront &amp; Universal Web Hub.
                </p>
                {gamepadNav.connectedCount > 0 && (
                  <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-emerald-400">
                    <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Controller Active ({gamepadNav.controllerName || 'Gamepad'}) · D-Pad Navigate · A Select · B Back · LB/RB Switch Tabs
                    </span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => handleOpenStudioTab('listings')}
                className="min-h-[44px] px-4 py-2 rounded-full border border-amber-400/45 bg-amber-400/10 hover:bg-amber-400/20 text-amber-200 text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer"
                aria-label="Owner Studio Private Portal"
              >
                <KeyRound className="w-4 h-4 text-amber-300 shrink-0" />
                <span>Owner Studio Access (Private)</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
              <button
                type="button"
                onClick={() => navigate('discover')}
                className="hover:text-amber-200 transition-colors cursor-pointer min-h-[44px] px-1"
              >
                Discover Games
              </button>
              <button
                type="button"
                onClick={() => navigate('library')}
                className="hover:text-amber-200 transition-colors cursor-pointer min-h-[44px] px-1"
              >
                My Library
              </button>
              <button
                type="button"
                onClick={() => navigate('about')}
                className="hover:text-amber-200 transition-colors cursor-pointer min-h-[44px] px-1"
              >
                About Adventure Forge
              </button>
              <PWAInstallButton compact />
            </div>
          </div>
        </footer>
      </div>

      <SearchOverlay
        open={searchOpen}
        games={games}
        onClose={() => setSearchOpen(false)}
        onSelectGame={openGame}
      />

      <OfflineIndicator />
    </div>
  );
}
