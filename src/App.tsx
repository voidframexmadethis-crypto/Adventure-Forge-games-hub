import {useCallback, useEffect, useRef, useState} from 'react';
import {onIdTokenChanged} from 'firebase/auth';
import type {User} from 'firebase/auth';
import {Gamepad2, KeyRound} from 'lucide-react';
import type {
  CustomerPurchaseMatch,
  IntegrationReadiness,
  PublicGameListing,
} from '../shared/types.ts';
import {AboutPage} from './components/AboutPage.tsx';
import {CustomerAccountPage} from './components/CustomerAccountPage.tsx';
import {CustomerLibraryPage} from './components/CustomerLibraryPage.tsx';
import {DiscoverPage} from './components/DiscoverPage.tsx';
import {GameDetailPage} from './components/GameDetailPage.tsx';
import {Navbar} from './components/Navbar.tsx';
import type {AppRoute} from './components/Navbar.tsx';
import {OwnerLoginPage} from './components/OwnerLoginPage.tsx';
import type {StudioSessionPayload} from './components/OwnerLoginPage.tsx';
import {OwnerStudioPage} from './components/OwnerStudioPage.tsx';
import {SearchOverlay} from './components/SearchOverlay.tsx';
import {StorefrontHome} from './components/StorefrontHome.tsx';
import {TrailersPage} from './components/TrailersPage.tsx';
import {VaultPage} from './components/VaultPage.tsx';
import {auth} from './firebase.ts';
import {useGamepadNavigation} from './hooks/useGamepadNavigation.ts';
import {OfflineIndicator, PWAInstallButton} from './hooks/usePWAInstall.tsx';
import {reportAnalyticsEvent} from './lib/analytics.ts';
import {
  fetchPublicGamesFromCloud,
  syncCustomerAccountRecord,
} from './lib/studioCloudSync.ts';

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

  // Support direct path entry for owner-only URLs (never bypasses server/client login)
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

const OWNER_SESSION_STORAGE_KEY = 'af_owner_studio_session';

