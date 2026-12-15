// Adventure Forge first-party persistent storage engine.
// Stores immutable content-addressed game files and library records on a
// persistent filesystem directory. No external storage provider is used.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type {FileHandle} from 'node:fs/promises';
import path from 'node:path';
import {
  buildPublicCatalog,
  buildPublicReleases,
} from '../shared/catalogView.ts';
import {
  StorageApiError,
  type StorageHealth,
  type StorageIntegrityIssue,
  type StorageIntegrityResult,
  type StoragePublishResult,
  type StoredFileRecord,
  type StoredUploadKind,
  type UploadPartInfo,
  type UploadPartResponse,
  type UploadSessionStatus,
} from '../shared/storageTypes.ts';
import {
  normalizeGameCategory,
  type GameListingStatus,
  type GameRelease,
  type StudioGameRecord,
} from '../shared/types.ts';

const DEFAULT_CHUNK_SIZE_BYTES = 8 * 1024 * 1024;
const MIN_CHUNK_SIZE_BYTES = 64 * 1024;
const MAX_CHUNK_SIZE_BYTES = 64 * 1024 * 1024;
const DEFAULT_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const DATA_FILE_PATTERN = /\/api\/storage\/files\/([a-f0-9]{64})(?:\/|$|\?)/i;

type UploadStatusKind = 'uploading' | 'completed';

interface InternalUploadSession {
  uploadId: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
  kind: StoredUploadKind;
  chunkSizeBytes: number;
  totalParts: number;
  expectedSha256?: string;
  parts: Record<string, UploadPartInfo>;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  status: UploadStatusKind;
  file?: StoredFileRecord;
}

export interface PublicationRecord {
  key: string;
  verifiedAt: string;
  fingerprint: string;
}

export interface StorageEngineOptions {
  rootDir?: string;
  chunkSizeBytes?: number;
  uploadTtlMs?: number;
}

function parsePositiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

function clampChunkSize(value: number): number {
  return Math.min(MAX_CHUNK_SIZE_BYTES, Math.max(MIN_CHUNK_SIZE_BYTES, Math.floor(value)));
}

function assertSafeId(id: unknown, label: string): string {
  if (typeof id !== 'string' || !SAFE_ID_PATTERN.test(id)) {
    throw new StorageApiError(400, 'INVALID_ID', `Invalid ${label}.`);
  }
  return id;
}

function assertSha256(value: unknown, label = 'sha256'): string {
  if (typeof value !== 'string' || !HASH_PATTERN.test(value.toLowerCase())) {
    throw new StorageApiError(400, 'INVALID_SHA256', `Invalid ${label}.`);
  }
  return value.toLowerCase();
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function safeFileName(name: unknown, fallback = 'file'): string {
  const cleaned = String(name || '')
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(-180);
  return cleaned || fallback;
}

function normalizeStatus(value: unknown, fallback: GameListingStatus = 'draft'): GameListingStatus {
  return value === 'published' || value === 'upcoming' || value === 'draft' ? value : fallback;
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'release'
  );
}

function makeDefaultGame(id: string, title: string, now: string): StudioGameRecord {
  return {
    id,
    slug: `${slugify(title)}-${id.slice(-8)}`.replace(/--+/g, '-'),
    title,
    tagline: '',
    category: 'Other Applications',
    status: 'draft',
    featured: false,
    vaultExclusive: false,
    editorialBadge: 'none',
    description: '',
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
    payhipCheckoutUrl: '',
    hasPayhipConfig: false,
    hasDownloadPackage: false,
    downloadPackageName: '',
    downloadPlatforms: [],
    testedInstallPlatforms: [],
    downloadFormatLabel: '',
    storageProviderLabel: 'Adventure Forge Storage',
    pwaBundle: null,
    deliveryType: 'download',
    installNotes: '',
    updatedAt: now,
    payhipProductId: '',
    externalStoragePath: '',
    downloadPackageUrl: '',
    gcsObjectKey: '',
    launchUrl: '',
  };
}

function parseFileShaFromUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const match = DATA_FILE_PATTERN.exec(url);
  return match ? match[1].toLowerCase() : null;
}

