import crypto from 'node:crypto';
import fs from 'node:fs';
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
  const googleAuthAvailable = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
      process.env.K_SERVICE ||
      process.env.GOOGLE_CLOUD_PROJECT,
  );

  if (!firestoreConfigured) {
    firestoreBlocker = 'firebase-applet-config.json is missing projectId or firestoreDatabaseId.';
  } else if (!googleAuthAvailable) {
    firestoreBlocker = 'No Google credentials on this host; Firestore Admin probe skipped.';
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
  const client = getGcsClient();

  if (!googleAuthAvailable) {
    gcsBlocker = 'No Google credentials on this host; Cloud Storage probe skipped.';
  } else if (!client) {
    gcsBlocker = 'Google Cloud Storage client could not initialize.';
  } else if (gcs.candidateBuckets.length === 0) {
    gcsBlocker =
      'GCS_BUCKET_NAME is not configured and no storageBucket was found in firebase-applet-config.json.';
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
        probeErrors.push(`Bucket "${candidate}" does not exist.`);
      } catch (err) {
        probeErrors.push(`${candidate}: ${formatCloudError(err)}`);
      }
    }
    if (!gcsReachable) {
      gcsBlocker = gcs.configured
        ? probeErrors[0] || `Configured GCS bucket "${gcs.bucketName}" is unreachable.`
        : `No authorized Cloud Storage bucket found (${probeErrors.join(' | ')}). Creating a bucket requires Cloud Billing & IAM access.`;
    }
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

  const durableReady = firestoreAdminReachable && gcsReachable;
  let summaryMessage =
    'Durable cloud storage is active: metadata in Firestore and binaries in Google Cloud Storage.';
  if (!durableReady) {
    summaryMessage =
      'Local .data/ storage persists across normal server restarts only and is ephemeral across Cloud Run redeployments. Firestore Admin IAM and a Cloud Storage bucket (which requires billing approval) are still needed for off-container cloud persistence.';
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
    gcsConfigured: Boolean(detectedBucketName),
    gcsBucketName: detectedBucketName,
    gcsBackupBucketName: gcs.backupBucketName || detectedBucketName,
    gcsReachable,
    gcsBlocker,
    durableReady,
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
}): Promise<{ok: true; sessionUrl: string; bucketName: string} | {ok: false; error: string}> {
  const gcs = getGcsConfig();
  if (!gcs.bucketName) {
    return {ok: false, error: 'GCS_BUCKET_NAME is not configured on this server.'};
  }
  const client = getGcsClient();
  if (!client) {
    return {ok: false, error: 'Google Cloud Storage client unavailable.'};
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
      return {ok: false, error: 'Cloud Storage returned no upload session URL.'};
    }
    return {ok: true, sessionUrl, bucketName: gcs.bucketName};
  } catch (err) {
    return {ok: false, error: formatCloudError(err)};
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

