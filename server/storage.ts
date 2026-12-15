import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {Readable} from 'node:stream';
import {Storage} from '@google-cloud/storage';
import {getApps, initializeApp, type App} from 'firebase-admin/app';
import {getFirestore, type Firestore} from 'firebase-admin/firestore';
import type {
  DurableStorageStatus,
  PurchaseLedgerRecord,
  StudioGameRecord,
} from '../shared/types.ts';

export interface FirebaseConfigSummary {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
}

export interface DurableCustomerSummary {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  authProvider: string;
  passkeyCount?: number;
  createdAt?: string;
  updatedAt?: string;
  lastSignInAt?: string;
  lastDevice?: string;
}

export interface StoreMirrorPayload {
  games: StudioGameRecord[];
  purchases: PurchaseLedgerRecord[];
  customers?: DurableCustomerSummary[];
  analyticsSummary?: unknown;
  studioCredentialHash?: string | null;
  studioSessionVersion?: number;
}

let cachedAdminApp: App | null = null;
let cachedFirestore: Firestore | null = null;
let cachedStorage: Storage | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function formatCloudError(err: unknown): string {
  if (!err) return 'Unknown cloud error';
  if (err instanceof Error) return err.message;
  return String(err);
}

export function getGcsConfig(firebaseConfig?: FirebaseConfigSummary) {
  const explicitBucket = (process.env.GCS_BUCKET_NAME || '').trim();
  const candidateBuckets: string[] = [];
  if (explicitBucket) {
    candidateBuckets.push(explicitBucket);
  } else {
    const fbBucket = (firebaseConfig?.storageBucket || '').trim();
    if (fbBucket) candidateBuckets.push(fbBucket);
    if (firebaseConfig?.projectId?.trim()) {
      const appspot = `${firebaseConfig.projectId.trim()}.appspot.com`;
      if (!candidateBuckets.includes(appspot)) candidateBuckets.push(appspot);
    }
  }
  const bucketName = explicitBucket;
  const backupBucketName = (process.env.GCS_BACKUP_BUCKET_NAME || bucketName || '').trim();
  const rawPrefix = (process.env.GCS_PREFIX || 'adventure-forge').trim();
  const prefix = rawPrefix.replace(/^\/+|\/+$/g, '') || 'adventure-forge';
  return {
    bucketName,
    backupBucketName,
    candidateBuckets,
    prefix,
    configured: Boolean(bucketName),
  };
}

export function getFirestoreAdmin(cfg: FirebaseConfigSummary): Firestore | null {
  if (!cfg.projectId) return null;
  try {
    if (!cachedAdminApp) {
      const existing = getApps();
      cachedAdminApp =
        existing.length > 0 ? existing[0] : initializeApp({projectId: cfg.projectId});
    }
    if (!cachedFirestore) {
      cachedFirestore = cfg.firestoreDatabaseId
        ? getFirestore(cachedAdminApp, cfg.firestoreDatabaseId)
        : getFirestore(cachedAdminApp);
    }
    return cachedFirestore;
  } catch {
    return null;
  }
}

// Minimal auth client for a local Cloud Storage emulator (STORAGE_EMULATOR_HOST).
// A real deployment never sets that variable and keeps the normal Google credentials.
function createEmulatorAuthClient(projectId: string) {
  return {
    getProjectId: async () => projectId,
    getUniverseDomain: async () => 'googleapis.com',
    getCredentials: async () => ({client_email: 'storage-emulator@local', private_key: ''}),
    request: async (opts: {adapter?: (requestOpts: unknown) => Promise<unknown>}) => {
      if (typeof opts.adapter === 'function') {
        return opts.adapter(opts);
      }
      throw new Error('The storage emulator needs a request adapter.');
    },
  };
}

export function getGcsClient(): Storage | null {
  try {
    if (!cachedStorage) {
      const emulatorHost = (process.env.STORAGE_EMULATOR_HOST || '').trim();
      if (emulatorHost) {
        const projectId = (process.env.GOOGLE_CLOUD_PROJECT || '').trim() || 'adventure-forge-emulator';
        cachedStorage = new Storage({
          apiEndpoint: emulatorHost,
          projectId,
          authClient: createEmulatorAuthClient(projectId) as never,
        });
      } else {
        cachedStorage = new Storage();
      }
    }
    return cachedStorage;
  } catch {
    return null;
  }
}

export interface GcsCredentialInfo {
  source: DurableStorageStatus['gcsCredentials'];
  serviceAccountEmail: string | null;
  projectId: string | null;
}

// Reports which Google Cloud identity the backend will use, without ever exposing key material.
export async function getGcsCredentialInfo(): Promise<GcsCredentialInfo> {
  const projectId =
    (process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || '').trim() || null;
  if ((process.env.STORAGE_EMULATOR_HOST || '').trim()) {
    return {source: 'emulator', serviceAccountEmail: null, projectId};
  }
  const hasKeyFile = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim());
  const hasUserAdc = (() => {
    try {
      return fs.existsSync(
        path.join(os.homedir(), '.config', 'gcloud', 'application_default_credentials.json'),
      );
    } catch {
      return false;
    }
  })();
  const onGoogleRuntime = Boolean(
    process.env.K_SERVICE || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCE_METADATA_HOST,
  );
  if (!hasKeyFile && !hasUserAdc && !onGoogleRuntime) {
    return {source: 'none', serviceAccountEmail: null, projectId};
  }
  let serviceAccountEmail: string | null = null;
  try {
    const client = getGcsClient() as unknown as {
      authClient?: {getCredentials?: () => Promise<{client_email?: string}>};
    } | null;
    const creds = await withTimeout(
      client?.authClient?.getCredentials?.() ?? Promise.resolve(null),
      3000,
      'Google credentials probe',
    );
    if (creds && typeof creds.client_email === 'string' && creds.client_email) {
      serviceAccountEmail = creds.client_email;
    }
  } catch {
    // The metadata server may be slow or blocked; the detected source is still reported.
  }
  return {
    source: hasKeyFile || hasUserAdc ? 'service-account-key' : 'runtime-service-account',
    serviceAccountEmail,
    projectId,
  };
}

