import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {GameRelease, PublicGameListing} from '../../shared/types.ts';
import {useDeviceCompatibility} from './useDeviceCompatibility.ts';

export type StoreDropKind = 'game' | 'upcoming' | 'release';

export interface StoreDrop {
  key: string;
  kind: StoreDropKind;
  label: string;
  title: string;
  subtitle: string;
  image: string;
  date: string;
  gameId: string;
  releaseId?: string;
}

export interface DropAlertsController {
  drops: StoreDrop[];
  unreadCount: number;
  activeDrop: StoreDrop | null;
  deviceAlertsEnabled: boolean;
  notificationsSupported: boolean;
  backgroundChecksSupported: boolean;
  permission: NotificationPermission | 'unsupported';
  deliveryMode: 'native' | 'in-store';
  platformLabel: string;
  isXbox: boolean;
  isWiiU: boolean;
  enableDeviceAlerts: () => Promise<NotificationPermission | 'unsupported'>;
  disableDeviceAlerts: () => void;
  markAllSeen: () => void;
  markDropSeen: (key: string) => void;
  dismissActiveDrop: () => void;
}

interface StoredAlertState {
  initialized: boolean;
  enabled: boolean | null;
  known: string[];
  seen: string[];
}

const STORAGE_KEY = 'adventure-forge-drop-alerts-v1';
const MAX_KEYS = 500;

function defaultState(): StoredAlertState {
  return {initialized: false, enabled: null, known: [], seen: []};
}

function loadStoredState(): StoredAlertState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as Partial<StoredAlertState>;
    return {
      initialized: parsed.initialized === true,
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : null,
      known: Array.isArray(parsed.known)
        ? parsed.known.filter((item): item is string => typeof item === 'string')
        : [],
      seen: Array.isArray(parsed.seen)
        ? parsed.seen.filter((item): item is string => typeof item === 'string')
        : [],
    };
  } catch {
    return defaultState();
  }
}

function saveStoredState(state: StoredAlertState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private browsing or blocked storage: alerts still work for this visit.
  }
}

function notificationApiSupported(): boolean {
  return typeof window !== 'undefined' && typeof Notification !== 'undefined';
}

function readPermission(): NotificationPermission | 'unsupported' {
  if (!notificationApiSupported()) return 'unsupported';
  try {
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

const PERIODIC_SYNC_TAG = 'adf-drop-check';

type PeriodicSyncManager = {
  register: (tag: string, options?: {minInterval?: number}) => Promise<void>;
  unregister: (tag: string) => Promise<void>;
};

type PeriodicSyncRegistration = ServiceWorkerRegistration & {
  periodicSync?: PeriodicSyncManager;
};

function backgroundChecksSupported(): boolean {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  if (typeof ServiceWorkerRegistration === 'undefined') return false;
  return 'periodicSync' in ServiceWorkerRegistration.prototype;
}

async function getServiceWorkerRegistration(waitMs = 1000): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), waitMs)),
    ]);
  } catch {
    return null;
  }
}

async function registerPeriodicDropChecks(): Promise<void> {
  if (!backgroundChecksSupported()) return;
  try {
    const registration = await getServiceWorkerRegistration(1500);
    const periodicSync = registration
      ? (registration as PeriodicSyncRegistration).periodicSync
      : undefined;
    if (!periodicSync) return;
    await periodicSync.register(PERIODIC_SYNC_TAG, {minInterval: 15 * 60 * 1000});
  } catch {
    // The browser decides if background checks are allowed. In-store and
    // foreground device alerts still work when this is not allowed.
  }
}

async function unregisterPeriodicDropChecks(): Promise<void> {
  if (!backgroundChecksSupported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const periodicSync = registration
      ? (registration as PeriodicSyncRegistration).periodicSync
      : undefined;
    if (periodicSync) await periodicSync.unregister(PERIODIC_SYNC_TAG);
  } catch {
    // Nothing to unregister.
  }
}

function sendKnownDropsToServiceWorker(keys: string[]): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  void getServiceWorkerRegistration(500).then((registration) => {
    if (!registration) return;
    const worker = registration.active || registration.waiting || registration.installing;
    if (worker) worker.postMessage({type: 'ADF_DROP_KEYS', keys});
  });
}

function dateValue(value: string): number {
  const parsed = Date.parse(value || '');
  return Number.isNaN(parsed) ? 0 : parsed;
}

function findGameForRelease(
  release: GameRelease,
  games: PublicGameListing[],
): PublicGameListing | undefined {
  if (release.gameId) {
    const byId = games.find((game) => game.id === release.gameId);
    if (byId) return byId;
  }
  const releaseTitle = release.title.trim().toLowerCase();
  return games.find((game) => game.title.trim().toLowerCase() === releaseTitle);
}

