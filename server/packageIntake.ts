// Direct-to-cloud package intake: upload sessions, size policy and streaming inspection.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_ZIP_POLICY,
  MAX_PACKAGE_COVER_BYTES,
  MAX_PACKAGE_MANIFEST_BYTES,
  formatZipBytes,
  zipSizeError,
  type ZipSizePolicy,
} from '../shared/uploadLimits.ts';
import {
  isPackageManifestPath,
  isUnsafePackagePath,
  parsePackageManifest,
  pickPackageCoverEntry,
  pickPackageEntryFile,
  type PackageManifest,
} from '../shared/packageScan.ts';
import {
  MAX_ACTIVE_UPLOADS_PER_OWNER,
  UPLOAD_SESSION_TTL_MS,
} from '../shared/uploadProtocol.ts';
import {
  cancelGcsResumableSession,
  createGcsResumableUpload,
  deleteGcsObject,
  getGcsObjectSummary,
  moveGcsObject,
  readGcsObjectRange,
} from './storage.ts';
import {readZipEntryBytes, scanZipDirectory, type ZipEntry, type ZipRangeReader} from './zipInspector.ts';

export interface PackageUploadSession {
  uploadId: string;
  ownerKey: string;
  filename: string;
  sizeBytes: number;
  gameId: string;
  title: string;
  publish: boolean;
  externalStoragePath: string;
  prefix: string;
  objectKey: string;
  /** Sensitive short-lived write credential. Never log or return this outside the init call. */
  sessionUrl: string;
  createdAtMs: number;
  expiresAtMs: number;
  finalObjectKey?: string;
  completedGameId?: string;
}

const sessions = new Map<string, PackageUploadSession>();

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = (process.env[name] || '').trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.floor(value);
}

// The active upload policy. Defaults come from shared/uploadLimits.ts and every bound
// can be changed with an environment variable instead of a code edit.
export function getPackageUploadPolicy(): ZipSizePolicy {
  const minBytes = readPositiveIntEnv('STUDIO_MIN_ZIP_BYTES', DEFAULT_ZIP_POLICY.minBytes);
  const configuredMax = readPositiveIntEnv('STUDIO_MAX_ZIP_BYTES', DEFAULT_ZIP_POLICY.maxBytes);
  const maxBytes = Math.max(minBytes, configuredMax);
  return {
    minBytes,
    maxBytes,
    minLabel: formatZipBytes(minBytes),
    maxLabel: formatZipBytes(maxBytes),
  };
}

export function validatePackageSize(
  sizeBytes: number,
  policy: ZipSizePolicy = getPackageUploadPolicy(),
): string | null {
  return zipSizeError(sizeBytes, policy);
}

export function sanitizePackageFilename(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const base = path.basename(raw.trim().replace(/\\/g, '/'));
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, '-').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  if (!/\.zip$/i.test(cleaned)) return null;
  return cleaned.slice(0, 180);
}

export function buildIncomingObjectKey(prefix: string, uploadId: string, filename: string): string {
  const safePrefix = prefix.replace(/^\/+|\/+$/g, '');
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '-');
  return [safePrefix, 'uploads', 'incoming', `${uploadId}-${safeName}`].filter(Boolean).join('/');
}

export async function createPackageUploadSession(params: {
  ownerKey: string;
  filename: string;
  sizeBytes: number;
  gameId: string;
  title: string;
  publish: boolean;
  externalStoragePath: string;
  prefix: string;
  origin?: string;
}): Promise<
  {ok: true; session: PackageUploadSession} | {ok: false; status: number; code: string; error: string}