function loadSavedStudioSession(): StudioSessionPayload | null {
  try {
    const raw = window.localStorage.getItem(OWNER_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudioSessionPayload>;
    if (
      typeof parsed.token !== 'string' ||
      !parsed.token ||
      typeof parsed.expiresAt !== 'number' ||
      parsed.expiresAt <= Date.now()
    ) {
      window.localStorage.removeItem(OWNER_SESSION_STORAGE_KEY);
      return null;
    }
    return {
      token: parsed.token,
      expiresAt: parsed.expiresAt,
      idleExpiresAt: parsed.idleExpiresAt ?? parsed.expiresAt,
      idleTimeoutMs: parsed.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
      rememberMe: parsed.rememberMe !== false,
    };
  } catch {
    return null;
  }
}

function saveStudioSession(sess: StudioSessionPayload | null) {
  try {
    if (!sess || sess.rememberMe === false) {
      window.localStorage.removeItem(OWNER_SESSION_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(OWNER_SESSION_STORAGE_KEY, JSON.stringify(sess));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export default function App() {
  const initial = parseAppLocation();
  const [route, setRoute] = useState<AppRoute>(initial.route);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(initial.gameId);
  const [games, setGames] = useState<PublicGameListing[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationReadiness | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  const [studioSession, setStudioSession] = useState<StudioSessionPayload | null>(() =>
    loadSavedStudioSession(),
  );
  const [ownerSessionNotice, setOwnerSessionNotice] = useState<string | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  // Customer Firebase Auth & Verified Entitlement State
  const [customerUser, setCustomerUser] = useState<User | null>(() => auth.currentUser);
  const [customerToken, setCustomerToken] = useState<string | null>(null);
  const [customerPurchases, setCustomerPurchases] = useState<CustomerPurchaseMatch[]>([]);
  const [unlockedGames, setUnlockedGames] = useState<PublicGameListing[]>([]);
  const [purchasesLoading, setPurchasesLoading] = useState(false);
  const [cloudProfileSynced, setCloudProfileSynced] = useState(false);
  const lastSyncedProfileKeyRef = useRef<string | null>(null);

  const loadStorefront = useCallback(async () => {
    setError(null);
    setLoading(true);

    // The Firebase public catalog is an independent source of published games.
    // A missing Express catalog endpoint must not blank the entire storefront.
    const [catalogResult, integrationsResult, cloudGamesResult] = await Promise.allSettled([
      fetch('/api/catalog'),
      fetch('/api/integrations/status'),
      fetchPublicGamesFromCloud(),
    ]);

    const mergedById = new Map<string, PublicGameListing>();

    if (cloudGamesResult.status === 'fulfilled') {
      for (const game of cloudGamesResult.value) {
        if (game.status !== 'draft') mergedById.set(game.id, game);
      }
    }

    if (catalogResult.status === 'fulfilled' && catalogResult.value.ok) {
      try {
        const catalogData = (await catalogResult.value.json()) as {
          games?: PublicGameListing[];
        };
        for (const game of Array.isArray(catalogData.games) ? catalogData.games : []) {
          mergedById.set(game.id, game);
        }
      } catch (catalogError) {
        console.warn('Server catalog response could not be read; using cloud catalog.', catalogError);
      }
    } else if (catalogResult.status === 'rejected' || !catalogResult.value.ok) {
      console.warn('Server catalog is unavailable; using the Firebase public catalog.');
    }

    if (integrationsResult.status === 'fulfilled' && integrationsResult.value.ok) {
      try {
        setIntegrations((await integrationsResult.value.json()) as IntegrationReadiness);
      } catch (integrationError) {
        console.warn('Integration status response could not be read.', integrationError);
      }
    }

    setGames(Array.from(mergedById.values()));
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadStorefront();
  }, [loadStorefront]);

  const refreshCustomerEntitlements = useCallback(async (overrideToken?: string) => {
    const activeUser = auth.currentUser;
    const token = overrideToken ?? (activeUser ? await activeUser.getIdToken() : null);
    setCustomerUser(activeUser);
    setCustomerToken(token);

    if (!activeUser || !token) {
      setCustomerPurchases([]);
      setUnlockedGames([]);
      setCloudProfileSynced(false);
      lastSyncedProfileKeyRef.current = null;
      return;
    }

    if (activeUser.emailVerified) {
      const syncKey = `${activeUser.uid}:${activeUser.email || ''}:verified`;
      if (lastSyncedProfileKeyRef.current !== syncKey || overrideToken) {
        lastSyncedProfileKeyRef.current = syncKey;
        const deviceLabel =
          typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : 'Web Browser';
        void syncCustomerAccountRecord(activeUser, deviceLabel)
          .then((record) => {
            if (record) setCloudProfileSynced(true);
          })
          .catch(() => {
            // Keep entitlements responsive even if Firestore customer profile write fails
          });
      }
    } else {
      setCloudProfileSynced(false);
    }

    setPurchasesLoading(true);
    try {
      const res = await fetch('/api/library/purchases', {
        headers: {Authorization: `Bearer ${token}`},
      });
      const data = (await res.json()) as {
        purchases?: CustomerPurchaseMatch[];
        unlockedGames?: PublicGameListing[];
      };
      setCustomerPurchases(Array.isArray(data.purchases) ? data.purchases : []);
      setUnlockedGames(Array.isArray(data.unlockedGames) ? data.unlockedGames : []);
    } catch {
      setCustomerPurchases([]);
      setUnlockedGames([]);
    } finally {
      setPurchasesLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, (user) => {
      setCustomerUser(user);
      if (!user) {
        setCustomerToken(null);
        setCustomerPurchases([]);
        setUnlockedGames([]);
        setCloudProfileSynced(false);
        lastSyncedProfileKeyRef.current = null;
        return;
      }
      void user
        .getIdToken()
        .then((token) => refreshCustomerEntitlements(token))
        .catch(() => undefined);
    });
    return () => unsubscribe();
  }, [refreshCustomerEntitlements]);

  // Silently verify any restored studio session against the server on startup
  useEffect(() => {
    if (!studioSession?.token) return;
    let cancelled = false;
    void fetch('/api/studio/session', {
      headers: {Authorization: `Bearer ${studioSession.token}`},
    })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401) {
          saveStudioSession(null);
          setStudioSession(null);
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as {
            expiresAt?: number;
            idleExpiresAt?: number;
            idleTimeoutMs?: number;
            rememberMe?: boolean;
          };
          if (typeof data.expiresAt === 'number') {
            const refreshed: StudioSessionPayload = {
              token: studioSession.token,
              expiresAt: data.expiresAt,
              idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
              idleTimeoutMs: data.idleTimeoutMs ?? studioSession.idleTimeoutMs,
              rememberMe: data.rememberMe ?? studioSession.rememberMe,
            };
            saveStudioSession(refreshed);
            setStudioSession(refreshed);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // Verify only on initial mount or when token changes
  }, [studioSession?.token]);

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
      saveStudioSession(null);
      setStudioSession(null);
      setOwnerSessionNotice(reason || 'You have signed out of Owner Studio.');
      if (currentToken) {
        void fetch('/api/studio/logout', {
          method: 'POST',
          headers: {Authorization: `Bearer ${currentToken}`},
        }).catch(() => undefined);
      }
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

  // Automatic Owner Session Expiration (respects Keep Me Signed In 30-day sessions vs 30m idle standard sessions)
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

  return (
    <div className="min-h-screen flex flex-col bg-[#07080A] text-[#F5F7FA]">
      <Navbar
        activeRoute={route}
        onNavigate={(next) => navigate(next)}
        onOpenSearch={() => setSearchOpen(true)}
        customerUser={
          customerUser
            ? {
                email: customerUser.email,
                displayName: customerUser.displayName,
                emailVerified: customerUser.emailVerified,
              }
            : null
        }
      />

      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 pl-safe pr-safe pt-6 sm:pt-10 pb-24 lg:pb-16">
        {loading ? (
          <div className="space-y-8" aria-busy="true" aria-label="Loading storefront">
            <div className="h-80 sm:h-[420px] rounded-3xl bg-[#0E1116] border border-white/[0.06] animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-72 rounded-2xl bg-[#0E1116] border border-white/[0.06] animate-pulse"
                />
              ))}
            </div>
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-rose-500/30 bg-[#0E1116] p-8 text-center">
            <p className="text-base font-semibold text-white">{error}</p>
            <button
              type="button"
              onClick={() => void loadStorefront()}
              className="mt-4 min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white cursor-pointer"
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
                onNavigate={(next) => navigate(next)}
              />
            )}

            {route === 'discover' && (
              <DiscoverPage games={games} onSelectGame={openGame} />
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
                customerPurchases={customerPurchases}
                unlockedGames={unlockedGames}
                purchasesLoading={purchasesLoading}
                cloudProfileSynced={cloudProfileSynced}
                onRefreshCustomer={refreshCustomerEntitlements}
                onOpenLibrary={() => navigate('library')}
                onSelectGame={openGame}
              />
            )}

            {/* Dedicated Owner-Only Route Gate: direct URL entry never bypasses login */}
            {isOwnerRoute &&
              (sessionValid && studioSession ? (
                <OwnerStudioPage
                  studioToken={studioSession.token}
                  sessionExpiresAt={studioSession.expiresAt}
                  onSessionUpdated={(next) => {
                    lastActivityRef.current = Date.now();
                    saveStudioSession(next);
                    setStudioSession(next);
                  }}
                  onLogout={handleStudioLogout}
                  integrations={integrations}
                  onRefreshCatalog={loadStorefront}
                />
              ) : (
                <OwnerLoginPage
                  integrations={integrations}
                  sessionNotice={ownerSessionNotice}
                  onLoginSuccess={async (sess) => {
                    lastActivityRef.current = Date.now();
                    setOwnerSessionNotice(null);
                    saveStudioSession(sess);
                    setStudioSession(sess);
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
                  onBack={() => navigate('discover')}
                  onNavigateAccount={() => navigate('account')}
                  customerToken={customerToken}
                  customerEmail={customerUser?.email}
                  customerEmailVerified={customerUser?.emailVerified}
                />
              ) : (
                <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-8 text-center">
                  <h1 className="font-display text-2xl font-bold text-white">Title Not Found</h1>
                  <p className="mt-2 text-sm text-zinc-400">
                    This release is currently unavailable in the public catalog.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('discover')}
                    className="mt-5 min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white cursor-pointer"
                  >
                    Return to Discover Games
                  </button>
                </div>
              ))}
          </>
        )}
      </main>

      {/* Quiet Editorial Public Footer (No Owner Admin Links) */}
      <footer className="border-t border-white/[0.08] bg-[#07080A] pb-20 lg:pb-8 pl-safe pr-safe">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <div>
              <p className="font-display text-sm font-semibold text-white">
                Adventure Forge Games Hub
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                © {new Date().getFullYear()} Adventure Forge. Direct Storefront & Universal Web Hub.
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
              onClick={() => navigate('owner-login')}
              className="min-h-[52px] px-5 py-3 rounded-2xl border-2 border-amber-400 bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-sm sm:text-base font-bold flex items-center gap-3 shadow-xl transition-all cursor-pointer"
              aria-label="Owner Studio Private Portal"
            >
              <KeyRound className="w-6 h-6 text-amber-300 shrink-0" />
              <span>Owner Studio Access (Private)</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
            <button
              type="button"
              onClick={() => navigate('discover')}
              className="hover:text-white transition-colors cursor-pointer min-h-[44px] px-1"
            >
              Discover Games
            </button>
            <button
              type="button"
              onClick={() => navigate('library')}
              className="hover:text-white transition-colors cursor-pointer min-h-[44px] px-1"
            >
              My Library
            </button>
            <button
              type="button"
              onClick={() => navigate('about')}
              className="hover:text-white transition-colors cursor-pointer min-h-[44px] px-1"
            >
              About Adventure Forge
            </button>
            <PWAInstallButton compact />
          </div>
        </div>
      </footer>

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
