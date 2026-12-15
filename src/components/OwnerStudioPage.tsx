import {useCallback, useEffect, useState} from 'react';
import type {ChangeEvent, FormEvent} from 'react';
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
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileArchive,
  Fingerprint,
  HardDrive,
  Home,
  KeyRound,
  Library,
  Link2,
  LogOut,
  Plus,
  Receipt,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UploadCloud,
} from 'lucide-react';
import type {
  DurableStorageStatus,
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
  base64UrlToBuffer,
  bufferToBase64Url,
  isLocalOwnerSession,
  revokeAllOwnerSessions,
  updateOwnerRecoveryCode,
} from '../lib/localAuth.ts';
import {
  deleteLocalGame,
  listLocalFiles,
  listLocalGames,
  listLocalPublications,
  primeLocalMediaUrls,
  saveLocalGame,
  saveLocalGamePatch,
} from '../lib/localStudioStore.ts';
import {
  isGameLive,
  prepareSiteUpdate,
  recordVerifiedPublication,
  toPublicationMap,
  verifyPublishedSite,
  type PublicationMap,
  type PublicationVerificationResult,
} from '../lib/sitePublisher.ts';
import type {StudioLaunchTab} from './Navbar.tsx';
import type {StudioSessionPayload} from '../lib/localAuth.ts';
import {ResilientImage} from './ResilientImage.tsx';
import {StudioAnalyticsDashboard} from './StudioAnalyticsDashboard.tsx';
import {APP_CATEGORIES, type AppDeliveryType} from '../../shared/types.ts';
import {StudioPayhipConfigSection} from './StudioPayhipConfigSection.tsx';
import {StudioReviewsManager} from './StudioReviewsManager.tsx';
import {
  IMAGE_ACCEPT_ATTRIBUTE,
  UPLOAD_ACCEPT_ATTRIBUTE,
  VIDEO_ACCEPT_ATTRIBUTE,
} from '../../shared/uploadTypes.ts';
import {uploadGamePackageDirect, uploadMediaFileDirect} from '../lib/directUpload.ts';
import {
  publishReleaseForGame,
  recordReleaseForUploadedGame,
} from '../lib/releasesStore.ts';
import {StudioReleasesManager} from './StudioReleasesManager.tsx';
import {StudioUploaderView} from './StudioUploaderView.tsx';
import type {UploaderFormState} from './StudioUploaderView.tsx';

interface OwnerStudioPageProps {
  studioToken: string;
  sessionExpiresAt: number;
  ownerName?: string;
  initialTab?: StudioLaunchTab;
  onTabChange?: (tab: StudioLaunchTab) => void;
  onSessionUpdated: (session: StudioSessionPayload) => void;
  onLogout: (reason?: string) => void;
  integrations: IntegrationReadiness | null;
  onRefreshCatalog: () => Promise<void>;
  generatedRecoveryCode?: string | null;
  onDismissRecoveryCode?: () => void;
}

interface PasskeyMeta {
  credentialId: string;
  label: string;
  createdAt: string;
  transports: string[];
}

type StudioTab = StudioLaunchTab;

function ownerAuthHeaders(studioToken: string, includeJson = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  if (studioToken && studioToken !== 'cookie_session') {
    headers.Authorization = `Bearer ${studioToken}`;
  }
  return headers;
}

function gameStoreStatus(
  game: StudioGameRecord,
  publications: PublicationMap,
): {label: string; tone: 'live' | 'local' | 'draft'} {
  if (game.status === 'draft') return {label: 'Local draft — not public', tone: 'draft'};
  if (isGameLive(game, publications)) {
    return {
      label: `${game.status === 'upcoming' ? 'Upcoming' : 'Published'} — live in store`,
      tone: 'live',
    };
  }
  return {
    label: `${game.status === 'upcoming' ? 'Upcoming' : 'Public-ready'} — local only, not live yet`,
    tone: 'local',
  };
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
  category: 'Other Applications',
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
  deliveryType: 'browser',
  launchUrl: '',
  installNotes: '',
  editorialBadge: 'none',
};

const PLATFORM_PACKAGE_OPTIONS = [
  'iPhone & iPad Safari',
  'Android Browser',
  'Windows',
  'macOS',
  'Linux',
  'Xbox One Edge Browser',
  'Xbox One S Edge Browser',
  'Xbox Series S Edge Browser',
  'Xbox Series X Edge Browser',
  'Xbox Scorpio Edge Browser',
  'Wii U Internet Browser',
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
  {key: 'Linux', label: 'Linux'},
  {key: 'Xbox One', label: 'Xbox One'},
  {key: 'Xbox One S', label: 'Xbox One S'},
  {key: 'Xbox Series S', label: 'Xbox Series S'},
  {key: 'Xbox Series X', label: 'Xbox Series X'},
  {key: 'Xbox Scorpio', label: 'Xbox Scorpio'},
  {key: 'Wii U', label: 'Wii U'},
  {key: 'Xbox', label: 'Xbox (legacy)'},
];

