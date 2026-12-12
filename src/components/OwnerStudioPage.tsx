import {useCallback, useEffect, useRef, useState} from 'react';
import type {ChangeEvent, FormEvent} from 'react';
import {onAuthStateChanged} from 'firebase/auth';
import type {User} from 'firebase/auth';
import type {DocumentData, QueryDocumentSnapshot} from 'firebase/firestore';
import {
  AlertCircle,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Copy,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  FileArchive,
  Fingerprint,
  HardDrive,
  KeyRound,
  Library,
  Link2,
  LogOut,
  MessageSquare,
  Plus,
  Receipt,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UploadCloud,
  Users,
} from 'lucide-react';
import type {
  CustomerAccountRecord,
  GameCategory,
  GameListingStatus,
  IntegrationReadiness,
  LiveAnalyticsSummary,
  PurchaseLedgerRecord,
  PwaBundleInfo,
  StudioGameRecord,
  TargetPlatformKey,
} from '../../shared/types.ts';
import {
  auth,
  isOwnerEmail,
  signInOwnerWithGoogle,
  signOutOwnerCloud,
  STUDIO_OWNER_CLOUD_EMAIL,
} from '../firebase.ts';
import {
  deleteGameFromCloud,
  getCustomerCloudCount,
  isVerifiedOwnerCloudUser,
  loadAnalyticsSnapshotFromCloud,
  loadCustomersPageFromCloud,
  loadPurchasesFromCloud,
  loadStudioGamesFromCloud,
  saveAnalyticsSnapshotToCloud,
  saveGameToCloud,
  savePurchaseToCloud,
} from '../lib/studioCloudSync.ts';
import type {StudioLaunchTab} from './Navbar.tsx';
import type {StudioSessionPayload} from './OwnerLoginPage.tsx';
import {ResilientImage} from './ResilientImage.tsx';
import {StudioAnalyticsDashboard} from './StudioAnalyticsDashboard.tsx';
import {StudioPayhipConfigSection} from './StudioPayhipConfigSection.tsx';
import {StudioReviewsManager} from './StudioReviewsManager.tsx';
import {StudioUploaderView} from './StudioUploaderView.tsx';
import type {UploaderFormState} from './StudioUploaderView.tsx';

interface OwnerStudioPageProps {
  studioToken: string;
  sessionExpiresAt: number;
  initialTab?: StudioLaunchTab;
  onTabChange?: (tab: StudioLaunchTab) => void;
  onSessionUpdated: (session: StudioSessionPayload) => void;
  onLogout: (reason?: string) => void;
  integrations: IntegrationReadiness | null;
  onRefreshCatalog: () => Promise<void>;
}

interface PasskeyMeta {
  credentialId: string;
  label: string;
  createdAt: string;
  transports: string[];
}

type StudioTab = StudioLaunchTab;

