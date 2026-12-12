import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import type {User} from 'firebase/auth';
import type {
  CustomerAccountRecord,
  LiveAnalyticsSummary,
  PublicGameListing,
  PurchaseLedgerRecord,
  StudioGameRecord,
} from '../../shared/types.ts';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  STUDIO_OWNER_CLOUD_EMAIL,
} from '../firebase.ts';

function clampString(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

export function isVerifiedOwnerCloudUser(): boolean {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  return (user.email || '').toLowerCase() === STUDIO_OWNER_CLOUD_EMAIL;
}

export async function fetchPublicGamesFromCloud(): Promise<PublicGameListing[]> {
  const path = 'public_games';
  try {
    const q = query(
      collection(db, path),
      where('status', 'in', ['published', 'upcoming']),
      limit(500),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        slug: String(data.slug || d.id),
        title: String(data.title || 'Untitled Game'),
        tagline: String(data.tagline || ''),
        category: data.category || 'Simulation',
        status: data.status === 'upcoming' ? 'upcoming' : 'published',
        featured: Boolean(data.featured),
        vaultExclusive: Boolean(data.vaultExclusive),
        editorialBadge: data.editorialBadge || 'none',
        description: String(data.description || ''),
        coverImage: String(data.coverImage || ''),
        heroImage: String(data.heroImage || ''),
        screenshots: Array.isArray(data.screenshots) ? data.screenshots : [],
        trailerUrl: String(data.trailerUrl || ''),
        trailerPoster: String(data.trailerPoster || ''),
        pricePlaceholder: String(data.pricePlaceholder || ''),
        availabilityPlaceholder: String(data.availabilityPlaceholder || ''),
        versionPlaceholder: String(data.versionPlaceholder || ''),
        releasePlaceholder: String(data.releasePlaceholder || ''),
        supportedDevices: Array.isArray(data.supportedDevices) ? data.supportedDevices : [],
        payhipCheckoutUrl: String(data.payhipCheckoutUrl || ''),
        hasPayhipConfig: Boolean(data.hasPayhipConfig),
        hasDownloadPackage: Boolean(data.hasDownloadPackage),
        downloadPackageName: String(data.downloadPackageName || ''),
        downloadPlatforms: Array.isArray(data.downloadPlatforms) ? data.downloadPlatforms : [],
        testedInstallPlatforms: Array.isArray(data.testedInstallPlatforms)
          ? data.testedInstallPlatforms
          : [],
        downloadFormatLabel: String(data.downloadFormatLabel || ''),
        storageProviderLabel: String(data.storageProviderLabel || ''),
        pwaBundle: data.pwaBundle ?? null,
        updatedAt: timestampToIso(data.updatedAt),
      } as PublicGameListing;
    });
  } catch (err) {
    console.warn('Public catalog cloud read fallback:', err);
    return [];
  }
}

function mapStudioGameDoc(d: QueryDocumentSnapshot<DocumentData>): StudioGameRecord {
  const data = d.data();
  return {
    id: String(data.id || d.id),
    slug: String(data.slug || d.id),
    title: String(data.title || 'Untitled Game'),
    tagline: String(data.tagline || ''),
    category: data.category || 'Simulation',
    status:
      data.status === 'published' || data.status === 'upcoming' || data.status === 'draft'
        ? data.status
        : 'draft',
    featured: Boolean(data.featured),
    vaultExclusive: Boolean(data.vaultExclusive),
    editorialBadge: data.editorialBadge || 'none',
    description: String(data.description || ''),
    coverImage: String(data.coverImage || ''),
    heroImage: String(data.heroImage || ''),
    screenshots: Array.isArray(data.screenshots) ? data.screenshots : [],
    trailerUrl: String(data.trailerUrl || ''),
    trailerPoster: String(data.trailerPoster || ''),
    pricePlaceholder: String(data.pricePlaceholder || ''),
    availabilityPlaceholder: String(data.availabilityPlaceholder || ''),
    versionPlaceholder: String(data.versionPlaceholder || ''),
    releasePlaceholder: String(data.releasePlaceholder || ''),
    supportedDevices: Array.isArray(data.supportedDevices) ? data.supportedDevices : [],
    payhipProductId: String(data.payhipProductId || ''),
    payhipCheckoutUrl: String(data.payhipCheckoutUrl || ''),
    hasPayhipConfig: Boolean(data.hasPayhipConfig),
    hasDownloadPackage: Boolean(data.hasDownloadPackage),
    externalStoragePath: String(data.externalStoragePath || ''),
    downloadPackageUrl: String(data.downloadPackageUrl || ''),
    downloadPackageName: String(data.downloadPackageName || ''),
    downloadPlatforms: Array.isArray(data.downloadPlatforms) ? data.downloadPlatforms : [],
    testedInstallPlatforms: Array.isArray(data.testedInstallPlatforms)
      ? data.testedInstallPlatforms
      : [],
    downloadFormatLabel: String(data.downloadFormatLabel || ''),
    storageProviderLabel: String(data.storageProviderLabel || ''),
    pwaBundle: data.pwaBundle ?? null,
    updatedAt: timestampToIso(data.updatedAt),
  } as StudioGameRecord;
}

