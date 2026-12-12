import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import AdmZip from 'adm-zip';
import dotenv from 'dotenv';
import express from 'express';
import type {Request, Response, NextFunction} from 'express';
import {createServer as createViteServer} from 'vite';
import type {
  AnalyticsDailyBucket,
  AnalyticsEventType,
  AnalyticsGameMetrics,
  AnalyticsRecentEvent,
  CustomerPurchaseMatch,
  IntegrationReadiness,
  LiveAnalyticsSummary,
  PublicGameListing,
  PurchaseLedgerRecord,
  PwaBundleInfo,
  StudioGameRecord,
  TargetPlatformKey,
  WebhookTestStatus,
} from './shared/types.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.join(ROOT_DIR, '.data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

interface FirebaseProjectSummary {
  projectId: string;
  firestoreDatabaseId: string;
}

function loadFirebaseProjectConfig(): FirebaseProjectSummary {
  try {
    const cfgPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<FirebaseProjectSummary>;
      return {
        projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '',
        firestoreDatabaseId:
          typeof parsed.firestoreDatabaseId === 'string'
            ? parsed.firestoreDatabaseId.trim()
            : '',
      };
    }
  } catch {
    // Ignore malformed or missing Firebase config
  }
  return {projectId: '', firestoreDatabaseId: ''};
}

const FIREBASE_PROJECT = loadFirebaseProjectConfig();

interface VerifiedCustomerClaims {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  authProvider: 'password' | 'google.com' | 'firebase';
}

const GOOGLE_SECURE_TOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedFirebaseCerts: {certs: Record<string, string>; expiresAtMs: number} | null = null;

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedFirebaseCerts && cachedFirebaseCerts.expiresAtMs > now) {
    return cachedFirebaseCerts.certs;
  }
  const resp = await fetch(GOOGLE_SECURE_TOKEN_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Unable to fetch Google Firebase public keys (${resp.status}).`);
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedFirebaseCerts = {
    certs,
    expiresAtMs: now + Math.max(60, Math.min(86400, maxAgeSec)) * 1000,
  };
  return certs;
}

async function verifyFirebaseIdToken(
  token: string | undefined,
): Promise<VerifiedCustomerClaims | null> {
  if (!token || !FIREBASE_PROJECT.projectId) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
      return null;
    }

    let certs = await getFirebasePublicCerts(false);
    let certPem = certs[header.kid];
    if (!certPem) {
      certs = await getFirebasePublicCerts(true);
      certPem = certs[header.kid];
    }
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const sigValid = verifier.verify(certPem, Buffer.from(sigB64, 'base64url'));
    if (!sigValid) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: unknown;
      iss?: unknown;
      sub?: unknown;
      exp?: unknown;
      iat?: unknown;
      auth_time?: unknown;
      email?: unknown;
      email_verified?: unknown;
      name?: unknown;
      firebase?: {sign_in_provider?: unknown};
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT.projectId}`;
    if (
      payload.aud !== FIREBASE_PROJECT.projectId ||
      payload.iss !== expectedIssuer ||
      typeof payload.sub !== 'string' ||
      payload.sub.length === 0 ||
      payload.sub.length > 128 ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      typeof payload.iat !== 'number' ||
      payload.iat > nowSec + 300 ||
      typeof payload.auth_time !== 'number' ||
      payload.auth_time > nowSec + 300
    ) {
      return null;
    }

    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const providerRaw = payload.firebase?.sign_in_provider;
    const authProvider: 'password' | 'google.com' | 'firebase' =
      providerRaw === 'password' || providerRaw === 'google.com' ? providerRaw : 'firebase';

    return {
      uid: payload.sub,
      email,
      emailVerified: payload.email_verified === true,
      displayName: typeof payload.name === 'string' ? payload.name.trim() : '',
      authProvider,
    };
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  const trimmed = authHeader.slice(7).trim();
  return trimmed || undefined;
}

function makeDeterministicPayhipId(transactionId: string): string {
  const clean = transactionId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_');
  if (clean && clean.length <= 120 && /^[a-zA-Z0-9_-]+$/.test(`ph_${clean}`)) {
    return `ph_${clean}`;
  }
  const hash = crypto.createHash('sha256').update(transactionId.trim()).digest('hex').slice(0, 32);
  return `ph_${hash}`;
}

function extractPayhipCheckoutSlug(urlStr: string | undefined): string {
  if (!urlStr || typeof urlStr !== 'string') return '';
  const trimmed = urlStr.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && (parts[0] === 'b' || parts[0] === 'p')) {
      return parts[1].trim().toLowerCase();
    }
    if (parts.length === 1) {
      return parts[0].trim().toLowerCase();
    }
  } catch {
    return '';
  }
  return '';
}

function findMatchingGameByPayhipCandidates(
  games: StudioGameRecord[],
  candidateIds: string[],
): StudioGameRecord | undefined {
  const normalizedSet = new Set(
    candidateIds.map((c) => c.trim().toLowerCase()).filter(Boolean),
  );
  if (normalizedSet.size === 0) return undefined;
  return games.find((g) => {
    if (g.payhipProductId && normalizedSet.has(g.payhipProductId.trim().toLowerCase())) {
      return true;
    }
    const checkoutSlug = extractPayhipCheckoutSlug(g.payhipCheckoutUrl);
    if (checkoutSlug && normalizedSet.has(checkoutSlug)) {
      return true;
    }
    return false;
  });
}

function doesPurchaseMatchGame(
  purchase: PurchaseLedgerRecord,
  game: StudioGameRecord,
): boolean {
  if (purchase.gameId && purchase.gameId === game.id) return true;
  if (purchase.payhipProductId) {
    const prodLower = purchase.payhipProductId.trim().toLowerCase();
    if (game.payhipProductId && game.payhipProductId.trim().toLowerCase() === prodLower) {
      return true;
    }
    const checkoutSlug = extractPayhipCheckoutSlug(game.payhipCheckoutUrl);
    if (checkoutSlug && checkoutSlug === prodLower) {
      return true;
    }
  }
  return false;
}

function resolvePurchaseGame(
  store: StoreState,
  purchase: PurchaseLedgerRecord,
): StudioGameRecord | undefined {
  return (
    store.games.find((g) => g.id === purchase.gameId) ||
    (purchase.payhipProductId
      ? findMatchingGameByPayhipCandidates(store.games, [purchase.payhipProductId])
      : undefined)
  );
}

function hasVerifiedPurchaseForGame(
  store: StoreState,
  customerEmail: string,
  game: StudioGameRecord,
): boolean {
  if (game.status === 'draft') return false;
  const normalized = customerEmail.trim().toLowerCase();
  if (!normalized) return false;
  const refundedTxnIds = new Set(
    store.purchases
      .filter(
        (p) =>
          p.status === 'refunded' &&
          p.source === 'payhip_webhook' &&
          Boolean(p.payhipTransactionId?.trim()),
      )
      .map((p) => p.payhipTransactionId.trim()),
  );
  return store.purchases.some(
    (p) =>
      p.status === 'verified' &&
      p.customerEmail.trim().toLowerCase() === normalized &&
      doesPurchaseMatchGame(p, game) &&
      (!p.payhipTransactionId?.trim() ||
        p.source !== 'payhip_webhook' ||
        !refundedTxnIds.has(p.payhipTransactionId.trim())),
  );
}

function reconcileUnmappedPurchasesForGame(store: StoreState, game: StudioGameRecord) {
  const candidates = [
    game.payhipProductId?.trim().toLowerCase() || '',
    extractPayhipCheckoutSlug(game.payhipCheckoutUrl),
  ].filter(Boolean);
  if (candidates.length === 0) return;
  const candidateSet = new Set(candidates);
  const nowIso = new Date().toISOString();
  for (let i = 0; i < store.purchases.length; i++) {
    const p = store.purchases[i];
    if (
      (p.gameId === 'unmapped' || !store.games.some((g) => g.id === p.gameId)) &&
      p.payhipProductId &&
      candidateSet.has(p.payhipProductId.trim().toLowerCase())
    ) {
      store.purchases[i] = {
        ...p,
        gameId: game.id,
        gameTitle: game.title,
        status:
          p.status === 'pending_verification' && p.source === 'payhip_webhook'
            ? 'verified'
            : p.status,
        updatedAt: nowIso,
      };
    }
  }
}

const TARGET_PLATFORM_KEYS: ReadonlyArray<TargetPlatformKey> = [
  'iPhone',
  'iPad',
  'Android',
  'Windows',
  'Mac',
  'Xbox',
];

interface StoredPasskeyMeta {
  credentialId: string;
  label: string;
  publicKeyPem?: string;
  signCount?: number;
  createdAt: string;
  transports: string[];
}

interface StoredGameAnalytics {
  gameViews: number;
  checkoutClicks: number;
  trailerPlays: number;
  authorizedDownloads: number;
  lastActivityAt: string | null;
}

interface StoreAnalyticsState {
  startedAt: string;
  lastUpdatedAt: string | null;
  explicitResetAt?: string | null;
  lastMergedCloudUpdatedAt?: string | null;
  totals: {
    pageViews: number;
    gameViews: number;
    checkoutClicks: number;
    trailerPlays: number;
    authorizedDownloads: number;
  };
  visitorHashes: string[];
  byRoute: Record<string, number>;
  byDevice: Record<string, number>;
  byGame: Record<string, StoredGameAnalytics>;
  daily: Record<string, Omit<AnalyticsDailyBucket, 'date'>>;
  recentEvents: AnalyticsRecentEvent[];
}

function createEmptyAnalyticsState(): StoreAnalyticsState {
  return {
    startedAt: new Date().toISOString(),
    lastUpdatedAt: null,
    explicitResetAt: null,
    lastMergedCloudUpdatedAt: null,
    totals: {
      pageViews: 0,
      gameViews: 0,
      checkoutClicks: 0,
      trailerPlays: 0,
      authorizedDownloads: 0,
    },
    visitorHashes: [],
    byRoute: {},
    byDevice: {},
    byGame: {},
    daily: {},
    recentEvents: [],
  };
}

function sanitizeAnalyticsState(raw: unknown): StoreAnalyticsState {
  const empty = createEmptyAnalyticsState();
  if (!raw || typeof raw !== 'object') return empty;
  const parsed = raw as Partial<StoreAnalyticsState>;
  const totals = parsed.totals && typeof parsed.totals === 'object' ? parsed.totals : {};
  const byRoute: Record<string, number> = {};
  if (parsed.byRoute && typeof parsed.byRoute === 'object') {
    for (const [k, v] of Object.entries(parsed.byRoute)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        byRoute[k] = v;
      }
    }
  }
  const byDevice: Record<string, number> = {};
  if (parsed.byDevice && typeof parsed.byDevice === 'object') {
    for (const [k, v] of Object.entries(parsed.byDevice)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        byDevice[k] = v;
      }
    }
  }
  const byGame: Record<string, StoredGameAnalytics> = {};
  if (parsed.byGame && typeof parsed.byGame === 'object') {
    for (const [k, v] of Object.entries(parsed.byGame)) {
      if (v && typeof v === 'object') {
        const g = v as Partial<StoredGameAnalytics>;
        byGame[k] = {
          gameViews: typeof g.gameViews === 'number' ? g.gameViews : 0,
          checkoutClicks: typeof g.checkoutClicks === 'number' ? g.checkoutClicks : 0,
          trailerPlays: typeof g.trailerPlays === 'number' ? g.trailerPlays : 0,
          authorizedDownloads:
            typeof g.authorizedDownloads === 'number' ? g.authorizedDownloads : 0,
          lastActivityAt: typeof g.lastActivityAt === 'string' ? g.lastActivityAt : null,
        };
      }
    }
  }
  const daily: Record<string, Omit<AnalyticsDailyBucket, 'date'>> = {};
  if (parsed.daily && typeof parsed.daily === 'object') {
    for (const [dateKey, v] of Object.entries(parsed.daily)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && v && typeof v === 'object') {
        const b = v as Partial<AnalyticsDailyBucket>;
        daily[dateKey] = {
          pageViews: typeof b.pageViews === 'number' ? b.pageViews : 0,
          gameViews: typeof b.gameViews === 'number' ? b.gameViews : 0,
          checkoutClicks: typeof b.checkoutClicks === 'number' ? b.checkoutClicks : 0,
          trailerPlays: typeof b.trailerPlays === 'number' ? b.trailerPlays : 0,
          authorizedDownloads:
            typeof b.authorizedDownloads === 'number' ? b.authorizedDownloads : 0,
        };
      }
    }
  }
  return {
    startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : empty.startedAt,
    lastUpdatedAt: typeof parsed.lastUpdatedAt === 'string' ? parsed.lastUpdatedAt : null,
    explicitResetAt: typeof parsed.explicitResetAt === 'string' ? parsed.explicitResetAt : null,
    lastMergedCloudUpdatedAt:
      typeof parsed.lastMergedCloudUpdatedAt === 'string' ? parsed.lastMergedCloudUpdatedAt : null,
    totals: {
      pageViews:
        typeof (totals as Record<string, unknown>).pageViews === 'number'
          ? ((totals as Record<string, unknown>).pageViews as number)
          : 0,
      gameViews:
        typeof (totals as Record<string, unknown>).gameViews === 'number'
          ? ((totals as Record<string, unknown>).gameViews as number)
          : 0,
      checkoutClicks:
        typeof (totals as Record<string, unknown>).checkoutClicks === 'number'
          ? ((totals as Record<string, unknown>).checkoutClicks as number)
          : 0,
      trailerPlays:
        typeof (totals as Record<string, unknown>).trailerPlays === 'number'
          ? ((totals as Record<string, unknown>).trailerPlays as number)
          : 0,
      authorizedDownloads:
        typeof (totals as Record<string, unknown>).authorizedDownloads === 'number'
          ? ((totals as Record<string, unknown>).authorizedDownloads as number)
          : 0,
    },
    visitorHashes: Array.isArray(parsed.visitorHashes)
      ? parsed.visitorHashes.filter((h): h is string => typeof h === 'string').slice(-5000)
      : [],
    byRoute,
    byDevice,
    byGame,
    daily,
    recentEvents: Array.isArray(parsed.recentEvents)
      ? parsed.recentEvents.slice(0, 50)
      : [],
  };
}

interface WebhookReplayEntry {
  key: string;
  lifecycle: 'paid' | 'refunded';
  transactionId: string;
  payloadHash: string;
  seenAt: string;
}

interface StoreState {
  games: StudioGameRecord[];
  purchases: PurchaseLedgerRecord[];
  studioCredentialHash: string | null;
  studioSessionVersion: number;
  sessionSigningSecret?: string;
  revokedSessionIds?: string[];
  passkeys: StoredPasskeyMeta[];
  webhookTestStatus: WebhookTestStatus;
  webhookReplayEntries?: WebhookReplayEntry[];
  analytics?: StoreAnalyticsState;
  authorizedOwnerEmails?: string[];
}

const DEFAULT_OWNER_EMAILS: readonly string[] = [
  'glennbucky@gmail.com',
  'tyroxmadethis@gmail.com',
];

function isAuthorizedOwnerEmail(
  email: string | undefined | null,
  store: StoreState,
): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;

  const envOwner = process.env.STUDIO_OWNER_EMAIL?.trim().toLowerCase();
  if (envOwner && normalized === envOwner) return true;

  if (DEFAULT_OWNER_EMAILS.includes(normalized)) return true;

  if (Array.isArray(store.authorizedOwnerEmails)) {
    if (
      store.authorizedOwnerEmails.some(
        (e) => typeof e === 'string' && e.trim().toLowerCase() === normalized,
      )
    ) {
      return true;
    }
  }

  return false;
}

const DEFAULT_WEBHOOK_TEST_STATUS: WebhookTestStatus = {
  tested: false,
  verified: false,
  localSelfCheckPassed: false,
  liveDeliveryReceived: false,
  lastTestedAt: null,
  lastEventType: null,
  lastMessage:
    'Webhook endpoint ready (/api/webhooks/payhip). Local handler self-check has not been run yet.',
};

const DEFAULT_GAMES: StudioGameRecord[] = [];

function ensureStorageDirs() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, {recursive: true});
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, {recursive: true});
  }
}

const STORE_BACKUP_FILE = path.join(DATA_DIR, 'store.backup.json');

function writeAtomicJsonFile(targetPath: string, data: unknown) {
  const tmpPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
  fs.renameSync(tmpPath, targetPath);
}