export function buildStoreDrops(
  games: PublicGameListing[],
  releases: GameRelease[],
): StoreDrop[] {
  const drops: StoreDrop[] = [];
  const gamesWithReleases = new Set<string>();

  for (const release of releases) {
    if (release.status !== 'published') continue;
    const game = findGameForRelease(release, games);
    const gameId = game?.id || release.gameId || '';
    if (gameId) gamesWithReleases.add(gameId);
    const description = release.description.trim();
    drops.push({
      key: `release:${release.id}`,
      kind: 'release',
      label: release.version.replace(/^v/i, '') === '1.0.0' ? 'New game drop' : 'New release',
      title: release.title,
      subtitle: `v${release.version.replace(/^v/i, '')}${
        description ? ` · ${description}` : ' is available now.'
      }`,
      image: game?.coverImage || game?.heroImage || '',
      date: release.publishedAt || release.createdAt || release.releaseDate || '',
      gameId,
      releaseId: release.id,
    });
  }

  for (const game of games) {
    if (game.status === 'upcoming') {
      drops.push({
        key: `game:${game.id}`,
        kind: 'upcoming',
        label: 'Upcoming game drop',
        title: game.title,
        subtitle: game.tagline || `Coming soon in ${game.category}.`,
        image: game.coverImage || game.heroImage || '',
        date: game.updatedAt || game.releasePlaceholder || '',
        gameId: game.id,
      });
      continue;
    }
    if (game.status !== 'published') continue;
    if (gamesWithReleases.has(game.id)) continue;
    drops.push({
      key: `game:${game.id}`,
      kind: 'game',
      label: 'New game drop',
      title: game.title,
      subtitle: game.tagline || `New in ${game.category}.`,
      image: game.coverImage || game.heroImage || '',
      date: game.updatedAt || game.releasePlaceholder || '',
      gameId: game.id,
    });
  }

  return drops.sort(
    (a, b) => dateValue(b.date) - dateValue(a.date) || a.title.localeCompare(b.title),
  );
}

function notificationTitle(drop: StoreDrop): string {
  return `${drop.label}: ${drop.title}`;
}

function notificationBody(drop: StoreDrop): string {
  const text = drop.subtitle.replace(/\s+/g, ' ').trim();
  if (!text) return 'Open Adventure Forge to see the new drop.';
  return text.length > 140 ? `${text.slice(0, 137)}...` : text;
}

function notificationOptions(
  drop: StoreDrop,
): NotificationOptions & {renotify?: boolean; timestamp?: number} {
  return {
    body: notificationBody(drop),
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: drop.key,
    renotify: true,
    requireInteraction: true,
    timestamp: Date.now(),
    data: {
      url: drop.gameId ? `/#/game/${encodeURIComponent(drop.gameId)}` : '/#/new',
    },
  };
}

async function showSystemNotification(
  drop: StoreDrop,
  onOpenGame: (gameId: string) => void,
): Promise<void> {
  if (readPermission() !== 'granted') return;
  const title = notificationTitle(drop);
  const options = notificationOptions(drop);
  try {
    // The PWA service worker can still be starting on the first visit.
    // Android browsers only allow notifications through a service worker.
    const registration = await getServiceWorkerRegistration(1000);
    if (registration && typeof registration.showNotification === 'function') {
      await registration.showNotification(title, options);
      return;
    }
    if (!notificationApiSupported()) return;
    const notification = new Notification(title, options);
    notification.onclick = () => {
      window.focus();
      if (drop.gameId) onOpenGame(drop.gameId);
      notification.close();
    };
  } catch {
    // Some console and legacy browsers reject notifications. The in-store
    // toast and unread badge still work.
  }
}