export async function loadStudioGamesFromCloud(): Promise<StudioGameRecord[]> {
  if (!isVerifiedOwnerCloudUser()) return [];
  const path = 'studio_games';
  const PAGE_SIZE = 200;
  try {
    const all: StudioGameRecord[] = [];
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
    while (true) {
      const q: Query<DocumentData> = cursor
        ? query(collection(db, path), orderBy(documentId()), startAfter(cursor), limit(PAGE_SIZE))
        : query(collection(db, path), orderBy(documentId()), limit(PAGE_SIZE));
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      for (const d of snap.docs) {
        all.push(mapStudioGameDoc(d));
      }
      if (snap.docs.length < PAGE_SIZE) break;
      cursor = snap.docs[snap.docs.length - 1];
    }
    return all;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveGameToCloud(game: StudioGameRecord): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !isVerifiedOwnerCloudUser()) return;

  const safeId = game.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const publicBase = {
    slug: clampString(game.slug || safeId, 128) || safeId,
    title: clampString(game.title, 160) || 'Untitled Game',
    tagline: clampString(game.tagline, 400),
    category: game.category,
    status: game.status,
    featured: Boolean(game.featured),
    vaultExclusive: Boolean(game.vaultExclusive),
    editorialBadge: game.editorialBadge || 'none',
    description: clampString(game.description, 8000),
    coverImage: clampString(game.coverImage, 1024),
    heroImage: clampString(game.heroImage, 1024),
    screenshots: (Array.isArray(game.screenshots) ? game.screenshots : [])
      .map((s) => clampString(s, 1024))
      .filter(Boolean)
      .slice(0, 20),
    trailerUrl: clampString(game.trailerUrl, 1024),
    trailerPoster: clampString(game.trailerPoster, 1024),
    pricePlaceholder: clampString(game.pricePlaceholder, 64),
    availabilityPlaceholder: clampString(game.availabilityPlaceholder, 120),
    versionPlaceholder: clampString(game.versionPlaceholder, 64),
    releasePlaceholder: clampString(game.releasePlaceholder, 120),
    supportedDevices: (Array.isArray(game.supportedDevices) ? game.supportedDevices : []).slice(0, 20),
    payhipCheckoutUrl: clampString(game.payhipCheckoutUrl, 1024),
    hasPayhipConfig: Boolean(game.hasPayhipConfig),
    hasDownloadPackage: Boolean(game.hasDownloadPackage),
    downloadPackageName: clampString(game.downloadPackageName, 256),
    downloadPlatforms: (Array.isArray(game.downloadPlatforms) ? game.downloadPlatforms : [])
      .map((p) => clampString(p, 80))
      .filter(Boolean)
      .slice(0, 15),
    testedInstallPlatforms: (
      Array.isArray(game.testedInstallPlatforms) ? game.testedInstallPlatforms : []
    ).slice(0, 10),
    downloadFormatLabel: clampString(game.downloadFormatLabel, 120),
    storageProviderLabel: clampString(game.storageProviderLabel, 120),
    pwaBundle: game.pwaBundle ?? null,
    updatedAt: serverTimestamp(),
  };

  const studioBase = {
    ...publicBase,
    payhipProductId: clampString(game.payhipProductId, 128),
    externalStoragePath: clampString(game.externalStoragePath, 1024),
    downloadPackageUrl: clampString(game.downloadPackageUrl, 1024),
  };

  const studioRef = doc(db, 'studio_games', safeId);
  try {
    const existingStudio = await getDoc(studioRef);
    if (existingStudio.exists()) {
      await updateDoc(studioRef, studioBase);
    } else {
      await setDoc(studioRef, {
        ...studioBase,
        id: safeId,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `studio_games/${safeId}`);
  }

  const publicRef = doc(db, 'public_games', safeId);
  try {
    const existingPublic = await getDoc(publicRef);
    if (existingPublic.exists()) {
      await updateDoc(publicRef, publicBase);
    } else {
      await setDoc(publicRef, {
        ...publicBase,
        id: safeId,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `public_games/${safeId}`);
  }
}

export async function deleteGameFromCloud(gameId: string): Promise<void> {
  if (!isVerifiedOwnerCloudUser()) return;
  const safeId = gameId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  try {
    await deleteDoc(doc(db, 'studio_games', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `studio_games/${safeId}`);
  }
  try {
    await deleteDoc(doc(db, 'public_games', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `public_games/${safeId}`);
  }
}

function mapPurchaseDoc(d: QueryDocumentSnapshot<DocumentData>): PurchaseLedgerRecord {
  const data = d.data();
  const recordedAt = String(data.recordedAt || timestampToIso(data.createdAt));
  return {
    id: String(data.id || d.id),
    customerEmail: String(data.customerEmail || ''),
    gameId: String(data.gameId || ''),
    gameTitle: String(data.gameTitle || ''),
    payhipProductId: String(data.payhipProductId || ''),
    payhipTransactionId: String(data.payhipTransactionId || ''),
    status:
      data.status === 'verified' ||
      data.status === 'refunded' ||
      data.status === 'pending_verification'
        ? data.status
        : 'pending_verification',
    source: data.source === 'payhip_webhook' ? 'payhip_webhook' : 'studio_manual',
    recordedAt,
    updatedAt: timestampToIso(data.updatedAt || data.createdAt || recordedAt),
    ...(typeof data.refundedAt === 'string' && data.refundedAt
      ? {refundedAt: data.refundedAt}
      : {}),
  };
}

export async function loadPurchasesFromCloud(): Promise<PurchaseLedgerRecord[]> {
  if (!isVerifiedOwnerCloudUser()) return [];
  const path = 'studio_purchases';
  const PAGE_SIZE = 200;
  try {
    const all: PurchaseLedgerRecord[] = [];
    let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
    while (true) {
      const q: Query<DocumentData> = cursor
        ? query(collection(db, path), orderBy(documentId()), startAfter(cursor), limit(PAGE_SIZE))
        : query(collection(db, path), orderBy(documentId()), limit(PAGE_SIZE));
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      for (const d of snap.docs) {
        all.push(mapPurchaseDoc(d));
      }
      if (snap.docs.length < PAGE_SIZE) break;
      cursor = snap.docs[snap.docs.length - 1];
    }
    return all;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function savePurchaseToCloud(purchase: PurchaseLedgerRecord): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !isVerifiedOwnerCloudUser()) return;
  const safeId = purchase.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const ref = doc(db, 'studio_purchases', safeId);
  const mutableFields = {
    customerEmail: clampString(purchase.customerEmail, 254),
    gameId: clampString(purchase.gameId, 128),
    gameTitle: clampString(purchase.gameTitle, 160),
    payhipProductId: clampString(purchase.payhipProductId, 128),
    payhipTransactionId: clampString(purchase.payhipTransactionId, 128),
    status: purchase.status,
    source: purchase.source,
    recordedAt: clampString(purchase.recordedAt, 64),
    refundedAt: purchase.refundedAt ? clampString(purchase.refundedAt, 64) : null,
    updatedAt: serverTimestamp(),
  };
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ...mutableFields,
        id: safeId,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `studio_purchases/${safeId}`);
  }
}

export async function loadAnalyticsSnapshotFromCloud(): Promise<LiveAnalyticsSummary | null> {
  if (!isVerifiedOwnerCloudUser()) return null;
  const path = 'analytics_snapshots/live';
  try {
    const snap = await getDoc(doc(db, 'analytics_snapshots', 'live'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      startedAt: String(data.startedAt || new Date().toISOString()),
      lastUpdatedAt: typeof data.lastUpdatedAt === 'string' ? data.lastUpdatedAt : null,
      totals: {
        pageViews: Number(data.totals?.pageViews) || 0,
        uniqueVisitors: Number(data.totals?.uniqueVisitors) || 0,
        gameViews: Number(data.totals?.gameViews) || 0,
        checkoutClicks: Number(data.totals?.checkoutClicks) || 0,
        trailerPlays: Number(data.totals?.trailerPlays) || 0,
        authorizedDownloads: Number(data.totals?.authorizedDownloads) || 0,
        verifiedPurchases: Number(data.totals?.verifiedPurchases) || 0,
        pendingPurchases: Number(data.totals?.pendingPurchases) || 0,
        refundedPurchases: Number(data.totals?.refundedPurchases) || 0,
        totalGames: Number(data.totals?.totalGames) || 0,
        publishedGames: Number(data.totals?.publishedGames) || 0,
        draftGames: Number(data.totals?.draftGames) || 0,
      },
      byRoute: Array.isArray(data.byRoute) ? data.byRoute : [],
      byDevice: Array.isArray(data.byDevice) ? data.byDevice : [],
      perGame: Array.isArray(data.perGame) ? data.perGame : [],
      daily: Array.isArray(data.daily) ? data.daily : [],
      recentEvents: Array.isArray(data.recentEvents) ? data.recentEvents : [],
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveAnalyticsSnapshotToCloud(
  summary: LiveAnalyticsSummary,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !isVerifiedOwnerCloudUser()) return;
  const ref = doc(db, 'analytics_snapshots', 'live');
  const mutableFields = {
    startedAt: clampString(summary.startedAt, 64),
    lastUpdatedAt: summary.lastUpdatedAt ? clampString(summary.lastUpdatedAt, 64) : null,
    totals: summary.totals,
    byRoute: summary.byRoute.slice(0, 25),
    byDevice: (summary.byDevice || []).slice(0, 25),
    perGame: summary.perGame.slice(0, 150),
    daily: summary.daily.slice(0, 60),
    recentEvents: summary.recentEvents.slice(0, 50),
    updatedAt: serverTimestamp(),
  };
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ...mutableFields,
        id: 'live',
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'analytics_snapshots/live');
  }
}

function resolveAuthProviderLabel(user: User): 'password' | 'google.com' | 'firebase' {
  const providerId = user.providerData?.[0]?.providerId;
  if (providerId === 'google.com') return 'google.com';
  if (providerId === 'password') return 'password';
  return 'firebase';
}

export async function syncCustomerAccountRecord(
  user: User,
  deviceLabel: string,
): Promise<CustomerAccountRecord | null> {
  if (!user.emailVerified || !user.email) {
    return null;
  }
  const safeUid = user.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!safeUid || safeUid !== user.uid) return null;

  const ref = doc(db, 'customers', safeUid);
  const nowIso = new Date().toISOString();
  const provider = resolveAuthProviderLabel(user);
  const mutableFields = {
    email: clampString(user.email.toLowerCase(), 254),
    emailVerified: true,
    displayName: clampString(user.displayName || user.email.split('@')[0] || 'Player', 120),
    authProvider: provider,
    lastSignInAt: clampString(user.metadata?.lastSignInTime || nowIso, 64),
    lastDevice: clampString(deviceLabel || 'Web Browser', 120),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        ...mutableFields,
        uid: safeUid,
        createdAt: serverTimestamp(),
      });
    }
    return {
      uid: safeUid,
      email: mutableFields.email,
      emailVerified: true,
      displayName: mutableFields.displayName,
      authProvider: provider,
      lastSignInAt: mutableFields.lastSignInAt,
      lastDevice: mutableFields.lastDevice,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `customers/${safeUid}`);
  }
}

export async function loadCustomerAccountRecord(
  uid: string,
): Promise<CustomerAccountRecord | null> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return null;
  const path = `customers/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'customers', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid || uid),
      email: String(data.email || ''),
      emailVerified: Boolean(data.emailVerified),
      displayName: String(data.displayName || ''),
      authProvider:
        data.authProvider === 'google.com' || data.authProvider === 'password'
          ? data.authProvider
          : 'firebase',
      lastSignInAt: typeof data.lastSignInAt === 'string' ? data.lastSignInAt : undefined,
      lastDevice: typeof data.lastDevice === 'string' ? data.lastDevice : undefined,
      createdAt: timestampToIso(data.createdAt),
      updatedAt: timestampToIso(data.updatedAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

function mapCustomerDoc(d: QueryDocumentSnapshot<DocumentData>): CustomerAccountRecord {
  const data = d.data();
  return {
    uid: String(data.uid || d.id),
    email: String(data.email || ''),
    emailVerified: Boolean(data.emailVerified),
    displayName: String(data.displayName || ''),
    authProvider:
      data.authProvider === 'google.com' || data.authProvider === 'password'
        ? data.authProvider
        : 'firebase',
    lastSignInAt: typeof data.lastSignInAt === 'string' ? data.lastSignInAt : undefined,
    lastDevice: typeof data.lastDevice === 'string' ? data.lastDevice : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export interface CustomerCloudPage {
  customers: CustomerAccountRecord[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function getCustomerCloudCount(): Promise<number | null> {
  if (!isVerifiedOwnerCloudUser()) return null;
  try {
    const agg = await getCountFromServer(collection(db, 'customers'));
    return agg.data().count;
  } catch {
    return null;
  }
}

export async function loadCustomersPageFromCloud(options?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CustomerCloudPage> {
  if (!isVerifiedOwnerCloudUser()) {
    return {customers: [], nextCursor: null, hasMore: false};
  }
  const path = 'customers';
  const pageSize = Math.max(1, Math.min(200, options?.pageSize ?? 25));
  try {
    const q = options?.cursor
      ? query(
          collection(db, path),
          orderBy(documentId()),
          startAfter(options.cursor),
          limit(pageSize + 1),
        )
      : query(collection(db, path), orderBy(documentId()), limit(pageSize + 1));
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      customers: pageDocs.map(mapCustomerDoc),
      nextCursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadCustomersFromCloud(): Promise<CustomerAccountRecord[]> {
  if (!isVerifiedOwnerCloudUser()) return [];
  const all: CustomerAccountRecord[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  while (true) {
    const page = await loadCustomersPageFromCloud({pageSize: 200, cursor});
    all.push(...page.customers);
    if (!page.hasMore || !page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return all;
}