export type GcsFailureCode =
  | 'GCS_BUCKET_NOT_CONFIGURED'
  | 'GCS_CREDENTIALS_MISSING'
  | 'GCS_AUTH_FAILED'
  | 'GCS_BUCKET_NOT_FOUND'
  | 'GCS_PERMISSION_DENIED'
  | 'GCS_API_DISABLED'
  | 'GCS_UNREACHABLE'
  | 'GCS_SESSION_FAILED';

export interface GcsFailure {
  ok: false;
  code: GcsFailureCode;
  error: string;
  hint: string;
}

// Turns a raw Google Cloud error into an actionable message: what failed and what to change.
export function classifyGcsFailure(err: unknown, bucketName: string): GcsFailure {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unknown Google Cloud Storage error';
  const rawCode = (err as {code?: unknown} | null)?.code;
  const statusMatch = String(rawCode ?? '').match(/^\d{3}$/);
  const status = statusMatch ? Number(statusMatch[0]) : NaN;
  const lower = raw.toLowerCase();
  const bucketLabel = bucketName || 'the configured bucket';

  if (
    lower.includes('has not been used in project') ||
    lower.includes('accessnotconfigured') ||
    lower.includes('service_disabled') ||
    lower.includes('service disabled') ||
    (lower.includes('storage api') && lower.includes('disabled'))
  ) {
    return {
      ok: false,
      code: 'GCS_API_DISABLED',
      error: `The Cloud Storage API is disabled for this Google Cloud project: ${raw}`,
      hint: 'Enable storage.googleapis.com in the bucket project, wait a minute, then try again.',
    };
  }
  if (
    lower.includes('could not load the default credentials') ||
    lower.includes('invalid_grant') ||
    lower.includes('invalid grant') ||
    status === 401 ||
    lower.includes('unauthenticated') ||
    lower.includes('invalid authentication credentials')
  ) {
    return {
      ok: false,
      code: 'GCS_AUTH_FAILED',
      error: `Google Cloud Storage rejected the backend credentials: ${raw}`,
      hint: 'Run the backend on Cloud Run with a runtime service account, or set GOOGLE_APPLICATION_CREDENTIALS on the host to a valid service-account key file.',
    };
  }
  if (
    status === 404 ||
    lower.includes('does not exist') ||
    lower.includes('not found') ||
    lower.includes('no such bucket')
  ) {
    return {
      ok: false,
      code: 'GCS_BUCKET_NOT_FOUND',
      error: `The Cloud Storage bucket "${bucketLabel}" was not found: ${raw}`,
      hint: `Set GCS_BUCKET_NAME on the backend to an existing bucket in the service account project (the current value is "${bucketLabel}").`,
    };
  }
  if (
    status === 403 ||
    lower.includes('permission') ||
    lower.includes('forbidden') ||
    lower.includes('does not have storage.') ||
    lower.includes('insufficient permission')
  ) {
    return {
      ok: false,
      code: 'GCS_PERMISSION_DENIED',
      error: `The backend service account does not have permission to use bucket "${bucketLabel}": ${raw}`,
      hint: `Grant the runtime service account roles/storage.objectAdmin on bucket "${bucketLabel}" (or storage.objects.create, storage.objects.get, storage.objects.delete and storage.buckets.get).`,
    };
  }
  if (
    ['enotfound', 'econnrefused', 'econnreset', 'etimedout', 'eai_again', 'socket hang up', 'network'].some(
      (token) => lower.includes(token),
    ) ||
    lower.includes('timed out')
  ) {
    return {
      ok: false,
      code: 'GCS_UNREACHABLE',
      error: `The backend could not reach Google Cloud Storage: ${raw}`,
      hint: 'Check the Cloud Run egress settings and that storage.googleapis.com is reachable from the backend.',
    };
  }
  return {
    ok: false,
    code: 'GCS_SESSION_FAILED',
    error: `Cloud Storage could not create a resumable upload session for "${bucketLabel}": ${raw}`,
    hint: 'Check the bucket name, the service-account roles and the Cloud Storage API status in the Google Cloud console.',
  };
}

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function normalizeGcsKey(prefix: string, folder: string, filename: string): string {
  const cleanName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '-');
  const cleanFolder = folder.replace(/^\/+|\/+$/g, '');
  const cleanPrefix = prefix.replace(/^\/+|\/+$/g, '');
  return [cleanPrefix, cleanFolder, cleanName].filter(Boolean).join('/');
}

function scanLocalUploads(uploadsDir: string): Array<{
  filename: string;
  fullPath: string;
  sizeBytes: number;
  sha256: string;
}> {
  if (!fs.existsSync(uploadsDir)) return [];
  const entries = fs.readdirSync(uploadsDir, {withFileTypes: true});
  const results: Array<{
    filename: string;
    fullPath: string;
    sizeBytes: number;
    sha256: string;
  }> = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const fullPath = path.resolve(uploadsDir, entry.name);
    if (!fullPath.startsWith(uploadsDir + path.sep)) continue;
    try {
      const buf = fs.readFileSync(fullPath);
      results.push({
        filename: entry.name,
        fullPath,
        sizeBytes: buf.length,
        sha256: computeSha256Hex(buf),
      });
    } catch {
      // Skip unreadable file without crashing
    }
  }
  return results;
}

