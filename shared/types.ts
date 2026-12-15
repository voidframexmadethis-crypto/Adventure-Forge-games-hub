export type GameListingStatus = 'published' | 'upcoming' | 'draft';

export type GameCategory =
  | 'Adventure Games'
  | 'Simulation Games'
  | 'Racing Games'
  | 'Survival Games'
  | 'Casual Games'
  | 'Productivity Apps'
  | 'Creative Apps'
  | 'Other Applications'
  // Legacy category values kept readable so earlier listings never break
  | 'Simulation'
  | 'Survival Adventure'
  | 'Upcoming Release'
  | 'Exclusive Vault';

export const APP_CATEGORIES: GameCategory[] = [
  'Adventure Games',
  'Simulation Games',
  'Racing Games',
  'Survival Games',
  'Casual Games',
  'Productivity Apps',
  'Creative Apps',
  'Other Applications',
];

const LEGACY_CATEGORY_MAP: Record<string, GameCategory> = {
  Simulation: 'Simulation Games',
  'Survival Adventure': 'Adventure Games',
  'Upcoming Release': 'Other Applications',
  'Exclusive Vault': 'Other Applications',
};

export function normalizeGameCategory(raw: unknown): GameCategory {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if ((APP_CATEGORIES as string[]).includes(value)) return value as GameCategory;
  return LEGACY_CATEGORY_MAP[value] ?? 'Other Applications';
}

export function isGameCategory(raw: unknown): raw is GameCategory {
  return typeof raw === 'string' && (APP_CATEGORIES as string[]).includes(raw);
}

export type AppDeliveryType = 'pwa' | 'browser' | 'download';

export const DELIVERY_TYPE_LABELS: Record<AppDeliveryType, string> = {
  pwa: 'Installable PWA',
  browser: 'Browser App',
  download: 'Download Package',
};

export function resolveDeliveryType(game: {
  deliveryType?: AppDeliveryType | null;
  pwaBundle?: PwaBundleInfo | null;
  hasDownloadPackage?: boolean;
}): AppDeliveryType {
  if (game.deliveryType === 'pwa' || game.deliveryType === 'browser' || game.deliveryType === 'download') {
    return game.deliveryType;
  }
  if (game.pwaBundle) return 'pwa';
  if (game.hasDownloadPackage) return 'download';
  return 'browser';
}

export type TargetPlatformKey =
  | 'iPhone'
  | 'iPad'
  | 'Android'
  | 'Windows'
  | 'Mac'
  | 'Linux'
  | 'Xbox';

export interface GameDeviceSupport {
  platform: string;
  controls: string;
}

export interface PwaBundleInfo {
  entryFile: string;
  manifestFound: boolean;
  manifestName: string;
  manifestShortName: string;
  fileCount: number;
  totalSizeBytes: number;
  zipSizeBytes: number;
  publishedAt: string;
}

export interface PublicGameListing {
  id: string;
  slug: string;
  title: string;
  tagline: string;
  category: GameCategory;
  status: GameListingStatus;
  featured: boolean;
  vaultExclusive: boolean;
  editorialBadge?: 'none' | 'game_of_the_week' | 'game_of_the_month' | 'game_of_the_year';
  description: string;
  coverImage: string;
  heroImage: string;
  screenshots: string[];
  trailerUrl: string;
  trailerPoster: string;
  pricePlaceholder: string;
  availabilityPlaceholder: string;
  versionPlaceholder: string;
  releasePlaceholder: string;
  supportedDevices: GameDeviceSupport[];
  payhipCheckoutUrl: string;
  hasPayhipConfig: boolean;
  hasDownloadPackage: boolean;
  downloadPackageName: string;
  downloadPlatforms?: string[];
  testedInstallPlatforms?: TargetPlatformKey[];
  downloadFormatLabel?: string;
  storageProviderLabel?: string;
  pwaBundle?: PwaBundleInfo | null;
  deliveryType?: AppDeliveryType;
  installNotes?: string;
  updatedAt: string;
}

export type ReleaseStatus = 'draft' | 'published';

export interface GameRelease {
  id: string;
  gameId?: string;
  title: string;
  version: string;
  description: string;
  releaseDate: string;
  fileName: string;
  sizeBytes: number;
  downloadUrl: string;
  storageKey: string;
  contentType: string;
  status: ReleaseStatus;
  createdAt: string;
  publishedAt?: string;
  storageProvider?: 'freebuff' | 'github';
  githubReleaseId?: number;
  githubAssetId?: number;
  githubTag?: string;
  githubHtmlUrl?: string;
}

