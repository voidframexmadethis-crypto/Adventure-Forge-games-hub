import {useCallback, useEffect, useState} from 'react';
import type {ChangeEvent, FormEvent} from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileArchive,
  Fingerprint,
  HardDrive,
  KeyRound,
  Library,
  LogOut,
  Plus,
  Receipt,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  GameCategory,
  GameListingStatus,
  IntegrationReadiness,
  PurchaseLedgerRecord,
  PwaBundleInfo,
  StudioGameRecord,
  TargetPlatformKey,
} from '../../shared/types.ts';
import type {StudioSessionPayload} from './OwnerLoginPage.tsx';
import {ResilientImage} from './ResilientImage.tsx';
import {StudioPayhipConfigSection} from './StudioPayhipConfigSection.tsx';

interface OwnerStudioPageProps {
  studioToken: string;
  sessionExpiresAt: number;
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

type StudioTab = 'listings' | 'payhip' | 'library_urls' | 'editor' | 'purchases' | 'security';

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
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

const EMPTY_FORM = {
  id: '',
  title: '',
  tagline: '',
  category: 'Simulation' as GameCategory,
  status: 'draft' as GameListingStatus,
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
  downloadPlatforms: [] as string[],
  testedInstallPlatforms: [] as TargetPlatformKey[],
  downloadFormatLabel: '',
  editorialBadge: 'none' as 'none' | 'game_of_the_week' | 'game_of_the_month' | 'game_of_the_year',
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
  onSessionUpdated,
  onLogout,
  integrations,
  onRefreshCatalog,
}: OwnerStudioPageProps) {
  const [tab, setTab] = useState<StudioTab>('listings');
  const [games, setGames] = useState<StudioGameRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseLedgerRecord[]>([]);
  const [passkeys, setPasskeys] = useState<PasskeyMeta[]>([]);
  const [studioStatus, setStudioStatus] = useState<string | null>(null);
  const [copiedGameId, setCopiedGameId] = useState<string | null>(null);
  const [remainingText, setRemainingText] = useState(() => formatRemainingTime(sessionExpiresAt));

  const [form, setForm] = useState(EMPTY_FORM);
  const [formPwaBundle, setFormPwaBundle] = useState<PwaBundleInfo | null>(null);
  const [savingGame, setSavingGame] = useState(false);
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
  const [confirmNextPassword, setConfirmNextPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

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

  useEffect(() => {
    if (studioToken) {
      void fetchStudioData();
    }
  }, [studioToken, fetchStudioData]);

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

    if (nextPassword !== confirmNextPassword) {
      setStudioStatus('New password and confirmation do not match.');
      return;
    }
    if (nextPassword.length < 8) {
      setStudioStatus('New owner password must be at least 8 characters.');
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
        body: JSON.stringify({currentPassword, newPassword: nextPassword}),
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
        idleTimeoutMs: data.idleTimeoutMs ?? 1000 * 60 * 30,
      });
      setCurrentPassword('');
      setNextPassword('');
      setConfirmNextPassword('');
      setStudioStatus('Owner password updated. All previous sessions have been signed out.');
    } catch {
      setStudioStatus('Unable to update owner password right now.');
    } finally {
      setChangingPassword(false);
    }
  };

  const loadGameIntoEditor = (game: StudioGameRecord) => {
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
    setTab('editor');
    setStudioStatus(null);
  };

  const startNewGame = () => {
    setForm(EMPTY_FORM);
    setFormPwaBundle(null);
    setTab('editor');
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
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      if (res.ok) {
        await fetchStudioData();
        await onRefreshCatalog();
        setStudioStatus(
          `${game.title} is now ${nextStatus === 'published' ? 'Published' : 'Unpublished (Draft)'}.`,
        );
      }
    } catch {
      setStudioStatus('Unable to update game status.');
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

  const handleSaveGame = async (e: FormEvent) => {
    e.preventDefault();
    if (!studioToken) return;
    setSavingGame(true);
    setStudioStatus(null);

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
      status: form.status,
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
      await fetchStudioData();
      await onRefreshCatalog();
      setForm((prev) => ({...prev, id: data.game!.id}));
      setStudioStatus(`Saved “${data.game.title}” to the catalog.`);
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
      const data = (await res.json()) as {error?: string};
      if (!res.ok) {
        setStudioStatus(data.error || 'Could not record purchase.');
        return;
      }
      setPurchaseEmail('');
      setPurchaseTxnId('');
      await fetchStudioData();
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
      if (res.status === 401) {
        onLogout('Your Owner Studio session expired. Please sign in again.');
        return;
      }
      if (res.ok) {
        await fetchStudioData();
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-amber-300 flex items-center gap-2">
            <span>Authenticated Owner Workspace</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-zinc-400 font-mono tabular-nums">
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              <span>Session {remainingText}</span>
            </span>
          </p>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-white">
            Adventure Forge Studio
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={startNewGame}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 text-sm font-semibold text-white transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Game</span>
          </button>

          <button
            type="button"
            onClick={() => onLogout()}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-4 text-xs font-semibold text-rose-200 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Log Out</span>
          </button>
        </div>
      </div>

      {studioStatus && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200 flex items-center gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{studioStatus}</span>
        </div>
      )}

      {/* Studio Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 rounded-2xl border border-white/[0.08] bg-[#0E1116]">
        {(
          [
            {id: 'listings', label: 'Manage Listings'},
            {id: 'payhip', label: 'Payhip & URLs'},
            {id: 'library_urls', label: 'Adventure Forge Library'},
            {id: 'editor', label: form.id ? 'Edit Game' : 'Add Game'},
            {id: 'purchases', label: 'Customer Purchases'},
            {id: 'security', label: 'Storage & Face ID'},
          ] as Array<{id: StudioTab; label: string}>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[44px] px-4 py-1.5 rounded-xl text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              tab === item.id
                ? 'bg-amber-400 text-[#07080A] font-semibold'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB: Adventure Forge Library URL Generator & Payhip Delivery */}
      {tab === 'library_urls' && (
        <div className="space-y-6">
          <div className="rounded-3xl border border-amber-400/30 bg-[#0E1116] p-6 sm:p-8 space-y-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl border border-amber-400/40 bg-amber-500/15 flex items-center justify-center shrink-0">
                <Library className="w-6 h-6 text-amber-300" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  Adventure Forge Library URL Generator & Payhip Delivery
                </h2>
                <p className="mt-1.5 text-sm text-zinc-300 leading-relaxed">
                  Generate permanent production Library URLs for your games and paste them into Payhip’s Beta Content Editor. Payhip handles payment processing while Adventure Forge delivers the game files from your owner-managed storage after verified webhook confirmation.
                </p>
              </div>
            </div>

            {/* Production Domain Notice */}
            <div className="rounded-2xl border border-sky-400/30 bg-sky-500/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs sm:text-sm text-sky-200">
              <div>
                <span className="font-semibold text-white block mb-0.5">Production Domain Status</span>
                <span>Production URLs use your live deployed domain (or <span className="font-mono text-white">{window.location.origin}</span>), ensuring links never break when temporary preview sessions expire.</span>
              </div>
            </div>

            <div className="space-y-4 pt-2">
              <h3 className="font-display text-base font-semibold text-white">
                Game Library Delivery URLs ({games.length})
              </h3>

              {games.length === 0 ? (
                <div className="p-8 text-center text-sm text-zinc-400 border border-white/10 rounded-2xl">
                  No games found in catalog. Create a game listing first to generate its Library URL.
                </div>
              ) : (
                <div className="space-y-4">
                  {games.map((game) => {
                    const productionOrigin = window.location.origin;
                    const libraryUrl = `${productionOrigin}/#/library?game=${encodeURIComponent(game.id)}`;
                    const isCopied = copiedGameId === game.id;

                    return (
                      <div
                        key={game.id}
                        className="rounded-2xl border border-white/10 bg-[#07080A] p-5 sm:p-6 space-y-4"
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
                              <h4 className="font-display text-base font-bold text-white truncate">
                                {game.title}
                              </h4>
                              <p className="text-xs text-zinc-400">
                                Payhip Product ID: <span className="font-mono text-zinc-200">{game.payhipProductId || 'Not set'}</span> · Price: <span className="font-mono text-zinc-200">{game.pricePlaceholder || 'N/A'}</span>
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(libraryUrl);
                                  setCopiedGameId(game.id);
                                  setTimeout(() => setCopiedGameId(null), 3000);
                                  setStudioStatus(`Copied permanent Library URL for ${game.title}!`);
                                } catch {
                                  setStudioStatus('Clipboard copy failed. Please select and copy manually.');
                                }
                              }}
                              className="min-h-[48px] px-6 rounded-xl bg-amber-400 hover:bg-amber-300 text-sm font-bold text-[#07080A] transition-colors inline-flex items-center gap-2 cursor-pointer shadow-md"
                            >
                              <span>{isCopied ? '✓ Copied Library URL!' : 'Copy Library URL'}</span>
                            </button>
                          </div>
                        </div>

                        <div className="space-y-2 pt-2 border-t border-white/[0.07]">
                          <label className="block text-xs font-medium text-zinc-300">
                            Permanent Production Library URL (Paste into Payhip Beta Content Editor)
                          </label>
                          <input
                            type="text"
                            readOnly
                            value={libraryUrl}
                            onClick={(e) => (e.target as HTMLInputElement).select()}
                            className="w-full min-h-[44px] rounded-xl border border-white/15 bg-[#0E1116] px-3.5 text-xs font-mono text-amber-300 focus:outline-none select-all"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Payhip Workflow Instructions */}
            <div className="rounded-2xl border border-white/10 bg-[#07080A] p-5 sm:p-6 space-y-3">
              <h4 className="font-display text-sm font-semibold text-white">
                Payhip Beta Content Editor Delivery Steps
              </h4>
              <ol className="list-decimal list-inside space-y-2 text-xs sm:text-sm text-zinc-300 leading-relaxed">
                <li>Create or select your digital product in your Payhip Dashboard.</li>
                <li>Open Adventure Forge Owner Studio &rarr; Adventure Forge Library tab.</li>
                <li>Click <strong className="text-white">Copy Library URL</strong> for the corresponding game.</li>
                <li>Open Payhip&apos;s <strong className="text-white">Beta Content Editor</strong> for that digital product.</li>
                <li>Paste the Adventure Forge Library URL and customer instructions into Payhip&apos;s digital delivery content box.</li>
                <li>Save. Payhip processes secure checkout and payment webhooks, while Adventure Forge delivers the verified game package from owner-managed storage.</li>
              </ol>
            </div>
          </div>
        </div>
      )}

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
          <section className="rounded-2xl border border-emerald-500/25 bg-[#0E1116] p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-center shrink-0">
                  <FileArchive className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">
                    ZIP / PWA Package Uploader (Download Delivery Only)
                  </h2>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Upload a game <span className="font-mono text-zinc-200">.zip</span> package to inspect its archive &amp; <span className="font-mono text-zinc-200">manifest.json</span> metadata and prepare it for authorized download delivery. Games never execute inside the storefront; mirror files to your external storage path below.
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
                className="md:col-span-5 min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400"
              />

              <label className="md:col-span-3 inline-flex items-center gap-2 text-xs font-medium text-zinc-200 cursor-pointer min-h-[44px] px-2">
                <input
                  type="checkbox"
                  checked={quickPwaPublish}
                  onChange={(e) => setQuickPwaPublish(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500"
                />
                <span>Publish immediately</span>
              </label>

              <label className="md:col-span-4 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 text-sm font-semibold text-white transition-colors cursor-pointer whitespace-nowrap">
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

          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#0E1116] overflow-hidden">
            {games.length === 0 ? (
              <div className="p-10 text-center">
                <p className="font-display text-lg font-semibold text-white">
                  No games added yet
                </p>
                <p className="mt-2 text-sm text-zinc-400">
                  Upload a PWA ZIP above or click Add Game to create a listing manually.
                </p>
                <button
                  type="button"
                  onClick={startNewGame}
                  className="mt-5 min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 px-5 text-sm font-semibold text-white cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Blank Listing</span>
                </button>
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
                      onClick={() => loadGameIntoEditor(game)}
                      className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                    >
                      Edit Details
                    </button>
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
          className="rounded-3xl border border-white/[0.08] bg-[#0E1116] p-6 sm:p-8 space-y-6"
        >
          <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
            <h2 className="font-display text-xl font-semibold text-white">
              {form.id ? `Editing: ${form.title}` : 'Create New Game Listing'}
            </h2>
            {form.id && (
              <button
                type="button"
                onClick={startNewGame}
                className="text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                Switch to New Game
              </button>
            )}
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
              onClick={() => setTab('listings')}
              className="min-h-[44px] px-5 rounded-xl border border-white/10 hover:bg-white/5 text-sm font-medium text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingGame}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 px-6 text-sm font-semibold text-white cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{savingGame ? 'Saving...' : 'Save Game Listing'}</span>
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: Customer Purchases Ledger */}
      {tab === 'purchases' && (
        <div className="space-y-6">
          <form
            onSubmit={handleRecordPurchase}
            className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-6 space-y-4"
          >
            <div className="flex items-center gap-2.5">
              <Receipt className="w-5 h-5 text-amber-300" />
              <h2 className="font-display text-lg font-semibold text-white">
                Customer Purchase Ledger
              </h2>
            </div>
            <p className="text-xs text-zinc-400">
              Verified Payhip webhook orders appear automatically here once configured. You may also log pending studio records manually.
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
            {purchases.length === 0 ? (
              <div className="p-8 text-center text-sm text-zinc-400">
                No purchase records recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.07]">
                {purchases.map((p) => (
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
            )}
          </div>
        </div>
      )}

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
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current owner password"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={nextPassword}
                  onChange={(e) => setNextPassword(e.target.value)}
                  placeholder="New password (min 8 chars)"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmNextPassword}
                  onChange={(e) => setConfirmNextPassword(e.target.value)}
                  placeholder="Confirm new password"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-base sm:text-xs text-white focus:outline-none focus:border-amber-400"
                />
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
              Payhip is used ONLY for checkout and webhook verification (<span className="font-mono text-zinc-200">PAYHIP_API_KEY</span>, <span className="font-mono text-zinc-200">PAYHIP_WEBHOOK_SECRET</span>). Store all game ZIP/PWA archives in your external storage (<span className="font-mono text-zinc-200">OWNER_STORAGE_BASE_URL</span>, <span className="font-mono text-zinc-200">OWNER_STORAGE_SIGNING_SECRET</span>).
            </p>
            <dl className="divide-y divide-white/[0.07] text-xs">
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Unified Payhip Webhook</dt>
                <dd className="font-mono text-sky-300">
                  {integrations?.payhipWebhookPath || '/api/webhooks/payhip'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Webhook Connection Test</dt>
                <dd
                  className={
                    integrations?.webhookTestStatus?.verified
                      ? 'text-emerald-400 font-medium'
                      : 'text-amber-300'
                  }
                >
                  {integrations?.webhookTestStatus?.verified
                    ? 'Verified'
                    : integrations?.webhookTestStatus?.tested
                      ? 'Tested (Action Needed)'
                      : 'Not Tested Yet'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Payhip API Key</dt>
                <dd className={integrations?.payhipApiKeyConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                  {integrations?.payhipApiKeyConfigured ? 'Configured on Server' : 'Not Configured'}
                </dd>
              </div>
              <div className="py-3 flex justify-between gap-4">
                <dt className="text-zinc-400">Webhook Secret</dt>
                <dd className={integrations?.payhipWebhookSecretConfigured ? 'text-emerald-400' : 'text-amber-300'}>
                  {integrations?.payhipWebhookSecretConfigured ? 'Configured on Server' : 'Not Configured'}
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
            </dl>

            <button
              type="button"
              onClick={() => setTab('payhip')}
              className="w-full min-h-[44px] rounded-xl border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 text-xs font-semibold text-amber-200 transition-colors cursor-pointer"
            >
              Open Payhip &amp; URL Configuration
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