export async function getDurableStorageStatus(params: {
  dataDir: string;
  storeFile: string;
  uploadsDir: string;
  firebaseConfig: FirebaseConfigSummary;
}): Promise<DurableStorageStatus> {
  const {dataDir, storeFile, uploadsDir, firebaseConfig} = params;
  const localUploads = scanLocalUploads(uploadsDir);
  const localUploadsBytes = localUploads.reduce((sum, item) => sum + item.sizeBytes, 0);
  const gcs = getGcsConfig(firebaseConfig);

  const runtimePlatform = process.env.K_SERVICE
    ? `Google Cloud Run (${process.env.K_SERVICE})`
    : 'Local / Container Filesystem (Ephemeral across redeployments)';

  const firestoreConfigured = Boolean(
    firebaseConfig.projectId && firebaseConfig.firestoreDatabaseId,
  );
  let firestoreAdminReachable = false;
  let firestoreBlocker: string | null = null;
  // Cloud Run provides ambient credentials. A local host without ADC would otherwise
  // throw from a detached Google auth promise and take the whole server down.
  const credentials = await getGcsCredentialInfo();
  // Firestore Admin needs real Google credentials; the local emulator does not provide them.
  const googleAuthAvailable =
    credentials.source !== 'none' && credentials.source !== 'emulator';

  if (!firestoreConfigured) {
    firestoreBlocker = 'firebase-applet-config.json is missing projectId or firestoreDatabaseId.';
  } else if (!googleAuthAvailable) {
    firestoreBlocker =
      'No Google credentials on the backend. Run on Cloud Run with a service account, or set GOOGLE_APPLICATION_CREDENTIALS.';
  } else {
    const db = getFirestoreAdmin(firebaseConfig);
    if (!db) {
      firestoreBlocker = 'Unable to initialize Firebase Admin SDK.';
    } else {
      try {
        await withTimeout(
          db.collection('studio_games').limit(1).get(),
          3500,
          'Firestore Admin probe',
        );
        firestoreAdminReachable = true;
      } catch (err) {
        firestoreBlocker = formatCloudError(err);
      }
    }
  }

  let detectedBucketName = gcs.bucketName;
  let gcsReachable = false;
  let gcsBlocker: string | null = null;
  let gcsUploadSessionReady = false;
  let gcsUploadSessionBlocker: string | null = null;
  const client = getGcsClient();

  if (credentials.source === 'none') {
    gcsBlocker =
      'The backend has no Google Cloud credentials. Run it on Cloud Run with a service account, or set GOOGLE_APPLICATION_CREDENTIALS on the host.';
  } else if (!client) {
    gcsBlocker = 'Google Cloud Storage client could not initialize.';
  } else if (gcs.candidateBuckets.length === 0) {
    gcsBlocker =
      'GCS_BUCKET_NAME is not set on the backend and firebase-applet-config.json has no storageBucket. Set GCS_BUCKET_NAME to the existing bucket.';
  } else {
    const probeErrors: string[] = [];
    for (const candidate of gcs.candidateBuckets) {
      try {
        const [exists] = await withTimeout(
          client.bucket(candidate).exists(),
          3500,
          `GCS bucket probe (${candidate})`,
        );
        if (exists) {
          detectedBucketName = candidate;
          gcsReachable = true;
          gcsBlocker = null;
          break;
        }
        probeErrors.push(`Bucket "${candidate}" does not exist or is not visible to the backend service account.`);
      } catch (err) {
        const failure = classifyGcsFailure(err, candidate);
        probeErrors.push(`${failure.error} ${failure.hint}`);
      }
    }
    if (!gcsReachable) {
      gcsBlocker = gcs.configured
        ? probeErrors[0] || `Configured GCS bucket "${gcs.bucketName}" is unreachable.`
        : `No accessible Cloud Storage bucket found (${probeErrors.join(' | ')}). Set GCS_BUCKET_NAME to the existing bucket.`;
    }
  }

  // A reachable bucket is not enough: the browser upload needs a resumable session,
  // which requires storage.objects.create on the bucket. Start one and cancel it.
  if (gcsReachable && detectedBucketName) {
    const probeKey = `${gcs.prefix}/uploads/probes/${crypto.randomUUID()}.probe`;
    const probe = await createGcsResumableUpload({
      objectKey: probeKey,
      contentType: 'application/octet-stream',
      metadata: {probe: 'storage-status'},
    });
    if (probe.ok) {
      gcsUploadSessionReady = true;
      await cancelGcsResumableSession(probe.sessionUrl);
    } else {
      gcsUploadSessionBlocker = `${probe.error} ${probe.hint}`;
    }
  } else {
    gcsUploadSessionBlocker =
      gcsBlocker || 'Upload sessions are unavailable because the bucket is not reachable.';
  }

  let lastBackupAt: string | null = null;
  let lastBackupSha256: string | null = null;
  let lastBackupLocation: string | null = null;
  try {
    const rollingPath = path.join(dataDir, 'backups', 'latest-verified-backup.json');
    const rollingShaPath = path.join(dataDir, 'backups', 'latest-verified-backup.sha256');
    if (fs.existsSync(rollingPath) && fs.existsSync(rollingShaPath)) {
      const raw = fs.readFileSync(rollingPath, 'utf8');
      const expectedSha = fs.readFileSync(rollingShaPath, 'utf8').trim();
      const actualSha = computeSha256Hex(Buffer.from(raw, 'utf8'));
      if (expectedSha && expectedSha === actualSha) {
        const parsed = JSON.parse(raw) as {exportedAt?: string};
        lastBackupAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null;
        lastBackupSha256 = actualSha;
        lastBackupLocation = rollingPath;
      }
    }
  } catch {
    // Ignore unreadable backup cache
  }

  const durableReady = firestoreAdminReachable && gcsReachable && gcsUploadSessionReady;
  const storageBlockers: string[] = [];
  if (!firestoreAdminReachable) {
    storageBlockers.push(`Firestore: ${firestoreBlocker || 'not reachable from the backend'}`);
  }
  if (!gcsReachable) {
    storageBlockers.push(`Cloud Storage bucket: ${gcsBlocker || 'not reachable from the backend'}`);
  } else if (!gcsUploadSessionReady) {
    storageBlockers.push(
      `Upload sessions: ${gcsUploadSessionBlocker || 'the resumable upload probe failed'}`,
    );
  }
  let summaryMessage: string;
  if (durableReady) {
    summaryMessage = `Durable cloud storage is active: metadata in Firestore and binaries in Google Cloud Storage bucket "${detectedBucketName}".`;
  } else if (storageBlockers.length > 0) {
    summaryMessage = `Durable cloud storage is not ready. ${storageBlockers.join(' ')}`;
  } else {
    summaryMessage = 'Durable cloud storage is not ready.';
  }

  return {
    runtimePlatform,
    ephemeralLocalPath: dataDir,
    localStoreExists: fs.existsSync(storeFile),
    localUploadsCount: localUploads.length,
    localUploadsBytes,
    firestoreConfigured,
    firestoreProjectId: firebaseConfig.projectId,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
    firestoreAdminReachable,
    firestoreBlocker,
    storageProviderLabel: 'Google Cloud Storage',
    gcsConfigured: gcs.configured || Boolean(detectedBucketName),
    gcsBucketName: detectedBucketName,
    gcsBackupBucketName: gcs.backupBucketName || detectedBucketName,
    gcsProjectId: credentials.projectId || firebaseConfig.projectId || null,
    gcsCredentials: credentials.source,
    gcsServiceAccountEmail: credentials.serviceAccountEmail,
    gcsReachable,
    gcsBlocker,
    gcsUploadSessionReady,
    gcsUploadSessionBlocker,
    durableReady,
    storageBlockers,
    summaryMessage,
    lastBackupAt,
    lastBackupSha256,
    lastBackupLocation,
  };
}