export interface StudioGameRecord extends PublicGameListing {
  /** Private launch link. Never returned by the public catalog. */
  launchUrl?: string;
  payhipProductId: string;
  externalStoragePath: string;
  downloadPackageUrl: string;
  gcsObjectKey?: string;
  storageProvider?: 'freebuff' | 'github';
  githubReleaseId?: number;
  githubAssetId?: number;
  githubTag?: string;
  githubHtmlUrl?: string;
  packageSha256?: string;
  /** Cloud Storage integrity checks for packages uploaded directly to the bucket. */
  packageCrc32c?: string;
  packageMd5Hash?: string;
  pwaBundle?: PwaBundleInfo | null;
}

export interface PurchaseLedgerRecord {
  id: string;
  customerEmail: string;
  gameId: string;
  gameTitle: string;
  payhipProductId: string;
  payhipTransactionId: string;
  status: 'pending_verification' | 'verified' | 'refunded';
  source: 'payhip_webhook' | 'studio_manual';
  recordedAt: string;
  updatedAt?: string;
  refundedAt?: string;
  claimedByCustomerUid?: string;
}

export interface WebhookTestStatus {
  tested: boolean;
  verified: boolean;
  localSelfCheckPassed?: boolean;
  liveDeliveryReceived?: boolean;
  lastTestedAt: string | null;
  lastEventType: 'paid' | 'refunded' | null;
  lastMessage: string;
}

export interface CustomerAccountRecord {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  authProvider: 'passcode' | 'passkey' | 'password' | 'firebase';
  passkeyCount?: number;
  lastSignInAt?: string;
  lastDevice?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type GcsCredentialSource =
  | 'emulator'
  | 'service-account-key'
  | 'runtime-service-account'
  | 'none';

export interface DurableStorageStatus {
  runtimePlatform: string;
  ephemeralLocalPath: string;
  localStoreExists: boolean;
  localUploadsCount: number;
  localUploadsBytes: number;
  firestoreConfigured: boolean;
  firestoreProjectId: string;
  firestoreDatabaseId: string;
  firestoreAdminReachable: boolean;
  firestoreBlocker: string | null;
  storageProviderLabel: string;
  gcsConfigured: boolean;
  gcsBucketName: string;
  gcsBackupBucketName: string;
  gcsProjectId: string | null;
  gcsCredentials: GcsCredentialSource;
  gcsServiceAccountEmail: string | null;
  gcsReachable: boolean;
  gcsBlocker: string | null;
  gcsUploadSessionReady: boolean;
  gcsUploadSessionBlocker: string | null;
  durableReady: boolean;
  storageBlockers: string[];
  summaryMessage: string;
  lastBackupAt?: string | null;
  lastBackupSha256?: string | null;
  lastBackupLocation?: string | null;
}

export interface IntegrationReadiness {
  payhipWebhookEndpointReady: boolean;
  payhipVerificationMode: 'payload_and_replay_validation';
  payhipSignatureSupportedByAccount: boolean;
  payhipWebhookPath: string;
  webhookTestStatus: WebhookTestStatus;
  externalStorageConfigured: boolean;
  externalStorageSigningConfigured: boolean;
  externalStorageProvider: string;
  studioPasskeyRpConfigured: boolean;
  studioPasskeyEnrolled: boolean;
  studioRecoveryConfigured: boolean;
  studioEnvOverride: boolean;
  studioPasswordConfigured: boolean;
  gcsConfigured?: boolean;
  firestoreConfigured?: boolean;
  durableStorageReady?: boolean;
}

export type AnalyticsEventType =
  | 'page_view'
  | 'game_view'
  | 'checkout_click'
  | 'trailer_play'
  | 'download_authorized';

export interface AnalyticsGameMetrics {
  gameId: string;
  gameTitle: string;
  status: GameListingStatus;
  gameViews: number;
  checkoutClicks: number;
  trailerPlays: number;
  authorizedDownloads: number;
  verifiedPurchases: number;
  refundedPurchases: number;
  lastActivityAt: string | null;
}

export interface AnalyticsDailyBucket {
  date: string;
  pageViews: number;
  gameViews: number;
  checkoutClicks: number;
  trailerPlays: number;
  authorizedDownloads: number;
}

export interface AnalyticsRecentEvent {
  id: string;
  type: AnalyticsEventType;
  route?: string;
  gameId?: string;
  gameTitle?: string;
  device?: string;
  timestamp: string;
}

export interface LiveAnalyticsSummary {
  startedAt: string;
  lastUpdatedAt: string | null;
  totals: {
    pageViews: number;
    uniqueVisitors: number;
    gameViews: number;
    checkoutClicks: number;
    trailerPlays: number;
    authorizedDownloads: number;
    verifiedPurchases: number;
    pendingPurchases: number;
    refundedPurchases: number;
    totalGames: number;
    publishedGames: number;
    draftGames: number;
  };
  byRoute: Array<{route: string; views: number}>;
  byDevice: Array<{device: string; events: number}>;
  perGame: AnalyticsGameMetrics[];
  daily: AnalyticsDailyBucket[];
  recentEvents: AnalyticsRecentEvent[];
}