function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const bin = atob(base64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

function formatRemainingTime(expiresAt: number): string {
  const diffSec = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hrs = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

const EMPTY_FORM: UploaderFormState = {
  id: '',
  title: '',
  tagline: '',
  category: 'Simulation',
  status: 'draft',
  featured: false,
  vaultExclusive: false,
  description: '',
  coverImage: '',
  heroImage: '',
  screenshotsText: '',
  trailerUrl: '',
  trailerPoster: '',
  pricePlaceholder: '',
  availabilityPlaceholder: '',
  versionPlaceholder: '',
  releasePlaceholder: '',
  devicesText: '',
  payhipProductId: '',
  payhipCheckoutUrl: '',
  externalStoragePath: '',
  storageProviderLabel: '',
  downloadPackageUrl: '',
  downloadPackageName: '',
  downloadPlatforms: [],
  testedInstallPlatforms: [],
  downloadFormatLabel: '',
  editorialBadge: 'none',
};

const PLATFORM_PACKAGE_OPTIONS = [
  'iPhone & iPad Safari',
  'Android Browser',
  'Windows',
  'macOS',
  'Xbox Edge Browser',
];

const TESTED_INSTALL_TARGET_OPTIONS: ReadonlyArray<{
  key: TargetPlatformKey;
  label: string;
}> = [
  {key: 'iPhone', label: 'iPhone'},
  {key: 'iPad', label: 'iPad'},
  {key: 'Android', label: 'Android'},
  {key: 'Windows', label: 'Windows'},
  {key: 'Mac', label: 'Mac'},
  {key: 'Xbox', label: 'Xbox'},
];

export function OwnerStudioPage({
  studioToken,
  sessionExpiresAt,
  initialTab = 'listings',
  onTabChange,
  onSessionUpdated,
  onLogout,
  integrations,
  onRefreshCatalog,
}: OwnerStudioPageProps) {
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [games, setGames] = useState<StudioGameRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseLedgerRecord[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyMeta[]>([]);
  const [studioStatus, setStudioStatus] = useState<string | null>(null);
  const [copiedGameId, setCopiedGameId] = useState<string | null>(null);
  const [remainingText, setRemainingText] = useState(() => formatRemainingTime(sessionExpiresAt));

  const [form, setForm] = useState<UploaderFormState>(EMPTY_FORM);
  const [formPwaBundle, setFormPwaBundle] = useState<PwaBundleInfo | null>(null);
  const [savingGame, setSavingGame] = useState(false);

  const selectTab = useCallback(
    (nextTab: StudioTab) => {
      setTab(nextTab);
      onTabChange?.(nextTab);
    },
    [onTabChange],
  );

  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab]);
  const [uploadingField, setUploadingField] = useState<string | null>(null);
  const [pwaUploading, setPwaUploading] = useState(false);
  const [quickPwaTitle, setQuickPwaTitle] = useState('');
  const [quickPwaPublish, setQuickPwaPublish] = useState(true);

  // Manual purchase ledger form
  const [purchaseEmail, setPurchaseEmail] = useState('');
  const [purchaseGameId, setPurchaseGameId] = useState('');
  const [purchaseTxnId, setPurchaseTxnId] = useState('');
  const [passkeyLabel, setPasskeyLabel] = useState('iPhone Face ID Passkey');

  // Password change form
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [showNextPassword, setShowNextPassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  // Live Analytics state (real server events only — zero placeholders)
  const [analyticsData, setAnalyticsData] = useState<LiveAnalyticsSummary | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Cloud Firestore Persistent Office Storage & Retry Queue state
  const [cloudUser, setCloudUser] = useState<User | null>(() => auth.currentUser);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [lastCloudSyncedAt, setLastCloudSyncedAt] = useState<string | null>(null);
  const [cloudCustomerCount, setCloudCustomerCount] = useState<number | null>(null);
  const [cloudPendingCount, setCloudPendingCount] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('af_pending_cloud_sync_v1');
      if (!raw) return 0;
      const parsed = JSON.parse(raw) as {
        gameIds?: unknown[];
        deletedGameIds?: unknown[];
        purchaseIds?: unknown[];
      };
      return (
        (Array.isArray(parsed.gameIds) ? parsed.gameIds.length : 0) +
        (Array.isArray(parsed.deletedGameIds) ? parsed.deletedGameIds.length : 0) +
        (Array.isArray(parsed.purchaseIds) ? parsed.purchaseIds.length : 0)
      );
    } catch {
      return 0;
    }
  });

  // Paginated Registered Customers (Firestore cursor pagination) & Purchase Ledger search/page state
  const [customerPageRows, setCustomerPageRows] = useState<CustomerAccountRecord[]>([]);
  const [customerCursorStack, setCustomerCursorStack] = useState<
    Array<QueryDocumentSnapshot<DocumentData> | null>
  >([null]);
  const [customerPageIndex, setCustomerPageIndex] = useState(0);
  const [customerNextCursor, setCustomerNextCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [customerHasMore, setCustomerHasMore] = useState(false);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [purchasePageIndex, setPurchasePageIndex] = useState(0);

  const [confirmDeleteGameId, setConfirmDeleteGameId] = useState<string | null>(null);
  const [deletingGameId, setDeletingGameId] = useState<string | null>(null);
  const autoCloudSyncedUidRef = useRef<string | null>(null);
  const cloudAnalyticsRestoredRef = useRef<boolean>(false);

  const cloudVerifiedOwner = Boolean(
    cloudUser &&
      cloudUser.emailVerified &&
      isOwnerEmail(cloudUser.email),
  );

  type PendingCloudQueue = {
    gameIds: string[];
    deletedGameIds: string[];
    purchaseIds: string[];
    gamesById?: Record<string, StudioGameRecord>;
    purchasesById?: Record<string, PurchaseLedgerRecord>;
  };

  const readPendingCloudQueue = useCallback((): PendingCloudQueue => {
    try {
      const raw = localStorage.getItem('af_pending_cloud_sync_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {
          gameIds?: unknown;
          deletedGameIds?: unknown;
          purchaseIds?: unknown;
          gamesById?: unknown;
          purchasesById?: unknown;
        };
        const gamesById =
          parsed.gamesById && typeof parsed.gamesById === 'object' && !Array.isArray(parsed.gamesById)
            ? (parsed.gamesById as Record<string, StudioGameRecord>)
            : {};
        const purchasesById =
          parsed.purchasesById &&
          typeof parsed.purchasesById === 'object' &&
          !Array.isArray(parsed.purchasesById)
            ? (parsed.purchasesById as Record<string, PurchaseLedgerRecord>)
            : {};
        return {
          gameIds: Array.isArray(parsed.gameIds) ? parsed.gameIds.map(String) : [],
          deletedGameIds: Array.isArray(parsed.deletedGameIds)
            ? parsed.deletedGameIds.map(String)
            : [],
          purchaseIds: Array.isArray(parsed.purchaseIds) ? parsed.purchaseIds.map(String) : [],
          gamesById,
          purchasesById,
        };
      }
    } catch {
      // Fallback to empty queue
    }
    return {
      gameIds: [],
      deletedGameIds: [],
      purchaseIds: [],
      gamesById: {},
      purchasesById: {},
    };
  }, []);

  const writePendingCloudQueue = useCallback((queue: PendingCloudQueue) => {
    const normalized: PendingCloudQueue = {
      gameIds: queue.gameIds,
      deletedGameIds: queue.deletedGameIds,
      purchaseIds: queue.purchaseIds,
      ...(queue.gamesById && Object.keys(queue.gamesById).length > 0
        ? {gamesById: queue.gamesById}
        : {}),
      ...(queue.purchasesById && Object.keys(queue.purchasesById).length > 0
        ? {purchasesById: queue.purchasesById}
        : {}),
    };
    try {
      localStorage.setItem('af_pending_cloud_sync_v1', JSON.stringify(normalized));
    } catch {
      // Ignore storage quota issues
    }
    setCloudPendingCount(
      normalized.gameIds.length +
        normalized.deletedGameIds.length +
        normalized.purchaseIds.length,
    );
  }, []);

  const pushGameToCloudWithQueue = useCallback(
    async (game: StudioGameRecord): Promise<boolean> => {
      if (!isVerifiedOwnerCloudUser()) return false;
      try {
        await saveGameToCloud(game);
        const q = readPendingCloudQueue();
        if (q.gameIds.includes(game.id) || q.gamesById?.[game.id]) {
          const nextGamesById = {...(q.gamesById || {})};
          delete nextGamesById[game.id];
          writePendingCloudQueue({
            ...q,
            gameIds: q.gameIds.filter((id) => id !== game.id),
            gamesById: nextGamesById,
          });
        }
        setLastCloudSyncedAt(new Date().toISOString());
        setCloudError(null);
        return true;
      } catch (err) {
        const q = readPendingCloudQueue();
        const nextGamesById = {...(q.gamesById || {}), [game.id]: game};
        writePendingCloudQueue({
          ...q,
          gameIds: q.gameIds.includes(game.id) ? q.gameIds : [...q.gameIds, game.id],
          gamesById: nextGamesById,
        });
        setCloudError(
          err instanceof Error
            ? `Cloud sync deferred for “${game.title}” (will retry): ${err.message}`
            : `Cloud sync deferred for “${game.title}” — click Sync Cloud Now to retry.`,
        );
        return false;
      }
    },
    [readPendingCloudQueue, writePendingCloudQueue],
  );

  const deleteGameFromCloudWithQueue = useCallback(
    async (gameId: string): Promise<boolean> => {
      if (!isVerifiedOwnerCloudUser()) return false;
      try {
        await deleteGameFromCloud(gameId);
        const q = readPendingCloudQueue();
        const nextGamesById = {...(q.gamesById || {})};
        delete nextGamesById[gameId];
        writePendingCloudQueue({
          ...q,
          gameIds: q.gameIds.filter((id) => id !== gameId),
          deletedGameIds: q.deletedGameIds.filter((id) => id !== gameId),
          gamesById: nextGamesById,
        });
        setLastCloudSyncedAt(new Date().toISOString());
        setCloudError(null);
        return true;
      } catch (err) {
        const q = readPendingCloudQueue();
        const nextGamesById = {...(q.gamesById || {})};
        delete nextGamesById[gameId];
        writePendingCloudQueue({
          ...q,
          gameIds: q.gameIds.filter((id) => id !== gameId),
          deletedGameIds: q.deletedGameIds.includes(gameId)
            ? q.deletedGameIds
            : [...q.deletedGameIds, gameId],
          gamesById: nextGamesById,
        });
        setCloudError(
          err instanceof Error
            ? `Cloud delete deferred (will retry): ${err.message}`
            : 'Cloud delete deferred — click Sync Cloud Now to retry.',
        );
        return false;
      }
    },
    [readPendingCloudQueue, writePendingCloudQueue],
  );

  const pushPurchaseToCloudWithQueue = useCallback(
    async (purchase: PurchaseLedgerRecord): Promise<boolean> => {
      if (!isVerifiedOwnerCloudUser()) return false;
      try {
        await savePurchaseToCloud(purchase);
        const q = readPendingCloudQueue();
        if (q.purchaseIds.includes(purchase.id) || q.purchasesById?.[purchase.id]) {
          const nextPurchasesById = {...(q.purchasesById || {})};
          delete nextPurchasesById[purchase.id];
          writePendingCloudQueue({
            ...q,
            purchaseIds: q.purchaseIds.filter((id) => id !== purchase.id),
            purchasesById: nextPurchasesById,
          });
        }
        setLastCloudSyncedAt(new Date().toISOString());
        setCloudError(null);
        return true;
      } catch (err) {
        const q = readPendingCloudQueue();
        const nextPurchasesById = {...(q.purchasesById || {}), [purchase.id]: purchase};
        writePendingCloudQueue({
          ...q,
          purchaseIds: q.purchaseIds.includes(purchase.id)
            ? q.purchaseIds
            : [...q.purchaseIds, purchase.id],
          purchasesById: nextPurchasesById,
        });
        setCloudError(
          err instanceof Error
            ? `Purchase cloud sync deferred (will retry): ${err.message}`
            : 'Purchase cloud sync deferred — click Sync Cloud Now to retry.',
        );
        return false;
      }
    },
    [readPendingCloudQueue, writePendingCloudQueue],
  );

  const loadCustomerAccountsPage = useCallback(
    async (
      targetPageIndex: number,
      cursor: QueryDocumentSnapshot<DocumentData> | null,
      stackOverride?: Array<QueryDocumentSnapshot<DocumentData> | null>,
    ) => {
      if (!isVerifiedOwnerCloudUser()) return;
      setCustomersLoading(true);
      try {
        const [page, totalCount] = await Promise.all([
          loadCustomersPageFromCloud({pageSize: 25, cursor}),
          targetPageIndex === 0 ? getCustomerCloudCount() : Promise.resolve(null),
        ]);
        setCustomerPageRows(page.customers);
        setCustomerHasMore(page.hasMore);
        setCustomerNextCursor(page.nextCursor);
        setCustomerPageIndex(targetPageIndex);
        if (stackOverride) {
          setCustomerCursorStack(stackOverride);
        }
        if (typeof totalCount === 'number') {
          setCloudCustomerCount(totalCount);
        }
      } catch (err) {
        setCloudError(
          err instanceof Error
            ? `Unable to load customer accounts: ${err.message}`
            : 'Unable to load paginated customer accounts.',
        );
      } finally {
        setCustomersLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      if (!user) {
        autoCloudSyncedUidRef.current = null;
        cloudAnalyticsRestoredRef.current = false;
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    setRemainingText(formatRemainingTime(sessionExpiresAt));
    const timer = window.setInterval(() => {
      setRemainingText(formatRemainingTime(sessionExpiresAt));
    }, 30000);
    return () => window.clearInterval(timer);
  }, [sessionExpiresAt]);

  const fetchStudioData = useCallback(async () => {
    if (!studioToken) return;
    try {
      const res = await fetch('/api/studio/games', {
        headers: {Authorization: `Bearer ${studioToken}`},
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {
        games?: StudioGameRecord[];
        purchases?: PurchaseLedgerRecord[];
        passkeys?: PasskeyMeta[];
      };
      if (Array.isArray(data.games)) {
        setGames(data.games);
        if (!purchaseGameId && data.games.length > 0) {
          setPurchaseGameId(data.games[0].id);
        }
      }
      if (Array.isArray(data.purchases)) setPurchases(data.purchases);
      if (Array.isArray(data.passkeys)) setPasskeys(data.passkeys);
    } catch {
      setStudioStatus('Unable to load Studio workspace data.');
    }
  }, [studioToken, onLogout, purchaseGameId]);

  const fetchAnalytics = useCallback(async () => {
    if (!studioToken) return;
    setAnalyticsLoading(true);
    setAnalyticsError(null);
    try {
      const res = await fetch('/api/studio/analytics', {
        headers: {Authorization: `Bearer ${studioToken}`},
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {analytics?: LiveAnalyticsSummary; error?: string};
      if (!res.ok || !data.analytics) {
        setAnalyticsError(data.error || 'Unable to load live analytics.');
        return;
      }
      setAnalyticsData(data.analytics);
      const hasAnyActivity =
        data.analytics.lastUpdatedAt !== null ||
        data.analytics.totals.pageViews > 0 ||
        data.analytics.totals.gameViews > 0 ||
        data.analytics.totals.checkoutClicks > 0 ||
        data.analytics.totals.trailerPlays > 0 ||
        data.analytics.totals.authorizedDownloads > 0;
      if (isVerifiedOwnerCloudUser() && cloudAnalyticsRestoredRef.current && hasAnyActivity) {
        saveAnalyticsSnapshotToCloud(data.analytics)
          .then(() => {
            setLastCloudSyncedAt(new Date().toISOString());
          })
          .catch(() => {
            // Keep studio UI responsive even if passive background backup hits a transient error
          });
      }
    } catch {
      setAnalyticsError('Unable to reach server analytics endpoint right now.');
    } finally {
      setAnalyticsLoading(false);
    }
  }, [studioToken, onLogout]);

  const syncStudioWithCloud = useCallback(
    async (options?: {manual?: boolean}) => {
      if (!studioToken || !isVerifiedOwnerCloudUser()) return;
      setCloudSyncing(true);
      setCloudError(null);
      try {
        // 1. Flush any deferred cloud deletes or pending local writes first
        const queue = readPendingCloudQueue();
        let flushedAnyDeletes = false;
        if (queue.deletedGameIds.length > 0) {
          const remainingDeletes: string[] = [];
          for (const deletedId of queue.deletedGameIds) {
            try {
              await deleteGameFromCloud(deletedId);
              flushedAnyDeletes = true;
            } catch {
              remainingDeletes.push(deletedId);
            }
          }
          const nextGamesById = {...(queue.gamesById || {})};
          remainingDeletes.forEach((id) => {
            delete nextGamesById[id];
          });
          queue.deletedGameIds = remainingDeletes;
          queue.gameIds = queue.gameIds.filter((id) => !remainingDeletes.includes(id));
          queue.gamesById = nextGamesById;
          writePendingCloudQueue(queue);
        }

        const [cloudGames, cloudPurchases, cloudAnalytics, customerCount, firstCustomerPage] =
          await Promise.all([
            loadStudioGamesFromCloud(),
            loadPurchasesFromCloud(),
            loadAnalyticsSnapshotFromCloud(),
            getCustomerCloudCount(),
            loadCustomersPageFromCloud({pageSize: 25, cursor: null}),
          ]);

        setCloudCustomerCount(
          typeof customerCount === 'number' ? customerCount : firstCustomerPage.customers.length,
        );
        setCustomerPageRows(firstCustomerPage.customers);
        setCustomerHasMore(firstCustomerPage.hasMore);
        setCustomerNextCursor(firstCustomerPage.nextCursor);
        setCustomerPageIndex(0);
        setCustomerCursorStack([null]);

        // Exclude any games still awaiting deferred cloud deletion and include queued snapshots so deferred writes survive server restarts
        const freshQueue = readPendingCloudQueue();
        const pendingDeleteSet = new Set(freshQueue.deletedGameIds);
        const queuedGameSnapshots = Object.values(freshQueue.gamesById || {}).filter(
          (g) => !pendingDeleteSet.has(g.id),
        );
        const queuedPurchaseSnapshots = Object.values(freshQueue.purchasesById || {});
        const filteredCloudGames = [
          ...cloudGames.filter((g) => !pendingDeleteSet.has(g.id)),
          ...queuedGameSnapshots,
        ];
        const combinedCloudPurchases = [...cloudPurchases, ...queuedPurchaseSnapshots];

        // 2. Bidirectionally merge cloud games & purchases (plus queued snapshots) with the server runtime store
        const syncRes = await fetch('/api/studio/sync-from-cloud', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${studioToken}`,
          },
          body: JSON.stringify({games: filteredCloudGames, purchases: combinedCloudPurchases}),
        });
        if (syncRes.status === 401) {
          onLogout('Your Owner Studio session expired. Please sign in again.');
          return;
        }
        const syncData = (await syncRes.json()) as {
          games?: StudioGameRecord[];
          purchases?: PurchaseLedgerRecord[];
          mergedGamesCount?: number;
          mergedPurchasesCount?: number;
        };

        const mergedGames = Array.isArray(syncData.games) ? syncData.games : [];
        const mergedPurchases = Array.isArray(syncData.purchases) ? syncData.purchases : [];
        if (Array.isArray(syncData.games)) {
          setGames(syncData.games);
        }
        if (Array.isArray(syncData.purchases)) {
          setPurchases(syncData.purchases);
        }

        // 3. Push any local-only, queued, or newer/changed games & purchases (including refunds) to Cloud Firestore
        const currentQueue = readPendingCloudQueue();
        const queuedGameSet = new Set(currentQueue.gameIds);
        const queuedPurchaseSet = new Set(currentQueue.purchaseIds);

        const cloudGameById = new Map(
          cloudGames.filter((g) => !pendingDeleteSet.has(g.id)).map((g) => [g.id, g]),
        );
        const nextQueuedGames = new Set<string>();
        const nextQueuedGamesById: Record<string, StudioGameRecord> = {};
        for (const game of mergedGames) {
          const remote = cloudGameById.get(game.id);
          const localTs = Date.parse(game.updatedAt) || 0;
          const remoteTs = remote ? Date.parse(remote.updatedAt) || 0 : 0;
          if (!remote || queuedGameSet.has(game.id) || localTs > remoteTs) {
            try {
              await saveGameToCloud(game);
            } catch {
              nextQueuedGames.add(game.id);
              nextQueuedGamesById[game.id] = game;
            }
          }
        }

        const cloudPurchaseById = new Map(cloudPurchases.map((p) => [p.id, p]));
        const nextQueuedPurchases = new Set<string>();
        const nextQueuedPurchasesById: Record<string, PurchaseLedgerRecord> = {};
        for (const purchase of mergedPurchases) {
          const remote = cloudPurchaseById.get(purchase.id);
          const localTs = Date.parse(purchase.updatedAt || purchase.recordedAt) || 0;
          const remoteTs = remote ? Date.parse(remote.updatedAt || remote.recordedAt) || 0 : 0;
          const differsInFields = Boolean(
            remote &&
              (remote.status !== purchase.status ||
                remote.gameId !== purchase.gameId ||
                remote.customerEmail.toLowerCase() !== purchase.customerEmail.toLowerCase() ||
                Boolean(remote.refundedAt) !== Boolean(purchase.refundedAt)),
          );
          if (!remote || queuedPurchaseSet.has(purchase.id) || differsInFields || localTs > remoteTs) {
            try {
              await savePurchaseToCloud(purchase);
            } catch {
              nextQueuedPurchases.add(purchase.id);
              nextQueuedPurchasesById[purchase.id] = purchase;
            }
          }
        }

        writePendingCloudQueue({
          gameIds: Array.from(nextQueuedGames),
          deletedGameIds: currentQueue.deletedGameIds,
          purchaseIds: Array.from(nextQueuedPurchases),
          gamesById: nextQueuedGamesById,
          purchasesById: nextQueuedPurchasesById,
        });

        // 4. Sync analytics bidirectionally (safe merge after restart + preserves post-reset baseline)
        const aRes = await fetch('/api/studio/analytics', {
          headers: {Authorization: `Bearer ${studioToken}`},
        });
        if (aRes.ok) {
          const aJson = (await aRes.json()) as {analytics?: LiveAnalyticsSummary};
          let latestAnalytics = aJson.analytics;
          if (latestAnalytics) {
            const cloudHasData = Boolean(
              cloudAnalytics &&
                (cloudAnalytics.lastUpdatedAt !== null ||
                  cloudAnalytics.totals.pageViews > 0 ||
                  cloudAnalytics.totals.gameViews > 0 ||
                  cloudAnalytics.totals.checkoutClicks > 0 ||
                  cloudAnalytics.totals.trailerPlays > 0 ||
                  cloudAnalytics.totals.authorizedDownloads > 0 ||
                  cloudAnalytics.recentEvents.length > 0),
            );

            if (cloudHasData && cloudAnalytics) {
              const restoreRes = await fetch('/api/studio/analytics/restore', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${studioToken}`,
                },
                body: JSON.stringify({analytics: cloudAnalytics}),
              });
              if (restoreRes.ok) {
                const restoredJson = (await restoreRes.json()) as {
                  analytics?: LiveAnalyticsSummary;
                };
                if (restoredJson.analytics) {
                  latestAnalytics = restoredJson.analytics;
                }
              }
            }
            setAnalyticsData(latestAnalytics);
            await saveAnalyticsSnapshotToCloud(latestAnalytics);
            cloudAnalyticsRestoredRef.current = true;
          }
        }

        if ((syncData.mergedGamesCount ?? 0) > 0 || flushedAnyDeletes) {
          await onRefreshCatalog();
        }
        const nowIso = new Date().toISOString();
        setLastCloudSyncedAt(nowIso);
        const remainingPending =
          nextQueuedGames.size + currentQueue.deletedGameIds.length + nextQueuedPurchases.size;
        if (remainingPending > 0) {
          setCloudError(
            `${remainingPending} item(s) could not finish syncing to Cloud Firestore. Click Sync Cloud Now to retry.`,
          );
        } else if (options?.manual) {
          setStudioStatus(
            `Cloud storage synced (${mergedGames.length} game listing${
              mergedGames.length === 1 ? '' : 's'
            } and ${mergedPurchases.length} purchase record${
              mergedPurchases.length === 1 ? '' : 's'
            } backed up to Firestore).`,
          );
        }
      } catch (err) {
        setCloudError(
          err instanceof Error
            ? `Cloud sync error: ${err.message}`
            : 'Unable to sync studio data with Cloud Firestore.',
        );
      } finally {
        setCloudSyncing(false);
      }
    },
    [
      studioToken,
      onLogout,
      onRefreshCatalog,
      readPendingCloudQueue,
      writePendingCloudQueue,
    ],
  );

  const handleConnectCloudStorage = async () => {
    setCloudError(null);
    try {
      const cred = await signInOwnerWithGoogle();
      const email = (cred.user.email || '').toLowerCase();
      if (!cred.user.emailVerified || !isOwnerEmail(email)) {
        setCloudError(
          `Signed in as ${cred.user.email || 'unknown'}. Persistent cloud storage requires an authorized studio owner Google account (${STUDIO_OWNER_CLOUD_EMAIL}).`,
        );
        return;
      }
      await syncStudioWithCloud({manual: true});
    } catch (err) {
      setCloudError(
        err instanceof Error
          ? `Google cloud sign-in did not complete: ${err.message}`
          : 'Google cloud sign-in was cancelled.',
      );
    }
  };

  const handleDisconnectCloudStorage = async () => {
    await signOutOwnerCloud();
    autoCloudSyncedUidRef.current = null;
    cloudAnalyticsRestoredRef.current = false;
    setLastCloudSyncedAt(null);
    setCloudCustomerCount(null);
    setCustomerPageRows([]);
    setCustomerCursorStack([null]);
    setCustomerNextCursor(null);
    setCustomerPageIndex(0);
    setCustomerHasMore(false);
    setStudioStatus('Disconnected Google Cloud Storage.');
  };

  const handleResetAnalytics = async () => {
    if (!studioToken) return;
    setAnalyticsError(null);
    let resetSnapshot: LiveAnalyticsSummary | null = null;
    try {
      const res = await fetch('/api/studio/analytics/reset', {
        method: 'POST',
        headers: {Authorization: `Bearer ${studioToken}`},
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {analytics?: LiveAnalyticsSummary; error?: string};
      if (!res.ok || !data.analytics) {
        setAnalyticsError(data.error || 'Could not reset analytics counters.');
        return;
      }
      resetSnapshot = data.analytics;
      setAnalyticsData(data.analytics);
    } catch {
      setAnalyticsError('Network error while resetting analytics.');
      return;
    }

    if (resetSnapshot && isVerifiedOwnerCloudUser()) {
      try {
        await saveAnalyticsSnapshotToCloud(resetSnapshot);
        setLastCloudSyncedAt(new Date().toISOString());
        setCloudError(null);
      } catch (err) {
        setCloudError(
          err instanceof Error
            ? `Analytics reset locally, but Cloud Firestore backup failed: ${err.message}`
            : 'Analytics reset locally, but Cloud Firestore backup failed. Click Sync Cloud Now to retry.',
        );
        return;
      }
    }
    setStudioStatus('Live analytics counters reset to 0.');
  };

  useEffect(() => {
    if (studioToken) {
      void fetchStudioData();
      void fetchAnalytics();
    }
  }, [studioToken, fetchStudioData, fetchAnalytics]);

  useEffect(() => {
    if (
      studioToken &&
      cloudVerifiedOwner &&
      cloudUser &&
      autoCloudSyncedUidRef.current !== cloudUser.uid
    ) {
      autoCloudSyncedUidRef.current = cloudUser.uid;
      void syncStudioWithCloud();
    }
  }, [studioToken, cloudVerifiedOwner, cloudUser, syncStudioWithCloud]);

  useEffect(() => {
    if (studioToken && tab === 'analytics') {
      void fetchAnalytics();
    }
  }, [studioToken, tab, fetchAnalytics]);

  const handleEnrollPasskey = async () => {
    if (!studioToken) return;
    setStudioStatus(null);
    if (!window.PublicKeyCredential || !navigator.credentials) {
      setStudioStatus('WebAuthn Passkeys are unavailable in this browser.');
      return;
    }
    try {
      const challengeRes = await fetch('/api/studio/webauthn/challenge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studioToken}`,
        },
        body: JSON.stringify({mode: 'register'}),
      });
      if (challengeRes.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const challengeData = (await challengeRes.json()) as {
        challengeId: string;
        challenge: string;
        rpId: string;
        rpName: string;
      };

      const userId = new Uint8Array(16);
      crypto.getRandomValues(userId);

      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge: base64UrlToBuffer(challengeData.challenge),
          rp: {
            id: challengeData.rpId,
            name: challengeData.rpName,
          },
          user: {
            id: userId,
            name: 'owner@adventureforge.studio',
            displayName: 'Adventure Forge Owner',
          },
          pubKeyCredParams: [
            {alg: -7, type: 'public-key'},
            {alg: -257, type: 'public-key'},
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'required',
          },
          timeout: 60000,
        },
      })) as PublicKeyCredential | null;

      if (!cred) {
        setStudioStatus('Passkey enrollment cancelled.');
        return;
      }

      const response = cred.response as AuthenticatorAttestationResponse;
      const publicKeyBuf = typeof response.getPublicKey === 'function' ? response.getPublicKey() : null;
      if (!publicKeyBuf) {
        setStudioStatus(
          'This browser did not expose an SPKI public key during passkey creation. Use modern Safari (iOS 15+ / macOS) or Chrome/Edge.',
        );
        return;
      }

      const transports =
        typeof response.getTransports === 'function' ? response.getTransports() : ['internal'];

      const regRes = await fetch('/api/studio/webauthn/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studioToken}`,
        },
        body: JSON.stringify({
          challengeId: challengeData.challengeId,
          credentialId: bufferToBase64Url(cred.rawId),
          clientDataJSON: bufferToBase64Url(response.clientDataJSON),
          publicKeySpki: bufferToBase64Url(publicKeyBuf),
          label: passkeyLabel,
          transports,
        }),
      });
      if (regRes.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const regData = (await regRes.json()) as {passkeys?: PasskeyMeta[]; error?: string};
      if (!regRes.ok) {
        setStudioStatus(regData.error || 'Failed to save passkey credential.');
        return;
      }
      if (regData.passkeys) setPasskeys(regData.passkeys);
      setStudioStatus(
        'Device passkey public key registered for Face ID / Touch ID verification. No biometric data leaves your device.',
      );
      await onRefreshCatalog();
    } catch (err) {
      setStudioStatus(
        err instanceof Error
          ? `Passkey enrollment could not run in this frame: ${err.message}`
          : 'Passkey enrollment did not complete.',
      );
    }
  };

  const handleDeletePasskey = async (credentialId: string) => {
    if (!studioToken) return;
    setStudioStatus(null);
    try {
      const res = await fetch(`/api/studio/webauthn/${encodeURIComponent(credentialId)}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${studioToken}`},
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {passkeys?: PasskeyMeta[]};
      if (res.ok && data.passkeys) {
        setPasskeys(data.passkeys);
        setStudioStatus('Removed device passkey credential.');
        await onRefreshCatalog();
      }
    } catch {
      setStudioStatus('Unable to remove passkey right now.');
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!studioToken) return;
    setStudioStatus(null);

    if (nextPassword.trim().length < 6) {
      setStudioStatus('New owner password must be at least 6 characters.');
      return;
    }

    setChangingPassword(true);
    try {
      const res = await fetch('/api/studio/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studioToken}`,
        },
        body: JSON.stringify({currentPassword, newPassword: nextPassword.trim()}),
      });
      if (res.status === 401) {
        onLogout('Session expired or current password rejected.');
        return;
      }
      const data = (await res.json()) as Partial<StudioSessionPayload> & {
        changed?: boolean;
        error?: string;
      };
      if (!res.ok || !data.changed || !data.token || typeof data.expiresAt !== 'number') {
        setStudioStatus(data.error || 'Could not update owner password.');
        return;
      }
      onSessionUpdated({
        token: data.token,
        expiresAt: data.expiresAt,
        idleExpiresAt: data.idleExpiresAt ?? data.expiresAt,
        idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 60 * 24 * 30,
        rememberMe: data.rememberMe ?? true,
      });
      setCurrentPassword('');
      setNextPassword('');
      setStudioStatus('Owner password updated. All previous sessions have been signed out.');
    } catch {
      setStudioStatus('Unable to update owner password right now.');
    } finally {
      setChangingPassword(false);
    }
  };

  const populateFormFromGame = (game: StudioGameRecord) => {
    setForm({
      id: game.id,
      title: game.title,
      tagline: game.tagline,
      category: game.category,
      status: game.status,
      featured: game.featured,
      vaultExclusive: game.vaultExclusive,
      description: game.description,
      coverImage: game.coverImage,
      heroImage: game.heroImage,
      screenshotsText: game.screenshots.join('\n'),
      trailerUrl: game.trailerUrl,
      trailerPoster: game.trailerPoster,
      pricePlaceholder: game.pricePlaceholder,
      availabilityPlaceholder: game.availabilityPlaceholder,
      versionPlaceholder: game.versionPlaceholder,
      releasePlaceholder: game.releasePlaceholder,
      devicesText: game.supportedDevices.map((d) => `${d.platform} | ${d.controls}`).join('\n'),
      payhipProductId: game.payhipProductId,
      payhipCheckoutUrl: game.payhipCheckoutUrl,
      externalStoragePath: game.externalStoragePath || '',
      storageProviderLabel: game.storageProviderLabel || '',
      downloadPackageUrl: game.downloadPackageUrl,
      downloadPackageName: game.downloadPackageName,
      downloadPlatforms: Array.isArray(game.downloadPlatforms) ? game.downloadPlatforms : [],
      testedInstallPlatforms: Array.isArray(game.testedInstallPlatforms)
        ? game.testedInstallPlatforms
        : [],
      downloadFormatLabel: game.downloadFormatLabel || '',
      editorialBadge: game.editorialBadge || 'none',
    });
    setFormPwaBundle(game.pwaBundle ?? null);
    setStudioStatus(null);
  };

  const loadGameIntoEditor = (game: StudioGameRecord, targetTab: StudioTab = 'editor') => {
    populateFormFromGame(game);
    selectTab(targetTab);
  };

  const startNewGame = (targetTab: StudioTab = 'uploader') => {
    setForm(EMPTY_FORM);
    setFormPwaBundle(null);
    selectTab(targetTab);
    setStudioStatus(null);
  };

  const handlePwaZipUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    options?: {gameId?: string; publishNow?: boolean; title?: string; syncEditor?: boolean},
  ) => {
    const file = e.target.files?.[0];
    if (!file || !studioToken) return;
    setPwaUploading(true);
    setStudioStatus(null);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/octet-stream',
        Authorization: `Bearer ${studioToken}`,
        'X-Filename': file.name,
        'X-Publish': options?.publishNow ? 'true' : 'false',
      };
      if (options?.gameId) {
        headers['X-Game-Id'] = options.gameId;
      }
      if (options?.title?.trim()) {
        headers['X-Game-Title'] = encodeURIComponent(options.title.trim());
      }

      const res = await fetch('/api/studio/pwa-zip', {
        method: 'POST',
        headers,
        body: file,
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {
        game?: StudioGameRecord;
        pwaBundle?: PwaBundleInfo;
        error?: string;
      };
      if (!res.ok || !data.game || !data.pwaBundle) {
        setStudioStatus(data.error || 'PWA ZIP publishing failed.');
        return;
      }

      let cloudSaved = false;
      if (isVerifiedOwnerCloudUser()) {
        cloudSaved = await pushGameToCloudWithQueue(data.game);
      }
      await fetchStudioData();
      await onRefreshCatalog();

      if (options?.syncEditor) {
        setForm((prev) => ({
          ...prev,
          id: data.game!.id,
          title: prev.title || data.game!.title,
          status: data.game!.status,
          externalStoragePath: data.game!.externalStoragePath || prev.externalStoragePath,
          downloadPackageUrl: data.game!.downloadPackageUrl,
          downloadPackageName: data.game!.downloadPackageName,
          downloadPlatforms: data.game!.downloadPlatforms || prev.downloadPlatforms,
          testedInstallPlatforms:
            data.game!.testedInstallPlatforms || prev.testedInstallPlatforms,
          downloadFormatLabel: data.game!.downloadFormatLabel || prev.downloadFormatLabel,
        }));
        setFormPwaBundle(data.pwaBundle);
      } else {
        setQuickPwaTitle('');
      }

      setStudioStatus(
        `Download package ready for “${data.game.title}” (${data.pwaBundle.fileCount} archived files${
          data.pwaBundle.manifestFound ? ', PWA manifest detected' : ''
        })${
          data.game.status === 'published' ? ' — Published to storefront.' : ' — Saved as Draft.'
        }${
          isVerifiedOwnerCloudUser()
            ? cloudSaved
              ? ' Saved to Cloud.'
              : ' Cloud sync queued for retry.'
            : ''
        }`,
      );
    } catch {
      setStudioStatus('ZIP upload failed. Ensure the .zip is valid and under 50 MB.');
    } finally {
      setPwaUploading(false);
      e.target.value = '';
    }
  };

  const handleTogglePublish = async (game: StudioGameRecord) => {
    if (!studioToken) return;
    const nextStatus: GameListingStatus = game.status === 'published' ? 'draft' : 'published';
    try {
      const res = await fetch(`/api/studio/games/${encodeURIComponent(game.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studioToken}`,
        },
        body: JSON.stringify({status: nextStatus}),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {game?: StudioGameRecord; error?: string};
      if (res.ok && data.game) {
        let cloudSaved = false;
        if (isVerifiedOwnerCloudUser()) {
          cloudSaved = await pushGameToCloudWithQueue(data.game);
        }
        await fetchStudioData();
        await onRefreshCatalog();
        setStudioStatus(
          `${game.title} is now ${nextStatus === 'published' ? 'Published' : 'Unpublished (Draft)'}.${
            isVerifiedOwnerCloudUser() && !cloudSaved ? ' (Cloud sync queued for retry.)' : ''
          }`,
        );
      }
    } catch {
      setStudioStatus('Unable to update game status.');
    }
  };

  const handleDeleteGame = async (game: StudioGameRecord) => {
    if (!studioToken) return;
    setDeletingGameId(game.id);
    setStudioStatus(null);
    try {
      const res = await fetch(`/api/studio/games/${encodeURIComponent(game.id)}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${studioToken}`},
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      if (!res.ok) {
        setStudioStatus(`Could not delete “${game.title}”.`);
        return;
      }
      if (isVerifiedOwnerCloudUser()) {
        await deleteGameFromCloudWithQueue(game.id);
      }
      setConfirmDeleteGameId(null);
      if (form.id === game.id) {
        setForm(EMPTY_FORM);
        setFormPwaBundle(null);
      }
      await fetchStudioData();
      await onRefreshCatalog();
      setStudioStatus(`Deleted “${game.title}” from storefront and studio catalog.`);
    } catch {
      setStudioStatus('Unable to remove game listing right now.');
    } finally {
      setDeletingGameId(null);
    }
  };

  const handleFileUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    field: 'coverImage' | 'heroImage' | 'trailerUrl' | 'downloadPackageUrl',
  ) => {
    const file = e.target.files?.[0];
    if (!file || !studioToken) return;
    setUploadingField(field);
    setStudioStatus(null);
    try {
      const reader = new FileReader();
      const base64 = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('File read failed'));
        reader.readAsDataURL(file);
      });

      const res = await fetch('/api/studio/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studioToken}`,
        },
        body: JSON.stringify({filename: file.name, dataBase64: base64}),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {url?: string; originalName?: string; error?: string};
      if (!res.ok || !data.url) {
        setStudioStatus(data.error || 'Upload failed.');
        return;
      }
      setForm((prev) => ({
        ...prev,
        [field]: data.url || prev[field],
        ...(field === 'downloadPackageUrl'
          ? {downloadPackageName: data.originalName || file.name}
          : {}),
      }));
      setStudioStatus(`Uploaded ${data.originalName || file.name} successfully.`);
    } catch {
      setStudioStatus('Upload failed. Ensure file is under 10 MB.');
    } finally {
      setUploadingField(null);
      e.target.value = '';
    }
  };

  const handleSaveGame = async (e: FormEvent, overrideStatus?: GameListingStatus) => {
    e.preventDefault();
    if (!studioToken) return;
    setSavingGame(true);
    setStudioStatus(null);

    const effectiveStatus = overrideStatus ?? form.status;
    const screenshots = form.screenshotsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const supportedDevices = form.devicesText
      .split('\n')
      .map((line) => {
        const [platform, controls] = line.split('|').map((s) => s.trim());
        return platform ? {platform, controls: controls || 'Standard controls'} : null;
      })
      .filter((x): x is {platform: string; controls: string} => x !== null);

    const payload = {
      title: form.title,
      tagline: form.tagline,
      category: form.category,
      status: effectiveStatus,
      featured: form.featured,
      vaultExclusive: form.vaultExclusive,
      description: form.description,
      coverImage: form.coverImage,
      heroImage: form.heroImage,
      screenshots,
      trailerUrl: form.trailerUrl,
      trailerPoster: form.trailerPoster || form.heroImage,
      pricePlaceholder: form.pricePlaceholder,
      availabilityPlaceholder: form.availabilityPlaceholder,
      versionPlaceholder: form.versionPlaceholder,
      releasePlaceholder: form.releasePlaceholder,
      supportedDevices,
      payhipProductId: form.payhipProductId,
      payhipCheckoutUrl: form.payhipCheckoutUrl,
      externalStoragePath: form.externalStoragePath,
      storageProviderLabel: form.storageProviderLabel,
      downloadPackageUrl: form.downloadPackageUrl,
      downloadPackageName: form.downloadPackageName,
      downloadPlatforms: form.downloadPlatforms,
      testedInstallPlatforms: form.testedInstallPlatforms,
      downloadFormatLabel: form.downloadFormatLabel,
      editorialBadge: form.editorialBadge,
    };

    try {
      const isEdit = Boolean(form.id);
      const url = isEdit
        ? `/api/studio/games/${encodeURIComponent(form.id)}`
        : '/api/studio/games';
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studioToken}`,
        },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {game?: StudioGameRecord; error?: string};
      if (!res.ok || !data.game) {
        setStudioStatus(data.error || 'Failed to save game.');
        return;
      }
      let cloudSaved = false;
      if (isVerifiedOwnerCloudUser()) {
        cloudSaved = await pushGameToCloudWithQueue(data.game);
      }
      await fetchStudioData();
      await onRefreshCatalog();
      setForm((prev) => ({...prev, id: data.game!.id, status: data.game!.status}));
      setStudioStatus(
        `${data.game.status === 'published' ? 'Published' : 'Saved'} “${data.game.title}” (${data.game.status})${
          isVerifiedOwnerCloudUser()
            ? cloudSaved
              ? ' & synced to Cloud Storage.'
              : ' (Cloud sync queued for retry).'
            : '.'
        }`,
      );
    } catch {
      setStudioStatus('Network error while saving game.');
    } finally {
      setSavingGame(false);
    }
  };

  const handleRecordPurchase = async (e: FormEvent) => {
    e.preventDefault();
    if (!studioToken) return;
    setStudioStatus(null);
    try {
      const res = await fetch('/api/studio/purchases', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studioToken}`,
        },
        body: JSON.stringify({
          customerEmail: purchaseEmail,
          gameId: purchaseGameId,
          payhipTransactionId: purchaseTxnId,
        }),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {purchase?: PurchaseLedgerRecord; error?: string};
      if (!res.ok) {
        setStudioStatus(data.error || 'Could not record purchase.');
        return;
      }
      let cloudSaved = false;
      if (data.purchase && isVerifiedOwnerCloudUser()) {
        cloudSaved = await pushPurchaseToCloudWithQueue(data.purchase);
      }
      setPurchaseEmail('');
      setPurchaseTxnId('');
      await fetchStudioData();
      void fetchAnalytics();
      setStudioStatus(
        `Purchase ledger entry added${
          isVerifiedOwnerCloudUser() && !cloudSaved ? ' (Cloud sync queued for retry).' : '.'
        }`,
      );
    } catch {
      setStudioStatus('Network error recording purchase.');
    }
  };

  const handleUpdatePurchaseStatus = async (
    id: string,
    status: 'verified' | 'pending_verification' | 'refunded',
  ) => {
    if (!studioToken) return;
    try {
      const res = await fetch(`/api/studio/purchases/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studioToken}`,
        },
        body: JSON.stringify({status}),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {purchase?: PurchaseLedgerRecord};
      if (res.ok) {
        if (data.purchase && isVerifiedOwnerCloudUser()) {
          await pushPurchaseToCloudWithQueue(data.purchase);
        }
        await fetchStudioData();
        void fetchAnalytics();
      }
    } catch {
      setStudioStatus('Unable to update purchase record.');
    }
  };

  // Fail-closed guard: never render workspace UI without an active token
  if (!studioToken) {
    return null;
  }

  // Authenticated Studio Workspace
  return (
    <div className="space-y-8">
      {/* Studio Marketplace Header */}
      <div className="obsidian-surface rounded-3xl border border-amber-400/25 p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-amber-300 flex flex-wrap items-center gap-2">
            <Crown className="w-4 h-4 shrink-0" />
            <span>Authenticated Owner Workspace</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-zinc-400 font-mono tabular-nums">
              <Clock className="w-3.5 h-3.5 text-amber-300" />
              <span>Session {remainingText}</span>
            </span>
          </p>
          <h1 className="mt-1.5 font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Adventure Forge Studio
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-zinc-400">
            Manage store listings, upload releases, reply to customer reviews, and monitor live conversions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => startNewGame('uploader')}
            className="gold-pill-button min-h-[44px] inline-flex items-center gap-2 rounded-full px-5 text-xs sm:text-sm font-extrabold text-[#07080A] cursor-pointer"
          >
            <UploadCloud className="w-4 h-4" />
            <span>Upload Game</span>
          </button>

          <button
            type="button"
            onClick={() => onLogout()}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-full border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-4 text-xs font-semibold text-rose-200 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Log Out</span>
          </button>
        </div>
      </div>

      {studioStatus && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200 flex items-center gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{studioStatus}</span>
        </div>
      )}

      {/* Office Cloud Persistent Storage Bar */}
      <section
        aria-label="Office Cloud Persistent Storage"
        className={`obsidian-surface rounded-2xl border px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
          cloudVerifiedOwner ? 'border-emerald-500/30' : 'border-amber-400/35'
        }`}
      >
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              cloudVerifiedOwner
                ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                : 'border-amber-400/40 bg-amber-400/10 text-amber-300'
            }`}
          >
            {cloudVerifiedOwner ? (
              <Cloud className="w-5 h-5" />
            ) : (
              <AlertCircle className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">
              {cloudVerifiedOwner
                ? 'Office Cloud Persistent Storage Active'
                : 'Connect Google Cloud Storage to Save Games Permanently'}
            </p>
            <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
              {cloudVerifiedOwner ? (
                <>
                  Signed in as{' '}
                  <span className="font-mono text-emerald-300">{cloudUser?.email}</span>. Game
                  listings, Payhip settings, purchase ledger, and analytics sync to Firestore across
                  restarts.
                  {lastCloudSyncedAt && (
                    <span className="text-zinc-500 font-mono tabular-nums">
                      {' '}
                      · Synced {new Date(lastCloudSyncedAt).toLocaleTimeString()}
                    </span>
                  )}
                  {cloudPendingCount > 0 && (
                    <span className="text-amber-300 font-mono tabular-nums">
                      {' '}
                      · {cloudPendingCount} pending retry
                    </span>
                  )}
                </>
              ) : cloudUser ? (
                <>
                  Signed in as{' '}
                  <span className="font-mono text-amber-300">{cloudUser.email}</span>. Sign in with{' '}
                  <span className="font-mono text-zinc-200">{STUDIO_OWNER_CLOUD_EMAIL}</span> to
                  persist Studio games and analytics to Cloud Firestore.
                </>
              ) : (
                <>
                  Connect <span className="font-mono text-zinc-200">{STUDIO_OWNER_CLOUD_EMAIL}</span>{' '}
                  so your uploaded games, Payhip links, purchase ledger, and live analytics survive
                  restarts and stay synced everywhere.
                </>
              )}
            </p>
            {cloudError && <p className="mt-1.5 text-xs text-rose-300">{cloudError}</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {cloudVerifiedOwner ? (
            <>
              <button
                type="button"
                disabled={cloudSyncing}
                onClick={() => void syncStudioWithCloud({manual: true})}
                className={`min-h-[42px] px-4 rounded-full border text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                  cloudPendingCount > 0
                    ? 'border-amber-400/50 bg-amber-400/15 hover:bg-amber-400/25 text-amber-200'
                    : 'border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200'
                }`}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                <span>
                  {cloudSyncing
                    ? 'Syncing...'
                    : cloudPendingCount > 0
                      ? `Retry Cloud Sync (${cloudPendingCount})`
                      : 'Sync Cloud Now'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void handleDisconnectCloudStorage()}
                className="min-h-[42px] px-3.5 rounded-full border border-white/15 text-xs font-medium text-zinc-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleConnectCloudStorage()}
              className="gold-pill-button min-h-[44px] px-5 rounded-full text-xs sm:text-sm font-extrabold text-[#07080A] inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Cloud className="w-4 h-4 shrink-0" />
              <span>{cloudUser ? 'Switch Google Account' : 'Connect Google Cloud'}</span>
            </button>
          )}
        </div>
      </section>

      {/* Studio Navigation Bar + Highlighted Analytics & Library Link Controls */}
      <nav
        aria-label="Owner Studio navigation"
        className="flex flex-col xl:flex-row xl:items-center justify-between gap-3"
      >
        <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl border border-amber-400/15 bg-[#0D1017]">
          {(
            [
              {id: 'listings', label: 'Manage Listings'},
              {id: 'uploader', label: 'Uploader'},
              {id: 'reviews', label: 'Reviews'},
              {id: 'payhip', label: 'Payhip & URLs'},
              {id: 'editor', label: form.id ? 'Edit Details' : 'Quick Editor'},
              {id: 'purchases', label: 'Purchases'},
              {id: 'security', label: 'Security'},
            ] as Array<{id: StudioTab; label: string}>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => selectTab(item.id)}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id
                  ? 'gold-pill-button text-[#07080A]'
                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => selectTab('analytics')}
            aria-current={tab === 'analytics' ? 'page' : undefined}
            className={`min-h-[46px] px-5 rounded-2xl border text-sm font-bold tracking-tight transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer shadow-lg ${
              tab === 'analytics'
                ? 'border-emerald-300 bg-emerald-500 text-[#07080A]'
                : 'border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 hover:text-white'
            }`}
          >
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span>Analytics</span>
          </button>

          <button
            type="button"
            onClick={() => selectTab('library_urls')}
            aria-current={tab === 'library_urls' ? 'page' : undefined}
            className={`min-h-[46px] px-5 rounded-2xl border text-sm font-bold tracking-tight transition-all inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer shadow-lg ${
              tab === 'library_urls'
                ? 'border-amber-300 bg-amber-400 text-[#07080A]'
                : 'border-amber-400/45 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 hover:text-white'
            }`}
          >
            <Link2 className="w-4 h-4 shrink-0" />
            <span>Library Link</span>
          </button>
        </div>
      </nav>

      {/* TAB: Premium Game Uploader */}
      {tab === 'uploader' && (
        <StudioUploaderView
          studioToken={studioToken}
          games={games}
          form={form}
          setForm={setForm}
          formPwaBundle={formPwaBundle}
          setFormPwaBundle={setFormPwaBundle}
          savingGame={savingGame}
          onStartNewGame={() => {
            setForm(EMPTY_FORM);
            setFormPwaBundle(null);
            setStudioStatus(null);
          }}
          onSelectExistingGame={(game) => populateFormFromGame(game)}
          onSubmitGame={handleSaveGame}
          onUploadCompleted={async (updatedGame) => {
            if (updatedGame && isVerifiedOwnerCloudUser()) {
              await pushGameToCloudWithQueue(updatedGame);
            }
            await fetchStudioData();
            await onRefreshCatalog();
          }}
          onStatusMessage={setStudioStatus}
          onUnauthorized={() =>
            onLogout('Your Owner Studio session expired. Please sign in again.')
          }
        />
      )}

      {/* TAB: Customer Reviews & Official Developer Replies */}
      {tab === 'reviews' && (
        <StudioReviewsManager games={games} onStatusMessage={setStudioStatus} />
      )}

      {/* TAB: Live Analytics (Zero Placeholders — Real Recorded Server Events Only) */}
      {tab === 'analytics' && (
        <StudioAnalyticsDashboard
          analyticsData={analyticsData}
          loading={analyticsLoading}
          error={analyticsError}
          cloudConnected={cloudVerifiedOwner}
          lastCloudSyncedAt={lastCloudSyncedAt}
          onRefresh={() => void fetchAnalytics()}
          onReset={handleResetAnalytics}
        />
      )}

      {/* TAB: Library Link & Payhip Delivery URLs */}
      {tab === 'library_urls' && (() => {
        const productionOrigin = window.location.origin;
        const mainLibraryUrl = `${productionOrigin}/#/library`;
        const isMainCopied = copiedGameId === '__main_library__';

        const copyText = async (text: string, idKey: string, label: string) => {
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(text);
            } else {
              const ta = document.createElement('textarea');
              ta.value = text;
              ta.style.position = 'fixed';
              ta.style.opacity = '0';
              document.body.appendChild(ta);
              ta.select();
              document.execCommand('copy');
              document.body.removeChild(ta);
            }
            setCopiedGameId(idKey);
            window.setTimeout(() => setCopiedGameId(null), 3000);
            setStudioStatus(`Copied ${label} to clipboard!`);
          } catch {
            setStudioStatus('Clipboard copy failed. Please tap and copy the URL text directly.');
          }
        };

        return (
          <div className="space-y-6">
            <div className="rounded-3xl border-2 border-amber-400/40 bg-[#0E1116] p-6 sm:p-8 space-y-6">
              <div className="flex items-start gap-4">
                <div className="w-14 h-14 rounded-2xl border border-amber-400/40 bg-amber-500/15 flex items-center justify-center shrink-0">
                  <Library className="w-7 h-7 text-amber-300" />
                </div>
                <div>
                  <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                    Library Link &amp; Payhip Delivery URLs
                  </h2>
                  <p className="mt-1.5 text-sm sm:text-base text-zinc-300 leading-relaxed">
                    Use these large, permanent production Library URLs in Payhip&apos;s Beta Content Editor or customer delivery messages. Payhip handles payment processing while Adventure Forge delivers verified game files from your owner-managed storage.
                  </p>
                </div>
              </div>

              {/* Main Library URL — Always Visible & Extra Large */}
              <div className="rounded-2xl border-2 border-amber-400/50 bg-[#07080A] p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                      Main Storefront Library Link
                    </span>
                    <h3 className="font-display text-lg sm:text-xl font-bold text-white mt-0.5">
                      Adventure Forge Library URL
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(mainLibraryUrl, '__main_library__', 'Main Library URL')
                      }
                      className="min-h-[52px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-base font-bold text-[#07080A] transition-colors inline-flex items-center gap-2 cursor-pointer shadow-md"
                    >
                      {isMainCopied ? (
                        <>
                          <Check className="w-5 h-5 shrink-0" />
                          <span>Copied Library Link!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-5 h-5 shrink-0" />
                          <span>Copy Library Link</span>
                        </>
                      )}
                    </button>

                    <a
                      href={mainLibraryUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[52px] px-5 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-sm sm:text-base font-semibold text-white inline-flex items-center gap-2 transition-colors"
                    >
                      <span>Open Library</span>
                      <ExternalLink className="w-4 h-4 shrink-0" />
                    </a>
                  </div>
                </div>

                <div
                  onClick={(e) => {
                    const range = document.createRange();
                    range.selectNodeContents(e.currentTarget);
                    const sel = window.getSelection();
                    sel?.removeAllRanges();
                    sel?.addRange(range);
                  }}
                  title="Click to select full Library URL"
                  className="w-full rounded-2xl border border-amber-400/35 bg-[#0E1116] px-5 py-4 text-lg sm:text-xl md:text-2xl font-mono font-bold text-amber-300 break-all select-all leading-snug cursor-text"
                >
                  {mainLibraryUrl}
                </div>
              </div>

              {/* Per-Game Direct Library Links */}
              <div className="space-y-4 pt-2">
                <h3 className="font-display text-lg sm:text-xl font-semibold text-white">
                  Per-Game Direct Library URLs ({games.length})
                </h3>

                {games.length === 0 ? (
                  <div className="p-8 text-center text-sm sm:text-base text-zinc-400 border border-white/10 rounded-2xl">
                    No games found in catalog yet. Create a game listing first to generate a game-specific Library URL below, or use the main Adventure Forge Library URL above.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {games.map((game) => {
                      const libraryUrl = `${productionOrigin}/#/library?game=${encodeURIComponent(game.id)}`;
                      const isCopied = copiedGameId === game.id;

                      return (
                        <div
                          key={game.id}
                          className="rounded-2xl border border-white/15 bg-[#07080A] p-5 sm:p-6 space-y-4"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex items-center gap-4 min-w-0">
                              <div className="w-16 h-12 rounded-xl overflow-hidden border border-white/10 shrink-0 bg-[#151921]">
                                <ResilientImage
                                  src={game.coverImage}
                                  alt={game.title}
                                  fallbackTitle={game.title}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <div className="min-w-0">
                                <h4 className="font-display text-lg font-bold text-white truncate">
                                  {game.title}
                                </h4>
                                <p className="text-xs sm:text-sm text-zinc-400">
                                  Payhip Product ID:{' '}
                                  <span className="font-mono text-zinc-200">
                                    {game.payhipProductId || 'Not set'}
                                  </span>{' '}
                                  · Price:{' '}
                                  <span className="font-mono text-zinc-200">
                                    {game.pricePlaceholder || 'N/A'}
                                  </span>
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(
                                    libraryUrl,
                                    game.id,
                                    `Library URL for ${game.title}`,
                                  )
                                }
                                className="min-h-[50px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-sm sm:text-base font-bold text-[#07080A] transition-colors inline-flex items-center gap-2 cursor-pointer shadow-md"
                              >
                                {isCopied ? (
                                  <>
                                    <Check className="w-4 h-4 shrink-0" />
                                    <span>Copied Library URL!</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-4 h-4 shrink-0" />
                                    <span>Copy Library URL</span>
                                  </>
                                )}
                              </button>

                              <a
                                href={libraryUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[50px] px-4 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-sm font-semibold text-white inline-flex items-center gap-2 transition-colors"
                              >
                                <span>Open</span>
                                <ExternalLink className="w-4 h-4 shrink-0" />
                              </a>
                            </div>
                          </div>

                          <div className="space-y-2 pt-3 border-t border-white/[0.08]">
                            <p className="text-xs sm:text-sm font-medium text-zinc-300">
                              Direct Game Library URL (Paste into Payhip Beta Content Editor)
                            </p>
                            <div
                              onClick={(e) => {
                                const range = document.createRange();
                                range.selectNodeContents(e.currentTarget);
                                const sel = window.getSelection();
                                sel?.removeAllRanges();
                                sel?.addRange(range);
                              }}
                              title="Click to select full Game Library URL"
                              className="w-full rounded-2xl border border-white/15 bg-[#0E1116] px-4 py-3.5 text-base sm:text-lg md:text-xl font-mono font-semibold text-amber-300 break-all select-all leading-relaxed cursor-text"
                            >
                              {libraryUrl}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Payhip Workflow Instructions */}
              <div className="rounded-2xl border border-white/10 bg-[#07080A] p-5 sm:p-6 space-y-3">
                <h4 className="font-display text-base font-semibold text-white">
                  Payhip Beta Content Editor Delivery Steps
                </h4>
                <ol className="list-decimal list-inside space-y-2 text-xs sm:text-sm text-zinc-300 leading-relaxed">
                  <li>Create or select your digital product in your Payhip Dashboard.</li>
                  <li>
                    Open Adventure Forge Owner Studio &rarr; <strong className="text-amber-300">Library Link</strong>.
                  </li>
                  <li>
                    Click <strong className="text-white">Copy Library URL</strong> for the corresponding game (or copy the Main Storefront Library URL).
                  </li>
                  <li>
                    Open Payhip&apos;s <strong className="text-white">Beta Content Editor</strong> for that digital product.
                  </li>
                  <li>
                    Paste the Adventure Forge Library URL and customer instructions into Payhip&apos;s digital delivery content box.
                  </li>
                  <li>
                    Save. Payhip processes secure checkout and payment webhooks, while Adventure Forge delivers the verified game package from owner-managed storage.
                  </li>
                </ol>
              </div>
            </div>
          </div>
        );
      })()}

      {/* TAB: Payhip Connection & Per-Game URL Configuration */}
      {tab === 'payhip' && studioToken && (
        <StudioPayhipConfigSection
          studioToken={studioToken}
          games={games}
          integrations={integrations}
          onGameSaved={async (savedGame) => {
            if (isVerifiedOwnerCloudUser()) {
              await pushGameToCloudWithQueue(savedGame);
            }
          }}
          onRefreshAll={async () => {
            await fetchStudioData();
            await onRefreshCatalog();
          }}
          onStatusMessage={setStudioStatus}
          onUnauthorized={() =>
            onLogout('Your Owner Studio session expired. Please sign in again.')
          }
        />
      )}

      {/* TAB 1: Manage Listings & Download Package Indexing */}
      {tab === 'listings' && (
        <div className="space-y-6">
          {/* Quick ZIP / PWA Package Uploader (Download-Only) */}
          <section className="obsidian-surface rounded-3xl border border-amber-400/25 p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl border border-amber-400/35 bg-amber-400/10 flex items-center justify-center shrink-0">
                  <FileArchive className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">
                    Quick ZIP / PWA Package Indexer (Download Delivery Only)
                  </h2>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Upload a game <span className="font-mono text-zinc-200">.zip</span> package to inspect its archive &amp; <span className="font-mono text-zinc-200">manifest.json</span> metadata, or open the full <button type="button" onClick={() => selectTab('uploader')} className="text-amber-300 underline cursor-pointer">Game Uploader</button> to add artwork, screenshots, and trailers.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <input
                type="text"
                value={quickPwaTitle}
                onChange={(e) => setQuickPwaTitle(e.target.value)}
                placeholder="Optional Game Title (auto-reads manifest.json or filename)"
                className="md:col-span-5 min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />

              <label className="md:col-span-3 inline-flex items-center gap-2 text-xs font-medium text-zinc-200 cursor-pointer min-h-[44px] px-2">
                <input
                  type="checkbox"
                  checked={quickPwaPublish}
                  onChange={(e) => setQuickPwaPublish(e.target.checked)}
                  className="w-4 h-4 accent-amber-400"
                />
                <span>Publish immediately</span>
              </label>

              <label className="md:col-span-4 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full gold-pill-button px-4 text-sm font-extrabold text-[#07080A] transition-colors cursor-pointer whitespace-nowrap">
                <Upload className="w-4 h-4 shrink-0" />
                <span>{pwaUploading ? 'Indexing ZIP...' : 'Upload Package ZIP (.zip)'}</span>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  disabled={pwaUploading}
                  className="hidden"
                  onChange={(e) =>
                    void handlePwaZipUpload(e, {
                      publishNow: quickPwaPublish,
                      title: quickPwaTitle,
                    })
                  }
                />
              </label>
            </div>
          </section>

          <div className="divide-y divide-white/[0.07] obsidian-surface rounded-3xl border border-white/[0.09] overflow-hidden">
            {games.length === 0 ? (
              <div className="p-10 text-center">
                <p className="font-display text-lg font-semibold text-white">
                  No games added yet
                </p>
                <p className="mt-2 text-sm text-zinc-400">
                  Upload a package in the Game Uploader or create a blank listing manually.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => startNewGame('uploader')}
                    className="gold-pill-button min-h-[44px] inline-flex items-center gap-2 rounded-full px-5 text-sm font-extrabold text-[#07080A] cursor-pointer"
                  >
                    <UploadCloud className="w-4 h-4" />
                    <span>Open Game Uploader</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startNewGame('editor')}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 hover:bg-white/10 px-5 text-sm font-semibold text-white cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Blank Listing</span>
                  </button>
                </div>
              </div>
            ) : (
              games.map((game) => (
                <div
                  key={game.id}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-24 h-16 rounded-xl overflow-hidden border border-white/10 shrink-0 bg-[#151921]">
                      <ResilientImage
                        src={game.coverImage}
                        alt={game.title}
                        fallbackTitle={game.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                        <span
                          className={
                            game.status === 'published'
                              ? 'text-emerald-400 font-medium'
                              : game.status === 'upcoming'
                                ? 'text-amber-300 font-medium'
                                : 'text-zinc-400'
                          }
                        >
                          {game.status === 'published'
                            ? 'Published'
                            : game.status === 'upcoming'
                              ? 'Upcoming'
                              : 'Draft (Unpublished)'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{game.category}</span>
                        {game.pricePlaceholder ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{game.pricePlaceholder}</span>
                          </>
                        ) : null}
                      </div>
                      <h2 className="mt-1 font-display text-lg font-semibold text-white truncate">
                        {game.title}
                      </h2>
                      <p className="text-xs text-zinc-500 truncate">
                        {game.externalStoragePath
                          ? `External Storage: ${game.externalStoragePath}`
                          : game.pwaBundle
                            ? `ZIP Package: ${game.pwaBundle.fileCount} files${
                                game.pwaBundle.manifestFound ? ' · Manifest OK' : ''
                              }`
                            : 'No package attached'}{' '}
                        · Tested Install:{' '}
                        {game.testedInstallPlatforms && game.testedInstallPlatforms.length > 0
                          ? game.testedInstallPlatforms.join(', ')
                          : 'None marked'}{' '}
                        · Payhip ID: {game.payhipProductId || 'Unconfigured'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <label className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border border-white/10 hover:border-emerald-400/40 text-xs font-medium text-zinc-200 cursor-pointer">
                      <FileArchive className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{pwaUploading ? '...' : 'Attach ZIP'}</span>
                      <input
                        type="file"
                        accept=".zip,application/zip"
                        disabled={pwaUploading}
                        className="hidden"
                        onChange={(e) =>
                          void handlePwaZipUpload(e, {
                            gameId: game.id,
                            publishNow: game.status === 'published',
                          })
                        }
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => handleTogglePublish(game)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 rounded-xl border border-white/10 hover:border-emerald-400/40 text-xs font-medium text-zinc-200 cursor-pointer"
                    >
                      {game.status === 'published' ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5 text-zinc-400" />
                          <span>Unpublish</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Publish</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => loadGameIntoEditor(game, 'uploader')}
                      className="min-h-[44px] px-4 rounded-xl border border-amber-400/35 bg-amber-400/10 hover:bg-amber-400/20 text-xs font-semibold text-amber-200 cursor-pointer"
                    >
                      Open in Uploader
                    </button>

                    <button
                      type="button"
                      onClick={() => loadGameIntoEditor(game, 'editor')}
                      className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                    >
                      Edit Details
                    </button>

                    {confirmDeleteGameId === game.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={deletingGameId === game.id}
                          onClick={() => void handleDeleteGame(game)}
                          className="min-h-[44px] px-3.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-xs font-bold text-white cursor-pointer"
                        >
                          {deletingGameId === game.id ? 'Removing...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteGameId(null)}
                          className="min-h-[44px] px-3 rounded-xl border border-white/15 text-xs text-zinc-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteGameId(game.id)}
                        aria-label={`Delete ${game.title}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-white/10 text-zinc-400 hover:text-rose-300 hover:border-rose-400/40 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Add / Edit Game */}
      {tab === 'editor' && (
        <form
          onSubmit={handleSaveGame}
          className="obsidian-surface rounded-3xl border border-amber-400/20 p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
            <h2 className="font-display text-xl font-semibold text-white">
              {form.id ? `Editing: ${form.title}` : 'Create New Game Listing'}
            </h2>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => selectTab('uploader')}
                className="text-xs font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
              >
                Open Full Uploader
              </button>
              {form.id && (
                <button
                  type="button"
                  onClick={() => startNewGame('editor')}
                  className="text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
                >
                  Switch to New Game
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Game Title</label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm({...form, title: e.target.value})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Tagline</label>
              <input
                type="text"
                value={form.tagline}
                onChange={(e) => setForm({...form, tagline: e.target.value})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Category</label>
              <select
                value={form.category}
                onChange={(e) => setForm({...form, category: e.target.value as GameCategory})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              >
                <option value="Simulation">Simulation</option>
                <option value="Survival Adventure">Survival Adventure</option>
                <option value="Upcoming Release">Upcoming Release</option>
                <option value="Exclusive Vault">Exclusive Vault</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Listing Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({...form, status: e.target.value as GameListingStatus})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              >
                <option value="published">Published (Visible in Storefront)</option>
                <option value="upcoming">Upcoming Release</option>
                <option value="draft">Draft (Hidden from Public)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Editorial Award Badge</label>
            <select
              value={form.editorialBadge}
              onChange={(e) => setForm({...form, editorialBadge: e.target.value as any})}
              className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
            >
              <option value="none">Standard Release (No Award Badge)</option>
              <option value="game_of_the_week">★ Game of the Week</option>
              <option value="game_of_the_month">◆ Game of the Month</option>
              <option value="game_of_the_year">👑 Game of the Year</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-6">
            <label className="inline-flex items-center gap-2.5 text-sm text-zinc-200 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={form.featured}
                onChange={(e) => setForm({...form, featured: e.target.checked})}
                className="w-4 h-4 accent-emerald-500"
              />
              <span>Show in Featured Carousel</span>
            </label>

            <label className="inline-flex items-center gap-2.5 text-sm text-zinc-200 cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={form.vaultExclusive}
                onChange={(e) => setForm({...form, vaultExclusive: e.target.checked})}
                className="w-4 h-4 accent-amber-400"
              />
              <span>Include in Exclusive Vault</span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Description</label>
            <textarea
              rows={4}
              value={form.description}
              onChange={(e) => setForm({...form, description: e.target.value})}
              className="w-full rounded-xl border border-white/10 bg-[#07080A] p-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Price Label (Editable)
              </label>
              <input
                type="text"
                value={form.pricePlaceholder}
                onChange={(e) => setForm({...form, pricePlaceholder: e.target.value})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Availability Label
              </label>
              <input
                type="text"
                value={form.availabilityPlaceholder}
                onChange={(e) => setForm({...form, availabilityPlaceholder: e.target.value})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Version Info</label>
              <input
                type="text"
                value={form.versionPlaceholder}
                onChange={(e) => setForm({...form, versionPlaceholder: e.target.value})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Release Window</label>
              <input
                type="text"
                value={form.releasePlaceholder}
                onChange={(e) => setForm({...form, releasePlaceholder: e.target.value})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              />
            </div>
          </div>

          {/* Media & File Uploads */}
          <div className="pt-4 border-t border-white/[0.08] space-y-5">
            <h3 className="font-display text-base font-semibold text-white">
              Artwork, Trailer & Download Package
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Cover Artwork URL or Upload (JPG/PNG/WEBP)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.coverImage}
                    onChange={(e) => setForm({...form, coverImage: e.target.value})}
                    className="flex-1 min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3 text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                  <label className="min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 inline-flex items-center gap-1.5 text-xs text-zinc-200 cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingField === 'coverImage' ? '...' : 'Upload'}</span>
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, 'coverImage')}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Trailer Video URL or Upload (MP4/WEBM)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.trailerUrl}
                    onChange={(e) => setForm({...form, trailerUrl: e.target.value})}
                    placeholder="https://... or upload MP4/WEBM"
                    className="flex-1 min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3 text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                  <label className="min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 inline-flex items-center gap-1.5 text-xs text-zinc-200 cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingField === 'trailerUrl' ? '...' : 'Upload'}</span>
                    <input
                      type="file"
                      accept=".mp4,.webm"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, 'trailerUrl')}
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  External Storage Object Key or Protected URL
                </label>
                <input
                  type="text"
                  value={form.externalStoragePath}
                  onChange={(e) => setForm({...form, externalStoragePath: e.target.value})}
                  placeholder="releases/my-game-v1.zip or https://storage.yourdomain.com/my-game.zip"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs font-mono text-white focus:outline-none focus:border-sky-400"
                />
                <p className="mt-1 text-[11px] text-zinc-500">
                  Tip: Use an HTTPS External Storage URL (R2/S3) or bundled preset artwork so binaries and thumbnails remain permanently accessible across rebuilds.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Owner Storage Provider Label
                </label>
                <input
                  type="text"
                  value={form.storageProviderLabel}
                  onChange={(e) => setForm({...form, storageProviderLabel: e.target.value})}
                  placeholder="e.g. Cloudflare R2, Amazon S3, Owner Storage"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-sky-400"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Downloadable ZIP / Archive Filename &amp; Fallback Upload
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.downloadPackageUrl}
                    onChange={(e) => setForm({...form, downloadPackageUrl: e.target.value})}
                    placeholder="Upload .zip or configure External Storage path above"
                    className="flex-1 min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3 text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                  <label className="min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 inline-flex items-center gap-1.5 text-xs text-zinc-200 cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingField === 'downloadPackageUrl' ? '...' : 'Raw ZIP'}</span>
                    <input
                      type="file"
                      accept=".zip"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, 'downloadPackageUrl')}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Download Package Format Label
                </label>
                <input
                  type="text"
                  value={form.downloadFormatLabel}
                  onChange={(e) => setForm({...form, downloadFormatLabel: e.target.value})}
                  placeholder="e.g. PWA / Standalone ZIP (.zip)"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-sky-400"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Target Download Package Labels
                </span>
                <div className="flex flex-wrap gap-2">
                  {PLATFORM_PACKAGE_OPTIONS.map((platform) => {
                    const checked = form.downloadPlatforms.includes(platform);
                    return (
                      <label
                        key={platform}
                        className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-2 cursor-pointer transition-colors ${
                          checked
                            ? 'border-sky-400/45 bg-sky-500/15 text-sky-200'
                            : 'border-white/10 bg-[#07080A] text-zinc-400 hover:text-white'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...form.downloadPlatforms, platform]
                              : form.downloadPlatforms.filter((p) => p !== platform);
                            setForm({...form, downloadPlatforms: next});
                          }}
                          className="w-3.5 h-3.5 accent-sky-500"
                        />
                        <span>{platform}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Strict Hardware-Tested Install Verification Matrix */}
            <div className="rounded-2xl border border-amber-400/25 bg-[#07080A] p-4 sm:p-5 space-y-3">
              <div>
                <p className="text-sm font-semibold text-white">
                  Tested &amp; Verified Install Platforms (Strict QA Gate)
                </p>
                <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                  Only select platforms where you have tested downloading and installing this specific game on real hardware. Unchecked platforms explicitly warn customers that installation has not been tested yet.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {TESTED_INSTALL_TARGET_OPTIONS.map((target) => {
                  const checked = form.testedInstallPlatforms.includes(target.key);
                  return (
                    <label
                      key={target.key}
                      className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors ${
                        checked
                          ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#0E1116] text-zinc-400 hover:text-white'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...form.testedInstallPlatforms, target.key]
                            : form.testedInstallPlatforms.filter((k) => k !== target.key);
                          setForm({...form, testedInstallPlatforms: next});
                        }}
                        className="w-3.5 h-3.5 accent-emerald-500"
                      />
                      <span>{target.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Download-Only PWA / ZIP Package Metadata Inspector */}
            <div className="rounded-2xl border border-emerald-500/25 bg-[#07080A] p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-white flex items-center gap-2">
                    <FileArchive className="w-4 h-4 text-emerald-400" />
                    <span>ZIP / PWA Download Archive Inspector</span>
                  </p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Upload a game <span className="font-mono text-zinc-200">.zip</span> to inspect manifest metadata and attach it as an authorized download package (never played in-store).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{pwaUploading ? 'Inspecting...' : 'Upload Package ZIP'}</span>
                    <input
                      type="file"
                      accept=".zip,application/zip"
                      disabled={pwaUploading}
                      className="hidden"
                      onChange={(e) =>
                        void handlePwaZipUpload(e, {
                          gameId: form.id || undefined,
                          publishNow: form.status === 'published',
                          title: form.title || undefined,
                          syncEditor: true,
                        })
                      }
                    />
                  </label>
                </div>
              </div>

              {formPwaBundle && (
                <div className="pt-3 border-t border-white/[0.07] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-zinc-500 block">Entry Path in ZIP</span>
                    <span className="font-mono text-zinc-200">
                      {formPwaBundle.entryFile || 'Binary / Archive'}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">Files Extracted</span>
                    <span className="font-mono text-zinc-200 tabular-nums">
                      {formPwaBundle.fileCount}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">Manifest</span>
                    <span className={formPwaBundle.manifestFound ? 'text-emerald-400' : 'text-zinc-400'}>
                      {formPwaBundle.manifestFound
                        ? formPwaBundle.manifestName || 'Detected'
                        : 'Not included'}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-500 block">Bundle Size</span>
                    <span className="font-mono text-zinc-200 tabular-nums">
                      {(formPwaBundle.totalSizeBytes / 1024 / 1024).toFixed(2)} MB
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Payhip Product Identifier
                </label>
                <input
                  type="text"
                  value={form.payhipProductId}
                  onChange={(e) => setForm({...form, payhipProductId: e.target.value})}
                  placeholder="e.g. aBcDe"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs font-mono text-white focus:outline-none focus:border-sky-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Payhip Checkout URL
                </label>
                <input
                  type="url"
                  value={form.payhipCheckoutUrl}
                  onChange={(e) => setForm({...form, payhipCheckoutUrl: e.target.value})}
                  placeholder="https://payhip.com/b/..."
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-sky-400"
                />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex justify-end gap-3">
            <button
              type="button"
              onClick={() => selectTab('listings')}
              className="min-h-[44px] px-5 rounded-full border border-white/10 hover:bg-white/5 text-sm font-medium text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingGame}
              className="gold-pill-button min-h-[44px] inline-flex items-center gap-2 rounded-full disabled:opacity-60 px-6 text-sm font-extrabold text-[#07080A] cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{savingGame ? 'Saving...' : 'Save Game Listing'}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: Customer Purchases Ledger & Paginated Customer Directory */}
      {tab === 'purchases' &&
        (() => {
          const PURCHASE_PAGE_SIZE = 25;
          const normalizedPurchaseQuery = purchaseSearch.trim().toLowerCase();
          const filteredPurchases = normalizedPurchaseQuery
            ? purchases.filter(
                (p) =>
                  p.customerEmail.toLowerCase().includes(normalizedPurchaseQuery) ||
                  p.gameTitle.toLowerCase().includes(normalizedPurchaseQuery) ||
                  p.payhipTransactionId.toLowerCase().includes(normalizedPurchaseQuery) ||
                  p.status.toLowerCase().includes(normalizedPurchaseQuery),
              )
            : purchases;
          const totalPurchasePages = Math.max(
            1,
            Math.ceil(filteredPurchases.length / PURCHASE_PAGE_SIZE),
          );
          const safePurchasePage = Math.min(purchasePageIndex, totalPurchasePages - 1);
          const pagedPurchases = filteredPurchases.slice(
            safePurchasePage * PURCHASE_PAGE_SIZE,
            (safePurchasePage + 1) * PURCHASE_PAGE_SIZE,
          );

          const normalizedCustomerQuery = customerSearch.trim().toLowerCase();
          const filteredCustomers = normalizedCustomerQuery
            ? customerPageRows.filter(
                (c) =>
                  c.email.toLowerCase().includes(normalizedCustomerQuery) ||
                  c.displayName.toLowerCase().includes(normalizedCustomerQuery),
              )
            : customerPageRows;

          return (
            <div className="space-y-6">
              <form
                onSubmit={handleRecordPurchase}
                className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Receipt className="w-5 h-5 text-amber-300" />
                    <h2 className="font-display text-lg font-semibold text-white">
                      Customer Purchase Ledger ({purchases.length})
                    </h2>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl border text-xs font-semibold w-fit ${
                      integrations?.customerAuthConfigured
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-400/30 bg-amber-400/10 text-amber-200'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {integrations?.customerAuthConfigured
                        ? 'Customer Email Verification & Matching Active'
                        : 'Customer Auth Pending'}
                    </span>
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  Verified Payhip webhook orders appear automatically here and unlock downloads only when a customer signs in and verifies ownership of the matching email address.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <input
                    type="email"
                    required
                    value={purchaseEmail}
                    onChange={(e) => setPurchaseEmail(e.target.value)}
                    placeholder="customer@example.com"
                    className="min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
                  />
                  <select
                    value={purchaseGameId}
                    onChange={(e) => setPurchaseGameId(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
                  >
                    {games.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.title}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={purchaseTxnId}
                    onChange={(e) => setPurchaseTxnId(e.target.value)}
                    placeholder="Payhip Transaction ID (optional)"
                    className="min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm font-mono text-white focus:outline-none focus:border-sky-400"
                  />
                </div>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-xs font-bold text-[#07080A] cursor-pointer"
                >
                  Add Ledger Entry
                </button>
              </form>

              <div className="rounded-2xl border border-white/[0.08] bg-[#0E1116] overflow-hidden">
                {purchases.length > 0 && (
                  <div className="p-4 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-sm">
                      <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={purchaseSearch}
                        onChange={(e) => {
                          setPurchaseSearch(e.target.value);
                          setPurchasePageIndex(0);
                        }}
                        placeholder="Filter ledger by email, game, transaction ID..."
                        className="w-full min-h-[40px] rounded-xl border border-white/10 bg-[#07080A] pl-10 pr-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <p className="text-xs font-mono text-zinc-400 tabular-nums">
                      Showing {filteredPurchases.length === 0 ? 0 : safePurchasePage * PURCHASE_PAGE_SIZE + 1}–
                      {Math.min((safePurchasePage + 1) * PURCHASE_PAGE_SIZE, filteredPurchases.length)} of{' '}
                      {filteredPurchases.length}
                    </p>
                  </div>
                )}

                {filteredPurchases.length === 0 ? (
                  <div className="p-8 text-center text-sm text-zinc-400">
                    {purchases.length === 0
                      ? 'No purchase records recorded yet.'
                      : 'No matching purchase records found.'}
                  </div>
                ) : (
                  <>
                    <div className="divide-y divide-white/[0.07]">
                      {pagedPurchases.map((p) => (
                        <div
                          key={p.id}
                          className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate">
                              {p.customerEmail} · <span className="text-emerald-400">{p.gameTitle}</span>
                            </p>
                            <p className="mt-0.5 font-mono text-xs text-zinc-400 tabular-nums">
                              Txn: {p.payhipTransactionId} · Source: {p.source}
                              {p.refundedAt ? ` · Refunded ${new Date(p.refundedAt).toLocaleDateString()}` : ''}
                            </p>
                          </div>
                          <select
                            value={p.status}
                            onChange={(e) =>
                              handleUpdatePurchaseStatus(
                                p.id,
                                e.target.value as 'verified' | 'pending_verification' | 'refunded',
                              )
                            }
                            aria-label={`Purchase status for ${p.customerEmail}`}
                            className="min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3 text-xs text-zinc-200"
                          >
                            <option value="pending_verification">Pending Verification</option>
                            <option value="verified">Verified</option>
                            <option value="refunded">Refunded</option>
                          </select>
                        </div>
                      ))}
                    </div>

                    {totalPurchasePages > 1 && (
                      <div className="p-4 border-t border-white/[0.07] flex items-center justify-between gap-3">
                        <button
                          type="button"
                          disabled={safePurchasePage === 0}
                          onClick={() => setPurchasePageIndex((prev) => Math.max(0, prev - 1))}
                          className="min-h-[38px] px-3.5 rounded-xl border border-white/10 text-xs font-medium text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Previous</span>
                        </button>
                        <span className="text-xs font-mono text-zinc-400 tabular-nums">
                          Page {safePurchasePage + 1} of {totalPurchasePages}
                        </span>
                        <button
                          type="button"
                          disabled={safePurchasePage >= totalPurchasePages - 1}
                          onClick={() =>
                            setPurchasePageIndex((prev) => Math.min(totalPurchasePages - 1, prev + 1))
                          }
                          className="min-h-[38px] px-3.5 rounded-xl border border-white/10 text-xs font-medium text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>Next</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Paginated Verified Customer Accounts Directory (Firestore Cursor Pagination — No Cap) */}
              <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] overflow-hidden">
                <div className="p-5 sm:p-6 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Users className="w-5 h-5 text-sky-400 shrink-0" />
                    <div>
                      <h3 className="font-display text-lg font-semibold text-white">
                        Verified Customer Accounts
                        {cloudCustomerCount !== null ? ` (${cloudCustomerCount})` : ''}
                      </h3>
                      <p className="text-xs text-zinc-400">
                        Loaded in pages of 25 directly from Cloud Firestore with no account cap.
                      </p>
                    </div>
                  </div>

                  {cloudVerifiedOwner && (
                    <button
                      type="button"
                      disabled={customersLoading}
                      onClick={() => void loadCustomerAccountsPage(0, null, [null])}
                      className="min-h-[40px] px-3.5 rounded-xl border border-white/10 hover:border-sky-400/40 text-xs font-medium text-zinc-200 inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 self-start sm:self-auto"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${customersLoading ? 'animate-spin' : ''}`} />
                      <span>{customersLoading ? 'Loading...' : 'Refresh Directory'}</span>
                    </button>
                  )}
                </div>

                {!cloudVerifiedOwner ? (
                  <div className="p-6 text-xs text-zinc-400 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <span>
                      Connect Google Cloud Owner Storage above ({STUDIO_OWNER_CLOUD_EMAIL}) to browse paginated customer accounts in Firestore.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleConnectCloudStorage()}
                      className="min-h-[38px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-xs font-bold text-[#07080A] shrink-0 cursor-pointer"
                    >
                      Connect Google Cloud
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="p-4 border-b border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="relative flex-1 max-w-sm">
                        <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="search"
                          value={customerSearch}
                          onChange={(e) => setCustomerSearch(e.target.value)}
                          placeholder="Filter current page by customer email or name..."
                          className="w-full min-h-[40px] rounded-xl border border-white/10 bg-[#07080A] pl-10 pr-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-400"
                        />
                      </div>
                      <span className="text-xs font-mono text-zinc-400 tabular-nums">
                        Page {customerPageIndex + 1} · {customerPageRows.length} on page
                        {cloudCustomerCount !== null ? ` · ${cloudCustomerCount} total` : ''}
                      </span>
                    </div>

                    {filteredCustomers.length === 0 ? (
                      <div className="p-8 text-center text-sm text-zinc-400">
                        {customersLoading
                          ? 'Loading verified customer accounts...'
                          : customerPageRows.length === 0
                            ? 'No verified customer accounts recorded on this page yet.'
                            : 'No customers on this page match your filter.'}
                      </div>
                    ) : (
                      <div className="divide-y divide-white/[0.07]">
                        {filteredCustomers.map((c) => {
                          const customerEmailLower = c.email.trim().toLowerCase();
                          const customerOrders = purchases.filter(
                            (p) => p.customerEmail.trim().toLowerCase() === customerEmailLower,
                          );
                          const verifiedCount = customerOrders.filter(
                            (p) => p.status === 'verified',
                          ).length;
                          const refundedCount = customerOrders.filter(
                            (p) => p.status === 'refunded',
                          ).length;

                          return (
                            <div
                              key={c.uid}
                              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-white truncate">
                                  {c.displayName || c.email}{' '}
                                  <span className="text-xs font-mono font-normal text-sky-300">
                                    ({c.email})
                                  </span>
                                </p>
                                <p className="mt-0.5 text-xs font-mono text-zinc-400 truncate">
                                  Provider: {c.authProvider} · Last Device:{' '}
                                  {c.lastDevice || 'Web Browser'}
                                  {c.lastSignInAt
                                    ? ` · Last Sign-In: ${new Date(c.lastSignInAt).toLocaleDateString()}`
                                    : ''}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs font-mono">
                                <span className="px-2.5 py-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
                                  {verifiedCount} verified
                                </span>
                                {refundedCount > 0 && (
                                  <span className="px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300">
                                    {refundedCount} refunded
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {(customerPageIndex > 0 || customerHasMore) && (
                      <div className="p-4 border-t border-white/[0.07] flex items-center justify-between gap-3">
                        <button
                          type="button"
                          disabled={customerPageIndex === 0 || customersLoading}
                          onClick={() => {
                            const prevIdx = Math.max(0, customerPageIndex - 1);
                            const prevCursor = customerCursorStack[prevIdx] ?? null;
                            void loadCustomerAccountsPage(
                              prevIdx,
                              prevCursor,
                              customerCursorStack.slice(0, prevIdx + 1),
                            );
                          }}
                          className="min-h-[38px] px-3.5 rounded-xl border border-white/10 text-xs font-medium text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Previous 25</span>
                        </button>
                        <span className="text-xs font-mono text-zinc-400 tabular-nums">
                          Page {customerPageIndex + 1}
                        </span>
                        <button
                          type="button"
                          disabled={!customerHasMore || !customerNextCursor || customersLoading}
                          onClick={() => {
                            if (!customerNextCursor) return;
                            const nextIdx = customerPageIndex + 1;
                            const nextStack = [
                              ...customerCursorStack.slice(0, nextIdx),
                              customerNextCursor,
                            ];
                            void loadCustomerAccountsPage(nextIdx, customerNextCursor, nextStack);
                          }}
                          className="min-h-[38px] px-3.5 rounded-xl border border-white/10 text-xs font-medium text-zinc-200 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>Next 25</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          );
        })()}

      {/* TAB 4: Payhip Webhooks & Face ID Passkey Enrollment */}
      {tab === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Fingerprint className="w-5 h-5 text-sky-400" />
              <h2 className="font-display text-lg font-semibold text-white">
                iPhone Face ID / Passkey Enrollment
              </h2>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Enroll a platform passkey on your iPhone or Mac. Only the public credential identifier is stored; biometric verification remains strictly inside your device’s Secure Enclave.
            </p>
            <input
              type="text"
              value={passkeyLabel}
              onChange={(e) => setPasskeyLabel(e.target.value)}
              placeholder="Device Label (e.g. iPhone 16 Pro)"
              className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
            />
            <button
              type="button"
              onClick={handleEnrollPasskey}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-sky-400/40 bg-sky-500/10 hover:bg-sky-500/20 text-sm font-semibold text-sky-300 cursor-pointer"
            >
              <Fingerprint className="w-4 h-4" />
              <span>Register Device Passkey</span>
            </button>

            <div className="pt-3 border-t border-white/[0.07] space-y-2">
              <p className="text-xs font-medium text-zinc-300">
                Registered Passkeys ({passkeys.length})
              </p>
              {passkeys.length === 0 ? (
                <p className="text-xs text-zinc-500">No passkeys registered yet.</p>
              ) : (
                passkeys.map((pk) => (
                  <div
                    key={pk.credentialId}
                    className="rounded-xl border border-white/[0.07] bg-[#07080A] p-3 text-xs flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-white truncate">{pk.label}</p>
                      <p className="font-mono text-zinc-500 truncate mt-0.5">{pk.credentialId}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeletePasskey(pk.credentialId)}
                      aria-label={`Remove ${pk.label}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-white/10 text-zinc-400 hover:text-rose-300 hover:border-rose-400/40 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {!integrations?.studioEnvOverride && (
              <form
                onSubmit={handleChangePassword}
                className="pt-4 border-t border-white/[0.08] space-y-3"
              >
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-amber-300" />
                  <p className="text-xs font-semibold text-white">Change Owner Password</p>
                </div>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current owner password"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
                />
                <div className="relative">
                  <input
                    type={showNextPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={nextPassword}
                    onChange={(e) => setNextPassword(e.target.value)}
                    placeholder="New password (min 6 chars)"
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] pl-3.5 pr-12 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNextPassword((prev) => !prev)}
                    aria-label={showNextPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
                  >
                    {showNextPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={changingPassword}
                  className="w-full min-h-[44px] rounded-xl border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 disabled:opacity-60 text-xs font-semibold text-amber-200 cursor-pointer"
                >
                  {changingPassword ? 'Updating...' : 'Update Owner Password'}
                </button>
              </form>
            )}
          </section>

          <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <h2 className="font-display text-lg font-semibold text-white">
                Payhip Checkout &amp; Owner External Storage
              </h2>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Payhip is used ONLY for checkout links and <span className="font-mono text-zinc-200">paid</span> / <span className="font-mono text-zinc-200">refunded</span> webhooks (no Payhip API key or signing secret required). Store all game ZIP/PWA archives in your external storage (<span className="font-mono text-zinc-200">OWNER_STORAGE_BASE_URL</span>, <span className="font-mono text-zinc-200">OWNER_STORAGE_SIGNING_SECRET</span>).
            </p>
            <dl className="divide-y divide-white/[0.07] text-xs">
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Unified Payhip Webhook</dt>
                <dd className="font-mono text-sky-300">
                  {integrations?.payhipWebhookPath || '/api/webhooks/payhip'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Webhook Handler &amp; Delivery</dt>
                <dd
                  className={
                    integrations?.webhookTestStatus?.liveDeliveryReceived
                      ? 'text-emerald-400 font-medium'
                      : integrations?.webhookTestStatus?.localSelfCheckPassed
                        ? 'text-sky-300 font-medium'
                        : 'text-amber-300'
                  }
                >
                  {integrations?.webhookTestStatus?.liveDeliveryReceived
                    ? 'Live Payhip Event Received (Payload Validated)'
                    : integrations?.webhookTestStatus?.localSelfCheckPassed
                      ? 'Local Self-Check Passed (Awaiting Live Payhip Event)'
                      : integrations?.webhookTestStatus?.tested
                        ? 'Self-Check Failed'
                        : 'Not Tested Yet'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Webhook Protection Mode</dt>
                <dd className="text-sky-300 text-right">
                  Payload, Replay &amp; Product Match (No API Key Signature)
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>External Storage Base URL</span>
                </dt>
                <dd className={integrations?.externalStorageConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                  {integrations?.externalStorageConfigured
                    ? `Configured (${integrations.externalStorageProvider || 'HTTPS Origin'})`
                    : 'Not Configured'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Storage Signing Secret</dt>
                <dd className={integrations?.externalStorageSigningConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                  {integrations?.externalStorageSigningConfigured ? 'Configured on Server' : 'Not Configured'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">WebAuthn RP ID</dt>
                <dd className={integrations?.studioPasskeyRpConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                  {integrations?.studioPasskeyRpConfigured ? 'Configured on Server' : 'Using Preview Host'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Customer Authentication</dt>
                <dd className={integrations?.customerAuthConfigured ? 'text-emerald-400 font-medium text-right' : 'text-amber-300 text-right'}>
                  {integrations?.customerAuthConfigured
                    ? 'Firebase Auth (Google Live · Enable Email/Password in Console)'
                    : 'Not Configured'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Email Verification &amp; Recovery</dt>
                <dd className={integrations?.customerEmailVerificationRequired ? 'text-emerald-400' : 'text-amber-300'}>
                  {integrations?.customerEmailVerificationRequired
                    ? 'Enforced on Server & Firestore'
                    : 'Pending'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Customer Cloud Records</dt>
                <dd className={integrations?.customerCloudProfilesEnabled ? 'text-emerald-400' : 'text-amber-300'}>
                  {integrations?.customerCloudProfilesEnabled
                    ? `Firestore /customers${cloudCustomerCount !== null ? ` (${cloudCustomerCount} Verified)` : ''}`
                    : 'Not Configured'}
                </dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={() => selectTab('payhip')}
              className="w-full min-h-[44px] rounded-full border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 text-xs font-semibold text-amber-200 transition-colors cursor-pointer"
            >
              Open Payhip &amp; URL Configuration
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