export async function uploadObjectToGcs(params: {
  objectKey: string;
  buffer: Buffer;
  contentType: string;
  bucketOverride?: string;
}): Promise<{
  uploaded: boolean;
  bucketName: string;
  objectKey: string;
  sha256: string;
  sizeBytes: number;
  error?: string;
}> {
  const gcs = getGcsConfig();
  const targetBucket = (params.bucketOverride || gcs.bucketName).trim();
  const sha256 = computeSha256Hex(params.buffer);

  if (!targetBucket) {
    return {
      uploaded: false,
      bucketName: '',
      objectKey: params.objectKey,
      sha256,
      sizeBytes: params.buffer.length,
      error: 'GCS_BUCKET_NAME is not configured.',
    };
  }

  const client = getGcsClient();
  if (!client) {
    return {
      uploaded: false,
      bucketName: targetBucket,
      objectKey: params.objectKey,
      sha256,
      sizeBytes: params.buffer.length,
      error: 'Google Cloud Storage client unavailable.',
    };
  }

  try {
    const cleanKey = params.objectKey.replace(/^\/+/, '');
    const file = client.bucket(targetBucket).file(cleanKey);
    await withTimeout(
      file.save(params.buffer, {
        resumable: false,
        validation: 'crc32c',
        metadata: {
          contentType: params.contentType,
          cacheControl: 'private, no-store',
          metadata: {
            sha256,
          },
        },
      }),
      15000,
      'GCS upload',
    );

    // Verify object exists and size matches before confirming durability
    const [meta] = await withTimeout(file.getMetadata(), 5000, 'GCS verify metadata');
    const remoteSize = Number(meta.size || 0);
    if (remoteSize !== params.buffer.length) {
      return {
        uploaded: false,
        bucketName: targetBucket,
        objectKey: cleanKey,
        sha256,
        sizeBytes: params.buffer.length,
        error: `Checksum/size verification mismatch (expected ${params.buffer.length} bytes, stored ${remoteSize}).`,
      };
    }

    return {
      uploaded: true,
      bucketName: targetBucket,
      objectKey: cleanKey,
      sha256,
      sizeBytes: params.buffer.length,
    };
  } catch (err) {
    return {
      uploaded: false,
      bucketName: targetBucket,
      objectKey: params.objectKey,
      sha256,
      sizeBytes: params.buffer.length,
      error: formatCloudError(err),
    };
  }
}

// Streams a local file (for example a 500 MB to 25 TB game package) to GCS without
// loading it into memory. Sizes are checked against the stored object afterwards.
export async function uploadFileToGcs(params: {
  objectKey: string;
  filePath: string;
  contentType: string;
  sha256: string;
  sizeBytes: number;
  bucketOverride?: string;
}): Promise<{
  uploaded: boolean;
  bucketName: string;
  objectKey: string;
  sha256: string;
  sizeBytes: number;
  error?: string;
}> {
  const gcs = getGcsConfig();
  const targetBucket = (params.bucketOverride || gcs.bucketName).trim();
  const cleanKey = params.objectKey.replace(/^\/+/, '');
  const base = {
    bucketName: targetBucket,
    objectKey: cleanKey,
    sha256: params.sha256,
    sizeBytes: params.sizeBytes,
  };

  if (!targetBucket) {
    return {...base, bucketName: '', uploaded: false, error: 'GCS_BUCKET_NAME is not configured.'};
  }
  const client = getGcsClient();
  if (!client) {
    return {...base, uploaded: false, error: 'Google Cloud Storage client unavailable.'};
  }

  try {
    const bucket = client.bucket(targetBucket);
    // Resumable upload from a file stream: memory use stays flat for any file size.
    await bucket.upload(params.filePath, {
      destination: cleanKey,
      resumable: true,
      validation: 'crc32c',
      metadata: {
        contentType: params.contentType,
        cacheControl: 'private, no-store',
        metadata: {
          sha256: params.sha256,
        },
      },
    });

    const [meta] = await withTimeout(
      bucket.file(cleanKey).getMetadata(),
      30000,
      'GCS verify metadata',
    );
    const remoteSize = Number(meta.size || 0);
    if (remoteSize !== params.sizeBytes) {
      return {
        ...base,
        uploaded: false,
        error: `Checksum/size verification mismatch (expected ${params.sizeBytes} bytes, stored ${remoteSize}).`,
      };
    }
    return {...base, uploaded: true};
  } catch (err) {
    return {...base, uploaded: false, error: formatCloudError(err)};
  }
}