function parseStoreJson(raw: string): StoreState {
  const parsed = JSON.parse(raw) as Partial<StoreState>;
  const rawStatus = parsed.webhookTestStatus;
  const legacyMessage =
    typeof rawStatus?.lastMessage === 'string' ? rawStatus.lastMessage : '';
  const hasObsoleteApiKeyMsg =
    legacyMessage.includes('PAYHIP_API_KEY') || legacyMessage.includes('PAYHIP_WEBHOOK_SECRET');
  const webhookTestStatus: WebhookTestStatus =
    rawStatus && typeof rawStatus === 'object' && !hasObsoleteApiKeyMsg
      ? {
          tested: Boolean(rawStatus.tested),
          verified: Boolean(rawStatus.verified),
          localSelfCheckPassed: Boolean(rawStatus.localSelfCheckPassed),
          liveDeliveryReceived: Boolean(rawStatus.liveDeliveryReceived),
          lastTestedAt: typeof rawStatus.lastTestedAt === 'string' ? rawStatus.lastTestedAt : null,
          lastEventType:
            rawStatus.lastEventType === 'paid' || rawStatus.lastEventType === 'refunded'
              ? rawStatus.lastEventType
              : null,
          lastMessage:
            typeof rawStatus.lastMessage === 'string'
              ? rawStatus.lastMessage
              : DEFAULT_WEBHOOK_TEST_STATUS.lastMessage,
        }
      : {...DEFAULT_WEBHOOK_TEST_STATUS};
  const webhookReplayEntries: WebhookReplayEntry[] = Array.isArray(parsed.webhookReplayEntries)
    ? parsed.webhookReplayEntries
        .filter(
          (entry): entry is WebhookReplayEntry =>
            Boolean(entry) &&
            typeof entry.key === 'string' &&
            (entry.lifecycle === 'paid' || entry.lifecycle === 'refunded') &&
            typeof entry.transactionId === 'string' &&
            typeof entry.payloadHash === 'string' &&
            typeof entry.seenAt === 'string',
        )
        .slice(-5000)
    : [];
  return {
    games: Array.isArray(parsed.games) ? parsed.games : DEFAULT_GAMES,
    purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
    studioCredentialHash:
      typeof parsed.studioCredentialHash === 'string' ? parsed.studioCredentialHash : null,
    studioSessionVersion:
      typeof parsed.studioSessionVersion === 'number' && parsed.studioSessionVersion >= 1
        ? parsed.studioSessionVersion
        : 1,
    sessionSigningSecret:
      typeof parsed.sessionSigningSecret === 'string' && parsed.sessionSigningSecret.length >= 32
        ? parsed.sessionSigningSecret
        : undefined,
    revokedSessionIds: Array.isArray(parsed.revokedSessionIds)
      ? parsed.revokedSessionIds.filter((s): s is string => typeof s === 'string')
      : [],
    passkeys: Array.isArray(parsed.passkeys) ? parsed.passkeys : [],
    webhookTestStatus,
    webhookReplayEntries,
    analytics: sanitizeAnalyticsState(parsed.analytics),
    authorizedOwnerEmails: Array.isArray(parsed.authorizedOwnerEmails)
      ? parsed.authorizedOwnerEmails.filter(
          (e): e is string => typeof e === 'string' && Boolean(e.trim()),
        )
      : [...DEFAULT_OWNER_EMAILS],
  };
}

function loadStore(): StoreState {
  ensureStorageDirs();
  let initialLoaded = false;
  if (!fs.existsSync(STORE_FILE)) {
    if (fs.existsSync(STORE_BACKUP_FILE)) {
      try {
        const recovered = parseStoreJson(fs.readFileSync(STORE_BACKUP_FILE, 'utf8'));
        writeAtomicJsonFile(STORE_FILE, recovered);
        initialLoaded = true;
        // Ensure default owner password hash is present
        if (!recovered.studioCredentialHash && !process.env.STUDIO_OWNER_PASSCODE?.trim()) {
          recovered.studioCredentialHash = hashPasscode('adventureforge123');
          saveStore(recovered);
        }
        return recovered;
      } catch {
        // Fall through to clean initial state
      }
    }
    const initial: StoreState = {
      games: DEFAULT_GAMES,
      purchases: [],
      studioCredentialHash: hashPasscode('adventureforge123'),
      studioSessionVersion: 1,
      sessionSigningSecret: crypto.randomBytes(32).toString('hex'),
      revokedSessionIds: [],
      passkeys: [],
      webhookTestStatus: {...DEFAULT_WEBHOOK_TEST_STATUS},
      webhookReplayEntries: [],
      analytics: createEmptyAnalyticsState(),
      authorizedOwnerEmails: [...DEFAULT_OWNER_EMAILS],
    };
    writeAtomicJsonFile(STORE_FILE, initial);
    return initial;
  }
  try {
    const store = parseStoreJson(fs.readFileSync(STORE_FILE, 'utf8'));
    if (!store.studioCredentialHash && !process.env.STUDIO_OWNER_PASSCODE?.trim()) {
      store.studioCredentialHash = hashPasscode('adventureforge123');
      saveStore(store);
    }
    return store;
  } catch {
    if (fs.existsSync(STORE_BACKUP_FILE)) {
      try {
        const recovered = parseStoreJson(fs.readFileSync(STORE_BACKUP_FILE, 'utf8'));
        if (!recovered.studioCredentialHash && !process.env.STUDIO_OWNER_PASSCODE?.trim()) {
          recovered.studioCredentialHash = hashPasscode('adventureforge123');
        }
        writeAtomicJsonFile(STORE_FILE, recovered);
        return recovered;
      } catch {
        // Ignore corrupted backup
      }
    }
    const fallback: StoreState = {
      games: DEFAULT_GAMES,
      purchases: [],
      studioCredentialHash: hashPasscode('adventureforge123'),
      studioSessionVersion: 1,
      revokedSessionIds: [],
      passkeys: [],
      webhookTestStatus: {...DEFAULT_WEBHOOK_TEST_STATUS},
      webhookReplayEntries: [],
      analytics: createEmptyAnalyticsState(),
      authorizedOwnerEmails: [...DEFAULT_OWNER_EMAILS],
    };
    saveStore(fallback);
    return fallback;
  }
}

function getSessionSigningKey(): string {
  const envSecret = process.env.STUDIO_SESSION_SECRET?.trim();
  if (envSecret) return envSecret;
  const store = loadStore();
  if (store.sessionSigningSecret && store.sessionSigningSecret.length >= 32) {
    return store.sessionSigningSecret;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  store.sessionSigningSecret = generated;
  saveStore(store);
  return generated;
}

function saveStore(state: StoreState) {
  ensureStorageDirs();
  writeAtomicJsonFile(STORE_FILE, state);
  const hasDurableData =
    state.games.length > 0 ||
    state.purchases.length > 0 ||
    (state.webhookReplayEntries?.length ?? 0) > 0 ||
    Boolean(state.analytics && state.analytics.totals.pageViews > 0);
  if (hasDurableData || !fs.existsSync(STORE_BACKUP_FILE)) {
    writeAtomicJsonFile(STORE_BACKUP_FILE, state);
  }
}

function sanitizeTestedInstallPlatforms(input: unknown): TargetPlatformKey[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set<TargetPlatformKey>();
  for (const item of input) {
    if (typeof item === 'string' && TARGET_PLATFORM_KEYS.includes(item as TargetPlatformKey)) {
      valid.add(item as TargetPlatformKey);
    }
  }
  return Array.from(valid);
}

function isBlockedPrivateHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !lower ||
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80')
  ) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) {
    const parts = lower.split('.').map(Number);
    if (
      parts[0] === 127 ||
      parts[0] === 10 ||
      parts[0] === 0 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168)
    ) {
      return true;
    }
  }
  return false;
}

function validateExternalStorageBaseUrl(rawUrl: string | undefined): URL | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (isBlockedPrivateHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeExternalStoragePath(input: unknown): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    const base = validateExternalStorageBaseUrl(process.env.OWNER_STORAGE_BASE_URL);
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' || isBlockedPrivateHost(parsed.hostname)) {
        return '';
      }
      if (base && parsed.origin !== base.origin) {
        return '';
      }
      return parsed.toString();
    } catch {
      return '';
    }
  }
  // Safe relative object key inside owner's external storage bucket (e.g. releases/my-game-v1.zip)
  const normalized = trimmed.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('://')) {
    return '';
  }
  return normalized;
}

function resolveExternalStorageDownloadTarget(record: StudioGameRecord): {
  mode: 'external' | 'local_upload' | 'none';
  targetUrl?: string;
} {
  const storagePath = (record.externalStoragePath || '').trim();
  const base = validateExternalStorageBaseUrl(process.env.OWNER_STORAGE_BASE_URL);
  if (storagePath) {
    if (storagePath.startsWith('https://')) {
      try {
        const parsed = new URL(storagePath);
        if (!isBlockedPrivateHost(parsed.hostname) && (!base || parsed.origin === base.origin)) {
          return {mode: 'external', targetUrl: parsed.toString()};
        }
      } catch {
        // Ignore invalid URL
      }
    } else if (base) {
      const cleanBase = base.toString().replace(/\/+$/, '');
      const cleanKey = storagePath.replace(/^\/+/, '');
      if (cleanKey && !cleanKey.includes('..')) {
        return {mode: 'external', targetUrl: `${cleanBase}/${cleanKey}`};
      }
    }
  }
  const fallbackUrl = (record.downloadPackageUrl || '').trim();
  if (fallbackUrl.startsWith('/uploads/')) {
    return {mode: 'local_upload', targetUrl: fallbackUrl};
  }
  if (fallbackUrl.startsWith('https://')) {
    try {
      const parsed = new URL(fallbackUrl);
      if (!isBlockedPrivateHost(parsed.hostname) && (!base || parsed.origin === base.origin)) {
        return {mode: 'external', targetUrl: parsed.toString()};
      }
    } catch {
      // Ignore
    }
  }
  return {mode: 'none'};
}

function getDownloadSigningKey(): Buffer | string {
  const configured = process.env.OWNER_STORAGE_SIGNING_SECRET?.trim();
  return configured ? configured : getSessionSigningKey();
}

function createAuthorizedDownloadToken(gameId: string, customerEmail: string): string {
  const exp = Math.floor(Date.now() / 1000) + 120; // 2-minute single-purpose download window
  const payload = Buffer.from(
    JSON.stringify({
      scope: 'authorized_download',
      gameId,
      customerEmail,
      exp,
      nonce: crypto.randomBytes(10).toString('hex'),
    }),
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getDownloadSigningKey())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAuthorizedDownloadToken(
  token: string | undefined,
): {valid: true; gameId: string; customerEmail: string; exp: number} | {valid: false} {
  if (!token) return {valid: false};
  const parts = token.split('.');
  if (parts.length !== 2) return {valid: false};
  const [payload, sig] = parts;
  if (!payload || !sig) return {valid: false};
  const expectedSig = crypto
    .createHmac('sha256', getDownloadSigningKey())
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return {valid: false};
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      scope?: string;
      gameId?: string;
      customerEmail?: string;
      exp?: number;
    };
    if (
      parsed.scope !== 'authorized_download' ||
      !parsed.gameId ||
      !parsed.customerEmail ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return {valid: false};
    }
    return {
      valid: true,
      gameId: parsed.gameId,
      customerEmail: parsed.customerEmail,
      exp: parsed.exp,
    };
  } catch {
    return {valid: false};
  }
}

function toPublicGame(record: StudioGameRecord): PublicGameListing {
  // Never leak private externalStoragePath, downloadPackageUrl, or payhipProductId to public storefront responses
  const hasPackage = Boolean(
    (record.externalStoragePath && record.externalStoragePath.trim()) ||
      (record.downloadPackageUrl && record.downloadPackageUrl.trim()),
  );
  return {
    id: record.id,
    slug: record.slug,
    title: record.title,
    tagline: record.tagline,
    category: record.category,
    status: record.status,
    featured: record.featured,
    vaultExclusive: record.vaultExclusive,
    description: record.description,
    coverImage: record.coverImage,
    heroImage: record.heroImage,
    screenshots: record.screenshots,
    trailerUrl: record.trailerUrl,
    trailerPoster: record.trailerPoster,
    pricePlaceholder: record.pricePlaceholder,
    availabilityPlaceholder: record.availabilityPlaceholder,
    versionPlaceholder: record.versionPlaceholder,
    releasePlaceholder: record.releasePlaceholder,
    supportedDevices: record.supportedDevices,
    payhipCheckoutUrl: record.payhipCheckoutUrl,
    hasPayhipConfig: Boolean(record.payhipCheckoutUrl.trim() && record.payhipProductId.trim()),
    hasDownloadPackage: hasPackage,
    downloadPackageName: record.downloadPackageName,
    downloadPlatforms: Array.isArray(record.downloadPlatforms) ? record.downloadPlatforms : [],
    testedInstallPlatforms: sanitizeTestedInstallPlatforms(record.testedInstallPlatforms),
    downloadFormatLabel: typeof record.downloadFormatLabel === 'string' ? record.downloadFormatLabel : '',
    storageProviderLabel:
      typeof record.storageProviderLabel === 'string' ? record.storageProviderLabel : '',
    editorialBadge: record.editorialBadge || 'none',
    pwaBundle: record.pwaBundle ?? null,
    updatedAt: record.updatedAt,
  };
}

function sanitizeSafeUrl(input: unknown): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('/src/assets/') ||
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/uploads/')
  ) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasscode(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(passcode, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

const STUDIO_SESSION_ABSOLUTE_TTL_MS = 1000 * 60 * 60 * 2; // 2 hours standard session lifetime
const STUDIO_SESSION_REMEMBERED_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days trusted-device session lifetime
const STUDIO_SESSION_IDLE_TTL_MS = 1000 * 60 * 30; // 30 minutes idle expiration for standard sessions

const activeStudioSessions = new Map<
  string,
  {
    createdAt: number;
    expiresAt: number;
    idleExpiresAt: number;
    idleTimeoutMs: number;
    sessionVersion: number;
    rememberMe: boolean;
  }
>();

const studioAuthAttempts = new Map<string, {failures: number; resetAt: number}>();

function getClientKey(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

function isAuthRateLimited(req: Request): boolean {
  const key = getClientKey(req);
  const entry = studioAuthAttempts.get(key);
  if (!entry) return false;
  if (entry.resetAt < Date.now()) {
    studioAuthAttempts.delete(key);
    return false;
  }
  return entry.failures >= 8;
}

function recordAuthFailure(req: Request) {
  const key = getClientKey(req);
  const now = Date.now();
  const entry = studioAuthAttempts.get(key);
  if (!entry || entry.resetAt < now) {
    studioAuthAttempts.set(key, {failures: 1, resetAt: now + 1000 * 60 * 15});
    return;
  }
  entry.failures += 1;
}

function clearAuthFailures(req: Request) {
  studioAuthAttempts.delete(getClientKey(req));
}

function timingSafeEqualString(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function createStudioSession(
  sessionVersion: number,
  rememberMe = true,
): {
  token: string;
  expiresAt: number;
  idleExpiresAt: number;
  idleTimeoutMs: number;
  rememberMe: boolean;
} {
  const now = Date.now();
  const sid = crypto.randomBytes(16).toString('hex');
  const ttlMs = rememberMe ? STUDIO_SESSION_REMEMBERED_TTL_MS : STUDIO_SESSION_ABSOLUTE_TTL_MS;
  const idleTimeoutMs = rememberMe ? STUDIO_SESSION_REMEMBERED_TTL_MS : STUDIO_SESSION_IDLE_TTL_MS;
  const expiresAt = now + ttlMs;
  const idleExpiresAt = now + idleTimeoutMs;
  activeStudioSessions.set(sid, {
    createdAt: now,
    expiresAt,
    idleExpiresAt,
    idleTimeoutMs,
    sessionVersion,
    rememberMe,
  });

  const payload = Buffer.from(
    JSON.stringify({
      role: 'owner_studio',
      sid,
      ver: sessionVersion,
      exp: expiresAt,
      rem: rememberMe,
      nonce: crypto.randomBytes(12).toString('hex'),
    }),
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payload)
    .digest('base64url');
  return {
    token: `${payload}.${sig}`,
    expiresAt,
    idleExpiresAt,
    idleTimeoutMs,
    rememberMe,
  };
}

function verifyAndTouchStudioToken(token: string | undefined): {
  valid: boolean;
  sid?: string;
  expiresAt?: number;
  idleExpiresAt?: number;
  idleTimeoutMs?: number;
  rememberMe?: boolean;
} {
  if (!token) return {valid: false};
  const parts = token.split('.');
  if (parts.length !== 2) return {valid: false};
  const [payload, sig] = parts;
  if (!payload || !sig) return {valid: false};
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return {valid: false};
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      role?: string;
      sid?: string;
      ver?: number;
      exp?: number;
      rem?: boolean;
    };
    const now = Date.now();
    if (
      decoded.role !== 'owner_studio' ||
      !decoded.sid ||
      typeof decoded.ver !== 'number' ||
      typeof decoded.exp !== 'number' ||
      decoded.exp <= now
    ) {
      return {valid: false};
    }
    const store = loadStore();
    if (decoded.ver !== store.studioSessionVersion) {
      activeStudioSessions.delete(decoded.sid);
      return {valid: false};
    }
    if (store.revokedSessionIds?.includes(decoded.sid)) {
      activeStudioSessions.delete(decoded.sid);
      return {valid: false};
    }

    const rememberMe = Boolean(decoded.rem);
    const idleTimeoutMs = rememberMe
      ? STUDIO_SESSION_REMEMBERED_TTL_MS
      : STUDIO_SESSION_IDLE_TTL_MS;
    let session = activeStudioSessions.get(decoded.sid);
    if (!session) {
      // Re-hydrate valid signed token after server restart
      session = {
        createdAt: now,
        expiresAt: decoded.exp,
        idleExpiresAt: Math.min(decoded.exp, now + idleTimeoutMs),
        idleTimeoutMs,
        sessionVersion: decoded.ver,
        rememberMe,
      };
      activeStudioSessions.set(decoded.sid, session);
    }

    if (
      session.expiresAt <= now ||
      session.idleExpiresAt <= now ||
      session.sessionVersion !== store.studioSessionVersion
    ) {
      activeStudioSessions.delete(decoded.sid);
      return {valid: false};
    }
    session.idleExpiresAt = Math.min(session.expiresAt, now + session.idleTimeoutMs);
    return {
      valid: true,
      sid: decoded.sid,
      expiresAt: session.expiresAt,
      idleExpiresAt: session.idleExpiresAt,
      idleTimeoutMs: session.idleTimeoutMs,
      rememberMe: session.rememberMe,
    };
  } catch {
    return {valid: false};
  }
}

function revokeStudioToken(token: string | undefined) {
  if (!token) return;
  const parts = token.split('.');
  if (parts.length !== 2) return;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {sid?: string};
    if (decoded.sid) {
      activeStudioSessions.delete(decoded.sid);
      const store = loadStore();
      const existing = store.revokedSessionIds || [];
      if (!existing.includes(decoded.sid)) {
        store.revokedSessionIds = [decoded.sid, ...existing].slice(0, 200);
        saveStore(store);
      }
    }
  } catch {
    // Ignore malformed payload
  }
}

interface StudioAuthedRequest extends Request {
  studioSession?: {
    sid: string;
    expiresAt: number;
    idleExpiresAt: number;
    idleTimeoutMs: number;
    rememberMe: boolean;
  };
}

function requireStudioAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const verified = verifyAndTouchStudioToken(token);
  if (
    !verified.valid ||
    !verified.sid ||
    !verified.expiresAt ||
    !verified.idleExpiresAt ||
    !verified.idleTimeoutMs
  ) {
    res.status(401).json({
      error: 'Owner Studio authorization required or session expired.',
      code: 'STUDIO_AUTH_REQUIRED',
    });
    return;
  }
  (req as StudioAuthedRequest).studioSession = {
    sid: verified.sid,
    expiresAt: verified.expiresAt,
    idleExpiresAt: verified.idleExpiresAt,
    idleTimeoutMs: verified.idleTimeoutMs,
    rememberMe: Boolean(verified.rememberMe),
  };
  next();
}