export function useDropAlerts(params: {
  games: PublicGameListing[];
  releases: GameRelease[];
  loading: boolean;
  onOpenGame: (gameId: string) => void;
}): DropAlertsController {
  const {games, releases, loading, onOpenGame} = params;
  const device = useDeviceCompatibility();
  const [stored, setStored] = useState<StoredAlertState>(() => loadStoredState());
  const storedRef = useRef(stored);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    () => readPermission(),
  );
  const [activeDrop, setActiveDrop] = useState<StoreDrop | null>(null);
  const drops = useMemo(() => buildStoreDrops(games, releases), [games, releases]);
  const dropsRef = useRef(drops);
  const onOpenGameRef = useRef(onOpenGame);

  useEffect(() => {
    dropsRef.current = drops;
  }, [drops]);

  useEffect(() => {
    onOpenGameRef.current = onOpenGame;
  }, [onOpenGame]);

  const updateStored = useCallback((updater: (prev: StoredAlertState) => StoredAlertState) => {
    setStored((prev) => {
      const next = updater(prev);
      storedRef.current = next;
      saveStoredState(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const refreshPermission = () => setPermission(readPermission());
    window.addEventListener('focus', refreshPermission);
    document.addEventListener('visibilitychange', refreshPermission);
    return () => {
      window.removeEventListener('focus', refreshPermission);
      document.removeEventListener('visibilitychange', refreshPermission);
    };
  }, []);

  useEffect(() => {
    if (stored.enabled === true && permission === 'granted') {
      void registerPeriodicDropChecks();
      sendKnownDropsToServiceWorker(stored.known);
    }
  }, [stored.enabled, stored.known, permission]);

  // First visit: remember the current catalog as the baseline so existing games
  // do not fire a burst of notifications.
  useEffect(() => {
    if (loading || storedRef.current.initialized) return;
    const keys = dropsRef.current.map((drop) => drop.key);
    const nextEnabled =
      storedRef.current.enabled === null
        ? readPermission() === 'granted'
        : storedRef.current.enabled;
    updateStored((prev) => ({
      ...prev,
      initialized: true,
      enabled: nextEnabled,
      known: keys,
      seen: keys,
    }));
  }, [loading, drops, updateStored]);

  // New drops after the baseline: show an in-store toast for every visitor and
  // send a device notification when the visitor has turned device alerts on.
  useEffect(() => {
    if (loading) return;
    const current = storedRef.current;
    if (!current.initialized) return;
    const known = new Set(current.known);
    const newDrops = drops.filter((drop) => !known.has(drop.key));
    if (newDrops.length === 0) return;

    updateStored((prev) => ({
      ...prev,
      known: Array.from(new Set([...prev.known, ...newDrops.map((drop) => drop.key)])).slice(
        -MAX_KEYS,
      ),
    }));

    setActiveDrop(newDrops[0]);
    const currentPermission = readPermission();
    setPermission(currentPermission);
    if (currentPermission === 'granted' && storedRef.current.enabled) {
      for (const drop of newDrops.slice(0, 3)) {
        void showSystemNotification(drop, onOpenGameRef.current);
      }
    }
  }, [drops, loading, updateStored]);

  const seenSet = useMemo(() => new Set(stored.seen), [stored.seen]);
  const unreadCount = drops.filter((drop) => !seenSet.has(drop.key)).length;
  const deviceAlertsEnabled = stored.enabled === true;

  const markAllSeen = useCallback(() => {
    const keys = dropsRef.current.map((drop) => drop.key);
    updateStored((prev) => ({
      ...prev,
      seen: Array.from(new Set([...prev.seen, ...keys])).slice(-MAX_KEYS),
    }));
  }, [updateStored]);

  const markDropSeen = useCallback(
    (key: string) => {
      updateStored((prev) => ({
        ...prev,
        seen: Array.from(new Set([...prev.seen, key])).slice(-MAX_KEYS),
      }));
    },
    [updateStored],
  );

  const dismissActiveDrop = useCallback(() => {
    if (activeDrop) markDropSeen(activeDrop.key);
    setActiveDrop(null);
  }, [activeDrop, markDropSeen]);

  const enableDeviceAlerts = useCallback(async (): Promise<
    NotificationPermission | 'unsupported'
  > => {
    if (!notificationApiSupported()) {
      setPermission('unsupported');
      return 'unsupported';
    }
    let nextPermission = readPermission();
    if (nextPermission === 'default') {
      try {
        nextPermission = await Notification.requestPermission();
      } catch {
        nextPermission = readPermission();
      }
    }
    nextPermission = readPermission();
    setPermission(nextPermission);
    updateStored((prev) => ({
      ...prev,
      enabled: nextPermission === 'granted',
    }));
    if (nextPermission === 'granted') {
      await registerPeriodicDropChecks();
    }
    return nextPermission;
  }, [updateStored]);

  const disableDeviceAlerts = useCallback(() => {
    updateStored((prev) => ({...prev, enabled: false}));
    void unregisterPeriodicDropChecks();
  }, [updateStored]);

  const notificationsSupported = permission !== 'unsupported';
  const backgroundChecksAvailable = backgroundChecksSupported();
  const deliveryMode =
    notificationsSupported && permission === 'granted' && deviceAlertsEnabled
      ? 'native'
      : 'in-store';

  return {
    drops,
    unreadCount,
    activeDrop,
    deviceAlertsEnabled,
    notificationsSupported,
    backgroundChecksSupported: backgroundChecksAvailable,
    permission,
    deliveryMode,
    platformLabel: device.platformLabel,
    isXbox: device.isXbox,
    isWiiU: device.isWiiU,
    enableDeviceAlerts,
    disableDeviceAlerts,
    markAllSeen,
    markDropSeen,
    dismissActiveDrop,
  };
}