export function isGcsConfigured(): boolean {
  return getGcsConfig().configured;
}

function gcsFileOrNull(objectKey: string) {
  const gcs = getGcsConfig();
  if (!gcs.bucketName) return null;
  const client = getGcsClient();
  if (!client) return null;
  return client.bucket(gcs.bucketName).file(objectKey.replace(/^\/+/, ''));
}

// Creates a Cloud Storage resumable session so the browser can upload straight to the bucket.
// The returned URL is a short-lived write credential: never log it or send it anywhere else.
export async function createGcsResumableUpload(params: {
  objectKey: string;
  contentType: string;
  metadata: Record<string, string>;
  origin?: string;
}): Promise<{ok: true; sessionUrl: string; bucketName: string} | GcsFailure> {
  const gcs = getGcsConfig();
  if (!gcs.bucketName) {
    return {
      ok: false,
      code: 'GCS_BUCKET_NOT_CONFIGURED',
      error: 'GCS_BUCKET_NAME is not set on the backend, so no Cloud Storage upload session can be created.',
      hint: 'Set GCS_BUCKET_NAME in the Cloud Run service environment to the existing bucket name, then redeploy or restart the service.',
    };
  }
  const credentials = await getGcsCredentialInfo();
  if (credentials.source === 'none') {
    return {
      ok: false,
      code: 'GCS_CREDENTIALS_MISSING',
      error: 'The backend has no Google Cloud credentials, so it cannot reach Cloud Storage.',
      hint: 'Run the backend on Cloud Run with a runtime service account, or set GOOGLE_APPLICATION_CREDENTIALS on the host to a service-account key file.',
    };
  }
  const client = getGcsClient();
  if (!client) {
    return {
      ok: false,
      code: 'GCS_AUTH_FAILED',
      error: 'The Google Cloud Storage client could not start on the backend.',
      hint: 'Check the @google-cloud/storage install and the backend credentials.',
    };
  }
  try {
    const file = client.bucket(gcs.bucketName).file(params.objectKey.replace(/^\/+/, ''));
    const [sessionUrl] = await withTimeout(
      file.createResumableUpload({
        metadata: {
          contentType: params.contentType,
          cacheControl: 'private, no-store',
          metadata: params.metadata,
        },
        ...(params.origin ? {origin: params.origin} : {}),
        preconditionOpts: {ifGenerationMatch: 0},
      }),
      20000,
      'GCS resumable session',
    );
    if (!sessionUrl) {
      return {
        ok: false,
        code: 'GCS_SESSION_FAILED',
        error: `Cloud Storage returned no upload session URL for bucket "${gcs.bucketName}".`,
        hint: 'Check the Cloud Storage API status and the backend logs.',
      };
    }
    return {ok: true, sessionUrl, bucketName: gcs.bucketName};
  } catch (err) {
    return classifyGcsFailure(err, gcs.bucketName);
  }
}

// Cancels a resumable session that was never finished. Best effort only.
export async function cancelGcsResumableSession(sessionUrl: string): Promise<void> {
  if (!sessionUrl) return;
  try {
    await withTimeout(fetch(sessionUrl, {method: 'DELETE'}), 10000, 'GCS resumable cancel');
  } catch {
    // An expired or already finished session needs no cancellation.
  }
}

export interface GcsObjectSummary {
  sizeBytes: number;
  generation: string;
  crc32c: string;
  md5Hash: string;
  contentType: string;
  updatedAt: string;
  metadata: Record<string, string>;
}

export async function getGcsObjectSummary(
  objectKey: string,
): Promise<
  | {ok: true; summary: GcsObjectSummary}
  | {ok: false; notFound: boolean; error: string}
> {
  const file = gcsFileOrNull(objectKey);
  if (!file) {
    return {ok: false, notFound: false, error: 'GCS_BUCKET_NAME is not configured on this server.'};
  }
  try {
    const [meta] = await withTimeout(file.getMetadata(), 20000, 'GCS object metadata');
    const rawMetadata = (meta.metadata || {}) as Record<string, unknown>;
    const metadata: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawMetadata)) {
      if (typeof value === 'string') metadata[key] = value;
    }
    return {
      ok: true,
      summary: {
        sizeBytes: Number(meta.size || 0),
        generation: String(meta.generation || ''),
        crc32c: String(meta.crc32c || ''),
        md5Hash: String(meta.md5Hash || ''),
        contentType: String(meta.contentType || ''),
        updatedAt: String(meta.updated || ''),
        metadata,
      },
    };
  } catch (err) {
    const notFound = Boolean(
      err && typeof err === 'object' && (err as {code?: number}).code === 404,
    );
    return {
      ok: false,
      notFound,
      error: notFound ? 'The uploaded object was not found in Cloud Storage.' : formatCloudError(err),
    };
  }
}

// Reads an exact byte range from a stored object. Used for streaming ZIP inspection.
export async function readGcsObjectRange(
  objectKey: string,
  start: number,
  length: number,
): Promise<Buffer> {
  const file = gcsFileOrNull(objectKey);
  if (!file) throw new Error('GCS_BUCKET_NAME is not configured on this server.');
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(length) || length <= 0) {
    throw new Error('Invalid object byte range.');
  }
  const end = start + length - 1;
  const stream = file.createReadStream({start, end});
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