> {
  const policy = getPackageUploadPolicy();
  const sizeError = validatePackageSize(params.sizeBytes, policy);
  if (sizeError) {
    return {
      ok: false,
      status: params.sizeBytes > policy.maxBytes ? 413 : 400,
      code: 'PACKAGE_SIZE_REJECTED',
      error: sizeError,
    };
  }
  if (countActiveSessionsForOwner(params.ownerKey) >= MAX_ACTIVE_UPLOADS_PER_OWNER) {
    return {
      ok: false,
      status: 429,
      code: 'TOO_MANY_ACTIVE_UPLOADS',
      error: `There are already ${MAX_ACTIVE_UPLOADS_PER_OWNER} uploads in progress for this studio. Finish or cancel one before you start another.`,
    };
  }

  const uploadId = cryptoRandomId();
  const objectKey = buildIncomingObjectKey(params.prefix, uploadId, params.filename);
  const created = await createGcsResumableUpload({
    objectKey,
    contentType: 'application/zip',
    origin: params.origin,
    metadata: {
      uploadId,
      studioOwner: params.ownerKey,
      filename: params.filename,
      declaredSize: String(params.sizeBytes),
      gameId: params.gameId,
    },
  });
  if (!created.ok) {
    return {
      ok: false,
      status: 502,
      code: 'CLOUD_SESSION_FAILED',
      error: `The cloud upload session could not be created: ${created.error}`,
    };
  }

  const now = Date.now();
  const session: PackageUploadSession = {
    uploadId,
    ownerKey: params.ownerKey,
    filename: params.filename,
    sizeBytes: params.sizeBytes,
    gameId: params.gameId,
    title: params.title,
    publish: params.publish,
    externalStoragePath: params.externalStoragePath,
    prefix: params.prefix,
    objectKey,
    sessionUrl: created.sessionUrl,
    createdAtMs: now,
    expiresAtMs: now + UPLOAD_SESSION_TTL_MS,
  };
  sessions.set(uploadId, session);
  return {ok: true, session};
}

export function findPackageUploadSession(uploadId: string): PackageUploadSession | null {
  return sessions.get(uploadId) || null;
}

export function markPackageUploadCompleted(
  uploadId: string,
  gameId: string,
  finalObjectKey: string,
): void {
  const session = sessions.get(uploadId);
  if (!session) return;
  session.completedGameId = gameId;
  session.finalObjectKey = finalObjectKey;
}

export function countActiveSessionsForOwner(ownerKey: string): number {
  let count = 0;
  for (const session of sessions.values()) {
    if (session.ownerKey === ownerKey && !session.completedGameId) count += 1;
  }
  return count;
}

// Removes a failed or rejected upload: cancels the session and deletes the partial object.
export async function discardPackageUpload(session: PackageUploadSession): Promise<void> {
  sessions.delete(session.uploadId);
  await cancelGcsResumableSession(session.sessionUrl);
  try {
    await deleteGcsObject(session.objectKey);
  } catch {
    // A missing or already removed object needs no further action.
  }
}

// Cancels uploads that were never finished, so abandoned sessions do not hold storage.
export async function pruneExpiredPackageUploads(now = Date.now()): Promise<number> {
  let removed = 0;
  for (const session of [...sessions.values()]) {
    if (session.completedGameId) {
      if (now - session.expiresAtMs > UPLOAD_SESSION_TTL_MS) {
        sessions.delete(session.uploadId);
      }
      continue;
    }
    if (now <= session.expiresAtMs) continue;
    await discardPackageUpload(session);
    removed += 1;
  }
  return removed;
}

export async function movePackageToRelease(
  session: PackageUploadSession,
  stamp: number,
): Promise<{ok: true; objectKey: string} | {ok: false; error: string}> {
  const safePrefix = session.prefix.replace(/^\/+|\/+$/g, '');
  const safeName = session.filename.replace(/[^a-zA-Z0-9._-]/g, '-');
  const releaseKey = [safePrefix, 'releases', `${stamp}-${session.uploadId.slice(0, 8)}-${safeName}`]
    .filter(Boolean)
    .join('/');
  const result = await moveGcsObject(session.objectKey, releaseKey);
  return result.ok
    ? {ok: true, objectKey: releaseKey}
    : {ok: false, error: result.error};
}

export interface InspectedPackage {
  entryFile: string;
  manifestFound: boolean;
  manifestName: string;
  manifestShortName: string;
  manifestDescription: string;
  fileCount: number;
  totalUncompressedBytes: number;
  cover: {name: string; data: Buffer} | null;
}