function toIso(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

async function writeAll(handle: FileHandle, buffer: Buffer): Promise<void> {
  let written = 0;
  while (written < buffer.length) {
    const result = await handle.write(buffer, written, buffer.length - written);
    if (result.bytesWritten <= 0) {
      throw new StorageApiError(500, 'DISK_WRITE_FAILED', 'Could not write to storage disk.');
    }
    written += result.bytesWritten;
  }
}

export class StorageEngine {
  readonly rootDir: string;
  readonly chunkSizeBytes: number;
  readonly uploadTtlMs: number;

  private readonly blobsDir: string;
  private readonly uploadsDir: string;
  private readonly filesDir: string;
  private readonly gamesDir: string;
  private readonly releasesDir: string;
  private readonly tmpDir: string;
  private readonly publicationsFile: string;
  private readonly ready: Promise<void>;

  constructor(options: StorageEngineOptions = {}) {
    const envRoot = process.env.STORAGE_DIR;
    this.rootDir = path.resolve(options.rootDir || envRoot || path.join(process.cwd(), '.data', 'storage'));
    const envChunk = parsePositiveInt(process.env.STORAGE_CHUNK_SIZE_BYTES, DEFAULT_CHUNK_SIZE_BYTES);
    this.chunkSizeBytes = clampChunkSize(options.chunkSizeBytes || envChunk);
    const envTtl = parsePositiveInt(process.env.STORAGE_UPLOAD_TTL_MS, DEFAULT_UPLOAD_TTL_MS);
    this.uploadTtlMs = options.uploadTtlMs || envTtl;
    this.blobsDir = path.join(this.rootDir, 'blobs', 'sha256');
    this.uploadsDir = path.join(this.rootDir, 'uploads');
    this.filesDir = path.join(this.rootDir, 'files');
    this.gamesDir = path.join(this.rootDir, 'games');
    this.releasesDir = path.join(this.rootDir, 'releases');
    this.tmpDir = path.join(this.rootDir, 'tmp');
    this.publicationsFile = path.join(this.rootDir, 'publications.json');
    this.ready = this.initialize();
  }

  private async initialize(): Promise<void> {
    await Promise.all([
      fsp.mkdir(this.blobsDir, {recursive: true}),
      fsp.mkdir(this.uploadsDir, {recursive: true}),
      fsp.mkdir(this.filesDir, {recursive: true}),
      fsp.mkdir(this.gamesDir, {recursive: true}),
      fsp.mkdir(this.releasesDir, {recursive: true}),
      fsp.mkdir(this.tmpDir, {recursive: true}),
    ]);
    await this.cleanupExpiredUploads();
  }

  async init(): Promise<void> {
    await this.ready;
  }

  private async writeJson(filePath: string, value: unknown): Promise<void> {
    await fsp.mkdir(path.dirname(filePath), {recursive: true});
    const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    let handle: FileHandle | null = null;
    try {
      handle = await fsp.open(tmp, 'w');
      await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;
      await fsp.rename(tmp, filePath);
    } catch (err) {
      if (handle) await handle.close().catch(() => undefined);
      await fsp.rm(tmp, {force: true}).catch(() => undefined);
      throw err;
    }
  }

  private async readJson<T>(filePath: string): Promise<T | null> {
    try {
      const text = await fsp.readFile(filePath, 'utf8');
      return JSON.parse(text) as T;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') return null;
      if (err instanceof SyntaxError) {
        throw new StorageApiError(500, 'METADATA_CORRUPT', `Stored record is not valid JSON: ${path.basename(filePath)}.`);
      }
      throw err;
    }
  }

  private async listJsonRecords<T>(dir: string): Promise<T[]> {
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dir, {withFileTypes: true});
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
      throw err;
    }
    const records: T[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const record = await this.readJson<T>(path.join(dir, entry.name));
      if (record) records.push(record);
    }
    return records;
  }

  private blobPath(sha256: string): string {
    return path.join(this.blobsDir, sha256.slice(0, 2), sha256);
  }

  private uploadDir(uploadId: string): string {
    return path.join(this.uploadsDir, assertSafeId(uploadId, 'upload id'));
  }

  private sessionPath(uploadId: string): string {
    return path.join(this.uploadDir(uploadId), 'session.json');
  }

  private fileRecordPath(sha256: string): string {
    return path.join(this.filesDir, `${assertSha256(sha256)}.json`);
  }

  private gamePath(id: string): string {
    return path.join(this.gamesDir, `${assertSafeId(id, 'game id')}.json`);
  }

  private releasePath(id: string): string {
    return path.join(this.releasesDir, `${assertSafeId(id, 'release id')}.json`);
  }

  private fileDownloadUrl(sha256: string, fileName: string): string {
    return `/api/storage/files/${sha256}/${encodeURIComponent(safeFileName(fileName))}`;
  }

  private toUploadStatus(session: InternalUploadSession): UploadSessionStatus {
    const parts = Object.values(session.parts).sort((a, b) => a.partNumber - b.partNumber);
    const uploadedBytes = parts.reduce((sum, part) => sum + part.sizeBytes, 0);
    return {
      uploadId: session.uploadId,
      fileName: session.fileName,
      sizeBytes: session.sizeBytes,
      contentType: session.contentType,
      kind: session.kind,
      chunkSizeBytes: session.chunkSizeBytes,
      totalParts: session.totalParts,
      uploadedBytes,
      receivedParts: parts,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      expiresAt: session.expiresAt,
      status: session.status,
      ...(session.file ? {file: session.file} : {}),
    };
  }

  private async readUploadSession(uploadId: string, removeExpired = true): Promise<InternalUploadSession> {
    const session = await this.readJson<InternalUploadSession>(this.sessionPath(uploadId));
    if (!session) {
      throw new StorageApiError(404, 'UPLOAD_NOT_FOUND', 'Upload session not found.');
    }
    if (Date.parse(session.expiresAt) <= Date.now()) {
      if (removeExpired) await fsp.rm(this.uploadDir(uploadId), {recursive: true, force: true});
      throw new StorageApiError(404, 'UPLOAD_EXPIRED', 'Upload session expired.');
    }
    return session;
  }

  async createUpload(input: Record<string, unknown>): Promise<UploadSessionStatus> {
    await this.ready;
    const fileName = safeFileName(input.fileName, '');
    if (!fileName) throw new StorageApiError(400, 'INVALID_FILENAME', 'File name is required.');
    const rawSize = input.sizeBytes;
    const sizeBytes = typeof rawSize === 'number' ? rawSize : typeof rawSize === 'string' ? Number(rawSize) : NaN;
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
      throw new StorageApiError(400, 'INVALID_SIZE', 'File size must be a positive whole number of bytes.');
    }
    const kind: StoredUploadKind = input.kind === 'media' ? 'media' : 'package';
    const contentType =
      asString(input.contentType, '').trim().slice(0, 200) ||
      (kind === 'package' ? 'application/zip' : 'application/octet-stream');
    let expectedSha256: string | undefined;
    if (input.expectedSha256 !== undefined && input.expectedSha256 !== null && input.expectedSha256 !== '') {
      expectedSha256 = assertSha256(input.expectedSha256, 'expected sha256');
    }
    const chunkSizeBytes = this.chunkSizeBytes;
    const totalParts = Math.ceil(sizeBytes / chunkSizeBytes);
    if (!Number.isSafeInteger(totalParts) || totalParts < 1) {
      throw new StorageApiError(400, 'INVALID_SIZE', 'File size cannot be split into upload parts.');
    }
    const uploadId = `up-${crypto.randomUUID()}`;
    const now = new Date();
    const nowIso = now.toISOString();
    const session: InternalUploadSession = {
      uploadId,
      fileName,
      sizeBytes,
      contentType,
      kind,
      chunkSizeBytes,
      totalParts,
      ...(expectedSha256 ? {expectedSha256} : {}),
      parts: {},
      createdAt: nowIso,
      updatedAt: nowIso,
      expiresAt: new Date(now.getTime() + this.uploadTtlMs).toISOString(),
      status: 'uploading',
    };
    await fsp.mkdir(path.join(this.uploadDir(uploadId), 'parts'), {recursive: true});
    await this.writeJson(this.sessionPath(uploadId), session);
    return this.toUploadStatus(session);
  }

  async getUploadStatus(uploadId: string): Promise<UploadSessionStatus> {
    await this.ready;
    const session = await this.readUploadSession(uploadId);
    return this.toUploadStatus(session);
  }

  async receivePart(
    uploadId: string,
    partNumber: number,
    body: AsyncIterable<Uint8Array | string>,
    options: {contentLength?: number; expectedSha256?: string | null} = {},
  ): Promise<UploadPartResponse> {
    await this.ready;
    if (!Number.isSafeInteger(partNumber) || partNumber < 0) {
      throw new StorageApiError(400, 'INVALID_PART_NUMBER', 'Part number must be a non-negative whole number.');
    }
    const session = await this.readUploadSession(uploadId);
    if (session.status === 'completed') {
      throw new StorageApiError(409, 'UPLOAD_COMPLETED', 'Upload is already completed.');
    }
    if (partNumber >= session.totalParts) {
      throw new StorageApiError(400, 'INVALID_PART_NUMBER', `Part number must be below ${session.totalParts}.`);
    }
    if (options.contentLength !== undefined) {
      if (!Number.isFinite(options.contentLength) || options.contentLength <= 0) {
        throw new StorageApiError(400, 'INVALID_PART_SIZE', 'Part body must not be empty.');
      }
      if (options.contentLength > session.chunkSizeBytes) {
        throw new StorageApiError(413, 'PART_TOO_LARGE', `Part cannot be larger than ${session.chunkSizeBytes} bytes.`);
      }
    }
    const expectedChunkSha = options.expectedSha256 ? assertSha256(options.expectedSha256, 'chunk checksum') : null;

    const partsDir = path.join(this.uploadDir(uploadId), 'parts');
    await fsp.mkdir(partsDir, {recursive: true});
    const tmpPath = path.join(partsDir, `part-${partNumber}-${crypto.randomBytes(6).toString('hex')}.tmp`);
    const finalPath = path.join(partsDir, `${partNumber}.part`);
    const hash = crypto.createHash('sha256');
    let bytes = 0;
    let handle: FileHandle | null = null;
    try {
      handle = await fsp.open(tmpPath, 'wx');
      for await (const chunk of body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (bytes + buffer.length > session.chunkSizeBytes) {
          throw new StorageApiError(413, 'PART_TOO_LARGE', `Part cannot be larger than ${session.chunkSizeBytes} bytes.`);
        }
        bytes += buffer.length;
        if (buffer.length > 0) {
          hash.update(buffer);
          await writeAll(handle, buffer);
        }
      }
      if (bytes === 0) {
        throw new StorageApiError(400, 'EMPTY_PART', 'Part body must not be empty.');
      }
      if (options.contentLength !== undefined && bytes !== options.contentLength) {
        throw new StorageApiError(400, 'PART_SIZE_MISMATCH', 'Part byte count does not match Content-Length.');
      }
      const digest = hash.digest('hex');
      if (expectedChunkSha && digest !== expectedChunkSha) {
        throw new StorageApiError(400, 'PART_CHECKSUM_MISMATCH', 'Received part does not match its checksum.');
      }
      await handle.sync();
      await handle.close();
      handle = null;
      await fsp.rename(tmpPath, finalPath);
      const now = new Date();
      const nowIso = now.toISOString();
      session.parts[String(partNumber)] = {
        partNumber,
        sizeBytes: bytes,
        sha256: digest,
        receivedAt: nowIso,
      };
      session.updatedAt = nowIso;
      session.expiresAt = new Date(now.getTime() + this.uploadTtlMs).toISOString();
      await this.writeJson(this.sessionPath(uploadId), session);
      const status = this.toUploadStatus(session);
      return {
        uploadId,
        partNumber,
        sizeBytes: bytes,
        sha256: digest,
        uploadedBytes: status.uploadedBytes,
        receivedPartsCount: status.receivedParts.length,
        totalParts: session.totalParts,
      };
    } catch (err) {
      if (handle) await handle.close().catch(() => undefined);
      await fsp.rm(tmpPath, {force: true}).catch(() => undefined);
      throw err;
    }
  }

  async completeUpload(uploadId: string, expectedSha256?: string | null): Promise<{file: StoredFileRecord; duplicate: boolean}> {
    await this.ready;
    const session = await this.readUploadSession(uploadId);
    if (session.status === 'completed' && session.file) {
      const existing = await this.getFileRecord(session.file.sha256);
      return {file: {...(existing || session.file), duplicate: true}, duplicate: true};
    }
    const expected = expectedSha256
      ? assertSha256(expectedSha256, 'expected sha256')
      : session.expectedSha256
        ? assertSha256(session.expectedSha256, 'expected sha256')
        : null;
    if (expectedSha256 && session.expectedSha256 && expected && assertSha256(session.expectedSha256) !== expected) {
      throw new StorageApiError(400, 'CHECKSUM_CONFLICT', 'Requested checksum differs from the upload session checksum.');
    }
    const missingParts: number[] = [];
    for (let i = 0; i < session.totalParts; i += 1) {
      const part = session.parts[String(i)];
      if (!part) {
        missingParts.push(i);
        continue;
      }
      const partPath = path.join(this.uploadDir(uploadId), 'parts', `${i}.part`);
      try {
        const stat = await fsp.stat(partPath);
        if (!stat.isFile() || stat.size !== part.sizeBytes) {
          delete session.parts[String(i)];
          missingParts.push(i);
        }
      } catch {
        delete session.parts[String(i)];
        missingParts.push(i);
      }
    }
    if (missingParts.length > 0) {
      await this.writeJson(this.sessionPath(uploadId), session);
      throw new StorageApiError(409, 'UPLOAD_INCOMPLETE', `Upload is missing ${missingParts.length} part(s). Resend the missing parts, then complete again.`);
    }

    const tmpAssembled = path.join(this.tmpDir, `${uploadId}-${crypto.randomBytes(6).toString('hex')}.assemble`);
    const hash = crypto.createHash('sha256');
    let totalBytes = 0;
    let output: FileHandle | null = null;
    try {
      output = await fsp.open(tmpAssembled, 'wx');
      for (let i = 0; i < session.totalParts; i += 1) {
        const partPath = path.join(this.uploadDir(uploadId), 'parts', `${i}.part`);
        const input = await fsp.open(partPath, 'r');
        try {
          const buffer = Buffer.allocUnsafe(1024 * 1024);
          let position = 0;
          while (true) {
            const {bytesRead} = await input.read(buffer, 0, buffer.length, position);
            if (bytesRead <= 0) break;
            const slice = buffer.subarray(0, bytesRead);
            hash.update(slice);
            await writeAll(output, slice);
            totalBytes += bytesRead;
            position += bytesRead;
          }
        } finally {
          await input.close();
        }
      }
      await output.sync();
      await output.close();
      output = null;
      if (totalBytes !== session.sizeBytes) {
        throw new StorageApiError(400, 'SIZE_MISMATCH', `Assembled size ${totalBytes} does not match declared size ${session.sizeBytes}.`);
      }
      const actualSha = hash.digest('hex');
      if (expected && actualSha !== expected) {
        throw new StorageApiError(422, 'FILE_CHECKSUM_MISMATCH', 'Uploaded bytes do not match the expected SHA-256 checksum.');
      }

      const blob = this.blobPath(actualSha);
      let duplicate = false;
      try {
        const stat = await fsp.stat(blob);
        if (!stat.isFile() || stat.size !== totalBytes) {
          throw new StorageApiError(500, 'BLOB_CONFLICT', 'Existing stored file has an unexpected size.');
        }
        duplicate = true;
        await fsp.rm(tmpAssembled, {force: true});
      } catch (err) {
        if (err instanceof StorageApiError) throw err;
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
        await fsp.mkdir(path.dirname(blob), {recursive: true});
        await fsp.rename(tmpAssembled, blob);
      }

      let record = await this.getFileRecord(actualSha);
      if (!record) {
        const now = new Date().toISOString();
        record = {
          sha256: actualSha,
          sizeBytes: totalBytes,
          fileName: safeFileName(session.fileName),
          contentType: session.contentType,
          kind: session.kind,
          createdAt: now,
          storageKey: actualSha,
          downloadUrl: this.fileDownloadUrl(actualSha, safeFileName(session.fileName)),
        };
        await this.writeJson(this.fileRecordPath(actualSha), record);
      }
      const now = new Date();
      const nowIso = now.toISOString();
      session.status = 'completed';
      session.file = record;
      session.updatedAt = nowIso;
      session.expiresAt = new Date(now.getTime() + this.uploadTtlMs).toISOString();
      await this.writeJson(this.sessionPath(uploadId), session);
      // Completed parts are no longer needed; keep only the idempotent session record.
      await fsp.rm(path.join(this.uploadDir(uploadId), 'parts'), {recursive: true, force: true}).catch(() => undefined);
      return {file: {...record, duplicate}, duplicate};
    } catch (err) {
      if (output) await output.close().catch(() => undefined);
      await fsp.rm(tmpAssembled, {force: true}).catch(() => undefined);
      throw err;
    }
  }

  async abortUpload(uploadId: string): Promise<{ok: true}> {
    await this.ready;
    const safe = assertSafeId(uploadId, 'upload id');
    await fsp.rm(this.uploadDir(safe), {recursive: true, force: true});
    return {ok: true};
  }

  async cleanupExpiredUploads(nowMs = Date.now()): Promise<number> {
    let removed = 0;
    let entries: fs.Dirent[] = [];
    try {
      entries = await fsp.readdir(this.uploadsDir, {withFileTypes: true});
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return 0;
      throw err;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(this.uploadsDir, entry.name);
      const session = await this.readJson<InternalUploadSession>(path.join(dir, 'session.json')).catch(() => null);
      if (!session || Date.parse(session.expiresAt) <= nowMs) {
        await fsp.rm(dir, {recursive: true, force: true}).catch(() => undefined);
        removed += 1;
      }
    }
    // Remove stale temporary files left by a crash during completion.
    try {
      const tmpEntries = await fsp.readdir(this.tmpDir, {withFileTypes: true});
      const cutoff = nowMs - Math.max(this.uploadTtlMs, 60 * 60 * 1000);
      for (const entry of tmpEntries) {
        if (!entry.isFile()) continue;
        const file = path.join(this.tmpDir, entry.name);
        const stat = await fsp.stat(file).catch(() => null);
        if (stat && stat.mtimeMs < cutoff) await fsp.rm(file, {force: true}).catch(() => undefined);
      }
    } catch {
      // Temporary cleanup is best effort.
    }
    return removed;
  }

  async getFileRecord(sha256: string): Promise<StoredFileRecord | null> {
    const sha = assertSha256(sha256);
    return this.readJson<StoredFileRecord>(this.fileRecordPath(sha));
  }

  async listFileRecords(): Promise<StoredFileRecord[]> {
    await this.ready;
    const records = await this.listJsonRecords<StoredFileRecord>(this.filesDir);
    return records.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async getDownload(sha256: string): Promise<{record: StoredFileRecord; filePath: string; sizeBytes: number}> {
    await this.ready;
    const sha = assertSha256(sha256);
    const record = await this.getFileRecord(sha);
    if (!record) throw new StorageApiError(404, 'FILE_NOT_FOUND', 'Stored file not found.');
    const filePath = this.blobPath(sha);
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) throw new Error('not a file');
      return {record, filePath, sizeBytes: stat.size};
    } catch {
      throw new StorageApiError(404, 'FILE_MISSING', 'Stored file bytes are missing.');
    }
  }

  async listGames(): Promise<StudioGameRecord[]> {
    await this.ready;
    const games = await this.listJsonRecords<StudioGameRecord>(this.gamesDir);
    return games.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  async getGame(id: string): Promise<StudioGameRecord | null> {
    await this.ready;
    return this.readJson<StudioGameRecord>(this.gamePath(id));
  }

  async saveGame(input: unknown): Promise<StudioGameRecord> {
    await this.ready;
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new StorageApiError(400, 'INVALID_GAME', 'Game record must be a JSON object.');
    }
    const raw = input as Record<string, unknown>;
    const id = assertSafeId(raw.id, 'game id');
    const existing = await this.getGame(id);
    const now = new Date().toISOString();
    const title = asString(raw.title, existing?.title || 'Untitled').trim() || 'Untitled';
    const base = existing || makeDefaultGame(id, title, now);
    const source: Record<string, unknown> = {...base, ...raw};
    const status = normalizeStatus(raw.status ?? base.status, base.status);
    const editorialBadge =
      source.editorialBadge === 'game_of_the_week' ||
      source.editorialBadge === 'game_of_the_month' ||
      source.editorialBadge === 'game_of_the_year'
        ? source.editorialBadge
        : 'none';
    const supportedDevices = Array.isArray(raw.supportedDevices)
      ? raw.supportedDevices.filter(
          (item): item is {platform: string; controls: string} =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as {platform?: unknown}).platform === 'string' &&
            typeof (item as {controls?: unknown}).controls === 'string',
        )
      : base.supportedDevices;
    const pwaBundle =
      raw.pwaBundle === null
        ? null
        : raw.pwaBundle && typeof raw.pwaBundle === 'object'
          ? (raw.pwaBundle as StudioGameRecord['pwaBundle'])
          : base.pwaBundle;
    const game: StudioGameRecord = {
      ...base,
      ...(raw as Partial<StudioGameRecord>),
      id,
      slug: asString(raw.slug, base.slug || `${slugify(title)}-${id.slice(-8)}`),
      title,
      tagline: asString(raw.tagline, base.tagline),
      category: normalizeGameCategory(raw.category ?? base.category),
      status,
      featured: asBoolean(raw.featured, base.featured),
      vaultExclusive: asBoolean(raw.vaultExclusive, base.vaultExclusive),
      editorialBadge,
      description: asString(raw.description, base.description),
      coverImage: asString(raw.coverImage, base.coverImage),
      heroImage: asString(raw.heroImage, base.heroImage),
      screenshots: raw.screenshots !== undefined ? asStringArray(raw.screenshots) : base.screenshots,
      trailerUrl: asString(raw.trailerUrl, base.trailerUrl),
      trailerPoster: asString(raw.trailerPoster, base.trailerPoster),
      pricePlaceholder: asString(raw.pricePlaceholder, base.pricePlaceholder),
      availabilityPlaceholder: asString(raw.availabilityPlaceholder, base.availabilityPlaceholder),
      versionPlaceholder: asString(raw.versionPlaceholder, base.versionPlaceholder),
      releasePlaceholder: asString(raw.releasePlaceholder, base.releasePlaceholder),
      supportedDevices,
      payhipCheckoutUrl: asString(raw.payhipCheckoutUrl, base.payhipCheckoutUrl),
      payhipProductId: asString(raw.payhipProductId, base.payhipProductId),
      hasPayhipConfig: Boolean(asString(raw.payhipCheckoutUrl, base.payhipCheckoutUrl) || asString(raw.payhipProductId, base.payhipProductId)),
      hasDownloadPackage: asBoolean(
        raw.hasDownloadPackage,
        base.hasDownloadPackage ||
          Boolean(
            asString(raw.downloadPackageUrl, base.downloadPackageUrl) ||
              asString(raw.externalStoragePath, base.externalStoragePath) ||
              asString(raw.gcsObjectKey, base.gcsObjectKey),
          ),
      ),
      downloadPackageName: asString(raw.downloadPackageName, base.downloadPackageName),
      downloadPlatforms: raw.downloadPlatforms !== undefined ? asStringArray(raw.downloadPlatforms) : base.downloadPlatforms,
      testedInstallPlatforms:
        raw.testedInstallPlatforms !== undefined
          ? (raw.testedInstallPlatforms as StudioGameRecord['testedInstallPlatforms'])
          : base.testedInstallPlatforms,
      downloadFormatLabel: asString(raw.downloadFormatLabel, base.downloadFormatLabel),
      storageProviderLabel: asString(raw.storageProviderLabel, base.storageProviderLabel || 'Adventure Forge Storage'),
      pwaBundle,
      deliveryType:
        raw.deliveryType === 'pwa' || raw.deliveryType === 'browser' || raw.deliveryType === 'download'
          ? raw.deliveryType
          : base.deliveryType,
      installNotes: asString(raw.installNotes, base.installNotes),
      updatedAt: toIso(raw.updatedAt, now),
      externalStoragePath: asString(raw.externalStoragePath, base.externalStoragePath),
      downloadPackageUrl: asString(raw.downloadPackageUrl, base.downloadPackageUrl),
      gcsObjectKey: asString(raw.gcsObjectKey, base.gcsObjectKey),
      launchUrl: asString(raw.launchUrl, base.launchUrl),
      ...(asString(raw.packageSha256, base.packageSha256 || '')
        ? {packageSha256: asString(raw.packageSha256, base.packageSha256 || '')}
        : {}),
    };
    await this.writeJson(this.gamePath(id), game);
    return game;
  }

  async deleteGame(id: string): Promise<{ok: true; deleted: boolean}> {
    await this.ready;
    const safe = assertSafeId(id, 'game id');
    const filePath = this.gamePath(safe);
    const exists = await fsp
      .stat(filePath)
      .then(() => true)
      .catch(() => false);
    if (exists) await fsp.rm(filePath, {force: true});
    return {ok: true, deleted: exists};
  }

  async listReleases(): Promise<GameRelease[]> {
    await this.ready;
    const releases = await this.listJsonRecords<GameRelease>(this.releasesDir);
    return releases.sort((a, b) => {
      const byDate = (b.releaseDate || '').localeCompare(a.releaseDate || '');
      if (byDate !== 0) return byDate;
      return (b.publishedAt || b.createdAt || '').localeCompare(a.publishedAt || a.createdAt || '');
    });
  }

  async getRelease(id: string): Promise<GameRelease | null> {
    await this.ready;
    return this.readJson<GameRelease>(this.releasePath(id));
  }

  async saveRelease(input: unknown): Promise<GameRelease> {
    await this.ready;
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new StorageApiError(400, 'INVALID_RELEASE', 'Release record must be a JSON object.');
    }
    const raw = input as Record<string, unknown>;
    const id = assertSafeId(raw.id, 'release id');
    const title = asString(raw.title, '').trim();
    const version = asString(raw.version, '').trim().replace(/^v/i, '');
    if (!title) throw new StorageApiError(400, 'INVALID_RELEASE', 'Release title is required.');
    if (!version) throw new StorageApiError(400, 'INVALID_RELEASE', 'Release version is required.');
    let sha: string | null = null;
    if (typeof raw.sha256 === 'string' && HASH_PATTERN.test(raw.sha256.toLowerCase())) {
      sha = raw.sha256.toLowerCase();
    }
    if (!sha && typeof raw.storageKey === 'string' && HASH_PATTERN.test(raw.storageKey.toLowerCase())) {
      sha = raw.storageKey.toLowerCase();
    }
    if (!sha) sha = parseFileShaFromUrl(raw.downloadUrl);
    if (!sha && typeof raw.externalStoragePath === 'string') sha = parseFileShaFromUrl(raw.externalStoragePath);
    if (!sha && typeof raw.storageKey === 'string') {
      const byKey = await this.getFileRecord(raw.storageKey).catch(() => null);
      if (byKey) sha = byKey.sha256;
    }
    if (!sha) {
      throw new StorageApiError(400, 'FILE_REQUIRED', 'A release must reference a file stored in Adventure Forge Storage.');
    }
    const file = await this.getFileRecord(sha);
    if (!file) {
      throw new StorageApiError(404, 'FILE_NOT_FOUND', 'The release file is not in Adventure Forge Storage.');
    }
    const existing = await this.getRelease(id);
    const now = new Date().toISOString();
    const status = raw.status === 'published' ? 'published' : 'draft';
    const fileName = safeFileName(raw.fileName, file.fileName);
    const release: GameRelease = {
      id,
      ...(typeof raw.gameId === 'string' && raw.gameId.trim() ? {gameId: raw.gameId.trim()} : {}),
      title,
      version,
      description: asString(raw.description, ''),
      releaseDate: asString(raw.releaseDate, now.slice(0, 10)),
      fileName,
      sizeBytes: file.sizeBytes,
      downloadUrl: file.downloadUrl,
      storageKey: file.sha256,
      sha256: file.sha256,
      contentType: file.contentType || 'application/zip',
      status,
      createdAt: existing?.createdAt || asString(raw.createdAt, now),
      ...(status === 'published'
        ? {publishedAt: existing?.publishedAt || asString(raw.publishedAt, now)}
        : asString(raw.publishedAt, existing?.publishedAt || '')
          ? {publishedAt: asString(raw.publishedAt, existing?.publishedAt || '')}
          : {}),
    };
    await this.writeJson(this.releasePath(id), release);
    return release;
  }

  async deleteRelease(id: string): Promise<{ok: true; deleted: boolean; fileKept: true}> {
    await this.ready;
    const safe = assertSafeId(id, 'release id');
    const filePath = this.releasePath(safe);
    const exists = await fsp
      .stat(filePath)
      .then(() => true)
      .catch(() => false);
    // Remove only the release record. Stored blobs and file records are kept.
    if (exists) await fsp.rm(filePath, {force: true});
    return {ok: true, deleted: exists, fileKept: true};
  }

  async listPublications(): Promise<PublicationRecord[]> {
    await this.ready;
    const records = await this.readJson<PublicationRecord[]>(this.publicationsFile);
    if (!Array.isArray(records)) return [];
    return records.filter(
      (item) =>
        item &&
        typeof item === 'object' &&
        typeof item.key === 'string' &&
        typeof item.verifiedAt === 'string' &&
        typeof item.fingerprint === 'string',
    );
  }

  async savePublications(input: unknown): Promise<PublicationRecord[]> {
    await this.ready;
    if (!Array.isArray(input)) {
      throw new StorageApiError(400, 'INVALID_PUBLICATIONS', 'Publications payload must be an array.');
    }
    const existing = await this.listPublications();
    const byKey = new Map(existing.map((item) => [item.key, item]));
    for (const item of input) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const key = asString(record.key, '');
      const verifiedAt = asString(record.verifiedAt, '');
      const fingerprint = asString(record.fingerprint, '');
      if (!key || !verifiedAt || !fingerprint) {
        throw new StorageApiError(400, 'INVALID_PUBLICATIONS', 'Publication record is incomplete.');
      }
      byKey.set(key, {key, verifiedAt, fingerprint});
    }
    const records = Array.from(byKey.values()).sort((a, b) => a.key.localeCompare(b.key));
    await this.writeJson(this.publicationsFile, records);
    return records;
  }

  async getPublicCatalog() {
    const [games] = await Promise.all([this.listGames()]);
    return buildPublicCatalog(games);
  }

  async getPublicReleases() {
    const releases = await this.listReleases();
    return buildPublicReleases(releases);
  }

  async publishLibrary(): Promise<StoragePublishResult> {
    await this.ready;
    const [games, releases, files] = await Promise.all([this.listGames(), this.listReleases(), this.listFileRecords()]);
    const fileSet = new Set(files.map((file) => file.sha256));
    const missing = new Set<string>();
    const referenced = new Set<string>();
    const collect = (url: unknown) => {
      const sha = parseFileShaFromUrl(url);
      if (!sha) return;
      referenced.add(sha);
      if (!fileSet.has(sha)) missing.add(sha);
    };
    const publicGames = games.filter((game) => game.status !== 'draft');
    for (const game of publicGames) {
      collect(game.downloadPackageUrl);
      collect(game.externalStoragePath);
      collect(game.coverImage);
      collect(game.heroImage);
      collect(game.trailerUrl);
      collect(game.trailerPoster);
      for (const screenshot of game.screenshots || []) collect(screenshot);
    }
    const publicReleases = releases.filter((release) => release.status === 'published');
    for (const release of publicReleases) {
      collect(release.downloadUrl);
      if (release.storageKey && !fileSet.has(release.storageKey)) missing.add(release.storageKey);
    }
    const missingFiles = Array.from(missing).sort();
    return {
      ok: missingFiles.length === 0,
      includedGames: publicGames.length,
      includedReleases: publicReleases.length,
      referencedFiles: referenced.size,
      missingFiles,
      publishedAt: new Date().toISOString(),
    };
  }

  async verifyIntegrity(): Promise<StorageIntegrityResult> {
    await this.ready;
    const errors: StorageIntegrityIssue[] = [];
    const files = await this.listFileRecords();
    const fileSet = new Set(files.map((file) => file.sha256));
    for (const record of files) {
      const sha = typeof record.sha256 === 'string' ? record.sha256.toLowerCase() : '';
      if (!HASH_PATTERN.test(sha)) {
        errors.push({sha256: record.sha256, error: 'File record has an invalid SHA-256 value.'});
        continue;
      }
      const blob = this.blobPath(sha);
      try {
        const stat = await fsp.stat(blob);
        if (!stat.isFile()) {
          errors.push({sha256: sha, error: 'Stored file path is not a file.'});
          continue;
        }
        if (stat.size !== record.sizeBytes) {
          errors.push({sha256: sha, error: `File size mismatch: record ${record.sizeBytes}, disk ${stat.size}.`});
        }
        const hash = crypto.createHash('sha256');
        let bytes = 0;
        const input = fs.createReadStream(blob);
        for await (const chunk of input) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          hash.update(buffer);
          bytes += buffer.length;
        }
        const digest = hash.digest('hex');
        if (digest !== sha) {
          errors.push({sha256: sha, error: 'Stored file checksum does not match its content address.'});
        }
        if (bytes !== record.sizeBytes) {
          errors.push({sha256: sha, error: `Hashed size mismatch: record ${record.sizeBytes}, read ${bytes}.`});
        }
      } catch (err) {
        errors.push({
          sha256: sha,
          error: err instanceof Error ? err.message : 'Could not read stored file.',
        });
      }
    }
    const [games, releases] = await Promise.all([this.listGames(), this.listReleases()]);
    for (const release of releases) {
      const sha = (release.sha256 || release.storageKey || '').toLowerCase();
      if (!sha || !fileSet.has(sha)) {
        errors.push({sha256: sha || undefined, error: `Release ${release.id} references a missing stored file.`});
      }
    }
    for (const game of games) {
      for (const url of [game.downloadPackageUrl, game.coverImage, game.heroImage, game.trailerUrl, game.trailerPoster, ...(game.screenshots || [])]) {
        const sha = parseFileShaFromUrl(url);
        if (sha && !fileSet.has(sha)) {
          errors.push({sha256: sha, error: `Game ${game.id} references a missing stored file.`});
        }
      }
    }
    return {ok: errors.length === 0, checkedFiles: files.length, errors, checkedAt: new Date().toISOString()};
  }

  async getHealth(): Promise<StorageHealth> {
    await this.ready;
    await this.cleanupExpiredUploads().catch(() => undefined);
    const [files, games, releases] = await Promise.all([this.listFileRecords(), this.listGames(), this.listReleases()]);
    const totalBytes = files.reduce((sum, file) => sum + (Number.isFinite(file.sizeBytes) ? file.sizeBytes : 0), 0);
    let pendingUploads = 0;
    let pendingUploadBytes = 0;
    try {
      const entries = await fsp.readdir(this.uploadsDir, {withFileTypes: true});
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const session = await this.readJson<InternalUploadSession>(path.join(this.uploadsDir, entry.name, 'session.json')).catch(() => null);
        if (!session || session.status !== 'uploading') continue;
        if (Date.parse(session.expiresAt) <= Date.now()) continue;
        pendingUploads += 1;
        pendingUploadBytes += Object.values(session.parts || {}).reduce((sum, part) => sum + (part.sizeBytes || 0), 0);
      }
    } catch {
      // Health remains available if pending session scan fails.
    }
    let totalDisk: number | null = null;
    let freeDisk: number | null = null;
    try {
      const stats = await fsp.statfs(this.rootDir);
      const blockSize = Number(stats.bsize);
      const total = Number(stats.blocks) * blockSize;
      const free = Number(stats.bavail) * blockSize;
      if (Number.isFinite(total) && Number.isFinite(free)) {
        totalDisk = total;
        freeDisk = free;
      }
    } catch {
      // Filesystem capacity is not available on every platform.
    }
    return {
      ok: true,
      storageLabel: 'Adventure Forge Storage',
      chunkSizeBytes: this.chunkSizeBytes,
      maxUploadBytes: null,
      filesCount: files.length,
      totalBytes,
      gamesCount: games.length,
      releasesCount: releases.length,
      pendingUploads,
      pendingUploadBytes,
      disk: {totalBytes: totalDisk, freeBytes: freeDisk},
    };
  }
}

export {parseFileShaFromUrl};
