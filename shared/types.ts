export type GameListingStatus = 'published' | 'upcoming' | 'draft';

export type GameCategory =
  | 'Simulation'
  | 'Survival Adventure'
  | 'Upcoming Release'
  | 'Exclusive Vault';

export type TargetPlatformKey = 'iPhone' | 'iPad' | 'Android' | 'Windows' | 'Mac' | 'Xbox';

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
  updatedAt: string;
}

export interface StudioGameRecord extends PublicGameListing {
  payhipProductId: string;
  externalStoragePath: string;
  downloadPackageUrl: string;
  gcsObjectKey?: string;
  packageSha256?: string;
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

export interface CustomerPurchaseMatch {
  id: string;
  gameId: string;
  gameTitle: string;
  payhipProductId: string;
  payhipTransactionId: string;
  status: 'pending_verification' | 'verified' | 'refunded';
  source: 'payhip_webhook' | 'studio_manual';
  recordedAt: string;
  updatedAt?: string;
  refundedAt?: string;
  downloadAvailable: boolean;
}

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
  gcsConfigured: boolean;
  gcsBucketName: string;
  gcsBackupBucketName: string;
  gcsReachable: boolean;
  gcsBlocker: string | null;
  durableReady: boolean;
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
  customerAuthConfigured: boolean;
  customerAuthProvider?: string;
  customerPasskeySupported?: boolean;
  customerEmailVerificationRequired?: boolean;
  customerCloudProfilesEnabled?: boolean;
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