// Moves a verified upload out of the incoming prefix into the private releases prefix.
export async function moveGcsObject(
  fromKey: string,
  toKey: string,
): Promise<{ok: true; objectKey: string} | {ok: false; error: string}> {
  const from = gcsFileOrNull(fromKey);
  if (!from) {
    return {ok: false, error: 'GCS_BUCKET_NAME is not configured on this server.'};
  }
  const cleanTo = toKey.replace(/^\/+/, '');
  try {
    await withTimeout(from.move(cleanTo), 120000, 'GCS object move');
    return {ok: true, objectKey: cleanTo};
  } catch (err) {
    return {ok: false, error: formatCloudError(err)};
  }
}

export async function deleteGcsObject(
  objectKey: string,
): Promise<{ok: boolean; error?: string}> {
  const file = gcsFileOrNull(objectKey);
  if (!file) return {ok: false, error: 'GCS_BUCKET_NAME is not configured on this server.'};
  try {
    await withTimeout(file.delete({ignoreNotFound: true}), 20000, 'GCS object delete');
    return {ok: true};
  } catch (err) {
    return {ok: false, error: formatCloudError(err)};
  }
}

export async function getGcsDownloadDelivery(params: {
  objectKey: string;
  downloadName: string;
  /** Serve inline (storefront media) instead of as an attachment. */
  inline?: boolean;
}): Promise<
  | {mode: 'signed_url'; url: string}
  | {mode: 'stream'; stream: Readable; sizeBytes?: number; contentType?: string}
  | {mode: 'error'; error: string}