const pendingChallenges = new Map<
  string,
  {challenge: string; mode: 'register' | 'authenticate'; rpId: string; expectedOrigin: string; expiresAt: number}
>();

interface RequestWithRawBody extends Request {
  rawBody?: string;
}

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: '15mb',
      verify: (req, _res, buf) => {
        (req as RequestWithRawBody).rawBody = buf.toString('utf8');
      },
    }),
  );
  app.use(
    express.urlencoded({
      extended: true,
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as RequestWithRawBody).rawBody = buf.toString('utf8');
      },
    }),
  );

  // Serve studio-uploaded non-executable media previews safely
  app.get('/uploads/:filename', (req, res) => {
    const rawName = path.basename(req.params.filename || '');
    if (!rawName || rawName.includes('..')) {
      res.status(400).json({error: 'Invalid file name'});
      return;
    }
    const resolved = path.resolve(UPLOADS_DIR, rawName);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({error: 'File not found'});
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolved);
  });

  // Public integration readiness summary (booleans only, never secrets)
  app.get('/api/integrations/status', (_req, res) => {
    const store = loadStore();
    const validExternalBase = validateExternalStorageBaseUrl(process.env.OWNER_STORAGE_BASE_URL);
    const status: IntegrationReadiness = {
      payhipWebhookEndpointReady: true,
      payhipVerificationMode: 'payload_and_replay_validation',
      payhipSignatureSupportedByAccount: false,
      payhipWebhookPath: '/api/webhooks/payhip',
      webhookTestStatus: store.webhookTestStatus,
      externalStorageConfigured: Boolean(validExternalBase),
      externalStorageSigningConfigured: Boolean(process.env.OWNER_STORAGE_SIGNING_SECRET?.trim()),
      externalStorageProvider: process.env.OWNER_STORAGE_PROVIDER?.trim() || '',
      studioPasskeyRpConfigured: Boolean(process.env.STUDIO_RP_ID?.trim()),
      studioPasskeyEnrolled: store.passkeys.some((pk) => Boolean(pk.publicKeyPem)),
      studioRecoveryConfigured: Boolean(
        process.env.STUDIO_OWNER_EMAIL?.trim() && process.env.STUDIO_RECOVERY_SECRET?.trim(),
      ),
      customerAuthConfigured: Boolean(FIREBASE_PROJECT.projectId),
      customerAuthProvider: FIREBASE_PROJECT.projectId
        ? 'Firebase Authentication (Email/Password + Google)'
        : '',
      customerEmailVerificationRequired: Boolean(FIREBASE_PROJECT.projectId),
      customerCloudProfilesEnabled: Boolean(
        FIREBASE_PROJECT.projectId && FIREBASE_PROJECT.firestoreDatabaseId,
      ),
      studioEnvOverride: Boolean(process.env.STUDIO_OWNER_PASSCODE?.trim()),
      studioPasswordConfigured: Boolean(
        process.env.STUDIO_OWNER_PASSCODE?.trim() || store.studioCredentialHash,
      ),
      studioGoogleAuthConfigured: Boolean(FIREBASE_PROJECT.projectId),
      authorizedOwnerGoogleEmails: store.authorizedOwnerEmails || [...DEFAULT_OWNER_EMAILS],
    };
    res.json(status);
  });

  // Public Storefront Catalog (excludes draft listings and hides paid URLs/packages)
  app.get('/api/catalog', (_req, res) => {
    const store = loadStore();
    const publicGames = store.games
      .filter((game) => game.status !== 'draft')
      .map(toPublicGame);
    res.json({games: publicGames});
  });

  // Verified Customer Session Check (verifies Firebase Auth Bearer ID token cryptographically)
  app.get('/api/customer/session', async (req, res) => {
    const token = extractBearerToken(req);
    const verified = await verifyFirebaseIdToken(token);
    if (!verified) {
      res.status(401).json({
        authenticated: false,
        emailVerified: false,
        code: 'CUSTOMER_AUTH_REQUIRED',
        message: 'Valid customer Firebase ID token required.',
      });
      return;
    }
    res.json({
      authenticated: true,
      emailVerified: verified.emailVerified,
      customer: {
        uid: verified.uid,
        email: verified.email,
        displayName: verified.displayName,
        emailVerified: verified.emailVerified,
        authProvider: verified.authProvider,
      },
    });
  });

  // Legacy customer auth routes point clearly to client Firebase Auth SDK flow (never fake login)
  app.post('/api/auth/login', (_req, res) => {
    res.status(400).json({
      configured: Boolean(FIREBASE_PROJECT.projectId),
      provider: 'Firebase Authentication',
      code: 'USE_FIREBASE_CLIENT_AUTH',
      message:
        'Customer sign-in uses Firebase Authentication in the Customer Portal and sends a verified Bearer ID token to protected API routes.',
    });
  });

  app.post('/api/auth/register', (_req, res) => {
    res.status(400).json({
      configured: Boolean(FIREBASE_PROJECT.projectId),
      provider: 'Firebase Authentication',
      code: 'USE_FIREBASE_CLIENT_AUTH',
      message:
        'Customer registration uses Firebase Authentication with email verification in the Customer Portal.',
    });
  });

  app.post('/api/auth/google', (_req, res) => {
    res.status(400).json({
      configured: Boolean(FIREBASE_PROJECT.projectId),
      provider: 'Firebase Authentication (Google)',
      code: 'USE_FIREBASE_CLIENT_AUTH',
      message:
        'Google Sign-In uses Firebase Authentication popup flow in the Customer Portal.',
    });
  });

  app.post('/api/auth/recover', (_req, res) => {
    res.status(400).json({
      configured: Boolean(FIREBASE_PROJECT.projectId),
      provider: 'Firebase Authentication',
      code: 'USE_FIREBASE_CLIENT_AUTH',
      message:
        'Password recovery uses Firebase Authentication sendPasswordResetEmail in the Customer Portal.',
    });
  });

  // Cross-device Customer Library & Protected External Storage Download Gateways
  // Verified customer Firebase Auth token + verified email MUST match verified Payhip purchases.
  app.get('/api/library/purchases', async (req, res) => {
    const token = extractBearerToken(req);
    const verified = await verifyFirebaseIdToken(token);
    if (!verified) {
      res.status(401).json({
        authenticated: false,
        emailVerified: false,
        code: 'CUSTOMER_AUTH_REQUIRED',
        purchases: [],
        unlockedGames: [],
        message: 'Sign in with your customer account to view verified Payhip purchases and downloads.',
      });
      return;
    }

    if (!verified.emailVerified || !verified.email) {
      res.status(403).json({
        authenticated: true,
        emailVerified: false,
        code: 'EMAIL_VERIFICATION_REQUIRED',
        customer: {
          uid: verified.uid,
          email: verified.email,
          displayName: verified.displayName,
          emailVerified: false,
          authProvider: verified.authProvider,
        },
        purchases: [],
        unlockedGames: [],
        message:
          'Verify your email address using the link sent to your inbox before unlocking Payhip purchases and game downloads.',
      });
      return;
    }

    const store = loadStore();
    const customerEmail = verified.email.toLowerCase();
    const matchedRecords = store.purchases.filter(
      (p) => p.customerEmail.trim().toLowerCase() === customerEmail,
    );

    const unlockedGamesMap = new Map<string, PublicGameListing>();
    const purchases: CustomerPurchaseMatch[] = matchedRecords.map((p) => {
      const resolvedGame = resolvePurchaseGame(store, p);
      const isPublicOrUpcoming = Boolean(resolvedGame && resolvedGame.status !== 'draft');
      const hasDownload = Boolean(
        resolvedGame && resolveExternalStorageDownloadTarget(resolvedGame).mode !== 'none',
      );
      if (p.status === 'verified' && resolvedGame && isPublicOrUpcoming) {
        unlockedGamesMap.set(resolvedGame.id, toPublicGame(resolvedGame));
      }
      return {
        id: p.id,
        gameId: resolvedGame?.id || p.gameId,
        gameTitle: resolvedGame?.title || p.gameTitle,
        payhipProductId: p.payhipProductId,
        payhipTransactionId: p.payhipTransactionId,
        status: p.status,
        source: p.source,
        recordedAt: p.recordedAt,
        downloadAvailable: Boolean(p.status === 'verified' && hasDownload && isPublicOrUpcoming),
      };
    });

    res.json({
      authenticated: true,
      emailVerified: true,
      customer: {
        uid: verified.uid,
        email: customerEmail,
        displayName: verified.displayName,
        emailVerified: true,
        authProvider: verified.authProvider,
      },
      purchases,
      unlockedGames: Array.from(unlockedGamesMap.values()),
    });
  });

  app.get('/api/library/download/:gameId', async (req, res) => {
    const store = loadStore();
    const game = store.games.find((g) => g.id === req.params.gameId);
    if (!game) {
      res.status(404).json({error: 'Game not found'});
      return;
    }
    if (game.status === 'draft') {
      res.status(403).json({
        entitled: false,
        code: 'GAME_UNAVAILABLE',
        message: 'This game listing is currently in draft status and unavailable for download.',
      });
      return;
    }

    const token = extractBearerToken(req);
    const verified = await verifyFirebaseIdToken(token);
    if (!verified) {
      res.status(401).json({
        entitled: false,
        code: 'CUSTOMER_AUTH_REQUIRED',
        downloadPlatforms: Array.isArray(game.downloadPlatforms) ? game.downloadPlatforms : [],
        testedInstallPlatforms: sanitizeTestedInstallPlatforms(game.testedInstallPlatforms),
        downloadFormatLabel: game.downloadFormatLabel || '',
        storageProviderLabel:
          game.storageProviderLabel || process.env.OWNER_STORAGE_PROVIDER?.trim() || '',
        message:
          'Customer sign-in is required. Sign in with the verified email you used during Payhip checkout to unlock this download.',
      });
      return;
    }

    if (!verified.emailVerified || !verified.email) {
      res.status(403).json({
        entitled: false,
        code: 'EMAIL_VERIFICATION_REQUIRED',
        downloadPlatforms: Array.isArray(game.downloadPlatforms) ? game.downloadPlatforms : [],
        testedInstallPlatforms: sanitizeTestedInstallPlatforms(game.testedInstallPlatforms),
        downloadFormatLabel: game.downloadFormatLabel || '',
        storageProviderLabel:
          game.storageProviderLabel || process.env.OWNER_STORAGE_PROVIDER?.trim() || '',
        message:
          'Email verification is required before downloads can be unlocked. Open the verification email sent to your inbox, then refresh your status.',
      });
      return;
    }

    const customerEmail = verified.email.toLowerCase();
    if (!hasVerifiedPurchaseForGame(store, customerEmail, game)) {
      const matchingOtherStatus = store.purchases.find(
        (p) =>
          p.customerEmail.trim().toLowerCase() === customerEmail &&
          doesPurchaseMatchGame(p, game),
      );
      let denialMessage = `No verified Payhip purchase of "${game.title}" was found for ${customerEmail}.`;
      if (matchingOtherStatus?.status === 'refunded') {
        denialMessage = `The Payhip order for "${game.title}" under ${customerEmail} was refunded, so download access has been revoked.`;
      } else if (matchingOtherStatus?.status === 'pending_verification') {
        denialMessage = `Your purchase record for "${game.title}" (${customerEmail}) is currently pending verification.`;
      }
      res.status(403).json({
        entitled: false,
        code: 'ENTITLEMENT_VERIFICATION_REQUIRED',
        downloadPlatforms: Array.isArray(game.downloadPlatforms) ? game.downloadPlatforms : [],
        testedInstallPlatforms: sanitizeTestedInstallPlatforms(game.testedInstallPlatforms),
        downloadFormatLabel: game.downloadFormatLabel || '',
        storageProviderLabel:
          game.storageProviderLabel || process.env.OWNER_STORAGE_PROVIDER?.trim() || '',
        message: denialMessage,
      });
      return;
    }

    const target = resolveExternalStorageDownloadTarget(game);
    if (target.mode === 'none') {
      res.status(404).json({
        entitled: true,
        packageMissing: true,
        code: 'PACKAGE_NOT_ATTACHED',
        message:
          'Your purchase is verified, but the studio has not attached a downloadable package file in owner-managed storage for this release yet.',
      });
      return;
    }

    const downloadToken = createAuthorizedDownloadToken(game.id, customerEmail);
    res.json({
      entitled: true,
      downloadUrl: `/api/downloads/authorized/${downloadToken}`,
      packageName: game.downloadPackageName || `${game.slug}.zip`,
      storageProviderLabel:
        game.storageProviderLabel || process.env.OWNER_STORAGE_PROVIDER?.trim() || '',
    });
  });

  // Short-lived authorized download delivery endpoint (Attachment download or signed external storage redirect — NEVER serves inline HTML)
  app.get('/api/downloads/authorized/:token', (req, res) => {
    const verification = verifyAuthorizedDownloadToken(req.params.token);
    if (!verification.valid) {
      res.status(403).json({
        error: 'Invalid or expired authorized download token.',
        code: 'INVALID_DOWNLOAD_TOKEN',
      });
      return;
    }
    const store = loadStore();
    const game = store.games.find((g) => g.id === verification.gameId);
    if (!game) {
      res.status(404).json({error: 'Game not found.'});
      return;
    }
    if (game.status === 'draft') {
      res.status(403).json({
        error: 'This game listing is currently in draft status and unavailable for download.',
        code: 'GAME_UNAVAILABLE',
      });
      return;
    }
    if (!hasVerifiedPurchaseForGame(store, verification.customerEmail, game)) {
      res.status(403).json({
        error: 'Verified non-refunded Payhip purchase is required for download.',
        code: 'PURCHASE_NOT_VERIFIED',
      });
      return;
    }

    const target = resolveExternalStorageDownloadTarget(game);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (target.mode === 'external' && target.targetUrl) {
      recordServerAnalyticsEvent(req, {
        type: 'download_authorized',
        gameId: game.id,
        gameTitle: game.title,
      });
      const url = new URL(target.targetUrl);
      const signingSecret = process.env.OWNER_STORAGE_SIGNING_SECRET?.trim();
      if (signingSecret) {
        const exp = Math.floor(Date.now() / 1000) + 120;
        const sig = crypto
          .createHmac('sha256', signingSecret)
          .update(`${url.pathname}:${exp}:${verification.customerEmail}`)
          .digest('hex');
        url.searchParams.set('af_exp', String(exp));
        url.searchParams.set('af_sig', sig);
      }
      res.redirect(302, url.toString());
      return;
    }

    if (target.mode === 'local_upload' && target.targetUrl) {
      const filename = path.basename(target.targetUrl);
      const resolved = path.resolve(UPLOADS_DIR, filename);
      if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
        recordServerAnalyticsEvent(req, {
          type: 'download_authorized',
          gameId: game.id,
          gameTitle: game.title,
        });
        const downloadName = path.basename(game.downloadPackageName || `${game.slug}.zip`);
        res.download(resolved, downloadName);
        return;
      }
    }

    res.status(404).json({
      error: 'No downloadable package configured in owner-managed storage for this release.',
    });
  });

  // Server-Side Payhip Webhooks (Paid, Refunded, Subscription Lifecycle)
  // Payhip's available account plan provides Webhook URLs without an API key or standalone signing secret.
  // Protections enforced: strict payload validation, product ID/key/permalink matching, 24h stale-timestamp
  // replay guard for unseen paid events, conflicting-transaction rejection, idempotency, rate limiting,
  // monotonic refund tombstones, and Firebase verified-email download authorization.
  const PAYHIP_WEBHOOK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const PAYHIP_WEBHOOK_MAX_FUTURE_MS = 15 * 60 * 1000;
  const webhookRateByIp = new Map<string, number[]>();

  function checkWebhookRateLimit(req: Request): boolean {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const recent = (webhookRateByIp.get(ip) || []).filter((ts) => now - ts < 60_000);
    if (recent.length >= 60) {
      webhookRateByIp.set(ip, recent);
      return false;
    }
    recent.push(now);
    webhookRateByIp.set(ip, recent);
    if (webhookRateByIp.size > 1000) {
      for (const [k, list] of webhookRateByIp.entries()) {
        if (list.every((ts) => now - ts >= 60_000)) {
          webhookRateByIp.delete(k);
        }
      }
    }
    return true;
  }

  function parseWebhookTimestampMs(rawDate: unknown): number | null {
    if (typeof rawDate === 'number' && Number.isFinite(rawDate)) {
      return rawDate < 1e12 ? rawDate * 1000 : rawDate;
    }
    if (typeof rawDate === 'string' && rawDate.trim()) {
      const trimmed = rawDate.trim();
      if (/^\d+(\.\d+)?$/.test(trimmed)) {
        const num = Number(trimmed);
        if (Number.isFinite(num)) {
          return num < 1e12 ? num * 1000 : num;
        }
      }
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
    return null;
  }

  function extractPayhipFields(body: Record<string, unknown>) {
    const payload =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : body;
    const rawEmail =
      (typeof payload.email === 'string' && payload.email.trim().toLowerCase()) ||
      (typeof payload.buyer_email === 'string' && payload.buyer_email.trim().toLowerCase()) ||
      (typeof payload.customer_email === 'string' && payload.customer_email.trim().toLowerCase()) ||
      '';
    const items = Array.isArray(payload.items) ? payload.items : [];
    const firstItem =
      items.length > 0 && items[0] && typeof items[0] === 'object'
        ? (items[0] as Record<string, unknown>)
        : null;

    const itemProductId =
      firstItem && typeof firstItem.product_id === 'string' ? firstItem.product_id.trim() : '';
    const itemProductKey =
      firstItem && typeof firstItem.product_key === 'string' ? firstItem.product_key.trim() : '';
    const itemPermalinkSlug =
      firstItem && typeof firstItem.product_permalink === 'string'
        ? extractPayhipCheckoutSlug(firstItem.product_permalink)
        : '';
    const topProductId =
      typeof payload.product_id === 'string' ? payload.product_id.trim() : '';
    const topProductKey =
      typeof payload.product_key === 'string' ? payload.product_key.trim() : '';

    const productCandidates = Array.from(
      new Set(
        [topProductId, topProductKey, itemProductId, itemProductKey, itemPermalinkSlug].filter(
          Boolean,
        ),
      ),
    );
    const productId = productCandidates[0] || '';

    const transactionId =
      (typeof payload.transaction_id === 'string' && payload.transaction_id.trim()) ||
      (typeof payload.sale_id === 'string' && payload.sale_id.trim()) ||
      (typeof payload.id === 'string' && payload.id.trim()) ||
      '';
    const eventTypeRaw =
      (typeof payload.type === 'string' && payload.type.trim().toLowerCase()) ||
      (typeof payload.event === 'string' && payload.event.trim().toLowerCase()) ||
      '';
    const eventTimestampMs = parseWebhookTimestampMs(
      payload.date ?? payload.timestamp ?? payload.created_at,
    );

    return {
      email: rawEmail,
      productId,
      productCandidates,
      transactionId,
      eventTypeRaw,
      eventTimestampMs,
    };
  }

  function classifyPayhipEventType(
    eventTypeRaw: string,
    defaultLifecycle?: 'paid' | 'refunded',
  ): 'paid' | 'refunded' | null {
    const ev = eventTypeRaw.trim().toLowerCase();
    if (!ev) return defaultLifecycle ?? null;
    if (
      ev === 'refunded' ||
      ev === 'refund' ||
      ev === 'subscription.deleted' ||
      ev === 'subscription.cancelled' ||
      ev === 'subscription.canceled'
    ) {
      return 'refunded';
    }
    if (ev === 'paid' || ev === 'sale' || ev === 'subscription.created') {
      return 'paid';
    }
    return null;
  }

  function isValidWebhookEmail(email: string): boolean {
    return email.length >= 5 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  function isValidWebhookTransactionId(transactionId: string): boolean {
    return (
      transactionId.length >= 2 &&
      transactionId.length <= 128 &&
      /^[A-Za-z0-9_.:-]+$/.test(transactionId)
    );
  }

  function computeWebhookPayloadHash(
    lifecycle: 'paid' | 'refunded',
    transactionId: string,
    email: string,
    productId: string,
  ): string {
    return crypto
      .createHash('sha256')
      .update(`${lifecycle}|${transactionId.trim()}|${email.trim().toLowerCase()}|${productId.trim().toLowerCase()}`)
      .digest('hex');
  }

  function recordWebhookReplayEntry(
    store: StoreState,
    lifecycle: 'paid' | 'refunded',
    transactionId: string,
    payloadHash: string,
    seenAt: string,
  ) {
    if (!transactionId) return;
    const key = `${lifecycle}:${transactionId.trim()}`;
    const list = Array.isArray(store.webhookReplayEntries) ? [...store.webhookReplayEntries] : [];
    const idx = list.findIndex((item) => item.key === key);
    const entry: WebhookReplayEntry = {
      key,
      lifecycle,
      transactionId: transactionId.trim(),
      payloadHash,
      seenAt,
    };
    if (idx >= 0) {
      list[idx] = entry;
    } else {
      list.push(entry);
    }
    store.webhookReplayEntries = list.slice(-5000);
  }

  function validatePayhipPaidCandidate(
    store: StoreState,
    fields: ReturnType<typeof extractPayhipFields>,
    nowMs: number,
  ):
    | {
        ok: true;
        matchedGame: StudioGameRecord | undefined;
        duplicate: boolean;
        existingIdx: number;
        payloadHash: string;
      }
    | {ok: false; status: number; code: string; error: string} {
    if (!isValidWebhookEmail(fields.email)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_WEBHOOK_EMAIL',
        error: 'Missing or invalid customer email in Payhip paid webhook.',
      };
    }
    if (!isValidWebhookTransactionId(fields.transactionId)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_TRANSACTION_ID',
        error: 'Missing or invalid transaction id in Payhip paid webhook.',
      };
    }
    if (!fields.productId) {
      return {
        ok: false,
        status: 400,
        code: 'MISSING_PRODUCT_ID',
        error: 'Missing Payhip product_id / product_key in paid webhook payload.',
      };
    }

    const matchedGame = findMatchingGameByPayhipCandidates(store.games, fields.productCandidates);
    const deterministicId = makeDeterministicPayhipId(fields.transactionId);
    const existingIdx = store.purchases.findIndex(
      (p) =>
        p.id === deterministicId ||
        (p.payhipTransactionId && p.payhipTransactionId.trim() === fields.transactionId),
    );
    const replayKey = `paid:${fields.transactionId}`;
    const priorReplay = (store.webhookReplayEntries || []).find((r) => r.key === replayKey);

    if (existingIdx >= 0) {
      const existing = store.purchases[existingIdx];
      const existingEmail = existing.customerEmail.trim().toLowerCase();
      const emailDiffers =
        Boolean(existingEmail) &&
        !existingEmail.endsWith('@payhip.invalid') &&
        existingEmail !== fields.email;
      const existingProd = existing.payhipProductId.trim().toLowerCase();
      const normalizedCandidates = fields.productCandidates.map((c) => c.toLowerCase());
      const productDiffers =
        Boolean(existingProd) &&
        !normalizedCandidates.includes(existingProd) &&
        !(matchedGame && existing.gameId === matchedGame.id);

      if (emailDiffers || productDiffers) {
        return {
          ok: false,
          status: 409,
          code: 'CONFLICTING_TRANSACTION_REPLAY',
          error: 'Transaction ID conflicts with an existing recorded order.',
        };
      }
    } else if (fields.eventTimestampMs !== null) {
      if (fields.eventTimestampMs > nowMs + PAYHIP_WEBHOOK_MAX_FUTURE_MS) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_WEBHOOK_TIMESTAMP',
          error: 'Webhook timestamp is too far in the future.',
        };
      }
      if (nowMs - fields.eventTimestampMs > PAYHIP_WEBHOOK_MAX_AGE_MS) {
        return {
          ok: false,
          status: 409,
          code: 'STALE_WEBHOOK_REPLAY',
          error: 'Rejected stale unseen Payhip paid webhook older than 24 hours.',
        };
      }
    }

    const resolvedProductId = matchedGame?.payhipProductId?.trim() || fields.productId;
    const payloadHash = computeWebhookPayloadHash(
      'paid',
      fields.transactionId,
      fields.email,
      resolvedProductId,
    );
    const duplicate = Boolean(
      (existingIdx >= 0 &&
        (store.purchases[existingIdx].status === 'verified' ||
          store.purchases[existingIdx].status === 'refunded')) ||
        (priorReplay && priorReplay.payloadHash === payloadHash),
    );

    return {ok: true, matchedGame, duplicate, existingIdx, payloadHash};
  }

  function processPayhipPaidEvent(req: Request, res: Response) {
    if (!checkWebhookRateLimit(req)) {
      res.status(429).json({
        accepted: false,
        code: 'WEBHOOK_RATE_LIMITED',
        message: 'Too many webhook requests received.',
      });
      return;
    }

    const bodyObj =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const fields = extractPayhipFields(bodyObj);
    const store = loadStore();
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const validation = validatePayhipPaidCandidate(store, fields, nowMs);

    if (!validation.ok) {
      res.status(validation.status).json({
        accepted: false,
        code: validation.code,
        error: validation.error,
      });
      return;
    }

    const {matchedGame, duplicate, existingIdx, payloadHash} = validation;
    const deterministicId = makeDeterministicPayhipId(fields.transactionId);
    const resolvedProductId = matchedGame?.payhipProductId?.trim() || fields.productId;
    let entry: PurchaseLedgerRecord;

    if (existingIdx >= 0) {
      const existing = store.purchases[existingIdx];
      if (existing.status === 'refunded') {
        // Never allow duplicate or retried paid webhook to re-unlock a refunded transaction
        entry = {
          ...existing,
          customerEmail:
            existing.customerEmail && !existing.customerEmail.endsWith('@payhip.invalid')
              ? existing.customerEmail
              : fields.email,
          gameId:
            existing.gameId === 'unmapped' && matchedGame ? matchedGame.id : existing.gameId,
          gameTitle:
            existing.gameId === 'unmapped' && matchedGame
              ? matchedGame.title
              : existing.gameTitle,
          payhipProductId: existing.payhipProductId || resolvedProductId,
        };
        store.purchases[existingIdx] = entry;
      } else {
        const nextStatus: PurchaseLedgerRecord['status'] =
          matchedGame || existing.gameId !== 'unmapped' ? 'verified' : 'pending_verification';
        entry = {
          ...existing,
          customerEmail: fields.email,
          gameId: matchedGame?.id || existing.gameId,
          gameTitle: matchedGame?.title || existing.gameTitle,
          payhipProductId: resolvedProductId || existing.payhipProductId,
          payhipTransactionId: fields.transactionId,
          status: nextStatus,
          source: 'payhip_webhook',
          updatedAt:
            existing.status === nextStatus ? existing.updatedAt || existing.recordedAt : nowIso,
        };
        store.purchases[existingIdx] = entry;
      }
    } else {
      entry = {
        id: deterministicId,
        customerEmail: fields.email,
        gameId: matchedGame?.id || 'unmapped',
        gameTitle: matchedGame?.title || `Payhip Product ${fields.productId}`,
        payhipProductId: resolvedProductId,
        payhipTransactionId: fields.transactionId,
        status: matchedGame ? 'verified' : 'pending_verification',
        source: 'payhip_webhook',
        recordedAt: nowIso,
        updatedAt: nowIso,
      };
      store.purchases.unshift(entry);
    }

    recordWebhookReplayEntry(store, 'paid', fields.transactionId, payloadHash, nowIso);
    store.webhookTestStatus = {
      tested: true,
      verified: false,
      localSelfCheckPassed: store.webhookTestStatus.localSelfCheckPassed ?? false,
      liveDeliveryReceived: true,
      lastTestedAt: nowIso,
      lastEventType: 'paid',
      lastMessage:
        entry.status === 'refunded'
          ? `Ignored duplicate Payhip paid webhook for already-refunded order (${fields.transactionId}).`
          : duplicate
            ? `Idempotent duplicate Payhip paid webhook handled (${fields.transactionId}) for ${entry.gameTitle}.`
            : matchedGame
              ? `Received Payhip paid webhook for ${entry.gameTitle} (payload, replay, and product-match validated; no Payhip API key signature available).`
              : `Received Payhip paid webhook for unmapped product ${fields.productId}; saved as pending verification until mapped in Studio.`,
    };
    saveStore(store);
    res.status(200).json({
      accepted: true,
      duplicate,
      refunded: entry.status === 'refunded',
      purchaseId: entry.id,
      status: entry.status,
      unlocked: entry.status === 'verified',
    });
  }

  function processPayhipRefundedEvent(req: Request, res: Response) {
    if (!checkWebhookRateLimit(req)) {
      res.status(429).json({
        accepted: false,
        code: 'WEBHOOK_RATE_LIMITED',
        message: 'Too many webhook requests received.',
      });
      return;
    }

    const bodyObj =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const fields = extractPayhipFields(bodyObj);
    const hasTxn = Boolean(fields.transactionId);
    const hasEmailAndProd = Boolean(
      isValidWebhookEmail(fields.email) && fields.productId,
    );
    if (hasTxn && !isValidWebhookTransactionId(fields.transactionId)) {
      res.status(400).json({error: 'Invalid transaction_id in Payhip refund webhook.'});
      return;
    }
    if (!hasTxn && !hasEmailAndProd) {
      res.status(400).json({
        error: 'Missing transaction_id (or valid email + product_id) in Payhip refund webhook.',
      });
      return;
    }

    const store = loadStore();
    const nowIso = new Date().toISOString();
    const normalizedCandidates = fields.productCandidates.map((c) => c.toLowerCase());
    const deterministicId = fields.transactionId
      ? makeDeterministicPayhipId(fields.transactionId)
      : '';
    let updated = 0;
    let alreadyRefunded = 0;

    store.purchases = store.purchases.map((p) => {
      const matchesTxn = Boolean(
        fields.transactionId &&
          (p.id === deterministicId ||
            (p.payhipTransactionId && p.payhipTransactionId.trim() === fields.transactionId)),
      );
      const matchesOrder = Boolean(
        !fields.transactionId &&
          fields.email &&
          normalizedCandidates.length > 0 &&
          p.customerEmail.trim().toLowerCase() === fields.email &&
          normalizedCandidates.includes(p.payhipProductId.trim().toLowerCase()),
      );
      if (matchesTxn || matchesOrder) {
        if (p.status === 'refunded') {
          alreadyRefunded += 1;
          return p;
        }
        updated += 1;
        return {
          ...p,
          status: 'refunded',
          source: 'payhip_webhook',
          updatedAt: nowIso,
          refundedAt: nowIso,
        };
      }
      return p;
    });

    // If refund arrives out-of-order (before paid webhook or before cloud hydration), create a refunded tombstone
    if (updated === 0 && alreadyRefunded === 0 && fields.transactionId) {
      const matchedGame = findMatchingGameByPayhipCandidates(
        store.games,
        fields.productCandidates,
      );
      store.purchases.unshift({
        id: deterministicId,
        customerEmail: fields.email || 'refunded-order@payhip.invalid',
        gameId: matchedGame?.id || 'unmapped',
        gameTitle:
          matchedGame?.title ||
          (fields.productId ? `Payhip Product ${fields.productId}` : 'Refunded Payhip Order'),
        payhipProductId: matchedGame?.payhipProductId || fields.productId,
        payhipTransactionId: fields.transactionId,
        status: 'refunded',
        source: 'payhip_webhook',
        recordedAt: nowIso,
        updatedAt: nowIso,
        refundedAt: nowIso,
      });
      updated = 1;
    }

    if (fields.transactionId) {
      const payloadHash = computeWebhookPayloadHash(
        'refunded',
        fields.transactionId,
        fields.email,
        fields.productId,
      );
      recordWebhookReplayEntry(store, 'refunded', fields.transactionId, payloadHash, nowIso);
    }

    store.webhookTestStatus = {
      tested: true,
      verified: false,
      localSelfCheckPassed: store.webhookTestStatus.localSelfCheckPassed ?? false,
      liveDeliveryReceived: true,
      lastTestedAt: nowIso,
      lastEventType: 'refunded',
      lastMessage:
        updated === 0 && alreadyRefunded > 0
          ? `Idempotent duplicate Payhip refund webhook handled; ${alreadyRefunded} order(s) already revoked.`
          : `Processed Payhip refund webhook and revoked ${updated} record(s).`,
    };
    saveStore(store);
    res.status(200).json({
      accepted: true,
      duplicate: updated === 0 && alreadyRefunded > 0,
      revokedCount: updated,
      alreadyRefundedCount: alreadyRefunded,
    });
  }

  // Unified Payhip Webhook URL (handles paid, refunded, subscription.created, subscription.deleted)
  app.post('/api/webhooks/payhip', (req, res) => {
    const bodyObj =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const {eventTypeRaw} = extractPayhipFields(bodyObj);
    const classification = classifyPayhipEventType(eventTypeRaw, 'paid');
    if (classification === 'refunded') {
      processPayhipRefundedEvent(req, res);
      return;
    }
    if (classification === 'paid') {
      processPayhipPaidEvent(req, res);
      return;
    }
    res.status(400).json({error: `Unsupported Payhip webhook event type: ${eventTypeRaw}`});
  });

  app.post('/api/webhooks/payhip/paid', processPayhipPaidEvent);
  app.post('/api/webhooks/payhip/refunded', processPayhipRefundedEvent);

  // Protected Owner Studio non-mutating self-check of Payhip webhook validation, product matching, replay guard & refund routing
  app.post('/api/studio/payhip/test-webhook', requireStudioAuth, (_req, res) => {
    const store = loadStore();
    const nowMs = Date.now();
    const testedAt = new Date(nowMs).toISOString();
    const selftestTxn = `selftest_${crypto.randomUUID()}`;

    const samplePaidFields = extractPayhipFields({
      type: 'paid',
      email: 'webhook-selftest@adventureforge.invalid',
      date: Math.floor(nowMs / 1000),
      id: selftestTxn,
      items: [{product_id: '999999', product_key: 'selftest', quantity: '1'}],
    });
    const validPaidCheck = validatePayhipPaidCandidate(store, samplePaidFields, nowMs);

    const stalePaidFields = extractPayhipFields({
      type: 'paid',
      email: 'webhook-selftest@adventureforge.invalid',
      date: Math.floor((nowMs - 48 * 60 * 60 * 1000) / 1000),
      id: `${selftestTxn}_stale`,
      items: [{product_id: '999999', product_key: 'selftest', quantity: '1'}],
    });
    const staleRejectedCheck = validatePayhipPaidCandidate(store, stalePaidFields, nowMs);

    const badEmailFields = extractPayhipFields({
      type: 'paid',
      email: 'not-an-email',
      date: Math.floor(nowMs / 1000),
      id: `${selftestTxn}_bad_email`,
      product_id: 'selftest',
    });
    const badEmailRejectedCheck = validatePayhipPaidCandidate(store, badEmailFields, nowMs);

    const refundRoutingOk =
      classifyPayhipEventType('refunded') === 'refunded' &&
      classifyPayhipEventType('subscription.deleted') === 'refunded' &&
      classifyPayhipEventType('paid') === 'paid' &&
      classifyPayhipEventType('subscription.created') === 'paid';

    const passedAll =
      validPaidCheck.ok &&
      !staleRejectedCheck.ok &&
      !badEmailRejectedCheck.ok &&
      refundRoutingOk;

    const status: WebhookTestStatus = {
      tested: true,
      verified: false,
      localSelfCheckPassed: passedAll,
      liveDeliveryReceived: store.webhookTestStatus.liveDeliveryReceived ?? false,
      lastTestedAt: testedAt,
      lastEventType: 'paid',
      lastMessage: passedAll
        ? 'Local handler self-check passed: payload validation, product-key parsing, stale replay rejection, and refund/cancellation routing work. Send a real Payhip checkout or refund to confirm live delivery.'
        : 'Local webhook handler self-check failed validation checks.',
    };
    store.webhookTestStatus = status;
    saveStore(store);
    res.status(200).json({webhookTestStatus: status});
  });

  // Private Owner Studio Authentication (Strictly separated from customer accounts)
  app.post('/api/studio/claim', (_req, res) => {
    res.status(403).json({
      error: 'Public owner registration is disabled. Use first-time setup or sign in with your owner credentials.',
      code: 'PUBLIC_OWNER_REGISTRATION_DISABLED',
    });
  });

  // First-time Owner Studio password initialization (allowed ONLY when no passcode or hash exists yet)
  app.post('/api/studio/setup', (req, res) => {
    const envPasscode = process.env.STUDIO_OWNER_PASSCODE?.trim();
    const store = loadStore();
    if (envPasscode || store.studioCredentialHash) {
      res.status(409).json({
        error: 'An Owner Studio password is already configured. Sign in with your password instead.',
        code: 'OWNER_PASSWORD_ALREADY_SET',
      });
      return;
    }

    const rawPassword =
      typeof req.body?.password === 'string'
        ? req.body.password
        : typeof req.body?.passcode === 'string'
          ? req.body.passcode
          : '';
    const password = rawPassword.trim();
    const rememberMe = req.body?.rememberMe !== false;

    if (password.length < 6) {
      res.status(400).json({error: 'Choose an owner password of at least 6 characters.'});
      return;
    }

    store.studioCredentialHash = hashPasscode(password);
    saveStore(store);
    clearAuthFailures(req);

    res.status(201).json({
      setupComplete: true,
      ...createStudioSession(store.studioSessionVersion, rememberMe),
    });
  });

  app.post('/api/studio/login', (req, res) => {
    if (isAuthRateLimited(req)) {
      res.status(429).json({
        error: 'Too many failed owner sign-in attempts. Wait 15 minutes and try again.',
      });
      return;
    }
    const password =
      typeof req.body?.password === 'string'
        ? req.body.password
        : typeof req.body?.passcode === 'string'
          ? req.body.passcode
          : '';
    const rememberMe = req.body?.rememberMe !== false;
    if (!password) {
      res.status(400).json({error: 'Owner password is required.'});
      return;
    }

    const envPasscode = process.env.STUDIO_OWNER_PASSCODE?.trim();
    const store = loadStore();

    if (envPasscode) {
      const matched =
        timingSafeEqualString(password, envPasscode) ||
        timingSafeEqualString(password.trim(), envPasscode);
      if (!matched) {
        recordAuthFailure(req);
        res.status(401).json({error: 'Owner password did not match. Check your spelling or STUDIO_OWNER_PASSCODE secret.'});
        return;
      }
      clearAuthFailures(req);
      res.json(createStudioSession(store.studioSessionVersion, rememberMe));
      return;
    }

    if (!store.studioCredentialHash) {
      res.status(503).json({
        code: 'OWNER_PASSWORD_NOT_SET',
        error: 'No owner password has been set yet. Set your password below to enter Owner Studio.',
      });
      return;
    }

    const matched =
      verifyPasscode(password, store.studioCredentialHash) ||
      verifyPasscode(password.trim(), store.studioCredentialHash);
    if (!matched) {
      recordAuthFailure(req);
      res.status(401).json({error: 'Owner password did not match. Try again or use Recover Password.'});
      return;
    }

    clearAuthFailures(req);
    res.json(createStudioSession(store.studioSessionVersion, rememberMe));
  });

  // Google Sign-In for Owner Studio:
  // Cryptographically verifies Google/Firebase ID token server-side using public x509 certs.
  // Never trusts client-supplied email alone.
  app.post('/api/studio/google-login', async (req, res) => {
    if (isAuthRateLimited(req)) {
      res.status(429).json({
        error: 'Too many failed sign-in attempts. Wait 15 minutes and try again.',
      });
      return;
    }

    const idToken =
      typeof req.body?.idToken === 'string'
        ? req.body.idToken.trim()
        : extractBearerToken(req);
    const rememberMe = req.body?.rememberMe !== false;

    if (!idToken) {
      res.status(400).json({
        error: 'Google ID token is required.',
        code: 'ID_TOKEN_REQUIRED',
      });
      return;
    }

    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified || !verified.email) {
      recordAuthFailure(req);
      res.status(401).json({
        error: 'Unable to cryptographically verify Google sign-in. Please try again.',
        code: 'GOOGLE_TOKEN_INVALID',
      });
      return;
    }

    if (!verified.emailVerified) {
      res.status(403).json({
        error: 'Your Google account email must be verified.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }

    const store = loadStore();
    const authorized = isAuthorizedOwnerEmail(verified.email, store);

    if (!authorized) {
      recordAuthFailure(req);
      res.status(403).json({
        error: `Google account (${verified.email}) is not authorized for Owner Studio administration.`,
        code: 'OWNER_ACCESS_DENIED',
        email: verified.email,
        displayName: verified.displayName,
        isOwner: false,
        role: 'customer',
        message:
          'This Google account is signed in as a Customer. To access Owner Studio, sign in with an authorized owner Google account.',
      });
      return;
    }

    clearAuthFailures(req);
    const session = createStudioSession(store.studioSessionVersion, rememberMe);
    res.json({
      success: true,
      role: 'owner',
      isOwner: true,
      email: verified.email,
      displayName: verified.displayName,
      ...session,
    });
  });

  // Unified Google Authentication Endpoint for both Owners and Customers:
  // Returns isOwner: true + studioSession if authorized owner;
  // returns isOwner: false + role: 'customer' if verified customer.
  app.post('/api/auth/google-authenticate', async (req, res) => {
    const idToken =
      typeof req.body?.idToken === 'string'
        ? req.body.idToken.trim()
        : extractBearerToken(req);
    const rememberMe = req.body?.rememberMe !== false;

    if (!idToken) {
      res.status(400).json({
        error: 'Google ID token is required.',
        code: 'ID_TOKEN_REQUIRED',
      });
      return;
    }

    const verified = await verifyFirebaseIdToken(idToken);
    if (!verified || !verified.email) {
      res.status(401).json({
        error: 'Unable to cryptographically verify Google sign-in. Please try again.',
        code: 'GOOGLE_TOKEN_INVALID',
      });
      return;
    }

    const store = loadStore();
    const authorized = isAuthorizedOwnerEmail(verified.email, store);

    if (authorized && verified.emailVerified) {
      clearAuthFailures(req);
      const session = createStudioSession(store.studioSessionVersion, rememberMe);
      res.json({
        authenticated: true,
        role: 'owner',
        isOwner: true,
        email: verified.email,
        displayName: verified.displayName,
        session,
      });
    } else {
      res.json({
        authenticated: true,
        role: 'customer',
        isOwner: false,
        email: verified.email,
        displayName: verified.displayName,
        message: 'Signed in successfully with Google as Customer.',
      });
    }
  });

  // Authorized Owner Google Emails Management (Protected by requireStudioAuth)
  app.get('/api/studio/authorized-emails', requireStudioAuth, (_req, res) => {
    const store = loadStore();
    res.json({
      emails: store.authorizedOwnerEmails || [...DEFAULT_OWNER_EMAILS],
    });
  });

  app.post('/api/studio/authorized-emails', requireStudioAuth, (req, res) => {
    const emailsRaw = req.body?.emails;
    if (!Array.isArray(emailsRaw)) {
      res.status(400).json({error: 'Array of email strings is required.'});
      return;
    }
    const store = loadStore();
    const normalized = Array.from(
      new Set(
        emailsRaw
          .filter((e): e is string => typeof e === 'string')
          .map((e) => e.trim().toLowerCase())
          .filter((e) => e.includes('@') && e.length <= 128),
      ),
    );
    if (normalized.length === 0) {
      res.status(400).json({error: 'At least one valid owner email is required.'});
      return;
    }
    store.authorizedOwnerEmails = normalized;
    saveStore(store);
    res.json({
      success: true,
      emails: store.authorizedOwnerEmails,
    });
  });

  app.get('/api/studio/session', requireStudioAuth, (req, res) => {
    const sess = (req as StudioAuthedRequest).studioSession!;
    res.json({
      authenticated: true,
      expiresAt: sess.expiresAt,
      idleExpiresAt: sess.idleExpiresAt,
      idleTimeoutMs: sess.idleTimeoutMs,
      rememberMe: sess.rememberMe,
    });
  });

  app.post('/api/studio/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    revokeStudioToken(token);
    res.json({loggedOut: true});
  });

  // Owner Password Recovery (Verified out-of-band via server secrets STUDIO_OWNER_EMAIL + STUDIO_RECOVERY_SECRET)
  app.post('/api/studio/recover', (req, res) => {
    if (isAuthRateLimited(req)) {
      res.status(429).json({
        error: 'Too many recovery attempts. Wait 15 minutes and try again.',
      });
      return;
    }
    const configuredEmail = process.env.STUDIO_OWNER_EMAIL?.trim().toLowerCase() || '';
    const configuredSecret = process.env.STUDIO_RECOVERY_SECRET?.trim() || '';
    if (!configuredEmail || !configuredSecret) {
      res.status(501).json({
        recovered: false,
        code: 'OWNER_RECOVERY_NOT_CONFIGURED',
        error:
          'Automated owner recovery requires configuring STUDIO_OWNER_EMAIL and STUDIO_RECOVERY_SECRET in server Secrets. Alternatively, update STUDIO_OWNER_PASSCODE directly in server Secrets.',
      });
      return;
    }

    if (process.env.STUDIO_OWNER_PASSCODE?.trim()) {
      res.status(409).json({
        recovered: false,
        code: 'MANAGED_BY_SERVER_SECRET',
        error:
          'Owner password is currently managed by STUDIO_OWNER_PASSCODE in server Secrets. Update STUDIO_OWNER_PASSCODE directly in server Secrets to rotate it.',
      });
      return;
    }

    const ownerEmail =
      typeof req.body?.ownerEmail === 'string' ? req.body.ownerEmail.trim().toLowerCase() : '';
    const recoveryKey =
      typeof req.body?.recoveryKey === 'string' ? req.body.recoveryKey.trim() : '';
    const rawNewPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

    if (!ownerEmail || !recoveryKey || rawNewPassword.length < 6) {
      res.status(400).json({
        error: 'Owner email, server recovery key, and a new password (minimum 6 characters) are required.',
      });
      return;
    }

    const emailOk = timingSafeEqualString(ownerEmail, configuredEmail);
    const keyOk = timingSafeEqualString(recoveryKey, configuredSecret);
    if (!emailOk || !keyOk) {
      recordAuthFailure(req);
      res.status(401).json({error: 'Owner recovery verification failed.'});
      return;
    }

    clearAuthFailures(req);
    const store = loadStore();
    store.studioCredentialHash = hashPasscode(rawNewPassword);
    store.studioSessionVersion += 1;
    activeStudioSessions.clear();
    saveStore(store);

    res.json({
      recovered: true,
      message: 'Owner Studio password updated and all prior sessions signed out. You can now sign in.',
    });
  });

  app.post('/api/studio/change-password', requireStudioAuth, (req, res) => {
    if (process.env.STUDIO_OWNER_PASSCODE?.trim()) {
      res.status(409).json({
        error:
          'Owner password is managed by STUDIO_OWNER_PASSCODE in server Secrets. Update it in server Secrets.',
      });
      return;
    }
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';

    if (!currentPassword || newPassword.length < 6) {
      res.status(400).json({
        error: 'Current password and a new password (minimum 6 characters) are required.',
      });
      return;
    }

    const store = loadStore();
    const currentValid =
      store.studioCredentialHash &&
      (verifyPasscode(currentPassword, store.studioCredentialHash) ||
        verifyPasscode(currentPassword.trim(), store.studioCredentialHash));
    if (!currentValid) {
      res.status(401).json({error: 'Current owner password is incorrect.'});
      return;
    }

    store.studioCredentialHash = hashPasscode(newPassword);
    store.studioSessionVersion += 1;
    activeStudioSessions.clear();
    saveStore(store);

    const sess = (req as StudioAuthedRequest).studioSession;
    const nextSession = createStudioSession(store.studioSessionVersion, sess?.rememberMe ?? true);
    res.json({
      changed: true,
      ...nextSession,
    });
  });

  // WebAuthn / Face ID / Touch ID Passkey Challenge, Enrollment & Cryptographic Verification (Never stores biometrics)
  function getExpectedOrigin(req: Request): string {
    const envOrigin = process.env.STUDIO_ORIGIN?.trim();
    if (envOrigin) return envOrigin.replace(/\/+$/, '');
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (reqOrigin) return reqOrigin.replace(/\/+$/, '');
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || req.hostname;
    return `${proto}://${host}`;
  }

  function getExpectedRpId(req: Request): string {
    const envRp = process.env.STUDIO_RP_ID?.trim();
    if (envRp) return envRp;
    const hostHeader = (req.headers['x-forwarded-host'] as string) || req.headers.host || '';
    const hostNoPort = hostHeader.split(':')[0]?.trim();
    return hostNoPort || req.hostname;
  }

  app.post('/api/studio/webauthn/challenge', (req, res) => {
    const mode = req.body?.mode === 'register' ? 'register' : 'authenticate';
    if (mode === 'register') {
      const authHeader = req.headers.authorization;
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
      if (!verifyAndTouchStudioToken(token).valid) {
        res.status(401).json({error: 'Sign in to Owner Studio before registering a device passkey.'});
        return;
      }
    }
    const challenge = crypto.randomBytes(32).toString('base64url');
    const challengeId = crypto.randomUUID();
    const rpId = getExpectedRpId(req);
    const expectedOrigin = getExpectedOrigin(req);
    pendingChallenges.set(challengeId, {
      challenge,
      mode,
      rpId,
      expectedOrigin,
      expiresAt: Date.now() + 1000 * 60 * 5,
    });
    const store = loadStore();
    res.json({
      challengeId,
      challenge,
      rpId,
      rpName: 'Adventure Forge Owner Studio',
      allowCredentialIds:
        mode === 'authenticate'
          ? store.passkeys.filter((p) => Boolean(p.publicKeyPem)).map((p) => p.credentialId)
          : store.passkeys.map((p) => p.credentialId),
      rpConfiguredInEnv: Boolean(process.env.STUDIO_RP_ID?.trim()),
    });
  });

  app.post('/api/studio/webauthn/register', requireStudioAuth, (req, res) => {
    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const credentialId = typeof req.body?.credentialId === 'string' ? req.body.credentialId.trim() : '';
    const clientDataJSONB64 =
      typeof req.body?.clientDataJSON === 'string' ? req.body.clientDataJSON : '';
    const publicKeySpkiB64 =
      typeof req.body?.publicKeySpki === 'string' ? req.body.publicKeySpki : '';
    const label =
      typeof req.body?.label === 'string' ? req.body.label.trim().slice(0, 64) : 'Owner Device Passkey';
    const transports = Array.isArray(req.body?.transports)
      ? req.body.transports.filter((t: unknown): t is string => typeof t === 'string')
      : [];

    const entry = pendingChallenges.get(challengeId);
    if (!entry || entry.mode !== 'register' || entry.expiresAt < Date.now()) {
      res.status(400).json({error: 'Passkey registration challenge expired or invalid.'});
      return;
    }
    pendingChallenges.delete(challengeId);

    if (!credentialId || !clientDataJSONB64 || !publicKeySpkiB64) {
      res.status(400).json({
        error: 'Passkey credential ID, clientDataJSON, and SPKI public key are required for registration.',
      });
      return;
    }

    try {
      const clientData = JSON.parse(
        Buffer.from(clientDataJSONB64, 'base64url').toString('utf8'),
      ) as {type?: string; challenge?: string; origin?: string};
      if (
        clientData.type !== 'webauthn.create' ||
        clientData.challenge !== entry.challenge ||
        clientData.origin?.replace(/\/+$/, '') !== entry.expectedOrigin
      ) {
        res.status(400).json({error: 'Passkey registration clientData validation failed.'});
        return;
      }

      const spkiBuf = Buffer.from(publicKeySpkiB64, 'base64url');
      const keyObj = crypto.createPublicKey({key: spkiBuf, format: 'der', type: 'spki'});
      const publicKeyPem = keyObj.export({format: 'pem', type: 'spki'}).toString();

      const store = loadStore();
      const existingIdx = store.passkeys.findIndex((p) => p.credentialId === credentialId);
      const record: StoredPasskeyMeta = {
        credentialId,
        label: label || 'Owner Device Passkey',
        publicKeyPem,
        signCount: 0,
        createdAt: new Date().toISOString(),
        transports,
      };
      if (existingIdx >= 0) {
        store.passkeys[existingIdx] = record;
      } else {
        store.passkeys.push(record);
      }
      saveStore(store);

      res.status(201).json({
        passkeys: store.passkeys.map(({credentialId: cid, label: lbl, createdAt, transports: tr}) => ({
          credentialId: cid,
          label: lbl,
          createdAt,
          transports: tr,
        })),
      });
    } catch {
      res.status(400).json({error: 'Invalid WebAuthn passkey public key or registration payload.'});
    }
  });

  app.delete('/api/studio/webauthn/:credentialId', requireStudioAuth, (req, res) => {
    const cid = typeof req.params.credentialId === 'string' ? req.params.credentialId : '';
    const store = loadStore();
    store.passkeys = store.passkeys.filter((p) => p.credentialId !== cid);
    saveStore(store);
    res.json({
      passkeys: store.passkeys.map(({credentialId, label, createdAt, transports}) => ({
        credentialId,
        label,
        createdAt,
        transports,
      })),
    });
  });

  app.post('/api/studio/webauthn/verify', (req, res) => {
    if (isAuthRateLimited(req)) {
      res.status(429).json({error: 'Too many passkey attempts. Wait 15 minutes and try again.'});
      return;
    }

    const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : '';
    const credentialId = typeof req.body?.credentialId === 'string' ? req.body.credentialId.trim() : '';
    const clientDataJSONB64 =
      typeof req.body?.clientDataJSON === 'string' ? req.body.clientDataJSON : '';
    const authenticatorDataB64 =
      typeof req.body?.authenticatorData === 'string' ? req.body.authenticatorData : '';
    const signatureB64 =
      typeof req.body?.signature === 'string' ? req.body.signature : '';

    const entry = pendingChallenges.get(challengeId);
    if (!entry || entry.mode !== 'authenticate' || entry.expiresAt < Date.now()) {
      res.status(400).json({error: 'Passkey sign-in challenge expired. Try again.'});
      return;
    }
    pendingChallenges.delete(challengeId);

    if (!credentialId || !clientDataJSONB64 || !authenticatorDataB64 || !signatureB64) {
      res.status(400).json({error: 'Incomplete passkey assertion payload.'});
      return;
    }

    const store = loadStore();
    const passkeyIdx = store.passkeys.findIndex((p) => p.credentialId === credentialId);
    if (passkeyIdx === -1) {
      recordAuthFailure(req);
      res.status(401).json({error: 'Unrecognized passkey credential.'});
      return;
    }
    const storedPasskey = store.passkeys[passkeyIdx];
    if (!storedPasskey.publicKeyPem) {
      res.status(400).json({
        error: 'This passkey was registered without a public key. Sign in with password and re-register your passkey.',
      });
      return;
    }

    try {
      const clientDataBuf = Buffer.from(clientDataJSONB64, 'base64url');
      const clientData = JSON.parse(clientDataBuf.toString('utf8')) as {
        type?: string;
        challenge?: string;
        origin?: string;
      };
      if (
        clientData.type !== 'webauthn.get' ||
        clientData.challenge !== entry.challenge ||
        clientData.origin?.replace(/\/+$/, '') !== entry.expectedOrigin
      ) {
        recordAuthFailure(req);
        res.status(401).json({error: 'Passkey origin or challenge verification failed.'});
        return;
      }

      const authDataBuf = Buffer.from(authenticatorDataB64, 'base64url');
      if (authDataBuf.length < 37) {
        recordAuthFailure(req);
        res.status(401).json({error: 'Invalid authenticator data length.'});
        return;
      }

      const rpIdHash = authDataBuf.subarray(0, 32);
      const expectedRpIdHash = crypto.createHash('sha256').update(entry.rpId).digest();
      if (!crypto.timingSafeEqual(rpIdHash, expectedRpIdHash)) {
        recordAuthFailure(req);
        res.status(401).json({error: 'Passkey RP ID verification failed.'});
        return;
      }

      const flags = authDataBuf[32];
      const userPresent = (flags & 0x01) !== 0;
      const userVerified = (flags & 0x04) !== 0;
      if (!userPresent || !userVerified) {
        recordAuthFailure(req);
        res.status(401).json({error: 'Device biometric / user verification check was not satisfied.'});
        return;
      }

      const signCount = authDataBuf.readUInt32BE(33);
      const prevCount = storedPasskey.signCount ?? 0;
      if (prevCount > 0 && signCount > 0 && signCount <= prevCount) {
        recordAuthFailure(req);
        res.status(401).json({error: 'Passkey counter validation failed.'});
        return;
      }

      const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
      const signedData = Buffer.concat([authDataBuf, clientDataHash]);
      const signatureBuf = Buffer.from(signatureB64, 'base64url');
      const verified = crypto.verify('sha256', signedData, storedPasskey.publicKeyPem, signatureBuf);

      if (!verified) {
        recordAuthFailure(req);
        res.status(401).json({error: 'Passkey cryptographic signature verification failed.'});
        return;
      }

      clearAuthFailures(req);
      if (signCount > prevCount) {
        store.passkeys[passkeyIdx] = {...storedPasskey, signCount};
        saveStore(store);
      }

      res.json(createStudioSession(store.studioSessionVersion));
    } catch {
      recordAuthFailure(req);
      res.status(401).json({error: 'Passkey assertion verification failed.'});
    }
  });

  // Protected Owner Studio API Routes (never expose publicKeyPem to client)
  app.get('/api/studio/games', requireStudioAuth, (_req, res) => {
    const store = loadStore();
    res.json({
      games: store.games,
      purchases: store.purchases,
      passkeys: store.passkeys.map(({credentialId, label, createdAt, transports}) => ({
        credentialId,
        label,
        createdAt,
        transports,
      })),
    });
  });

  app.post('/api/studio/games', requireStudioAuth, (req, res) => {
    const store = loadStore();
    const body = req.body ?? {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      res.status(400).json({error: 'Game title is required.'});
      return;
    }
    const slugBase = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'untitled-game';
    const id = `${slugBase}-${crypto.randomBytes(3).toString('hex')}`;
    const newGame: StudioGameRecord = {
      id,
      slug: id,
      title,
      tagline: typeof body.tagline === 'string' ? body.tagline.trim() : '',
      category:
        body.category === 'Simulation' ||
        body.category === 'Survival Adventure' ||
        body.category === 'Upcoming Release' ||
        body.category === 'Exclusive Vault'
          ? body.category
          : 'Simulation',
      status: body.status === 'published' || body.status === 'upcoming' ? body.status : 'draft',
      featured: Boolean(body.featured),
      vaultExclusive: Boolean(body.vaultExclusive),
      description: typeof body.description === 'string' ? body.description.trim() : '',
      coverImage: sanitizeSafeUrl(body.coverImage),
      heroImage: sanitizeSafeUrl(body.heroImage),
      screenshots: Array.isArray(body.screenshots)
        ? body.screenshots.map(sanitizeSafeUrl).filter(Boolean)
        : [],
      trailerUrl: sanitizeSafeUrl(body.trailerUrl),
      trailerPoster: sanitizeSafeUrl(body.trailerPoster),
      pricePlaceholder:
        typeof body.pricePlaceholder === 'string' ? body.pricePlaceholder.trim() : '',
      availabilityPlaceholder:
        typeof body.availabilityPlaceholder === 'string'
          ? body.availabilityPlaceholder.trim()
          : '',
      versionPlaceholder:
        typeof body.versionPlaceholder === 'string' ? body.versionPlaceholder.trim() : '',
      releasePlaceholder:
        typeof body.releasePlaceholder === 'string' ? body.releasePlaceholder.trim() : '',
      supportedDevices: Array.isArray(body.supportedDevices) ? body.supportedDevices : [],
      payhipProductId: typeof body.payhipProductId === 'string' ? body.payhipProductId.trim() : '',
      payhipCheckoutUrl: sanitizeSafeUrl(body.payhipCheckoutUrl),
      externalStoragePath: sanitizeExternalStoragePath(body.externalStoragePath),
      storageProviderLabel:
        typeof body.storageProviderLabel === 'string' ? body.storageProviderLabel.trim() : '',
      downloadPackageUrl: sanitizeSafeUrl(body.downloadPackageUrl),
      downloadPackageName:
        typeof body.downloadPackageName === 'string' ? body.downloadPackageName.trim() : '',
      downloadPlatforms: Array.isArray(body.downloadPlatforms)
        ? body.downloadPlatforms.filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
        : [],
      testedInstallPlatforms: sanitizeTestedInstallPlatforms(body.testedInstallPlatforms),
      downloadFormatLabel:
        typeof body.downloadFormatLabel === 'string' ? body.downloadFormatLabel.trim() : '',
      editorialBadge:
        body.editorialBadge === 'game_of_the_week' ||
        body.editorialBadge === 'game_of_the_month' ||
        body.editorialBadge === 'game_of_the_year'
          ? body.editorialBadge
          : 'none',
      hasPayhipConfig: false,
      hasDownloadPackage: false,
      updatedAt: new Date().toISOString(),
    };
    newGame.hasPayhipConfig = Boolean(newGame.payhipCheckoutUrl && newGame.payhipProductId);
    newGame.hasDownloadPackage = Boolean(newGame.externalStoragePath || newGame.downloadPackageUrl);

    store.games.unshift(newGame);
    reconcileUnmappedPurchasesForGame(store, newGame);
    saveStore(store);
    res.status(201).json({game: newGame});
  });

  app.put('/api/studio/games/:id', requireStudioAuth, (req, res) => {
    const store = loadStore();
    const index = store.games.findIndex((g) => g.id === req.params.id);
    if (index === -1) {
      res.status(404).json({error: 'Game not found.'});
      return;
    }
    const existing = store.games[index];
    const body = req.body ?? {};
    const updated: StudioGameRecord = {
      ...existing,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title,
      tagline: typeof body.tagline === 'string' ? body.tagline.trim() : existing.tagline,
      category:
        body.category === 'Simulation' ||
        body.category === 'Survival Adventure' ||
        body.category === 'Upcoming Release' ||
        body.category === 'Exclusive Vault'
          ? body.category
          : existing.category,
      status:
        body.status === 'published' || body.status === 'upcoming' || body.status === 'draft'
          ? body.status
          : existing.status,
      featured: typeof body.featured === 'boolean' ? body.featured : existing.featured,
      vaultExclusive:
        typeof body.vaultExclusive === 'boolean' ? body.vaultExclusive : existing.vaultExclusive,
      description:
        typeof body.description === 'string' ? body.description.trim() : existing.description,
      coverImage: sanitizeSafeUrl(body.coverImage) || existing.coverImage,
      heroImage: sanitizeSafeUrl(body.heroImage) || existing.heroImage,
      screenshots: Array.isArray(body.screenshots)
        ? body.screenshots.map(sanitizeSafeUrl).filter(Boolean)
        : existing.screenshots,
      trailerUrl:
        typeof body.trailerUrl === 'string'
          ? body.trailerUrl.trim() === ''
            ? ''
            : sanitizeSafeUrl(body.trailerUrl)
          : existing.trailerUrl,
      trailerPoster: sanitizeSafeUrl(body.trailerPoster) || existing.trailerPoster,
      pricePlaceholder:
        typeof body.pricePlaceholder === 'string'
          ? body.pricePlaceholder.trim()
          : existing.pricePlaceholder,
      availabilityPlaceholder:
        typeof body.availabilityPlaceholder === 'string'
          ? body.availabilityPlaceholder.trim()
          : existing.availabilityPlaceholder,
      versionPlaceholder:
        typeof body.versionPlaceholder === 'string'
          ? body.versionPlaceholder.trim()
          : existing.versionPlaceholder,
      releasePlaceholder:
        typeof body.releasePlaceholder === 'string'
          ? body.releasePlaceholder.trim()
          : existing.releasePlaceholder,
      supportedDevices: Array.isArray(body.supportedDevices)
        ? body.supportedDevices
        : existing.supportedDevices,
      payhipProductId:
        typeof body.payhipProductId === 'string'
          ? body.payhipProductId.trim()
          : existing.payhipProductId,
      payhipCheckoutUrl:
        typeof body.payhipCheckoutUrl === 'string'
          ? body.payhipCheckoutUrl.trim() === ''
            ? ''
            : sanitizeSafeUrl(body.payhipCheckoutUrl)
          : existing.payhipCheckoutUrl,
      externalStoragePath:
        typeof body.externalStoragePath === 'string'
          ? body.externalStoragePath.trim() === ''
            ? ''
            : sanitizeExternalStoragePath(body.externalStoragePath)
          : existing.externalStoragePath || '',
      storageProviderLabel:
        typeof body.storageProviderLabel === 'string'
          ? body.storageProviderLabel.trim()
          : existing.storageProviderLabel || '',
      downloadPackageUrl:
        typeof body.downloadPackageUrl === 'string'
          ? body.downloadPackageUrl.trim() === ''
            ? ''
            : sanitizeSafeUrl(body.downloadPackageUrl)
          : existing.downloadPackageUrl,
      downloadPackageName:
        typeof body.downloadPackageName === 'string'
          ? body.downloadPackageName.trim()
          : existing.downloadPackageName,
      downloadPlatforms: Array.isArray(body.downloadPlatforms)
        ? body.downloadPlatforms.filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0)
        : Array.isArray(existing.downloadPlatforms)
          ? existing.downloadPlatforms
          : [],
      testedInstallPlatforms: Array.isArray(body.testedInstallPlatforms)
        ? sanitizeTestedInstallPlatforms(body.testedInstallPlatforms)
        : sanitizeTestedInstallPlatforms(existing.testedInstallPlatforms),
      downloadFormatLabel:
        typeof body.downloadFormatLabel === 'string'
          ? body.downloadFormatLabel.trim()
          : existing.downloadFormatLabel || '',
      editorialBadge:
        body.editorialBadge === 'game_of_the_week' ||
        body.editorialBadge === 'game_of_the_month' ||
        body.editorialBadge === 'game_of_the_year' ||
        body.editorialBadge === 'none'
          ? body.editorialBadge
          : existing.editorialBadge || 'none',
      updatedAt: new Date().toISOString(),
    };
    updated.hasPayhipConfig = Boolean(updated.payhipCheckoutUrl && updated.payhipProductId);
    updated.hasDownloadPackage = Boolean(updated.externalStoragePath || updated.downloadPackageUrl);

    store.games[index] = updated;
    reconcileUnmappedPurchasesForGame(store, updated);
    saveStore(store);
    res.json({game: updated});
  });

  app.delete('/api/studio/games/:id', requireStudioAuth, (req, res) => {
    const store = loadStore();
    const before = store.games.length;
    store.games = store.games.filter((g) => g.id !== req.params.id);
    if (store.games.length === before) {
      res.status(404).json({error: 'Game not found.'});
      return;
    }
    saveStore(store);
    res.json({deleted: true, id: req.params.id});
  });

  // Hydrate Owner Studio games & purchases recovered from Cloud Firestore into local runtime store (conflict-safe bidirectional merge)
  app.post('/api/studio/sync-from-cloud', requireStudioAuth, (req, res) => {
    const store = loadStore();
    const incomingGames = Array.isArray(req.body?.games) ? req.body.games : [];
    const incomingPurchases = Array.isArray(req.body?.purchases) ? req.body.purchases : [];

    const existingGameIdxById = new Map<string, number>();
    store.games.forEach((g, idx) => existingGameIdxById.set(g.id, idx));

    const normalizeIncomingGame = (g: Partial<StudioGameRecord>): StudioGameRecord => ({
      id: String(g.id),
      slug: typeof g.slug === 'string' && g.slug ? g.slug : String(g.id),
      title: String(g.title),
      tagline: typeof g.tagline === 'string' ? g.tagline : '',
      category:
        g.category === 'Simulation' ||
        g.category === 'Survival Adventure' ||
        g.category === 'Upcoming Release' ||
        g.category === 'Exclusive Vault'
          ? g.category
          : 'Simulation',
      status:
        g.status === 'published' || g.status === 'upcoming' || g.status === 'draft'
          ? g.status
          : 'draft',
      featured: Boolean(g.featured),
      vaultExclusive: Boolean(g.vaultExclusive),
      editorialBadge: g.editorialBadge || 'none',
      description: typeof g.description === 'string' ? g.description : '',
      coverImage: sanitizeSafeUrl(g.coverImage),
      heroImage: sanitizeSafeUrl(g.heroImage),
      screenshots: Array.isArray(g.screenshots)
        ? g.screenshots.map(sanitizeSafeUrl).filter(Boolean)
        : [],
      trailerUrl: sanitizeSafeUrl(g.trailerUrl),
      trailerPoster: sanitizeSafeUrl(g.trailerPoster),
      pricePlaceholder: typeof g.pricePlaceholder === 'string' ? g.pricePlaceholder : '',
      availabilityPlaceholder:
        typeof g.availabilityPlaceholder === 'string' ? g.availabilityPlaceholder : '',
      versionPlaceholder: typeof g.versionPlaceholder === 'string' ? g.versionPlaceholder : '',
      releasePlaceholder: typeof g.releasePlaceholder === 'string' ? g.releasePlaceholder : '',
      supportedDevices: Array.isArray(g.supportedDevices) ? g.supportedDevices : [],
      payhipProductId: typeof g.payhipProductId === 'string' ? g.payhipProductId : '',
      payhipCheckoutUrl: sanitizeSafeUrl(g.payhipCheckoutUrl),
      externalStoragePath: sanitizeExternalStoragePath(g.externalStoragePath),
      storageProviderLabel:
        typeof g.storageProviderLabel === 'string' ? g.storageProviderLabel : '',
      downloadPackageUrl: sanitizeSafeUrl(g.downloadPackageUrl),
      downloadPackageName:
        typeof g.downloadPackageName === 'string' ? g.downloadPackageName : '',
      downloadPlatforms: Array.isArray(g.downloadPlatforms) ? g.downloadPlatforms : [],
      testedInstallPlatforms: sanitizeTestedInstallPlatforms(g.testedInstallPlatforms),
      downloadFormatLabel:
        typeof g.downloadFormatLabel === 'string' ? g.downloadFormatLabel : '',
      pwaBundle: g.pwaBundle ?? null,
      hasPayhipConfig: Boolean(g.payhipCheckoutUrl && g.payhipProductId),
      hasDownloadPackage: Boolean(g.externalStoragePath || g.downloadPackageUrl),
      updatedAt: typeof g.updatedAt === 'string' && g.updatedAt ? g.updatedAt : new Date().toISOString(),
    });

    let mergedGamesCount = 0;
    for (const raw of incomingGames) {
      if (!raw || typeof raw !== 'object') continue;
      const g = raw as Partial<StudioGameRecord>;
      if (typeof g.id !== 'string' || !g.id || typeof g.title !== 'string' || !g.title) continue;
      const normalized = normalizeIncomingGame(g);
      const existingIdx = existingGameIdxById.get(g.id);
      if (existingIdx === undefined) {
        store.games.push(normalized);
        existingGameIdxById.set(g.id, store.games.length - 1);
        mergedGamesCount += 1;
      } else {
        const current = store.games[existingIdx];
        const cloudTs = Date.parse(normalized.updatedAt) || 0;
        const localTs = Date.parse(current.updatedAt || '') || 0;
        if (cloudTs > localTs) {
          store.games[existingIdx] = normalized;
          mergedGamesCount += 1;
        }
      }
    }

    const toPurchaseTs = (p: Partial<PurchaseLedgerRecord>) =>
      Math.max(
        Date.parse(p.refundedAt || '') || 0,
        Date.parse(p.updatedAt || '') || 0,
        Date.parse(p.recordedAt || '') || 0,
      );

    let mergedPurchasesCount = 0;
    for (const raw of incomingPurchases) {
      if (!raw || typeof raw !== 'object') continue;
      const p = raw as Partial<PurchaseLedgerRecord>;
      if (
        typeof p.id !== 'string' ||
        !p.id ||
        typeof p.customerEmail !== 'string' ||
        typeof p.gameId !== 'string'
      ) {
        continue;
      }
      const incomingRecord: PurchaseLedgerRecord = {
        id: p.id,
        customerEmail: p.customerEmail.trim().toLowerCase(),
        gameId: p.gameId,
        gameTitle: typeof p.gameTitle === 'string' ? p.gameTitle : p.gameId,
        payhipProductId: typeof p.payhipProductId === 'string' ? p.payhipProductId : '',
        payhipTransactionId:
          typeof p.payhipTransactionId === 'string' ? p.payhipTransactionId : '',
        status:
          p.status === 'verified' || p.status === 'refunded'
            ? p.status
            : 'pending_verification',
        source: p.source === 'payhip_webhook' ? 'payhip_webhook' : 'studio_manual',
        recordedAt: typeof p.recordedAt === 'string' ? p.recordedAt : new Date().toISOString(),
        updatedAt:
          typeof p.updatedAt === 'string' && p.updatedAt
            ? p.updatedAt
            : typeof p.recordedAt === 'string'
              ? p.recordedAt
              : new Date().toISOString(),
        ...(typeof p.refundedAt === 'string' && p.refundedAt ? {refundedAt: p.refundedAt} : {}),
      };

      const existingIdx = store.purchases.findIndex(
        (cur) =>
          cur.id === incomingRecord.id ||
          (incomingRecord.source === 'payhip_webhook' &&
            incomingRecord.payhipTransactionId &&
            cur.payhipTransactionId &&
            cur.payhipTransactionId.trim() === incomingRecord.payhipTransactionId.trim()),
      );

      if (existingIdx === -1) {
        store.purchases.push(incomingRecord);
        mergedPurchasesCount += 1;
      } else {
        const local = store.purchases[existingIdx];
        const localTs = toPurchaseTs(local);
        const cloudTs = toPurchaseTs(incomingRecord);
        let nextRecord = local;
        let shouldAcceptCloud = false;

        if (local.status === 'refunded' && incomingRecord.status !== 'refunded') {
          // Never allow stale cloud verified/pending state to restore a refunded purchase
          shouldAcceptCloud =
            incomingRecord.source === 'studio_manual' && cloudTs > localTs;
        } else if (incomingRecord.status === 'refunded' && local.status !== 'refunded') {
          // Accept cloud refund unless owner manually overrode more recently
          shouldAcceptCloud = !(local.source === 'studio_manual' && localTs > cloudTs);
        } else if (
          cloudTs > localTs ||
          (local.status !== incomingRecord.status && cloudTs >= localTs) ||
          (local.gameId === 'unmapped' && incomingRecord.gameId !== 'unmapped')
        ) {
          shouldAcceptCloud = true;
        }

        if (shouldAcceptCloud) {
          nextRecord = {
            ...local,
            ...incomingRecord,
            id: local.id, // Preserve existing primary key if matched by transaction ID
            ...(incomingRecord.status === 'refunded'
              ? {
                  refundedAt:
                    incomingRecord.refundedAt || local.refundedAt || new Date().toISOString(),
                }
              : {}),
          };
          if (
            nextRecord.status !== local.status ||
            nextRecord.gameId !== local.gameId ||
            nextRecord.customerEmail !== local.customerEmail ||
            nextRecord.updatedAt !== local.updatedAt
          ) {
            store.purchases[existingIdx] = nextRecord;
            mergedPurchasesCount += 1;
          }
        }
      }
    }

    for (const game of store.games) {
      reconcileUnmappedPurchasesForGame(store, game);
    }

    if (mergedGamesCount > 0 || mergedPurchasesCount > 0) {
      saveStore(store);
    }
    res.json({
      games: store.games,
      purchases: store.purchases,
      mergedGamesCount,
      mergedPurchasesCount,
    });
  });

  app.post('/api/studio/upload', requireStudioAuth, (req, res) => {
    const filenameRaw = typeof req.body?.filename === 'string' ? req.body.filename : '';
    const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64 : '';
    const ext = path.extname(filenameRaw).toLowerCase();
    const allowedExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.mp4', '.webm', '.zip']);
    if (!allowedExts.has(ext)) {
      res.status(400).json({
        error: 'Unsupported file type. Allowed: JPG, PNG, WEBP, MP4, WEBM, ZIP.',
      });
      return;
    }
    const cleanBase64 = dataBase64.includes(',') ? dataBase64.split(',')[1] || '' : dataBase64;
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      res.status(400).json({error: 'File must be between 1 byte and 10 MB.'});
      return;
    }
    ensureStorageDirs();
    const safeName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    const target = path.resolve(UPLOADS_DIR, safeName);
    if (!target.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({error: 'Invalid upload destination.'});
      return;
    }
    fs.writeFileSync(target, buffer);
    res.status(201).json({
      url: `/uploads/${safeName}`,
      originalName: path.basename(filenameRaw),
      sizeBytes: buffer.length,
    });
  });

  // Strict Download-Only PWA ZIP Packaging: inspects manifest & entry HTML metadata in memory,
  // stores the downloadable .zip archive (or attaches to external storage metadata), and NEVER hosts/serves playable HTML.
  app.post(
    '/api/studio/pwa-zip',
    requireStudioAuth,
    express.raw({type: '*/*', limit: '50mb'}),
    (req, res) => {
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length < 22 || buffer.length > 50 * 1024 * 1024) {
        res.status(400).json({error: 'PWA ZIP file must be between 22 bytes and 50 MB.'});
        return;
      }
      if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
        res.status(400).json({error: 'Invalid ZIP archive header.'});
        return;
      }

      const rawFilename = path.basename(
        String(req.headers['x-filename'] || 'game-pwa.zip').replace(/[^a-zA-Z0-9._-]/g, '-'),
      );
      const requestedGameId = String(req.headers['x-game-id'] || '').trim();
      const publishNow = String(req.headers['x-publish'] || '').toLowerCase() === 'true';
      const requestedTitle = decodeURIComponent(String(req.headers['x-game-title'] || '')).trim();
      const requestedExternalPath = sanitizeExternalStoragePath(
        decodeURIComponent(String(req.headers['x-external-storage-path'] || '')),
      );

      let zip: AdmZip;
      try {
        zip = new AdmZip(buffer);
      } catch {
        res.status(400).json({error: 'Unable to parse ZIP archive.'});
        return;
      }

      const rawEntries = zip.getEntries().filter((entry) => {
        if (entry.isDirectory) return false;
        const norm = entry.entryName.replace(/\\/g, '/');
        if (norm.startsWith('__MACOSX/') || norm.endsWith('/.DS_Store') || norm === '.DS_Store') {
          return false;
        }
        return true;
      });

      if (rawEntries.length === 0) {
        res.status(400).json({error: 'ZIP archive contains no files.'});
        return;
      }
      if (rawEntries.length > 1500) {
        res.status(400).json({error: 'ZIP archive exceeds 1,500 file limit.'});
        return;
      }

      let totalUncompressed = 0;
      const htmlCandidates: string[] = [];
      let manifestData: {name?: string; short_name?: string; description?: string} | null = null;
      let manifestFound = false;

      try {
        for (const entry of rawEntries) {
          const rel = entry.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
          if (!rel || rel.includes('..') || path.isAbsolute(rel)) {
            throw new Error(`Unsafe path detected in ZIP: ${entry.entryName}`);
          }
          totalUncompressed += entry.header.size;
          if (totalUncompressed > 150 * 1024 * 1024) {
            throw new Error('ZIP uncompressed contents exceed 150 MB safety limit.');
          }
          const lowerRel = rel.toLowerCase();
          if (lowerRel.endsWith('.html') || lowerRel.endsWith('.htm')) {
            htmlCandidates.push(rel);
          }
          if (
            (lowerRel.endsWith('/manifest.webmanifest') ||
              lowerRel.endsWith('/manifest.json') ||
              lowerRel === 'manifest.webmanifest' ||
              lowerRel === 'manifest.json') &&
            !manifestFound
          ) {
            try {
              manifestData = JSON.parse(entry.getData().toString('utf8')) as {
                name?: string;
                short_name?: string;
                description?: string;
              };
              manifestFound = true;
            } catch {
              // Ignore malformed manifest JSON
            }
          }
        }
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to inspect PWA ZIP archive.',
        });
        return;
      }

      htmlCandidates.sort((a, b) => {
        const aIsIdx = path.basename(a).toLowerCase() === 'index.html' ? 0 : 1;
        const bIsIdx = path.basename(b).toLowerCase() === 'index.html' ? 0 : 1;
        if (aIsIdx !== bIsIdx) return aIsIdx - bIsIdx;
        return a.split('/').length - b.split('/').length;
      });
      const entryFile = htmlCandidates[0] || '';

      ensureStorageDirs();
      // Save ZIP archive in protected .data/uploads/ ONLY for authorized attachment delivery if owner hasn't mirrored to external storage yet
      const zipFileName = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.zip`;
      const zipDest = path.resolve(UPLOADS_DIR, zipFileName);
      fs.writeFileSync(zipDest, buffer);
      const zipUrl = `/uploads/${zipFileName}`;

      const store = loadStore();
      const existingIdx = requestedGameId
        ? store.games.findIndex((g) => g.id === requestedGameId)
        : -1;

      const baseSlug =
        (requestedTitle || rawFilename.replace(/\.zip$/i, ''))
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'game-package';
      const targetGameId =
        existingIdx >= 0
          ? store.games[existingIdx].id
          : `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;

      const bundleInfo: PwaBundleInfo = {
        entryFile,
        manifestFound,
        manifestName: typeof manifestData?.name === 'string' ? manifestData.name.trim() : '',
        manifestShortName:
          typeof manifestData?.short_name === 'string' ? manifestData.short_name.trim() : '',
        fileCount: rawEntries.length,
        totalSizeBytes: totalUncompressed,
        zipSizeBytes: buffer.length,
        publishedAt: new Date().toISOString(),
      };

      const derivedTitle =
        requestedTitle ||
        bundleInfo.manifestName ||
        rawFilename
          .replace(/\.zip$/i, '')
          .replace(/[-_]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());

      let savedGame: StudioGameRecord;
      if (existingIdx >= 0) {
        const existing = store.games[existingIdx];
        savedGame = {
          ...existing,
          status: publishNow ? 'published' : existing.status,
          externalStoragePath: requestedExternalPath || existing.externalStoragePath || '',
          downloadPackageUrl: zipUrl,
          downloadPackageName: rawFilename,
          downloadPlatforms: Array.isArray(existing.downloadPlatforms) ? existing.downloadPlatforms : [],
          testedInstallPlatforms: sanitizeTestedInstallPlatforms(existing.testedInstallPlatforms),
          downloadFormatLabel: existing.downloadFormatLabel || 'PWA / Standalone ZIP (.zip)',
          pwaBundle: bundleInfo,
          hasDownloadPackage: true,
          updatedAt: new Date().toISOString(),
        };
        store.games[existingIdx] = savedGame;
      } else {
        savedGame = {
          id: targetGameId,
          slug: targetGameId,
          title: derivedTitle || 'Untitled Game Package',
          tagline:
            typeof manifestData?.description === 'string' ? manifestData.description.trim() : '',
          category: 'Simulation',
          status: publishNow ? 'published' : 'draft',
          featured: publishNow,
          vaultExclusive: false,
          description:
            typeof manifestData?.description === 'string' ? manifestData.description.trim() : '',
          coverImage: '',
          heroImage: '',
          screenshots: [],
          trailerUrl: '',
          trailerPoster: '',
          pricePlaceholder: '',
          availabilityPlaceholder: '',
          versionPlaceholder: '',
          releasePlaceholder: '',
          supportedDevices: [],
          payhipProductId: '',
          payhipCheckoutUrl: '',
          externalStoragePath: requestedExternalPath,
          storageProviderLabel: process.env.OWNER_STORAGE_PROVIDER?.trim() || '',
          downloadPackageUrl: zipUrl,
          downloadPackageName: rawFilename,
          downloadPlatforms: [],
          // Never mark platforms tested automatically — owner must verify each device and check them explicitly
          testedInstallPlatforms: [],
          downloadFormatLabel: 'PWA / Standalone ZIP (.zip)',
          hasPayhipConfig: false,
          hasDownloadPackage: true,
          pwaBundle: bundleInfo,
          updatedAt: new Date().toISOString(),
        };
        store.games.unshift(savedGame);
      }

      saveStore(store);
      res.status(201).json({
        game: savedGame,
        pwaBundle: bundleInfo,
        zipUrl,
        zipName: rawFilename,
      });
    },
  );

  app.post('/api/studio/purchases', requireStudioAuth, (req, res) => {
    const store = loadStore();
    const customerEmail =
      typeof req.body?.customerEmail === 'string' ? req.body.customerEmail.trim().toLowerCase() : '';
    const gameId = typeof req.body?.gameId === 'string' ? req.body.gameId.trim() : '';
    const payhipTransactionId =
      typeof req.body?.payhipTransactionId === 'string'
        ? req.body.payhipTransactionId.trim()
        : '';
    if (!customerEmail || !gameId) {
      res.status(400).json({error: 'Customer email and game selection are required.'});
      return;
    }
    const game = store.games.find((g) => g.id === gameId);
    if (!game) {
      res.status(404).json({error: 'Selected game not found.'});
      return;
    }
    const nowIso = new Date().toISOString();
    const record: PurchaseLedgerRecord = {
      id: `man_${crypto.randomUUID()}`,
      customerEmail,
      gameId: game.id,
      gameTitle: game.title,
      payhipProductId: game.payhipProductId || 'Unconfigured',
      payhipTransactionId: payhipTransactionId || 'Manual Studio Entry',
      status: 'pending_verification',
      source: 'studio_manual',
      recordedAt: nowIso,
      updatedAt: nowIso,
    };
    store.purchases.unshift(record);
    saveStore(store);
    res.status(201).json({purchase: record});
  });

  app.patch('/api/studio/purchases/:id', requireStudioAuth, (req, res) => {
    const store = loadStore();
    const idx = store.purchases.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({error: 'Purchase record not found.'});
      return;
    }
    const nextStatus = req.body?.status;
    if (nextStatus !== 'verified' && nextStatus !== 'refunded' && nextStatus !== 'pending_verification') {
      res.status(400).json({error: 'Invalid purchase status.'});
      return;
    }
    const nowIso = new Date().toISOString();
    const existing = store.purchases[idx];
    const updated: PurchaseLedgerRecord = {
      ...existing,
      status: nextStatus,
      updatedAt: nowIso,
      ...(nextStatus === 'refunded'
        ? {refundedAt: existing.refundedAt || nowIso}
        : {source: 'studio_manual'}),
    };
    if (nextStatus !== 'refunded') {
      delete updated.refundedAt;
    }
    store.purchases[idx] = updated;
    saveStore(store);
    res.json({purchase: store.purchases[idx]});
  });

  // Live Storefront Analytics (Zero placeholders — every metric reflects recorded real events & server ledger)
  function detectDeviceLabel(userAgent: string | undefined, explicitDevice?: unknown): string {
    if (typeof explicitDevice === 'string' && explicitDevice.trim()) {
      return explicitDevice.trim().slice(0, 32);
    }
    const ua = (userAgent || '').toLowerCase();
    if (ua.includes('xbox')) return 'Xbox';
    if (ua.includes('iphone')) return 'iPhone';
    if (ua.includes('ipad')) return 'iPad';
    if (ua.includes('android')) return 'Android';
    if (ua.includes('macintosh') || ua.includes('mac os')) return 'Mac';
    if (ua.includes('windows')) return 'Windows';
    if (ua.includes('linux')) return 'Linux';
    return 'Web Browser';
  }

  function recordServerAnalyticsEvent(
    req: Request,
    input: {
      type: AnalyticsEventType;
      route?: string;
      gameId?: string;
      gameTitle?: string;
      device?: string;
    },
  ) {
    const store = loadStore();
    const analytics = store.analytics ?? createEmptyAnalyticsState();
    const nowIso = new Date().toISOString();
    const dateKey = nowIso.slice(0, 10);

    // Anonymous daily/overall visitor fingerprint hash (never stores IP or PII)
    const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
    const visitorHash = crypto
      .createHmac('sha256', getSessionSigningKey())
      .update(`${getClientKey(req)}:${ua}`)
      .digest('hex')
      .slice(0, 20);
    if (!analytics.visitorHashes.includes(visitorHash)) {
      analytics.visitorHashes.push(visitorHash);
      if (analytics.visitorHashes.length > 5000) {
        analytics.visitorHashes = analytics.visitorHashes.slice(-5000);
      }
    }

    const daily = analytics.daily[dateKey] ?? {
      pageViews: 0,
      gameViews: 0,
      checkoutClicks: 0,
      trailerPlays: 0,
      authorizedDownloads: 0,
    };

    let resolvedGameTitle = input.gameTitle;
    if (input.gameId && !resolvedGameTitle) {
      resolvedGameTitle = store.games.find((g) => g.id === input.gameId)?.title;
    }

    if (input.type === 'page_view') {
      analytics.totals.pageViews += 1;
      daily.pageViews += 1;
      const routeKey = (input.route || 'home').slice(0, 40);
      analytics.byRoute[routeKey] = (analytics.byRoute[routeKey] || 0) + 1;
    } else if (input.type === 'game_view') {
      analytics.totals.gameViews += 1;
      daily.gameViews += 1;
    } else if (input.type === 'checkout_click') {
      analytics.totals.checkoutClicks += 1;
      daily.checkoutClicks += 1;
    } else if (input.type === 'trailer_play') {
      analytics.totals.trailerPlays += 1;
      daily.trailerPlays += 1;
    } else if (input.type === 'download_authorized') {
      analytics.totals.authorizedDownloads += 1;
      daily.authorizedDownloads += 1;
    }

    if (input.gameId) {
      const gm = analytics.byGame[input.gameId] ?? {
        gameViews: 0,
        checkoutClicks: 0,
        trailerPlays: 0,
        authorizedDownloads: 0,
        lastActivityAt: null,
      };
      if (input.type === 'game_view') gm.gameViews += 1;
      if (input.type === 'checkout_click') gm.checkoutClicks += 1;
      if (input.type === 'trailer_play') gm.trailerPlays += 1;
      if (input.type === 'download_authorized') gm.authorizedDownloads += 1;
      gm.lastActivityAt = nowIso;
      analytics.byGame[input.gameId] = gm;
    }

    analytics.daily[dateKey] = daily;
    // Keep last 60 days
    const sortedDates = Object.keys(analytics.daily).sort();
    if (sortedDates.length > 60) {
      for (const oldDate of sortedDates.slice(0, sortedDates.length - 60)) {
        delete analytics.daily[oldDate];
      }
    }

    analytics.lastUpdatedAt = nowIso;
    const deviceLabel = detectDeviceLabel(ua, input.device);
    analytics.byDevice[deviceLabel] = (analytics.byDevice[deviceLabel] || 0) + 1;

    analytics.recentEvents.unshift({
      id: `evt_${crypto.randomBytes(6).toString('hex')}`,
      type: input.type,
      ...(input.route ? {route: input.route} : {}),
      ...(input.gameId ? {gameId: input.gameId} : {}),
      ...(resolvedGameTitle ? {gameTitle: resolvedGameTitle} : {}),
      device: deviceLabel,
      timestamp: nowIso,
    });
    analytics.recentEvents = analytics.recentEvents.slice(0, 50);

    store.analytics = analytics;
    saveStore(store);
  }

  function buildLiveAnalyticsSummary(store: StoreState): LiveAnalyticsSummary {
    const analytics = store.analytics ?? createEmptyAnalyticsState();

    const verifiedPurchases = store.purchases.filter((p) => p.status === 'verified').length;
    const pendingPurchases = store.purchases.filter((p) => p.status === 'pending_verification').length;
    const refundedPurchases = store.purchases.filter((p) => p.status === 'refunded').length;

    const byRoute = Object.entries(analytics.byRoute)
      .map(([route, views]) => ({route, views}))
      .sort((a, b) => b.views - a.views);

    const byDevice = Object.entries(analytics.byDevice)
      .map(([device, events]) => ({device, events}))
      .sort((a, b) => b.events - a.events);

    const seenGameIds = new Set<string>();
    const perGame: AnalyticsGameMetrics[] = store.games.map((g) => {
      seenGameIds.add(g.id);
      const gm = analytics.byGame[g.id];
      const gamePurchases = store.purchases.filter((p) => p.gameId === g.id);
      return {
        gameId: g.id,
        gameTitle: g.title,
        status: g.status,
        gameViews: gm?.gameViews ?? 0,
        checkoutClicks: gm?.checkoutClicks ?? 0,
        trailerPlays: gm?.trailerPlays ?? 0,
        authorizedDownloads: gm?.authorizedDownloads ?? 0,
        verifiedPurchases: gamePurchases.filter((p) => p.status === 'verified').length,
        refundedPurchases: gamePurchases.filter((p) => p.status === 'refunded').length,
        lastActivityAt: gm?.lastActivityAt ?? null,
      };
    });

    for (const [gameId, gm] of Object.entries(analytics.byGame)) {
      if (!seenGameIds.has(gameId)) {
        const gamePurchases = store.purchases.filter((p) => p.gameId === gameId);
        perGame.push({
          gameId,
          gameTitle: gameId,
          status: 'draft',
          gameViews: gm.gameViews,
          checkoutClicks: gm.checkoutClicks,
          trailerPlays: gm.trailerPlays,
          authorizedDownloads: gm.authorizedDownloads,
          verifiedPurchases: gamePurchases.filter((p) => p.status === 'verified').length,
          refundedPurchases: gamePurchases.filter((p) => p.status === 'refunded').length,
          lastActivityAt: gm.lastActivityAt,
        });
      }
    }

    const daily: AnalyticsDailyBucket[] = Object.entries(analytics.daily)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 30)
      .map(([date, bucket]) => ({
        date,
        ...bucket,
      }));

    return {
      startedAt: analytics.startedAt,
      lastUpdatedAt: analytics.lastUpdatedAt,
      totals: {
        pageViews: analytics.totals.pageViews,
        uniqueVisitors: analytics.visitorHashes.length,
        gameViews: analytics.totals.gameViews,
        checkoutClicks: analytics.totals.checkoutClicks,
        trailerPlays: analytics.totals.trailerPlays,
        authorizedDownloads: analytics.totals.authorizedDownloads,
        verifiedPurchases,
        pendingPurchases,
        refundedPurchases,
        totalGames: store.games.length,
        publishedGames: store.games.filter((g) => g.status === 'published').length,
        draftGames: store.games.filter((g) => g.status === 'draft').length,
      },
      byRoute,
      byDevice,
      perGame,
      daily,
      recentEvents: analytics.recentEvents,
    };
  }

  const ALLOWED_PUBLIC_ROUTES = new Set([
    'home',
    'discover',
    'trailers',
    'library',
    'vault',
    'about',
    'account',
    'game',
  ]);

  app.post('/api/analytics/event', (req, res) => {
    const type = req.body?.type;
    if (
      type !== 'page_view' &&
      type !== 'game_view' &&
      type !== 'checkout_click' &&
      type !== 'trailer_play'
    ) {
      res.status(400).json({error: 'Unsupported analytics event type.'});
      return;
    }
    const route =
      typeof req.body?.route === 'string' && ALLOWED_PUBLIC_ROUTES.has(req.body.route)
        ? req.body.route
        : undefined;
    const gameId =
      typeof req.body?.gameId === 'string' && req.body.gameId.trim()
        ? req.body.gameId.trim().slice(0, 120)
        : undefined;
    const device = typeof req.body?.device === 'string' ? req.body.device : undefined;

    if (type === 'page_view' && !route) {
      res.status(400).json({error: 'Valid public storefront route required for page_view.'});
      return;
    }
    if ((type === 'game_view' || type === 'checkout_click' || type === 'trailer_play') && !gameId) {
      res.status(400).json({error: 'gameId is required for game interaction events.'});
      return;
    }

    recordServerAnalyticsEvent(req, {type, route, gameId, device});
    res.status(204).end();
  });

  app.get('/api/studio/analytics', requireStudioAuth, (_req, res) => {
    const store = loadStore();
    res.json({analytics: buildLiveAnalyticsSummary(store)});
  });

  app.post('/api/studio/analytics/reset', requireStudioAuth, (_req, res) => {
    const store = loadStore();
    const fresh = createEmptyAnalyticsState();
    fresh.explicitResetAt = new Date().toISOString();
    store.analytics = fresh;
    saveStore(store);
    res.json({analytics: buildLiveAnalyticsSummary(store)});
  });

  // Restore or merge analytics snapshot from Cloud Firestore after container restart (never clobbers historical totals if a few new visits arrived before sync)
  app.post('/api/studio/analytics/restore', requireStudioAuth, (req, res) => {
    const store = loadStore();
    const current = store.analytics ?? createEmptyAnalyticsState();
    const localEmpty =
      current.totals.pageViews === 0 &&
      current.totals.gameViews === 0 &&
      current.totals.checkoutClicks === 0 &&
      current.totals.trailerPlays === 0 &&
      current.totals.authorizedDownloads === 0 &&
      current.recentEvents.length === 0;

    const snapshot = req.body?.analytics as Partial<LiveAnalyticsSummary> | undefined;
    const cloudStamp =
      typeof snapshot?.lastUpdatedAt === 'string' && snapshot.lastUpdatedAt
        ? snapshot.lastUpdatedAt
        : typeof snapshot?.startedAt === 'string'
          ? snapshot.startedAt
          : null;

    const resetTs = current.explicitResetAt ? Date.parse(current.explicitResetAt) || 0 : 0;
    const cloudTs = cloudStamp ? Date.parse(cloudStamp) || 0 : 0;
    const alreadyMergedThisSnapshot =
      Boolean(cloudStamp) && current.lastMergedCloudUpdatedAt === cloudStamp;

    if (
      snapshot &&
      typeof snapshot === 'object' &&
      snapshot.totals &&
      !alreadyMergedThisSnapshot &&
      (resetTs === 0 || cloudTs > resetTs)
    ) {
      if (localEmpty) {
        const next = createEmptyAnalyticsState();
        next.startedAt = typeof snapshot.startedAt === 'string' ? snapshot.startedAt : next.startedAt;
        next.lastUpdatedAt =
          typeof snapshot.lastUpdatedAt === 'string' ? snapshot.lastUpdatedAt : null;
        next.lastMergedCloudUpdatedAt = cloudStamp;
        next.totals = {
          pageViews: Number(snapshot.totals.pageViews) || 0,
          gameViews: Number(snapshot.totals.gameViews) || 0,
          checkoutClicks: Number(snapshot.totals.checkoutClicks) || 0,
          trailerPlays: Number(snapshot.totals.trailerPlays) || 0,
          authorizedDownloads: Number(snapshot.totals.authorizedDownloads) || 0,
        };
        if (Array.isArray(snapshot.byRoute)) {
          for (const r of snapshot.byRoute) {
            if (r && typeof r.route === 'string' && typeof r.views === 'number') {
              next.byRoute[r.route] = r.views;
            }
          }
        }
        if (Array.isArray(snapshot.byDevice)) {
          for (const d of snapshot.byDevice) {
            if (d && typeof d.device === 'string' && typeof d.events === 'number') {
              next.byDevice[d.device] = d.events;
            }
          }
        }
        if (Array.isArray(snapshot.perGame)) {
          for (const g of snapshot.perGame) {
            if (g && typeof g.gameId === 'string') {
              next.byGame[g.gameId] = {
                gameViews: Number(g.gameViews) || 0,
                checkoutClicks: Number(g.checkoutClicks) || 0,
                trailerPlays: Number(g.trailerPlays) || 0,
                authorizedDownloads: Number(g.authorizedDownloads) || 0,
                lastActivityAt: typeof g.lastActivityAt === 'string' ? g.lastActivityAt : null,
              };
            }
          }
        }
        if (Array.isArray(snapshot.daily)) {
          for (const b of snapshot.daily) {
            if (b && typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
              next.daily[b.date] = {
                pageViews: Number(b.pageViews) || 0,
                gameViews: Number(b.gameViews) || 0,
                checkoutClicks: Number(b.checkoutClicks) || 0,
                trailerPlays: Number(b.trailerPlays) || 0,
                authorizedDownloads: Number(b.authorizedDownloads) || 0,
              };
            }
          }
        }
        if (Array.isArray(snapshot.recentEvents)) {
          next.recentEvents = snapshot.recentEvents.slice(0, 50);
        }
        store.analytics = next;
        saveStore(store);
      } else if (
        !current.lastMergedCloudUpdatedAt &&
        typeof snapshot.startedAt === 'string' &&
        snapshot.startedAt < current.startedAt
      ) {
        // Merge historical cloud snapshot with early post-restart local events without losing either
        const merged = sanitizeAnalyticsState(current);
        if (typeof snapshot.startedAt === 'string' && snapshot.startedAt < merged.startedAt) {
          merged.startedAt = snapshot.startedAt;
        }
        merged.lastUpdatedAt =
          [merged.lastUpdatedAt, snapshot.lastUpdatedAt].filter(Boolean).sort().pop() ||
          merged.lastUpdatedAt;
        merged.lastMergedCloudUpdatedAt = cloudStamp;
        merged.totals = {
          pageViews: (Number(snapshot.totals.pageViews) || 0) + current.totals.pageViews,
          gameViews: (Number(snapshot.totals.gameViews) || 0) + current.totals.gameViews,
          checkoutClicks:
            (Number(snapshot.totals.checkoutClicks) || 0) + current.totals.checkoutClicks,
          trailerPlays:
            (Number(snapshot.totals.trailerPlays) || 0) + current.totals.trailerPlays,
          authorizedDownloads:
            (Number(snapshot.totals.authorizedDownloads) || 0) + current.totals.authorizedDownloads,
        };
        if (Array.isArray(snapshot.byRoute)) {
          for (const r of snapshot.byRoute) {
            if (r && typeof r.route === 'string' && typeof r.views === 'number') {
              merged.byRoute[r.route] = (merged.byRoute[r.route] || 0) + r.views;
            }
          }
        }
        if (Array.isArray(snapshot.byDevice)) {
          for (const d of snapshot.byDevice) {
            if (d && typeof d.device === 'string' && typeof d.events === 'number') {
              merged.byDevice[d.device] = (merged.byDevice[d.device] || 0) + d.events;
            }
          }
        }
        if (Array.isArray(snapshot.perGame)) {
          for (const g of snapshot.perGame) {
            if (g && typeof g.gameId === 'string') {
              const cur = merged.byGame[g.gameId] ?? {
                gameViews: 0,
                checkoutClicks: 0,
                trailerPlays: 0,
                authorizedDownloads: 0,
                lastActivityAt: null,
              };
              merged.byGame[g.gameId] = {
                gameViews: cur.gameViews + (Number(g.gameViews) || 0),
                checkoutClicks: cur.checkoutClicks + (Number(g.checkoutClicks) || 0),
                trailerPlays: cur.trailerPlays + (Number(g.trailerPlays) || 0),
                authorizedDownloads:
                  cur.authorizedDownloads + (Number(g.authorizedDownloads) || 0),
                lastActivityAt:
                  [cur.lastActivityAt, g.lastActivityAt].filter(Boolean).sort().pop() || null,
              };
            }
          }
        }
        if (Array.isArray(snapshot.daily)) {
          for (const b of snapshot.daily) {
            if (b && typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
              const cur = merged.daily[b.date] ?? {
                pageViews: 0,
                gameViews: 0,
                checkoutClicks: 0,
                trailerPlays: 0,
                authorizedDownloads: 0,
              };
              merged.daily[b.date] = {
                pageViews: cur.pageViews + (Number(b.pageViews) || 0),
                gameViews: cur.gameViews + (Number(b.gameViews) || 0),
                checkoutClicks: cur.checkoutClicks + (Number(b.checkoutClicks) || 0),
                trailerPlays: cur.trailerPlays + (Number(b.trailerPlays) || 0),
                authorizedDownloads:
                  cur.authorizedDownloads + (Number(b.authorizedDownloads) || 0),
              };
            }
          }
        }
        if (Array.isArray(snapshot.recentEvents)) {
          const seenEvt = new Set(merged.recentEvents.map((e) => e.id));
          const combined = [...merged.recentEvents];
          for (const ev of snapshot.recentEvents) {
            if (ev && typeof ev.id === 'string' && !seenEvt.has(ev.id)) {
              seenEvt.add(ev.id);
              combined.push(ev);
            }
          }
          combined.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
          merged.recentEvents = combined.slice(0, 50);
        }
        store.analytics = merged;
        saveStore(store);
      }
    }

    res.json({analytics: buildLiveAnalyticsSummary(store)});
  });

  const httpServer = http.createServer(app);

  // Vite middleware in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    app.get('/manifest.webmanifest', (_req, res) => {
      res.type('application/manifest+json').json({
        id: '/',
        name: 'Adventure Forge Games Hub',
        short_name: 'AdvForge',
        description:
          'Curated download-and-install storefront, customer library, and owner studio for Adventure Forge independent games.',
        theme_color: '#07080A',
        background_color: '#07080A',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          {src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any'},
          {src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any'},
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      });
    });
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const allowedHosts = [
      '.run.app',
      '.googleusercontent.com',
      '.cloudworkstations.dev',
      '.web.app',
      '.firebaseapp.com',
    ];
    if (process.env.APP_URL) {
      try {
        const parsed = new URL(process.env.APP_URL);
        if (parsed.hostname) {
          allowedHosts.push(parsed.hostname);
        }
      } catch {
        // Ignore invalid APP_URL
      }
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts,
        hmr: hmrDisabled ? false : {server: httpServer},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Adventure Forge Games Hub listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