export function OwnerStudioPage({
  studioToken,
  ownerName,
  sessionExpiresAt,
  initialTab = 'listings',
  onTabChange,
  onSessionUpdated,
  onLogout,
  integrations,
  onRefreshCatalog,
  generatedRecoveryCode,
  onDismissRecoveryCode,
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

  // Password & recovery passphrase forms
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [showNextPassword, setShowNextPassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [recoveryPassphraseInput, setRecoveryPassphraseInput] = useState('');
  const [savingRecoveryPassphrase, setSavingRecoveryPassphrase] = useState(false);
  const [copiedRecoveryCode, setCopiedRecoveryCode] = useState(false);

  // Live Analytics state (real server events only — zero placeholders)
  const [analyticsData, setAnalyticsData] = useState<LiveAnalyticsSummary | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  // Durable Storage, Migration & Independent Backup state
  const [storageStatus, setStorageStatus] = useState<DurableStorageStatus | null>(null);
  const [storageProbeError, setStorageProbeError] = useState<string | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [migratingStorage, setMigratingStorage] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [storageFeedback, setStorageFeedback] = useState<string | null>(null);
  const [migrationReport, setMigrationReport] = useState<{
    ok: boolean;
    dryRun: boolean;
    plannedFilesCount: number;
    migratedFilesCount: number;
    firestoreSynced: boolean;
    backupSha256: string | null;
    blockers: string[];
  } | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [revokingAllSessions, setRevokingAllSessions] = useState(false);

  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [purchasePageIndex, setPurchasePageIndex] = useState(0);

  const [confirmDeleteGameId, setConfirmDeleteGameId] = useState<string | null>(null);
  const [deletingGameId, setDeletingGameId] = useState<string | null>(null);
  const [localStats, setLocalStats] = useState({count: 0, bytes: 0});
  const [publishingStore, setPublishingStore] = useState(false);
  const [verifyingStore, setVerifyingStore] = useState(false);
  const [publishMessage, setPublishMessage] = useState<string | null>(null);
  const [verifyReport, setVerifyReport] = useState<PublicationVerificationResult | null>(null);
  const [publications, setPublications] = useState<PublicationMap>({});
  const localMode = isLocalOwnerSession(studioToken);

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
      await primeLocalMediaUrls();
      const [data, publicationRecords] = await Promise.all([
        listLocalGames(),
        listLocalPublications().catch(() => []),
      ]);
      setGames(data);
      setPublications(toPublicationMap(publicationRecords));
      setPurchases([]);
      setPasskeys([]);
      if (!purchaseGameId && data.length > 0) {
        setPurchaseGameId(data[0].id);
      }
    } catch (err) {
      setStudioStatus(
        err instanceof Error ? err.message : 'Unable to load Owner Studio data.',
      );
    }
  }, [studioToken, purchaseGameId]);

  const fetchStorageStatus = useCallback(async () => {
    if (!studioToken) return;
    setStorageLoading(true);
    try {
      const files = await listLocalFiles();
      setLocalStats({
        count: files.length,
        bytes: files.reduce((sum, file) => sum + file.size, 0),
      });
      setStorageStatus(null);
      setStorageProbeError(null);
    } catch (err) {
      setStorageProbeError(
        err instanceof Error ? err.message : 'Could not read local browser storage.',
      );
    } finally {
      setStorageLoading(false);
    }
  }, [studioToken]);

  const handlePublishToStore = async () => {
    if (!studioToken) return;
    setPublishingStore(true);
    setPublishMessage(null);
    setVerifyReport(null);
    try {
      const snapshot = await prepareSiteUpdate();
      if (snapshot.includedGames.length === 0 && snapshot.includedReleases.length === 0) {
        setPublishMessage(
          'No public-ready games or published releases exist in this browser. Local drafts are never included in the public store. Save a game as Published or Upcoming, or publish a release first.',
        );
        return;
      }
      const url = URL.createObjectURL(snapshot.blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `adventure-forge-site-update-${stamp}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setPublishMessage(
        `Publish package downloaded: ${snapshot.includedGames.length} public-ready game(s), ${snapshot.includedReleases.length} release(s), and ${snapshot.localFileCount} uploaded file(s). It is NOT live yet. Upload it to the repository as content/site-update.zip, wait for the publish workflow, deploy or rebuild the public site if your host requires it, then press Verify Live Store.`,
      );
    } catch (err) {
      setPublishMessage(
        err instanceof Error ? err.message : 'Could not build the site update zip.',
      );
    } finally {
      setPublishingStore(false);
    }
  };

  const handleVerifyLiveStore = async () => {
    if (!studioToken) return;
    setVerifyingStore(true);
    setPublishMessage(null);
    setVerifyReport(null);
    try {
      const snapshot = await prepareSiteUpdate();
      const result = await verifyPublishedSite(snapshot);
      setVerifyReport(result);
      if (result.ok) {
        await recordVerifiedPublication(snapshot, result.checkedAt);
        await fetchStudioData();
        await onRefreshCatalog();
        setPublishMessage(
          `Verified live on ${result.origin}: ${snapshot.includedGames.length} game(s), ${snapshot.includedReleases.length} release(s), and ${result.fileChecks.length} uploaded file(s) are served by the public website.`,
        );
      } else {
        setPublishMessage(
          `Not live yet on ${result.origin}. Nothing was marked published. ${result.errors[0] || 'The public site does not serve the uploaded files yet.'}`,
        );
      }
    } catch (err) {
      setPublishMessage(
        `Could not verify the public store: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    } finally {
      setVerifyingStore(false);
    }
  };

  const handleRunStorageMigration = async (dryRun: boolean) => {
    if (!studioToken) return;
    setMigratingStorage(true);
    setStorageFeedback(null);
    try {
      const res = await fetch('/api/studio/storage/migrate', {
        method: 'POST',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
        body: JSON.stringify({dryRun}),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const migrationType = (res.headers.get('content-type') || '').toLowerCase();
      if (!migrationType.includes('application/json')) {
        setStorageFeedback(
          `The storage migration API is not reachable: POST /api/studio/storage/migrate returned HTTP ${res.status}${migrationType ? ` (${migrationType})` : ''} instead of JSON.`,
        );
        return;
      }
      const data = (await res.json()) as {
        ok: boolean;
        dryRun: boolean;
        status?: DurableStorageStatus;
        plannedFiles?: unknown[];
        migratedFiles?: unknown[];
        firestoreSynced?: boolean;
        backupSha256?: string | null;
        blockers?: string[];
      };
      if (data.status) {
        setStorageStatus(data.status);
      }
      const plannedCount = Array.isArray(data.plannedFiles) ? data.plannedFiles.length : 0;
      const migratedCount = Array.isArray(data.migratedFiles) ? data.migratedFiles.length : 0;
      const blockers = Array.isArray(data.blockers) ? data.blockers : [];
      setMigrationReport({
        ok: Boolean(data.ok),
        dryRun: Boolean(data.dryRun),
        plannedFilesCount: plannedCount,
        migratedFilesCount: migratedCount,
        firestoreSynced: Boolean(data.firestoreSynced),
        backupSha256: data.backupSha256 || null,
        blockers,
      });
      if (data.dryRun) {
        setStorageFeedback(
          `Dry run complete: ${plannedCount} local upload(s) inspected.${
            blockers.length > 0 ? ` ${blockers.length} cloud blocker(s) detected.` : ''
          }`,
        );
      } else if (data.ok) {
        setStorageFeedback(
          `Verified migration complete: ${migratedCount} upload(s) checksummed to GCS and catalog synced to Firestore.`,
        );
        await fetchStudioData();
      } else {
        setStorageFeedback(
          blockers[0] ||
            'Migration stayed safely in read-only mode because GCS/Firestore access is not yet granted.',
        );
      }
    } catch {
      setStorageFeedback('Unable to check durable storage migration right now.');
    } finally {
      setMigratingStorage(false);
    }
  };

  const handleExportIndependentBackup = async () => {
    if (!studioToken) return;
    setExportingBackup(true);
    setStorageFeedback(null);
    try {
      const res = await fetch('/api/studio/storage/backup', {
        method: 'POST',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
        body: JSON.stringify({}),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {
        exportedAt?: string;
        sha256?: string;
        sizeBytes?: number;
        uploadedToGcs?: boolean;
        gcsUri?: string | null;
        error?: string | null;
        backupDocument?: string;
      };
      if (!res.ok || !data.backupDocument) {
        setStorageFeedback(data.error || 'Could not generate independent backup.');
        return;
      }
      const blob = new Blob([data.backupDocument], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `adventure-forge-backup-${(data.exportedAt || new Date().toISOString()).slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setLastBackupAt(data.exportedAt || new Date().toISOString());
      setStorageFeedback(
        `Independent JSON backup downloaded (SHA-256: ${data.sha256?.slice(0, 16)}...).${
          data.uploadedToGcs && data.gcsUri
            ? ` Also stored in ${data.gcsUri}.`
            : data.error
              ? ` Note: ${data.error}`
              : ''
        }`,
      );
    } catch {
      setStorageFeedback('Network error exporting independent backup.');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleRestoreBackupFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !studioToken) return;
    setRestoringBackup(true);
    setStorageFeedback(null);
    try {
      const backupDocument = await file.text();
      const res = await fetch('/api/studio/storage/restore', {
        method: 'POST',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
        body: JSON.stringify({backupDocument}),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      const data = (await res.json()) as {
        restored?: boolean;
        sha256?: string;
        error?: string;
        summary?: {
          gamesAdded: number;
          gamesUpdated: number;
          gamesSkippedNewer: number;
          purchasesAdded: number;
          purchasesUpdated: number;
          purchasesSkippedNewerOrRefunded: number;
          customersAdded: number;
          customersUpdated: number;
        };
      };
      if (!res.ok || !data.restored || !data.summary) {
        setStorageFeedback(data.error || 'Backup verification or safe recovery failed.');
        return;
      }
      await fetchStudioData();
      await fetchStorageStatus();
      await onRefreshCatalog();
      const s = data.summary;
      setStorageFeedback(
        `Verified & merged backup (SHA-256: ${data.sha256?.slice(0, 12)}...): +${s.gamesAdded} games (${s.gamesSkippedNewer} newer kept), +${s.purchasesAdded} purchases (${s.purchasesSkippedNewerOrRefunded} newer/refunded kept), +${s.customersAdded} customers.`,
      );
    } catch {
      setStorageFeedback('Network error verifying or restoring backup file.');
    } finally {
      setRestoringBackup(false);
    }
  };

  const handleRevokeAllOwnerSessions = async () => {
    if (!studioToken) return;
    if (localMode) {
      setStudioStatus('Session revocation needs a backend. Clear this browser profile to sign out.');
      return;
    }
    setRevokingAllSessions(true);
    try {
      await revokeAllOwnerSessions(studioToken, false);
      onLogout('All Owner Studio sessions have been revoked. Sign in again to continue.');
    } catch (err) {
      setStudioStatus(
        err instanceof Error ? err.message : 'Unable to revoke Owner Studio sessions.',
      );
    } finally {
      setRevokingAllSessions(false);
    }
  };

  const fetchAnalytics = useCallback(async () => {
    if (!studioToken) return;
    setAnalyticsLoading(false);
    setAnalyticsData(null);
    setAnalyticsError('Static mode does not collect live analytics. Visitors are not tracked.');
  }, [studioToken]);

  const handleResetAnalytics = async () => {
    setStudioStatus('Static mode has no analytics counters to reset.');
  };

  useEffect(() => {
    if (studioToken) {
      void fetchStudioData();
      void fetchAnalytics();
      void fetchStorageStatus();
    }
  }, [studioToken, fetchStudioData, fetchAnalytics, fetchStorageStatus]);

  useEffect(() => {
    if (studioToken && tab === 'analytics') {
      void fetchAnalytics();
    }
  }, [studioToken, tab, fetchAnalytics]);

  const handleEnrollPasskey = async () => {
    if (!studioToken) return;
    if (localMode) {
      setStudioStatus('Passkeys need a backend. This Owner Studio runs on this device only.');
      return;
    }
    setStudioStatus(null);
    if (!window.PublicKeyCredential || !navigator.credentials) {
      setStudioStatus('WebAuthn Passkeys are unavailable in this browser.');
      return;
    }
    try {
      const challengeRes = await fetch('/api/studio/webauthn/challenge', {
        method: 'POST',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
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
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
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
        headers: ownerAuthHeaders(studioToken),
        credentials: 'include',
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
    if (localMode) {
      setStudioStatus('Owner passcodes need a backend. This Owner Studio runs on this device only.');
      return;
    }
    setStudioStatus(null);

    if (nextPassword.trim().length < 6) {
      setStudioStatus('New owner passcode must be at least 6 characters.');
      return;
    }

    setChangingPassword(true);
    try {
      const res = await fetch('/api/studio/change-password', {
        method: 'POST',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
        body: JSON.stringify({currentPassword, newPassword: nextPassword.trim()}),
      });
      const data = (await res.json()) as Partial<StudioSessionPayload> & {
        changed?: boolean;
        code?: string;
        error?: string;
      };
      if (res.status === 401 && data.code === 'STUDIO_AUTH_REQUIRED') {
        onLogout('Your Owner Studio session expired. Sign in again.');
        return;
      }
      if (!res.ok || !data.changed || !data.token || typeof data.expiresAt !== 'number') {
        setStudioStatus(data.error || 'Could not update owner passcode.');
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
      setStudioStatus('Owner passcode updated. All previous sessions have been signed out.');
    } catch {
      setStudioStatus('Unable to update owner passcode right now.');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSaveRecoveryPassphrase = async (e: FormEvent) => {
    e.preventDefault();
    if (!studioToken) return;
    if (recoveryPassphraseInput.trim().length < 6) {
      setStudioStatus('Recovery passphrase must be at least 6 characters.');
      return;
    }
    setSavingRecoveryPassphrase(true);
    setStudioStatus(null);
    try {
      const message = await updateOwnerRecoveryCode(recoveryPassphraseInput.trim(), studioToken);
      setRecoveryPassphraseInput('');
      setStudioStatus(message);
      await onRefreshCatalog();
    } catch (err) {
      setStudioStatus(err instanceof Error ? err.message : 'Unable to save recovery passphrase.');
    } finally {
      setSavingRecoveryPassphrase(false);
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
      deliveryType:
        game.deliveryType === 'pwa' ||
        game.deliveryType === 'browser' ||
        game.deliveryType === 'download'
          ? game.deliveryType
          : game.pwaBundle
            ? 'pwa'
            : game.hasDownloadPackage
              ? 'download'
              : 'browser',
      launchUrl: game.launchUrl || '',
      installNotes: game.installNotes || '',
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
      // The ZIP stays in this browser and goes into the site update ZIP.
      const result = await uploadGamePackageDirect({
        file,
        authHeaders: ownerAuthHeaders(studioToken),
        gameId: options?.gameId,
        title: options?.title?.trim() || undefined,
        publishNow: Boolean(options?.publishNow),
        onProgress: ({percent, label}) => {
          setStudioStatus(`${label} ${percent}%`);
        },
      });

      if (!result.ok) {
        if (result.status === 401) {
          onLogout('Your Owner Studio session expired. Please sign in again.');
          return;
        }
        setStudioStatus(result.error);
        return;
      }

      let releaseWarning = '';
      const recorded = await recordReleaseForUploadedGame(result.game, {
        version: form.versionPlaceholder,
        description: form.description,
        releaseDate: form.releasePlaceholder,
        fileName: file.name,
        sizeBytes: file.size,
      });
      if (!recorded.ok && recorded.error) {
        releaseWarning = ` Release could not be saved: ${recorded.error}`;
      } else if (options?.publishNow) {
        const published = await publishReleaseForGame(result.game);
        if (!published.ok && published.error) {
          releaseWarning = ` Release could not be published: ${published.error}`;
        }
      }

      await fetchStudioData();
      await fetchStorageStatus();
      await onRefreshCatalog();

      if (options?.syncEditor) {
        setForm((prev) => ({
          ...prev,
          id: result.game.id,
          title: prev.title || result.game.title,
          coverImage: prev.coverImage || result.game.coverImage,
          status: result.game.status,
          externalStoragePath: result.game.externalStoragePath || prev.externalStoragePath,
          downloadPackageUrl: result.game.downloadPackageUrl || prev.downloadPackageUrl,
          downloadPackageName: result.game.downloadPackageName,
          downloadPlatforms: result.game.downloadPlatforms || prev.downloadPlatforms,
          testedInstallPlatforms:
            result.game.testedInstallPlatforms || prev.testedInstallPlatforms,
          downloadFormatLabel: result.game.downloadFormatLabel || prev.downloadFormatLabel,
          deliveryType: prev.deliveryType === 'browser' ? 'download' : prev.deliveryType,
        }));
        setFormPwaBundle(result.pwaBundle);
      } else {
        setQuickPwaTitle('');
      }

      setStudioStatus(
        `Download package saved for “${result.game.title}” (${result.pwaBundle.fileCount} archived files${
          result.pwaBundle.manifestFound ? ', PWA manifest detected' : ''
        }) ${
          result.game.status === 'published'
            ? '— Public-ready locally, not live yet.'
            : '— Saved as a local draft.'
        } It stays private in this browser until you press Publish to Store, upload the ZIP to the repository, and press Verify Live Store.${
          options?.publishNow
            ? ' A local published release is also ready.'
            : ' A local draft release is ready in the Releases tab.'
        }${releaseWarning}`,
      );
    } catch {
      setStudioStatus('The ZIP upload failed. Check your connection and try again.');
    } finally {
      setPwaUploading(false);
      e.target.value = '';
    }
  };

  const handleTogglePublish = async (game: StudioGameRecord) => {
    if (!studioToken) return;
    const nextStatus: GameListingStatus = game.status === 'published' ? 'draft' : 'published';
    try {
      const updated = await saveLocalGamePatch(game.id, {status: nextStatus});
      let releaseNote = '';
      if (nextStatus === 'published') {
        const releaseResult = await publishReleaseForGame(updated);
        if (!releaseResult.ok && releaseResult.error) {
          releaseNote = ` Release could not be marked published locally: ${releaseResult.error}`;
        }
      }
      await fetchStudioData();
      await onRefreshCatalog();
      setStudioStatus(
        nextStatus === 'published'
          ? `${game.title} is marked public-ready locally and is not live yet. Press Publish to Store, upload the ZIP to the repository, then press Verify Live Store.${releaseNote}`
          : `${game.title} moved to local draft in this browser. It is hidden from the public catalog. Older public releases are preserved until the next publish or repository update.`,
      );
    } catch {
      setStudioStatus('Unable to update game status.');
    }
  };

  const handleDeleteGame = async (game: StudioGameRecord) => {
    if (!studioToken) return;
    setDeletingGameId(game.id);
    setStudioStatus(null);
    try {
      await deleteLocalGame(game.id);
      setConfirmDeleteGameId(null);
      if (form.id === game.id) {
        setForm(EMPTY_FORM);
        setFormPwaBundle(null);
      }
      await fetchStudioData();
      await onRefreshCatalog();
      setStudioStatus(
        `Deleted “${game.title}” from the local listing catalog in this browser. Existing local upload files are not removed. The public site keeps existing games until a verified publish update. Use Publish to Store to publish any changes.`,
      );
    } catch {
      setStudioStatus('Unable to remove game listing right now.');
    } finally {
      setDeletingGameId(null);
    }
  };

  // Uploads cover art and trailer into this browser. The site update ZIP carries them.
  const handleFileUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    field: 'coverImage' | 'heroImage' | 'trailerUrl',
  ) => {
    const file = e.target.files?.[0];
    if (!file || !studioToken) return;
    setUploadingField(field);
    setStudioStatus(null);
    try {
      const result = await uploadMediaFileDirect({
        file,
        authHeaders: ownerAuthHeaders(studioToken),
        onProgress: ({percent, label}) => setStudioStatus(`${label} ${percent}%`),
      });
      if (!result.ok) {
        if (result.status === 401) {
          onLogout('Your Owner Studio session expired. Please sign in again.');
          return;
        }
        setStudioStatus(result.error);
        return;
      }
      setForm((prev) => ({...prev, [field]: result.asset.url}));
      setStudioStatus(`Saved ${result.asset.originalName} in this browser. Press Publish to Store to include it in the public store update.`);
    } catch {
      setStudioStatus('Upload failed. Check your connection and try again.');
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

    const existingGame = form.id ? games.find((item) => item.id === form.id) : null;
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
      externalStoragePath: form.externalStoragePath || existingGame?.externalStoragePath || '',
      storageProviderLabel: form.storageProviderLabel,
      downloadPackageUrl: form.downloadPackageUrl || existingGame?.downloadPackageUrl || '',
      downloadPackageName: form.downloadPackageName || existingGame?.downloadPackageName || '',
      downloadPlatforms: form.downloadPlatforms,
      testedInstallPlatforms: form.testedInstallPlatforms,
      downloadFormatLabel: form.downloadFormatLabel,
      deliveryType: form.deliveryType,
      launchUrl: form.launchUrl,
      installNotes: form.installNotes,
      editorialBadge: form.editorialBadge,
    };

    try {
      const patch: Partial<StudioGameRecord> & {title?: string} = {
        ...payload,
        status: effectiveStatus,
        pwaBundle: formPwaBundle,
      };
      if (form.downloadPackageUrl) {
        patch.downloadPackageUrl = form.downloadPackageUrl;
      }
      const game = await saveLocalGamePatch(form.id || null, patch);
      let releaseNote = '';
      if (effectiveStatus === 'published') {
        const releaseResult = await publishReleaseForGame(game);
        if (!releaseResult.ok && releaseResult.error) {
          releaseNote = ` Release could not be published: ${releaseResult.error}`;
        }
      }
      await fetchStudioData();
      await onRefreshCatalog();
      setForm((prev) => ({...prev, id: game.id, status: game.status}));
      setStudioStatus(
        `${
          game.status === 'published'
            ? `Saved “${game.title}” as public-ready locally (not live yet)`
            : `Saved “${game.title}” as a local draft`
        } in this browser. Press Publish to Store, upload the ZIP to the repository, then press Verify Live Store.${releaseNote}`,
      );
    } catch {
      setStudioStatus('Could not save the game in this browser.');
    } finally {
      setSavingGame(false);
    }
  };

  const handleRecordPurchase = async (e: FormEvent) => {
    e.preventDefault();
    if (!studioToken) return;
    if (localMode) {
      setStudioStatus('Purchase records need a backend. Static mode does not verify purchases.');
      return;
    }
    setStudioStatus(null);
    try {
      const res = await fetch('/api/studio/purchases', {
        method: 'POST',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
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
      setPurchaseEmail('');
      setPurchaseTxnId('');
      await fetchStudioData();
      void fetchAnalytics();
      setStudioStatus('Purchase ledger entry added.');
    } catch {
      setStudioStatus('Network error recording purchase.');
    }
  };

  const handleUpdatePurchaseStatus = async (
    id: string,
    status: 'verified' | 'pending_verification' | 'refunded',
  ) => {
    if (!studioToken) return;
    if (localMode) {
      setStudioStatus('Purchase records need a backend. Static mode does not verify purchases.');
      return;
    }
    try {
      const res = await fetch(`/api/studio/purchases/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: ownerAuthHeaders(studioToken, true),
        credentials: 'include',
        body: JSON.stringify({status}),
      });
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      if (res.ok) {
        await fetchStudioData();
        void fetchAnalytics();
      }
    } catch {
      setStudioStatus('Unable to update purchase record.');
    }
  };

  const publicReadyGameCount = games.filter((game) => game.status !== 'draft').length;
  const localDraftCount = games.length - publicReadyGameCount;
  const liveGameCount = games.filter((game) => isGameLive(game, publications)).length;
  const localOnlyGameCount = publicReadyGameCount - liveGameCount;
  const verifiedTimestamps = Object.values(publications)
    .map((record) => record.verifiedAt)
    .filter(Boolean)
    .sort();
  const lastVerifiedAt =
    verifiedTimestamps.length > 0 ? verifiedTimestamps[verifiedTimestamps.length - 1] : null;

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
            <span>{ownerName ? `Owner Studio · ${ownerName}` : 'Authenticated Owner Workspace'}</span>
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

      {generatedRecoveryCode && (
        <div
          role="region"
          aria-label="Generated Owner Recovery Key"
          className="rounded-2xl border border-amber-400/45 bg-amber-500/10 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-bold text-amber-200 uppercase tracking-wider">
              Save Your One-Time Owner Recovery Key
            </p>
            <p className="text-xs text-zinc-200 leading-relaxed">
              Use this key on the Owner Sign-In screen if you ever forget your passcode (no API or server variables required):{' '}
              <span className="font-mono font-bold text-amber-300 select-all">
                {generatedRecoveryCode}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(generatedRecoveryCode);
                setCopiedRecoveryCode(true);
                window.setTimeout(() => setCopiedRecoveryCode(false), 2000);
              }}
              className="min-h-[38px] px-3.5 rounded-xl border border-amber-400/40 bg-amber-400/15 hover:bg-amber-400/25 text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedRecoveryCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedRecoveryCode ? 'Copied' : 'Copy Key'}</span>
            </button>
            {onDismissRecoveryCode && (
              <button
                type="button"
                onClick={onDismissRecoveryCode}
                className="min-h-[38px] px-3 rounded-xl border border-white/15 text-xs font-medium text-zinc-300 hover:text-white cursor-pointer"
              >
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {studioStatus && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200 flex items-center gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{studioStatus}</span>
        </div>
      )}

      {/* Publish to Store */}
      <section
        aria-label="Publish to Store"
        className="obsidian-surface rounded-2xl border border-emerald-500/35 px-5 py-5 space-y-4"
      >
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl border border-emerald-400/40 bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
              <UploadCloud className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">Publish to Store</p>
              <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                Owner Studio keeps its local IndexedDB storage. Local drafts stay private in
                this browser. Publish to Store builds the site update ZIP with public-ready
                games, release records, catalog entries, and every uploaded file in Base64 and
                Base85. Existing public games and older releases are merged and kept. Nothing
                is marked live until Verify Live Store succeeds.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={storageLoading}
              onClick={() => {
                void fetchStudioData();
                void fetchStorageStatus();
              }}
              className="min-h-[40px] px-3.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${storageLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              disabled={publishingStore || verifyingStore}
              onClick={() => void handlePublishToStore()}
              className="gold-pill-button min-h-[40px] px-4 rounded-full text-xs font-extrabold text-[#07080A] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{publishingStore ? 'Building ZIP...' : 'Publish to Store'}</span>
            </button>
            <button
              type="button"
              disabled={publishingStore || verifyingStore}
              onClick={() => void handleVerifyLiveStore()}
              className="min-h-[40px] px-4 rounded-full border border-emerald-400/45 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-semibold text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{verifyingStore ? 'Verifying public site...' : 'Verify Live Store'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="rounded-xl border border-white/10 bg-[#07080A] px-3.5 py-3">
            <p className="text-[11px] text-zinc-500">Local drafts (not public)</p>
            <p className="mt-1 font-mono text-lg font-bold text-zinc-300 tabular-nums">{localDraftCount}</p>
          </div>
          <div className="rounded-xl border border-amber-400/25 bg-[#07080A] px-3.5 py-3">
            <p className="text-[11px] text-amber-300/80">Public-ready locally (not live yet)</p>
            <p className="mt-1 font-mono text-lg font-bold text-amber-200 tabular-nums">{localOnlyGameCount}</p>
          </div>
          <div className="rounded-xl border border-emerald-400/25 bg-[#07080A] px-3.5 py-3">
            <p className="text-[11px] text-emerald-300/80">Live in store (verified)</p>
            <p className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">{liveGameCount}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#07080A] px-3.5 py-3">
            <p className="text-[11px] text-zinc-500">Local files in browser</p>
            <p className="mt-1 font-mono text-lg font-bold text-zinc-300 tabular-nums">
              {localStats.count}
              <span className="ml-1.5 text-[11px] font-normal text-zinc-500">
                ({(localStats.bytes / 1024 / 1024).toFixed(2)} MB)
              </span>
            </p>
          </div>
        </div>

        {publishMessage && (
          <p
            role="status"
            className={`rounded-xl border px-3.5 py-3 text-xs leading-relaxed ${
              verifyReport
                ? verifyReport.ok
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-amber-400/35 bg-amber-400/[0.07] text-amber-100'
                : 'border-white/10 bg-[#07080A] text-zinc-200'
            }`}
          >
            {publishMessage}
          </p>
        )}

        {verifyReport && (
          <div
            role={verifyReport.ok ? 'status' : 'alert'}
            className={`rounded-xl border px-3.5 py-3 text-xs space-y-1.5 ${
              verifyReport.ok
                ? 'border-emerald-500/35 bg-emerald-500/[0.07] text-emerald-200'
                : 'border-amber-400/35 bg-amber-400/[0.07] text-amber-100'
            }`}
          >
            <p className="font-semibold">
              {verifyReport.ok ? 'Public site verification passed' : 'Public site verification did not pass'} —{' '}
              {new Date(verifyReport.checkedAt).toLocaleString()}
            </p>
            <p>
              Checked {verifyReport.checkedGames} game(s), {verifyReport.checkedReleases} release(s), and{' '}
              {verifyReport.fileChecks.length} uploaded file(s) on {verifyReport.origin}. Public site currently lists{' '}
              {verifyReport.liveGameCount} game(s) and {verifyReport.liveReleaseCount} release(s).
            </p>
            {!verifyReport.ok && (
              <ul className="list-disc list-inside space-y-1">
                {verifyReport.errors.slice(0, 8).map((error, idx) => (
                  <li key={idx}>{error}</li>
                ))}
                {verifyReport.errors.length > 8 && (
                  <li>...and {verifyReport.errors.length - 8} more verification problem(s).</li>
                )}
              </ul>
            )}
          </div>
        )}

        <div className="pt-3 border-t border-white/[0.07] text-xs text-zinc-400 leading-relaxed space-y-2">
          <p>
            <span className="font-semibold text-zinc-200">Publish to Store downloads the ZIP; it cannot update GitHub by itself.</span>{' '}
            Without a GitHub token, account, or storage provider, this browser page cannot write
            to the repository. The connected workflow in
            <span className="font-mono text-zinc-200"> .github/workflows/publish-content.yml</span>{' '}
            runs only after you upload
            <span className="font-mono text-amber-300"> content/site-update.zip</span>{' '}
            to the repository (GitHub → Add file → Upload files). It merges your new
            catalog and releases with the existing repository copies, keeps existing games and
            older releases, decodes Base64 and Base85 files into
            <span className="font-mono text-zinc-200"> public/uploads/</span>, and commits the
            result. Nothing is deleted.
          </p>
          <p>
            The workflow updates repository files only. It cannot deploy the live site without
            the site host&apos;s own connection or credentials. If your host does not rebuild the
            public site from the repository automatically, deploy or rebuild it from the site
            host, then press <span className="font-semibold text-emerald-300">Verify Live Store</span>.
            Verification checks public
            <span className="font-mono text-zinc-200"> catalog.json</span>,
            <span className="font-mono text-zinc-200"> releases.json</span>, and every referenced
            uploaded file (exact size and not an HTML fallback) before marking a game live.
          </p>
          <p>
            GitHub&apos;s web upload accepts files up to 25 MB. For a larger package, use the
            external storage link field.{' '}
            {lastVerifiedAt
              ? `Last successful verification: ${new Date(lastVerifiedAt).toLocaleString()}.`
              : 'No live publication has been verified from this browser yet.'}
          </p>
        </div>
      </section>

      {/* Legacy backend storage panel (hidden in local mode) */}
      {!localMode && (
      <section
        aria-label="Durable Storage and Independent Backups"
        className={`obsidian-surface rounded-2xl border px-5 py-4 space-y-4 ${
          storageStatus?.durableReady ? 'border-emerald-500/35' : 'border-amber-400/35'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                storageStatus?.durableReady
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-400/40 bg-amber-400/10 text-amber-300'
              }`}
            >
              {storageStatus?.durableReady ? (
                <Cloud className="w-5 h-5" />
              ) : (
                <AlertCircle className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">
                {storageStatus?.durableReady
                  ? 'Durable Storage Active (Firestore + Google Cloud Storage)'
                  : storageProbeError
                    ? 'Storage Status Unavailable — Backend API Not Connected'
                    : storageStatus
                      ? 'Cloud Storage Not Ready — Durable Storage Pending'
                      : 'Checking Firestore and Google Cloud Storage readiness...'}
              </p>
              <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                {storageProbeError
                  ? storageProbeError
                  : storageStatus?.summaryMessage ||
                    'Checking Firestore and Google Cloud Storage readiness...'}
                {storageStatus
                  ? ` Local files: ${storageStatus.localUploadsCount} (${(
                      storageStatus.localUploadsBytes /
                      1024 /
                      1024
                    ).toFixed(2)} MB).`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={storageLoading}
              onClick={() => void fetchStorageStatus()}
              className="min-h-[40px] px-3.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${storageLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              disabled={migratingStorage}
              onClick={() => void handleRunStorageMigration(true)}
              className="min-h-[40px] px-3.5 rounded-full border border-sky-400/40 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-semibold text-sky-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>{migratingStorage ? 'Checking...' : 'Check Migration (Dry Run)'}</span>
            </button>

            <button
              type="button"
              disabled={migratingStorage || !storageStatus?.durableReady}
              onClick={() => void handleRunStorageMigration(false)}
              title={
                storageStatus?.durableReady
                  ? 'Copy local uploads to GCS and sync metadata to Firestore without deleting originals'
                  : 'Requires Firestore IAM & GCS_BUCKET_NAME before live migration can run'
              }
              className="min-h-[40px] px-3.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-45 text-xs font-semibold text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Run Safe Migration</span>
            </button>

            <button
              type="button"
              disabled={exportingBackup}
              onClick={() => void handleExportIndependentBackup()}
              className="gold-pill-button min-h-[40px] px-4 rounded-full text-xs font-extrabold text-[#07080A] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingBackup ? 'Exporting...' : 'Download JSON Backup'}</span>
            </button>

            <label className="min-h-[40px] px-3.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.09] text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{restoringBackup ? 'Restoring...' : 'Verify & Restore Backup'}</span>
              <input
                type="file"
                accept=".json,application/json"
                disabled={restoringBackup}
                onChange={(e) => void handleRestoreBackupFile(e)}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {(storageProbeError ||
          storageStatus ||
          storageFeedback ||
          migrationReport) && (
          <div className="pt-3 border-t border-white/[0.07] grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {storageProbeError && (
              <div className="md:col-span-2 rounded-xl border border-rose-500/30 bg-rose-500/[0.06] p-3 space-y-1 text-rose-200">
                <p className="font-semibold">Backend API status</p>
                <p>{storageProbeError}</p>
              </div>
            )}
            <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-3 space-y-1">
              <p className="font-semibold text-zinc-200">Cloud provider</p>
              <p className="text-zinc-300">
                {storageStatus?.storageProviderLabel || 'Google Cloud Storage'}
              </p>
              <p className="text-zinc-500">
                Runtime: {storageStatus?.runtimePlatform || 'unknown'}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-3 space-y-1">
              <p className="font-semibold text-zinc-200">
                Bucket ({storageStatus?.gcsBucketName || 'GCS_BUCKET_NAME unset'})
              </p>
              <p className={storageStatus?.gcsReachable ? 'text-emerald-300' : 'text-amber-300'}>
                {storageStatus?.gcsReachable
                  ? 'Bucket exists and is reachable from the backend'
                  : storageStatus?.gcsBlocker || 'Not checked'}
              </p>
              <p className="text-zinc-500">
                Project: {storageStatus?.gcsProjectId || 'unknown'}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-3 space-y-1">
              <p className="font-semibold text-zinc-200">Authentication</p>
              <p
                className={
                  storageStatus &&
                  (storageStatus.gcsCredentials === 'service-account-key' ||
                    storageStatus.gcsCredentials === 'runtime-service-account' ||
                    storageStatus.gcsCredentials === 'emulator')
                    ? 'text-emerald-300'
                    : 'text-amber-300'
                }
              >
                {!storageStatus
                  ? 'Unknown: storage status not loaded'
                  : storageStatus.gcsCredentials === 'none'
                    ? 'No Google Cloud credentials on the backend'
                    : storageStatus.gcsCredentials === 'emulator'
                      ? 'Local Cloud Storage emulator (STORAGE_EMULATOR_HOST)'
                      : storageStatus.gcsCredentials === 'service-account-key'
                        ? 'Service-account key file (GOOGLE_APPLICATION_CREDENTIALS)'
                        : 'Cloud Run runtime service account (ambient credentials)'}
              </p>
              {storageStatus?.gcsServiceAccountEmail && (
                <p className="text-zinc-500 break-all">{storageStatus.gcsServiceAccountEmail}</p>
              )}
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-3 space-y-1">
              <p className="font-semibold text-zinc-200">Upload sessions (resumable)</p>
              <p className={storageStatus?.gcsUploadSessionReady ? 'text-emerald-300' : 'text-amber-300'}>
                {storageStatus?.gcsUploadSessionReady
                  ? 'Ready: the backend created and cancelled a test session'
                  : storageStatus?.gcsUploadSessionBlocker || 'Not checked'}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-3 space-y-1">
              <p className="font-semibold text-zinc-200">
                Firestore ({storageStatus?.firestoreProjectId || 'unconfigured'})
              </p>
              <p className={storageStatus?.firestoreAdminReachable ? 'text-emerald-300' : 'text-amber-300'}>
                {storageStatus?.firestoreAdminReachable
                  ? 'Reachable via Admin SDK'
                  : storageStatus?.firestoreBlocker || 'Not checked'}
              </p>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-[#07080A] p-3 space-y-1">
              <p className="font-semibold text-zinc-200">Durable storage</p>
              <p className={storageStatus?.durableReady ? 'text-emerald-300' : 'text-amber-300'}>
                {storageStatus?.durableReady
                  ? 'Ready: metadata in Firestore and files in Cloud Storage'
                  : 'Not ready: .data/ files are temporary and are lost when the container is replaced'}
              </p>
            </div>
            {storageStatus?.lastBackupSha256 && (
              <div className="md:col-span-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.05] px-3.5 py-2 text-emerald-200 font-mono text-[11px] break-all">
                Latest verified backup: {storageStatus.lastBackupLocation} (SHA-256: {storageStatus.lastBackupSha256.slice(0, 16)}...)
              </div>
            )}
            {storageFeedback && (
              <div className="md:col-span-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-2 text-amber-200">
                {storageFeedback}
              </div>
            )}
            {migrationReport && migrationReport.blockers.length > 0 && (
              <div className="md:col-span-2 rounded-xl border border-rose-500/25 bg-rose-500/[0.06] px-3.5 py-2 text-rose-200">
                Migration blockers: {migrationReport.blockers.join(' · ')}
              </div>
            )}
          </div>
        )}
      </section>

      )}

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
              {id: 'releases', label: 'Releases'},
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
          onUploadCompleted={async () => {
            await fetchStudioData();
            await fetchStorageStatus();
            await onRefreshCatalog();
          }}
          onStatusMessage={setStudioStatus}
          onUnauthorized={() =>
            onLogout('Your Owner Studio session expired. Please sign in again.')
          }
        />
      )}

      {/* TAB: Releases Publisher */}
      {tab === 'releases' && (
        <StudioReleasesManager
          games={games}
          publications={publications}
          onStatusMessage={setStudioStatus}
          onRefreshCatalog={onRefreshCatalog}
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
          cloudConnected={Boolean(storageStatus?.firestoreAdminReachable)}
          lastCloudSyncedAt={lastBackupAt}
          onRefresh={() => void fetchAnalytics()}
          onReset={handleResetAnalytics}
        />
      )}

      {/* TAB: Library Link & Payhip Delivery URLs */}
      {tab === 'library_urls' && (() => {
        const productionOrigin = window.location.origin;
        const mainLibraryUrl = `${productionOrigin}/#/access`;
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
                    Purchase Access Links &amp; Payhip Delivery URLs
                  </h2>
                  <p className="mt-1.5 text-sm sm:text-base text-zinc-300 leading-relaxed">
                    Use these permanent production links in Payhip&apos;s Beta Content Editor or delivery messages. Customers open the link, enter their checkout email and Payhip transaction ID, and get their launch link or download. Payhip handles payment processing.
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
                      const libraryUrl = `${productionOrigin}/#/access`;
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
                <span>{pwaUploading ? 'Uploading...' : 'Upload Game File'}</span>
                <input
                  type="file"
                  accept={UPLOAD_ACCEPT_ATTRIBUTE}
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
                            gameStoreStatus(game, publications).tone === 'live'
                              ? 'rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2 py-0.5 text-emerald-300 font-semibold'
                              : gameStoreStatus(game, publications).tone === 'local'
                                ? 'rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-amber-200 font-semibold'
                                : 'rounded-full border border-white/15 bg-white/[0.04] px-2 py-0.5 text-zinc-400 font-semibold'
                          }
                        >
                          {gameStoreStatus(game, publications).label}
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
                      <span>{pwaUploading ? '...' : 'Attach File'}</span>
                      <input
                        type="file"
                        accept={UPLOAD_ACCEPT_ATTRIBUTE}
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
                          <span>Move to Local Draft</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Mark Public-Ready</span>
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
                {!APP_CATEGORIES.includes(form.category) && (
                  <option value={form.category}>{form.category} (legacy)</option>
                )}
                {APP_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Listing Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({...form, status: e.target.value as GameListingStatus})}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-sky-400"
              >
                <option value="published">Public-ready locally (not live until verified)</option>
                <option value="upcoming">Upcoming Release (public-ready locally)</option>
                <option value="draft">Local Draft (never in public catalog)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Delivery Type
              </label>
              <select
                value={form.deliveryType}
                onChange={(e) =>
                  setForm({...form, deliveryType: e.target.value as AppDeliveryType})
                }
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
              >
                <option value="pwa">Installable PWA</option>
                <option value="browser">Browser app</option>
                <option value="download">Downloadable package</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                App Launch URL
              </label>
              <input
                type="url"
                value={form.launchUrl}
                onChange={(e) => setForm({...form, launchUrl: e.target.value})}
                placeholder="https://yourapp.example.com"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Install / Delivery Notes
              </label>
              <textarea
                rows={2}
                value={form.installNotes}
                onChange={(e) => setForm({...form, installNotes: e.target.value})}
                placeholder="Steps shown to the customer after purchase."
                className="w-full rounded-xl border border-white/10 bg-[#07080A] p-3 text-xs text-white focus:outline-none focus:border-amber-400"
              />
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
                      accept={IMAGE_ACCEPT_ATTRIBUTE}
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
                      accept={VIDEO_ACCEPT_ATTRIBUTE}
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
                  Tip: Use an HTTPS External Storage URL or bundled preset artwork so binaries and thumbnails remain permanently accessible across rebuilds.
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
                  placeholder="e.g. External HTTPS URL, site update ZIP"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-sky-400"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Downloadable Game File / Archive Filename &amp; Upload
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.downloadPackageUrl}
                    onChange={(e) => setForm({...form, downloadPackageUrl: e.target.value})}
                    placeholder="Upload a ZIP, HTML or other game file, or set the External Storage path above"
                    className="flex-1 min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3 text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                  <label className="min-h-[44px] px-3 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 inline-flex items-center gap-1.5 text-xs text-zinc-200 cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{pwaUploading ? '...' : 'Upload Game File'}</span>
                    <input
                      type="file"
                      accept={UPLOAD_ACCEPT_ATTRIBUTE}
                      className="hidden"
                      disabled={pwaUploading}
                      onChange={(e) =>
                        void handlePwaZipUpload(e, {
                          gameId: form.id || undefined,
                          publishNow: form.status === 'published',
                          title: form.title,
                          syncEditor: true,
                        })
                      }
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
                    <span>{pwaUploading ? 'Uploading...' : 'Upload Game File'}</span>
                    <input
                      type="file"
                      accept={UPLOAD_ACCEPT_ATTRIBUTE}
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
                </div>
                <p className="text-xs text-zinc-400">
                  Verified Payhip webhook orders appear automatically here. Buyers unlock delivery with their receipt email and Payhip transaction ID, with no account.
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

            </div>
          );
        })()}

      {/* TAB 4: Security, Passkeys & Durable Storage Status */}
      {tab === 'security' && (localMode ? (
        <section className="rounded-2xl border border-amber-400/25 bg-[#0E1116] p-6 space-y-3">
          <h2 className="font-display text-xl font-bold text-white">Local Owner Studio</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            This studio runs in your browser with no backend and no Google sign-in. Anyone with
            access to this browser profile can open Owner Studio by entering a name. Keep this
            device private.
          </p>
          <p className="text-sm text-zinc-400 leading-relaxed">
            Passkeys, owner passcodes, session revocation, and purchase verification need a
            server. They are not active in static mode.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Fingerprint className="w-5 h-5 text-sky-400" />
              <h2 className="font-display text-lg font-semibold text-white">
                iPhone Face ID / Passkey Enrollment
              </h2>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Enroll a platform passkey on your iPhone or Mac. Only the public credential SPKI key is stored and verified cryptographically; biometric verification remains strictly inside your device’s Secure Enclave.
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
              <>
                <form
                  onSubmit={handleChangePassword}
                  className="pt-4 border-t border-white/[0.08] space-y-3"
                >
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-amber-300" />
                    <p className="text-xs font-semibold text-white">Change Owner Passcode</p>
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
                    placeholder="Current owner passcode"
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
                      placeholder="New passcode (min 6 chars)"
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
                    {changingPassword ? 'Updating...' : 'Update Owner Passcode'}
                  </button>
                </form>

                <form
                  onSubmit={handleSaveRecoveryPassphrase}
                  className="pt-4 border-t border-white/[0.08] space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-white">In-App Recovery Passphrase</p>
                    <span
                      className={`text-[11px] font-mono ${
                        integrations?.studioRecoveryConfigured ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {integrations?.studioRecoveryConfigured ? 'Configured' : 'Not set'}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Set your own personal recovery phrase to reset your Owner passcode anytime—no server or API variables required.
                  </p>
                  <input
                    type="text"
                    required
                    minLength={6}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={recoveryPassphraseInput}
                    onChange={(e) => setRecoveryPassphraseInput(e.target.value)}
                    placeholder="Choose recovery passphrase (min 6 chars)"
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="submit"
                    disabled={savingRecoveryPassphrase}
                    className="w-full min-h-[44px] rounded-xl border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-60 text-xs font-semibold text-zinc-200 cursor-pointer"
                  >
                    {savingRecoveryPassphrase ? 'Saving...' : 'Save Recovery Passphrase'}
                  </button>
                </form>
              </>
            )}

            <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
              <p className="text-xs font-semibold text-white">Session Revocation</p>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Immediately invalidate every active Owner Studio session and cookie across all devices.
              </p>
              <button
                type="button"
                disabled={revokingAllSessions}
                onClick={() => void handleRevokeAllOwnerSessions()}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-60 text-xs font-semibold text-rose-200 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>
                  {revokingAllSessions
                    ? 'Revoking All Sessions...'
                    : 'Sign Out All Devices (Revoke Sessions)'}
                </span>
              </button>
            </div>
          </section>

          <section className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <h2 className="font-display text-lg font-semibold text-white">
                Payhip Checkout &amp; Durable Storage
              </h2>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Payhip is used ONLY for checkout links and <span className="font-mono text-zinc-200">paid</span> / <span className="font-mono text-zinc-200">refunded</span> webhooks. Game ZIP packages belong in private Google Cloud Storage (<span className="font-mono text-zinc-200">GCS_BUCKET_NAME</span>) or signed external storage (<span className="font-mono text-zinc-200">OWNER_STORAGE_BASE_URL</span>).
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
                <dt className="text-zinc-400">Owner Studio Auth</dt>
                <dd className="text-emerald-400 font-medium text-right">
                  Scrypt Passcode + WebAuthn Passkeys (owner_studio)
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Customer Authentication</dt>
                <dd className="text-emerald-400 font-medium text-right">
                  Scrypt Passcodes + Face ID Passkeys (customer)
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Firestore Metadata Store</dt>
                <dd
                  className={
                    storageStatus?.firestoreAdminReachable ? 'text-emerald-400 text-right' : 'text-amber-300 text-right'
                  }
                >
                  {storageStatus?.firestoreAdminReachable
                    ? 'Connected (Admin SDK)'
                    : 'Configured (Pending IAM Access)'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Google Cloud Storage Bucket</dt>
                <dd
                  className={
                    storageStatus?.gcsReachable ? 'text-emerald-400 text-right' : 'text-amber-300 text-right'
                  }
                >
                  {storageStatus?.gcsReachable
                    ? storageStatus.gcsBucketName
                    : 'Not connected (see Durable Storage panel)'}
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
                <dt className="text-zinc-400">WebAuthn RP ID</dt>
                <dd className={integrations?.studioPasskeyRpConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                  {integrations?.studioPasskeyRpConfigured ? 'Configured on Server' : 'Using Request Host'}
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
      ))}
    </div>
  );
}