> {
  const gcs = getGcsConfig();
  if (!gcs.bucketName) {
    return {mode: 'error', error: 'GCS_BUCKET_NAME is not configured.'};
  }
  const client = getGcsClient();
  if (!client) {
    return {mode: 'error', error: 'GCS client unavailable.'};
  }
  const cleanKey = params.objectKey.replace(/^\/+/, '');
  const file = client.bucket(gcs.bucketName).file(cleanKey);

  try {
    const [exists] = await withTimeout(file.exists(), 4000, 'GCS object exists');
    if (!exists) {
      return {mode: 'error', error: `Object "${cleanKey}" not found in GCS bucket.`};
    }
    const safeDispositionName = path
      .basename(params.downloadName || 'game-package.zip')
      .replace(/["\r\n]/g, '_');

    try {
      const [signedUrl] = await withTimeout(
        file.getSignedUrl({
          version: 'v4',
          action: 'read',
          expires: Date.now() + 120 * 1000,
          ...(params.inline
            ? {}
            : {responseDisposition: `attachment; filename="${safeDispositionName}"`}),
        }),
        4000,
        'GCS V4 signed URL',
      );
      return {mode: 'signed_url', url: signedUrl};
    } catch {
      // Runtime service account without iam.serviceAccounts.signBlob falls back to authenticated stream
      const [meta] = await withTimeout(file.getMetadata(), 4000, 'GCS file metadata');
      return {
        mode: 'stream',
        stream: file.createReadStream(),
        sizeBytes: meta.size ? Number(meta.size) : undefined,
        contentType: meta.contentType || 'application/zip',
      };
    }
  } catch (err) {
    return {mode: 'error', error: formatCloudError(err)};
  }
}

export async function syncStoreToFirestoreAdmin(params: {
  firebaseConfig: FirebaseConfigSummary;
  mirror: StoreMirrorPayload;
}): Promise<{synced: boolean; error?: string}> {
  const db = getFirestoreAdmin(params.firebaseConfig);
  if (!db) {
    return {synced: false, error: 'Firestore Admin SDK not configured.'};
  }
  try {
    // Non-destructive merge writes to studio_games, public_games, studio_purchases, customers, studio_internal
    const batch = db.batch();
    for (const game of params.mirror.games) {
      const safeId = game.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
      if (!safeId) continue;
      batch.set(db.collection('studio_games').doc(safeId), game, {merge: true});
      if (game.status !== 'draft') {
        const publicCopy = {
          id: game.id,
          slug: game.slug,
          title: game.title,
          tagline: game.tagline,
          category: game.category,
          status: game.status,
          featured: game.featured,
          vaultExclusive: game.vaultExclusive,
          editorialBadge: game.editorialBadge || 'none',
          description: game.description,
          coverImage: game.coverImage,
          heroImage: game.heroImage,
          screenshots: game.screenshots,
          trailerUrl: game.trailerUrl,
          trailerPoster: game.trailerPoster,
          pricePlaceholder: game.pricePlaceholder,
          availabilityPlaceholder: game.availabilityPlaceholder,
          versionPlaceholder: game.versionPlaceholder,
          releasePlaceholder: game.releasePlaceholder,
          supportedDevices: game.supportedDevices,
          payhipCheckoutUrl: game.payhipCheckoutUrl,
          hasPayhipConfig: game.hasPayhipConfig,
          hasDownloadPackage: game.hasDownloadPackage,
          downloadPackageName: game.downloadPackageName,
          downloadPlatforms: game.downloadPlatforms || [],
          testedInstallPlatforms: game.testedInstallPlatforms || [],
          downloadFormatLabel: game.downloadFormatLabel || '',
          storageProviderLabel: game.storageProviderLabel || '',
          pwaBundle: game.pwaBundle ?? null,
          updatedAt: game.updatedAt,
        };
        batch.set(db.collection('public_games').doc(safeId), publicCopy, {merge: true});
      }
    }

    for (const purchase of params.mirror.purchases) {
      const safeId = purchase.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
      if (!safeId) continue;
      batch.set(db.collection('studio_purchases').doc(safeId), purchase, {merge: true});
    }

    if (Array.isArray(params.mirror.customers)) {
      for (const customer of params.mirror.customers) {
        const safeUid = customer.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
        if (!safeUid) continue;
        batch.set(db.collection('customers').doc(safeUid), customer, {merge: true});
      }
    }

    if (params.mirror.analyticsSummary) {
      batch.set(
        db.collection('analytics_snapshots').doc('live'),
        params.mirror.analyticsSummary as Record<string, unknown>,
        {merge: true},
      );
    }

    batch.set(
      db.collection('studio_internal').doc('auth_state'),
      {
        studioSessionVersion: params.mirror.studioSessionVersion ?? 1,
        updatedAt: new Date().toISOString(),
      },
      {merge: true},
    );

    await withTimeout(batch.commit(), 8000, 'Firestore Admin batch sync');
    return {synced: true};
  } catch (err) {
    return {synced: false, error: formatCloudError(err)};
  }
}

export async function exportIndependentBackup(params: {
  storeSnapshot: unknown;
  firebaseConfig?: FirebaseConfigSummary;
}): Promise<{
  exportedAt: string;
  sha256: string;
  sizeBytes: number;
  uploadedToGcs: boolean;
  gcsUri: string | null;
  error: string | null;
  backupDocument: string;
}> {
  const exportedAt = new Date().toISOString();
  const payloadObj = {
    format: 'adventure-forge-independent-backup-v1',
    exportedAt,
    snapshot: params.storeSnapshot,
  };
  const serialized = JSON.stringify(payloadObj, null, 2);
  const buffer = Buffer.from(serialized, 'utf8');
  const sha256 = computeSha256Hex(buffer);

  const gcs = getGcsConfig();
  const backupBucket = gcs.backupBucketName || gcs.bucketName;
  if (!backupBucket) {
    return {
      exportedAt,
      sha256,
      sizeBytes: buffer.length,
      uploadedToGcs: false,
      gcsUri: null,
      error:
        'GCS_BUCKET_NAME / GCS_BACKUP_BUCKET_NAME is not configured. Download the checksummed JSON backup directly.',
      backupDocument: serialized,
    };
  }

  const stamp = exportedAt.replace(/[:.]/g, '-');
  const objectKey = normalizeGcsKey(gcs.prefix, 'backups', `store-backup-${stamp}.json`);
  const uploadResult = await uploadObjectToGcs({
    objectKey,
    buffer,
    contentType: 'application/json',
    bucketOverride: backupBucket,
  });

  return {
    exportedAt,
    sha256,
    sizeBytes: buffer.length,
    uploadedToGcs: uploadResult.uploaded,
    gcsUri: uploadResult.uploaded ? `gs://${uploadResult.bucketName}/${uploadResult.objectKey}` : null,
    error: uploadResult.error || null,
    backupDocument: serialized,
  };
}

export async function migrateLocalDataToDurableStorage(params: {
  dryRun: boolean;
  dataDir: string;
  storeFile: string;
  uploadsDir: string;
  firebaseConfig: FirebaseConfigSummary;
  mirror: StoreMirrorPayload;
}): Promise<{
  ok: boolean;
  dryRun: boolean;
  status: DurableStorageStatus;
  plannedFiles: Array<{
    filename: string;
    sizeBytes: number;
    sha256: string;
    targetGcsKey: string;
    matchedGameId: string | null;
  }>;
  migratedFiles: Array<{
    filename: string;
    gcsObjectKey: string;
    sha256: string;
    sizeBytes: number;
    verified: boolean;
    matchedGameId: string | null;
  }>;
  gameUpdates: Array<{
    gameId: string;
    gcsObjectKey: string;
    packageSha256: string;
  }>;
  firestoreSynced: boolean;
  backupUri: string | null;
  backupSha256: string | null;
  blockers: string[];
}> {
  const status = await getDurableStorageStatus({
    dataDir: params.dataDir,
    storeFile: params.storeFile,
    uploadsDir: params.uploadsDir,
    firebaseConfig: params.firebaseConfig,
  });

  const gcs = getGcsConfig();
  const localUploads = scanLocalUploads(params.uploadsDir);
  const plannedFiles = localUploads.map((file) => {
    const matchedGame = params.mirror.games.find(
      (g) =>
        (g.downloadPackageUrl && path.basename(g.downloadPackageUrl) === file.filename) ||
        (g.coverImage && path.basename(g.coverImage) === file.filename) ||
        (g.heroImage && path.basename(g.heroImage) === file.filename),
    );
    const isReleaseArchive = file.filename.toLowerCase().endsWith('.zip');
    const folder = isReleaseArchive ? 'releases' : 'media';
    const targetGcsKey = normalizeGcsKey(gcs.prefix, folder, file.filename);
    return {
      filename: file.filename,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
      targetGcsKey,
      matchedGameId: matchedGame ? matchedGame.id : null,
    };
  });

  const blockers: string[] = [];
  if (status.firestoreBlocker) blockers.push(`Firestore: ${status.firestoreBlocker}`);
  if (status.gcsBlocker) blockers.push(`GCS: ${status.gcsBlocker}`);

  if (params.dryRun) {
    return {
      ok: true,
      dryRun: true,
      status,
      plannedFiles,
      migratedFiles: [],
      gameUpdates: [],
      firestoreSynced: false,
      backupUri: null,
      backupSha256: null,
      blockers,
    };
  }

  // Live migration: NEVER claim success unless destination GCS and Firestore are actually reachable and verified
  if (!status.gcsReachable || !status.firestoreAdminReachable) {
    return {
      ok: false,
      dryRun: false,
      status,
      plannedFiles,
      migratedFiles: [],
      gameUpdates: [],
      firestoreSynced: false,
      backupUri: null,
      backupSha256: null,
      blockers:
        blockers.length > 0
          ? blockers
          : ['Durable storage services are not reachable from this runtime yet.'],
    };
  }

  const migratedFiles: Array<{
    filename: string;
    gcsObjectKey: string;
    sha256: string;
    sizeBytes: number;
    verified: boolean;
    matchedGameId: string | null;
  }> = [];
  const gameUpdates: Array<{
    gameId: string;
    gcsObjectKey: string;
    packageSha256: string;
  }> = [];

  for (const planned of plannedFiles) {
    const fullPath = path.resolve(params.uploadsDir, planned.filename);
    const buf = fs.readFileSync(fullPath);
    const ext = path.extname(planned.filename).toLowerCase();
    const contentType =
      ext === '.zip'
        ? 'application/zip'
        : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.mp4'
              ? 'video/mp4'
              : ext === '.webm'
                ? 'video/webm'
                : 'image/jpeg';
    const res = await uploadObjectToGcs({
      objectKey: planned.targetGcsKey,
      buffer: buf,
      contentType,
    });
    if (!res.uploaded) {
      blockers.push(`Upload failed for ${planned.filename}: ${res.error || 'Unknown error'}`);
      continue;
    }
    migratedFiles.push({
      filename: planned.filename,
      gcsObjectKey: res.objectKey,
      sha256: res.sha256,
      sizeBytes: res.sizeBytes,
      verified: true,
      matchedGameId: planned.matchedGameId,
    });
    if (planned.matchedGameId && ext === '.zip') {
      gameUpdates.push({
        gameId: planned.matchedGameId,
        gcsObjectKey: res.objectKey,
        packageSha256: res.sha256,
      });
    }
  }

  const fsSync = await syncStoreToFirestoreAdmin({
    firebaseConfig: params.firebaseConfig,
    mirror: params.mirror,
  });
  if (!fsSync.synced && fsSync.error) {
    blockers.push(`Firestore sync failed: ${fsSync.error}`);
  }

  const backupRes = await exportIndependentBackup({
    storeSnapshot: params.mirror,
    firebaseConfig: params.firebaseConfig,
  });
  if (!backupRes.uploadedToGcs && backupRes.error) {
    blockers.push(`Backup upload failed: ${backupRes.error}`);
  }

  return {
    ok: blockers.length === 0 && fsSync.synced && backupRes.uploadedToGcs,
    dryRun: false,
    status,
    plannedFiles,
    migratedFiles,
    gameUpdates,
    firestoreSynced: fsSync.synced,
    backupUri: backupRes.gcsUri,
    backupSha256: backupRes.sha256,
    blockers,
  };
}

export interface ParsedBackupSnapshot {
  format: 'adventure-forge-independent-backup-v1';
  exportedAt: string;
  sha256: string;
  games: StudioGameRecord[];
  purchases: PurchaseLedgerRecord[];
  customers: DurableCustomerSummary[];
}

export function verifyAndParseBackupEnvelope(params: {
  backupDocument: string;
  expectedSha256?: string;
}):
  | {ok: true; parsed: ParsedBackupSnapshot}
  | {ok: false; error: string} {
  const raw = typeof params.backupDocument === 'string' ? params.backupDocument : '';
  if (!raw.trim()) {
    return {ok: false, error: 'Backup document is empty.'};
  }
  const actualSha = computeSha256Hex(Buffer.from(raw, 'utf8'));
  const expected = typeof params.expectedSha256 === 'string' ? params.expectedSha256.trim().toLowerCase() : '';
  if (expected && expected !== actualSha) {
    return {
      ok: false,
      error: `Backup SHA-256 verification failed (expected ${expected.slice(0, 12)}..., computed ${actualSha.slice(0, 12)}...).`,
    };
  }

  try {
    const obj = JSON.parse(raw) as {
      format?: string;
      exportedAt?: string;
      snapshot?: {
        games?: unknown;
        purchases?: unknown;
        customers?: unknown;
      };
    };
    if (obj.format !== 'adventure-forge-independent-backup-v1' || !obj.snapshot || typeof obj.snapshot !== 'object') {
      return {ok: false, error: 'Unrecognized backup format. Expected adventure-forge-independent-backup-v1.'};
    }
    const games = Array.isArray(obj.snapshot.games)
      ? obj.snapshot.games.filter(
          (g): g is StudioGameRecord => Boolean(g && typeof g === 'object' && typeof (g as StudioGameRecord).id === 'string'),
        )
      : [];
    const purchases = Array.isArray(obj.snapshot.purchases)
      ? obj.snapshot.purchases.filter(
          (p): p is PurchaseLedgerRecord =>
            Boolean(p && typeof p === 'object' && typeof (p as PurchaseLedgerRecord).id === 'string'),
        )
      : [];
    const customers = Array.isArray(obj.snapshot.customers)
      ? obj.snapshot.customers.filter(
          (c): c is DurableCustomerSummary =>
            Boolean(c && typeof c === 'object' && typeof (c as DurableCustomerSummary).uid === 'string' && typeof (c as DurableCustomerSummary).email === 'string'),
        )
      : [];

    return {
      ok: true,
      parsed: {
        format: 'adventure-forge-independent-backup-v1',
        exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
        sha256: actualSha,
        games,
        purchases,
        customers,
      },
    };
  } catch {
    return {ok: false, error: 'Backup document is not valid JSON.'};
  }
}

export function isTimestampNewer(candidateIso: string | undefined, currentIso: string | undefined): boolean {
  const cMs = candidateIso ? Date.parse(candidateIso) : 0;
  const curMs = currentIso ? Date.parse(currentIso) : 0;
  if (!Number.isFinite(cMs)) return false;
  if (!Number.isFinite(curMs)) return cMs > 0;
  return cMs > curMs;
}