export type PackageInspectionResult =
  | {ok: true; package: InspectedPackage}
  | {ok: false; status: number; error: string};

function gcsZipReader(objectKey: string, sizeBytes: number): ZipRangeReader {
  return {
    size: sizeBytes,
    readRange: (start: number, length: number) => readGcsObjectRange(objectKey, start, length),
  };
}

// Reads the archive structure and the small entries it needs straight from Cloud Storage.
export async function inspectUploadedPackage(params: {
  objectKey: string;
  sizeBytes: number;
}): Promise<PackageInspectionResult> {
  const reader = gcsZipReader(params.objectKey, params.sizeBytes);

  const scan = await scanZipDirectory(reader);
  if (!scan.ok) {
    return {ok: false, status: 400, error: scan.error};
  }

  let manifestData: PackageManifest | null = null;
  let manifestFound = false;
  let manifestEntry: ZipEntry | undefined;

  const htmlCandidates: string[] = [];
  for (const entry of scan.entries) {
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.html') || lower.endsWith('.htm')) {
      htmlCandidates.push(entry.name);
    }
    if (!manifestEntry && isPackageManifestPath(entry.name)) {
      manifestEntry = entry;
    }
  }

  if (manifestEntry) {
    const manifestBytes = await readZipEntryBytes(
      reader,
      manifestEntry,
      MAX_PACKAGE_MANIFEST_BYTES,
    );
    if (manifestBytes.ok) {
      const parsed = parsePackageManifest(manifestBytes.data.toString('utf8'));
      if (parsed) {
        manifestData = parsed;
        manifestFound = true;
      }
    }
  }

  const entryNames = scan.entries.map((entry) => entry.name);
  const coverName = pickPackageCoverEntry(entryNames, manifestData?.icons);
  let cover: {name: string; data: Buffer} | null = null;
  if (coverName) {
    const coverEntry = scan.entries.find((entry) => entry.name === coverName);
    if (coverEntry) {
      const bytes = await readZipEntryBytes(reader, coverEntry, MAX_PACKAGE_COVER_BYTES);
      if (bytes.ok && bytes.data.length > 0) {
        cover = {name: coverName, data: bytes.data};
      }
    }
  }

  return {
    ok: true,
    package: {
      entryFile: pickPackageEntryFile(htmlCandidates),
      manifestFound,
      manifestName: typeof manifestData?.name === 'string' ? manifestData.name.trim() : '',
      manifestShortName:
        typeof manifestData?.short_name === 'string' ? manifestData.short_name.trim() : '',
      manifestDescription:
        typeof manifestData?.description === 'string' ? manifestData.description.trim() : '',
      fileCount: scan.entries.length,
      totalUncompressedBytes: scan.totalUncompressedBytes,
      cover,
    },
  };
}

export async function verifyUploadedObject(objectKey: string) {
  return getGcsObjectSummary(objectKey);
}

export function isSafeIncomingKey(objectKey: string, prefix: string): boolean {
  const safePrefix = prefix.replace(/^\/+|\/+$/g, '');
  const expected = [safePrefix, 'uploads', 'incoming'].filter(Boolean).join('/');
  if (!objectKey.startsWith(`${expected}/`)) return false;
  return !isUnsafePackagePath(objectKey);
}

export async function writePackageCoverToDisk(
  uploadsDir: string,
  cover: {name: string; data: Buffer},
): Promise<{fileName: string; fullPath: string} | null> {
  const ext = path.extname(cover.name).toLowerCase();
  const allowed = ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.gif';
  const fileName = `${Date.now()}-${cryptoRandomId(4)}${allowed ? ext : '.png'}`;
  const fullPath = path.resolve(uploadsDir, fileName);
  if (!fullPath.startsWith(uploadsDir + path.sep)) return null;
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, {recursive: true});
  fs.writeFileSync(fullPath, cover.data);
  return {fileName, fullPath};
}

function cryptoRandomId(byteLength = 16): string {
  return crypto.randomBytes(byteLength).toString('hex');
}
