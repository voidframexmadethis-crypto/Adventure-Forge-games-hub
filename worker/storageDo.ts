// Cloudflare Durable Object entry for the first-party Adventure Forge storage
// engine. The object owns the library records and stored file data in its
// private, durable SQLite-backed storage. The HTTP protocol matches
// server/storageServer.ts so Owner Studio and the storefront use the same API.
import {buildPublicCatalog, buildPublicReleases} from '../shared/catalogView.ts';
import {Sha256} from '../shared/sha256.ts';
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

const CHUNK_SIZE_BYTES = 4 * 1024 * 1024;
const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;
const DATA_FILE_PATTERN = /\/api\/storage\/files\/([a-f0-9]{64})(?:\/|$|\?)/i;

type Row = Record<string, unknown>;

export interface SqlStorageLike {
  exec<T = Row>(query: string, ...bindings: unknown[]): Iterable<T> & {
    toArray(): T[];
    one(): T;
  };
}

export interface DurableObjectStorageLike {
  sql: SqlStorageLike;
  setAlarm?(time: number | Date): Promise<void>;
  deleteAlarm?(): Promise<void>;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
}

interface FileRow {
  sha256: string;
  size_bytes: number;
  file_name: string;
  content_type: string;
  kind: string;
  created_at: string;
  storage_key: string;
  download_url: string;
}

interface UploadRow {
  upload_id: string;
  file_name: string;
  size_bytes: number;
  content_type: string;
  kind: string;
  chunk_size_bytes: number;
  total_parts: number;
  expected_sha256: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string;
  status: string;
  file_sha256: string | null;
}

interface UploadPartMetaRow {
  part_number: number;
  size_bytes: number;
  sha256: string;
  received_at: string;
}

interface PublicationRecord {
  key: string;
  verifiedAt: string;
  fingerprint: string;
}

function parsePositiveInt(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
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

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function blobBytes(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  if (value === null || value === undefined) return new Uint8Array(0);
  if (typeof value === 'string') return new TextEncoder().encode(value);
  throw new StorageApiError(500, 'BLOB_INVALID', 'Stored file bytes are invalid.');
}

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function asciiFilename(name: string): string {
  return name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'download';
}

function parseRange(
  header: string | undefined,
  sizeBytes: number,
): {start: number; end: number} | null | 'invalid' {
  if (!header) return null;
  const text = header.trim();
  if (!text.startsWith('bytes=')) return 'invalid';
  const ranges = text.slice('bytes='.length).split(',').map((part) => part.trim());
  if (ranges.length !== 1) return 'invalid';
  const match = /^(\d*)-(\d*)$/.exec(ranges[0]);
  if (!match) return 'invalid';
  const startText = match[1];
  const endText = match[2];
  if (!startText && !endText) return 'invalid';
  if (!startText) {
    const suffix = Number(endText);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
    const start = Math.max(0, sizeBytes - suffix);
    if (sizeBytes === 0) return 'invalid';
    return {start, end: sizeBytes - 1};
  }
  const start = Number(startText);
  if (!Number.isSafeInteger(start) || start < 0 || start >= sizeBytes) return 'invalid';
  let end = endText ? Number(endText) : sizeBytes - 1;
  if (!Number.isSafeInteger(end) || end < start) return 'invalid';
  if (end >= sizeBytes) end = sizeBytes - 1;
  return {start, end};
}

function jsonResponse(status: number, body: unknown, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new StorageApiError(400, 'INVALID_URL', 'URL contains invalid encoding.');
  }
}

function fileFromRow(row: FileRow): StoredFileRecord {
  return {
    sha256: String(row.sha256).toLowerCase(),
    sizeBytes: Number(row.size_bytes),
    fileName: String(row.file_name),
    contentType: String(row.content_type),
    kind: row.kind === 'media' ? 'media' : 'package',
    createdAt: String(row.created_at),
    storageKey: String(row.storage_key),
    downloadUrl: String(row.download_url),
  };
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
  return toHex(new Uint8Array(digest));
}

export class StorageDurableObject {
  private readonly ctx: DurableObjectStateLike;
  private readonly env: unknown;
  private readonly sql: SqlStorageLike;

  constructor(ctx: DurableObjectStateLike, env: unknown) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.initializeSchema();
  }

  private initializeSchema(): void {
    const statements = [
      `CREATE TABLE IF NOT EXISTS files (
        sha256 TEXT PRIMARY KEY,
        size_bytes INTEGER NOT NULL,
        file_name TEXT NOT NULL,
        content_type TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        download_url TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS file_chunks (
        sha256 TEXT NOT NULL,
        idx INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL,
        data BLOB NOT NULL,
        PRIMARY KEY (sha256, idx)
      )`,
      `CREATE TABLE IF NOT EXISTS upload_sessions (
        upload_id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        content_type TEXT NOT NULL,
        kind TEXT NOT NULL,
        chunk_size_bytes INTEGER NOT NULL,
        total_parts INTEGER NOT NULL,
        expected_sha256 TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL,
        file_sha256 TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS upload_parts (
        upload_id TEXT NOT NULL,
        part_number INTEGER NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        received_at TEXT NOT NULL,
        data BLOB NOT NULL,
        PRIMARY KEY (upload_id, part_number)
      )`,
      `CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS releases (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        release_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        published_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS publications (
        key TEXT PRIMARY KEY,
        verified_at TEXT NOT NULL,
        fingerprint TEXT NOT NULL
      )`,
    ];
    for (const statement of statements) this.sql.exec(statement).toArray();
  }

  private query<T = Row>(query: string, ...bindings: unknown[]): T[] {
    return this.sql.exec<T>(query, ...bindings).toArray();
  }

  private queryOne<T = Row>(query: string, ...bindings: unknown[]): T | undefined {
    return this.query<T>(query, ...bindings)[0];
  }

  private run(query: string, ...bindings: unknown[]): void {
    this.sql.exec(query, ...bindings).toArray();
  }

  private parseRecord<T>(data: unknown, label: string): T {
    try {
      const parsed = JSON.parse(String(data)) as unknown;
      if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
      return parsed as T;
    } catch (err) {
      if (err instanceof StorageApiError) throw err;
      throw new StorageApiError(500, 'METADATA_CORRUPT', `Stored record is not valid JSON: ${label}.`);
    }
  }

  private getFileRecordSync(shaRaw: string): StoredFileRecord | null {
    const sha = assertSha256(shaRaw);
    const row = this.queryOne<FileRow>('SELECT * FROM files WHERE sha256 = ?', sha);
    return row ? fileFromRow(row) : null;
  }

  private readUploadSessionSync(uploadId: string, removeExpired = true): UploadRow {
    const safe = assertSafeId(uploadId, 'upload id');
    const row = this.queryOne<UploadRow>('SELECT * FROM upload_sessions WHERE upload_id = ?', safe);
    if (!row) throw new StorageApiError(404, 'UPLOAD_NOT_FOUND', 'Upload session not found.');
    if (Date.parse(row.expires_at) <= Date.now()) {
      if (removeExpired) this.deleteUploadData(safe);
      throw new StorageApiError(404, 'UPLOAD_EXPIRED', 'Upload session expired.');
    }
    return row;
  }

  private deleteUploadData(uploadId: string): void {
    this.run('DELETE FROM upload_parts WHERE upload_id = ?', uploadId);
    this.run('DELETE FROM upload_sessions WHERE upload_id = ?', uploadId);
  }

  private deleteUploadParts(uploadId: string): void {
    this.run('DELETE FROM upload_parts WHERE upload_id = ?', uploadId);
  }

  private toUploadStatus(row: UploadRow): UploadSessionStatus {
    const parts = this.query<UploadPartMetaRow>(
      'SELECT part_number, size_bytes, sha256, received_at FROM upload_parts WHERE upload_id = ? ORDER BY part_number',
      row.upload_id,
    ).map((part) => ({
      partNumber: Number(part.part_number),
      sizeBytes: Number(part.size_bytes),
      sha256: String(part.sha256),
      receivedAt: String(part.received_at),
    }));
    const uploadedBytes = parts.reduce((sum, part) => sum + part.sizeBytes, 0);
    const file = row.file_sha256 ? this.getFileRecordSync(row.file_sha256) : null;
    return {
      uploadId: String(row.upload_id),
      fileName: String(row.file_name),
      sizeBytes: Number(row.size_bytes),
      contentType: String(row.content_type),
      kind: row.kind === 'media' ? 'media' : 'package',
      chunkSizeBytes: Number(row.chunk_size_bytes),
      totalParts: Number(row.total_parts),
      uploadedBytes,
      receivedParts: parts,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      expiresAt: String(row.expires_at),
      status: row.status === 'completed' ? 'completed' : 'uploading',
      ...(file ? {file} : {}),
    };
  }

  private markUploadCompleted(uploadId: string, sha256: string): void {
    const now = new Date();
    this.run(
      'UPDATE upload_sessions SET status = ?, file_sha256 = ?, updated_at = ?, expires_at = ? WHERE upload_id = ?',
      'completed',
      sha256,
      now.toISOString(),
      new Date(now.getTime() + UPLOAD_TTL_MS).toISOString(),
      uploadId,
    );
  }

  private async cleanupExpiredUploads(nowMs = Date.now()): Promise<number> {
    const cutoff = new Date(nowMs).toISOString();
    const expired = this.query<{upload_id: string}>(
      'SELECT upload_id FROM upload_sessions WHERE expires_at <= ?',
      cutoff,
    );
    for (const row of expired) this.deleteUploadData(String(row.upload_id));
    return expired.length;
  }

  async createUpload(input: Record<string, unknown>): Promise<UploadSessionStatus> {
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
    const chunkSizeBytes = CHUNK_SIZE_BYTES;
    const totalParts = Math.ceil(sizeBytes / chunkSizeBytes);
    if (!Number.isSafeInteger(totalParts) || totalParts < 1) {
      throw new StorageApiError(400, 'INVALID_SIZE', 'File size cannot be split into upload parts.');
    }
    const uploadId = `up-${crypto.randomUUID()}`;
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + UPLOAD_TTL_MS).toISOString();
    this.run(
      `INSERT INTO upload_sessions
        (upload_id, file_name, size_bytes, content_type, kind, chunk_size_bytes, total_parts, expected_sha256, created_at, updated_at, expires_at, status, file_sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      uploadId,
      fileName,
      sizeBytes,
      contentType,
      kind,
      chunkSizeBytes,
      totalParts,
      expectedSha256 ?? null,
      nowIso,
      nowIso,
      expiresAt,
      'uploading',
      null,
    );
    const row = this.queryOne<UploadRow>('SELECT * FROM upload_sessions WHERE upload_id = ?', uploadId);
    if (!row) throw new StorageApiError(500, 'UPLOAD_CREATE_FAILED', 'Could not create upload session.');
    await this.scheduleCleanupAlarm(new Date(now.getTime() + UPLOAD_TTL_MS).getTime());
    return this.toUploadStatus(row);
  }

  private async scheduleCleanupAlarm(time: number): Promise<void> {
    try {
      await this.ctx.storage.setAlarm?.(time);
    } catch {
      // Alarms are best effort; health checks also clean expired uploads.
    }
  }

  async getUploadStatus(uploadId: string): Promise<UploadSessionStatus> {
    const session = this.readUploadSessionSync(uploadId);
    return this.toUploadStatus(session);
  }

  async receivePart(
    uploadId: string,
    partNumber: number,
    bytes: Uint8Array,
    options: {contentLength?: number; expectedSha256?: string | null} = {},
  ): Promise<UploadPartResponse> {
    if (!Number.isSafeInteger(partNumber) || partNumber < 0) {
      throw new StorageApiError(400, 'INVALID_PART_NUMBER', 'Part number must be a non-negative whole number.');
    }
    const session = this.readUploadSessionSync(uploadId);
    if (session.status === 'completed') {
      throw new StorageApiError(409, 'UPLOAD_COMPLETED', 'Upload is already completed.');
    }
    if (partNumber >= Number(session.total_parts)) {
      throw new StorageApiError(400, 'INVALID_PART_NUMBER', `Part number must be below ${session.total_parts}.`);
    }
    if (options.contentLength !== undefined) {
      if (!Number.isFinite(options.contentLength) || options.contentLength <= 0) {
        throw new StorageApiError(400, 'INVALID_PART_SIZE', 'Part body must not be empty.');
      }
      if (options.contentLength > Number(session.chunk_size_bytes)) {
        throw new StorageApiError(413, 'PART_TOO_LARGE', `Part cannot be larger than ${session.chunk_size_bytes} bytes.`);
      }
    }
    const expectedChunkSha = options.expectedSha256
      ? assertSha256(options.expectedSha256, 'chunk checksum')
      : null;
    if (bytes.length === 0) {
      throw new StorageApiError(400, 'EMPTY_PART', 'Part body must not be empty.');
    }
    if (bytes.length > Number(session.chunk_size_bytes)) {
      throw new StorageApiError(413, 'PART_TOO_LARGE', `Part cannot be larger than ${session.chunk_size_bytes} bytes.`);
    }
    if (options.contentLength !== undefined && bytes.length !== options.contentLength) {
      throw new StorageApiError(400, 'PART_SIZE_MISMATCH', 'Part byte count does not match Content-Length.');
    }
    const digest = await sha256HexBytes(bytes);
    if (expectedChunkSha && digest !== expectedChunkSha) {
      throw new StorageApiError(400, 'PART_CHECKSUM_MISMATCH', 'Received part does not match its checksum.');
    }
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresAt = new Date(now.getTime() + UPLOAD_TTL_MS).toISOString();
    this.run(
      `INSERT OR REPLACE INTO upload_parts
        (upload_id, part_number, size_bytes, sha256, received_at, data)
       VALUES (?, ?, ?, ?, ?, ?)`,
      session.upload_id,
      partNumber,
      bytes.length,
      digest,
      nowIso,
      toArrayBuffer(bytes),
    );
    this.run(
      'UPDATE upload_sessions SET updated_at = ?, expires_at = ? WHERE upload_id = ?',
      nowIso,
      expiresAt,
      session.upload_id,
    );
    const updated = this.readUploadSessionSync(session.upload_id);
    const status = this.toUploadStatus(updated);
    return {
      uploadId: String(session.upload_id),
      partNumber,
      sizeBytes: bytes.length,
      sha256: digest,
      uploadedBytes: status.uploadedBytes,
      receivedPartsCount: status.receivedParts.length,
      totalParts: status.totalParts,
    };
  }

  async completeUpload(
    uploadId: string,
    expectedSha256?: string | null,
  ): Promise<{file: StoredFileRecord; duplicate: boolean}> {
    const session = this.readUploadSessionSync(uploadId);
    const safeUploadId = String(session.upload_id);
    if (session.status === 'completed' && session.file_sha256) {
      const existing = this.getFileRecordSync(session.file_sha256);
      if (existing) return {file: {...existing, duplicate: true}, duplicate: true};
    }
    const expectedFromRequest = expectedSha256
      ? assertSha256(expectedSha256, 'expected sha256')
      : null;
    const expectedFromSession = session.expected_sha256
      ? assertSha256(session.expected_sha256, 'expected sha256')
      : null;
    if (
      expectedFromRequest &&
      expectedFromSession &&
      expectedFromSession !== expectedFromRequest
    ) {
      throw new StorageApiError(
        400,
        'CHECKSUM_CONFLICT',
        'Requested checksum differs from the upload session checksum.',
      );
    }
    const expected = expectedFromRequest || expectedFromSession;
    const totalParts = Number(session.total_parts);
    const partRows = this.query<UploadPartMetaRow>(
      'SELECT part_number, size_bytes, sha256, received_at FROM upload_parts WHERE upload_id = ? ORDER BY part_number',
      safeUploadId,
    );
    const present = new Set(partRows.map((part) => Number(part.part_number)));
    const missingParts: number[] = [];
    for (let i = 0; i < totalParts; i += 1) {
      if (!present.has(i)) missingParts.push(i);
    }
    if (missingParts.length > 0) {
      throw new StorageApiError(
        409,
        'UPLOAD_INCOMPLETE',
        `Upload is missing ${missingParts.length} part(s). Resend the missing parts, then complete again.`,
      );
    }

    const hash = new Sha256();
    let totalBytes = 0;
    for (let i = 0; i < totalParts; i += 1) {
      const part = this.queryOne<{data: unknown}>(
        'SELECT data FROM upload_parts WHERE upload_id = ? AND part_number = ?',
        safeUploadId,
        i,
      );
      if (!part) {
        throw new StorageApiError(
          409,
          'UPLOAD_INCOMPLETE',
          'Upload is missing part(s). Resend the missing parts, then complete again.',
        );
      }
      const bytes = blobBytes(part.data);
      hash.update(bytes);
      totalBytes += bytes.length;
    }
    if (totalBytes !== Number(session.size_bytes)) {
      throw new StorageApiError(
        400,
        'SIZE_MISMATCH',
        `Assembled size ${totalBytes} does not match declared size ${session.size_bytes}.`,
      );
    }
    const actualSha = hash.digestHex();
    if (expected && actualSha !== expected) {
      throw new StorageApiError(
        422,
        'FILE_CHECKSUM_MISMATCH',
        'Uploaded bytes do not match the expected SHA-256 checksum.',
      );
    }

    const existing = this.getFileRecordSync(actualSha);
    if (existing) {
      this.deleteUploadParts(safeUploadId);
      this.markUploadCompleted(safeUploadId, actualSha);
      return {file: {...existing, duplicate: true}, duplicate: true};
    }

    const fileName = safeFileName(session.file_name);
    const now = new Date().toISOString();
    const record: StoredFileRecord = {
      sha256: actualSha,
      sizeBytes: totalBytes,
      fileName,
      contentType: String(session.content_type),
      kind: session.kind === 'media' ? 'media' : 'package',
      createdAt: now,
      storageKey: actualSha,
      downloadUrl: `/api/storage/files/${actualSha}/${encodeURIComponent(fileName)}`,
    };
    try {
      this.run('DELETE FROM file_chunks WHERE sha256 = ?', actualSha);
      for (let i = 0; i < totalParts; i += 1) {
        this.run(
          `INSERT INTO file_chunks (sha256, idx, size_bytes, data)
           SELECT ?, part_number, size_bytes, data FROM upload_parts
           WHERE upload_id = ? AND part_number = ?`,
          actualSha,
          safeUploadId,
          i,
        );
      }
      const assembled = this.queryOne<{chunk_count: number; total: number}>(
        'SELECT COUNT(*) AS chunk_count, COALESCE(SUM(size_bytes), 0) AS total FROM file_chunks WHERE sha256 = ?',
        actualSha,
      );
      if (
        Number(assembled?.chunk_count || 0) !== totalParts ||
        Number(assembled?.total || 0) !== totalBytes
      ) {
        throw new StorageApiError(500, 'ASSEMBLY_FAILED', 'Could not assemble stored file.');
      }
      this.run(
        `INSERT OR REPLACE INTO files
          (sha256, size_bytes, file_name, content_type, kind, created_at, storage_key, download_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        record.sha256,
        record.sizeBytes,
        record.fileName,
        record.contentType,
        record.kind,
        record.createdAt,
        record.storageKey,
        record.downloadUrl,
      );
      this.deleteUploadParts(safeUploadId);
      this.markUploadCompleted(safeUploadId, actualSha);
      return {file: record, duplicate: false};
    } catch (err) {
      this.run('DELETE FROM file_chunks WHERE sha256 = ?', actualSha);
      throw err;
    }
  }

  async abortUpload(uploadId: string): Promise<{ok: true}> {
    const safe = assertSafeId(uploadId, 'upload id');
    this.deleteUploadData(safe);
    return {ok: true};
  }

  async getFileRecord(sha256: string): Promise<StoredFileRecord | null> {
    return this.getFileRecordSync(sha256);
  }

  async listFileRecords(): Promise<StoredFileRecord[]> {
    const rows = this.query<FileRow>('SELECT * FROM files ORDER BY created_at DESC');
    return rows.map(fileFromRow).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }

  async getDownload(shaRaw: string): Promise<{record: StoredFileRecord; sizeBytes: number}> {
    const sha = assertSha256(shaRaw);
    const record = this.getFileRecordSync(sha);
    if (!record) throw new StorageApiError(404, 'FILE_NOT_FOUND', 'Stored file not found.');
    const chunks = this.queryOne<{chunk_count: number; total: number}>(
      'SELECT COUNT(*) AS chunk_count, COALESCE(SUM(size_bytes), 0) AS total FROM file_chunks WHERE sha256 = ?',
      sha,
    );
    const expectedChunks = Math.ceil(record.sizeBytes / CHUNK_SIZE_BYTES);
    if (
      Number(chunks?.chunk_count || 0) < expectedChunks ||
      Number(chunks?.total || 0) !== record.sizeBytes
    ) {
      throw new StorageApiError(404, 'FILE_MISSING', 'Stored file bytes are missing.');
    }
    return {record, sizeBytes: record.sizeBytes};
  }

  private createBlobStream(sha: string, start: number, end: number): ReadableStream<Uint8Array> {
    const chunkSize = CHUNK_SIZE_BYTES;
    const firstIdx = Math.floor(start / chunkSize);
    const lastIdx = Math.floor(end / chunkSize);
    let idx = firstIdx;
    return new ReadableStream<Uint8Array>({
      pull: (controller) => {
        if (idx > lastIdx) {
          controller.close();
          return;
        }
        try {
          const row = this.queryOne<{data: unknown}>(
            'SELECT data FROM file_chunks WHERE sha256 = ? AND idx = ?',
            sha,
            idx,
          );
          if (!row) {
            controller.error(new StorageApiError(404, 'FILE_MISSING', 'Stored file bytes are missing.'));
            return;
          }
          const bytes = blobBytes(row.data);
          const offset = idx === firstIdx ? start - idx * chunkSize : 0;
          const limit = idx === lastIdx ? end - idx * chunkSize + 1 : bytes.length;
          const slice = bytes.subarray(offset, Math.min(limit, bytes.length));
          idx += 1;
          if (slice.byteLength > 0) controller.enqueue(slice);
          if (idx > lastIdx) controller.close();
        } catch (err) {
          controller.error(err instanceof Error ? err : new Error('Stored file read failed.'));
        }
      },
    });
  }

  private async serveStoredFile(
    request: Request,
    shaRaw: string,
    requestedName: string | null,
    url: URL,
  ): Promise<Response> {
    const sha = shaRaw.toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(sha)) {
      throw new StorageApiError(400, 'INVALID_SHA256', 'Invalid file identifier.');
    }
    const method = (request.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD'}});
    }
    const {record, sizeBytes} = await this.getDownload(sha);
    const displayName = requestedName || record.fileName || 'download';
    const wantsAttachment = url.searchParams.get('download') === '1';
    const baseHeaders: Record<string, string> = {
      'Content-Type': record.contentType || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Disposition': `${wantsAttachment ? 'attachment' : 'inline'}; filename="${asciiFilename(displayName)}"; filename*=UTF-8''${encodeURIComponent(displayName)}`,
      'ETag': `"sha256-${sha}"`,
      'X-Content-SHA256': sha,
      'X-Content-Type-Options': 'nosniff',
    };
    const range = parseRange(request.headers.get('range') || undefined, sizeBytes);
    if (range === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes */${sizeBytes}`,
          'Content-Length': '0',
        },
      });
    }
    if (range) {
      const length = range.end - range.start + 1;
      const headers = {
        ...baseHeaders,
        'Content-Length': String(length),
        'Content-Range': `bytes ${range.start}-${range.end}/${sizeBytes}`,
      };
      if (method === 'HEAD') return new Response(null, {status: 206, headers});
      return new Response(this.createBlobStream(sha, range.start, range.end), {status: 206, headers});
    }
    const headers = {
      ...baseHeaders,
      'Content-Length': String(sizeBytes),
    };
    if (method === 'HEAD') return new Response(null, {status: 200, headers});
    return new Response(this.createBlobStream(sha, 0, sizeBytes - 1), {status: 200, headers});
  }

  async listGames(): Promise<StudioGameRecord[]> {
    const rows = this.query<{data: string}>('SELECT data FROM games ORDER BY updated_at DESC');
    const games = rows.map((row) => this.parseRecord<StudioGameRecord>(row.data, 'game'));
    return games.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  async getGame(id: string): Promise<StudioGameRecord | null> {
    const safe = assertSafeId(id, 'game id');
    const row = this.queryOne<{data: string}>('SELECT data FROM games WHERE id = ?', safe);
    return row ? this.parseRecord<StudioGameRecord>(row.data, `${safe}.json`) : null;
  }

  async saveGame(input: unknown): Promise<StudioGameRecord> {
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
      hasPayhipConfig: Boolean(
        asString(raw.payhipCheckoutUrl, base.payhipCheckoutUrl) ||
          asString(raw.payhipProductId, base.payhipProductId),
      ),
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
      downloadPlatforms:
        raw.downloadPlatforms !== undefined ? asStringArray(raw.downloadPlatforms) : base.downloadPlatforms,
      testedInstallPlatforms:
        raw.testedInstallPlatforms !== undefined
          ? (raw.testedInstallPlatforms as StudioGameRecord['testedInstallPlatforms'])
          : base.testedInstallPlatforms,
      downloadFormatLabel: asString(raw.downloadFormatLabel, base.downloadFormatLabel),
      storageProviderLabel: asString(
        raw.storageProviderLabel,
        base.storageProviderLabel || 'Adventure Forge Storage',
      ),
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
    this.run(
      `INSERT OR REPLACE INTO games (id, data, updated_at) VALUES (?, ?, ?)`,
      id,
      JSON.stringify(game),
      game.updatedAt,
    );
    return game;
  }

  async deleteGame(id: string): Promise<{ok: true; deleted: boolean}> {
    const safe = assertSafeId(id, 'game id');
    const exists = Boolean(this.queryOne('SELECT id FROM games WHERE id = ?', safe));
    if (exists) this.run('DELETE FROM games WHERE id = ?', safe);
    return {ok: true, deleted: exists};
  }

  async listReleases(): Promise<GameRelease[]> {
    const rows = this.query<{data: string}>('SELECT data FROM releases ORDER BY release_date DESC, published_at DESC, created_at DESC');
    const releases = rows.map((row) => this.parseRecord<GameRelease>(row.data, 'release'));
    return releases.sort((a, b) => {
      const byDate = (b.releaseDate || '').localeCompare(a.releaseDate || '');
      if (byDate !== 0) return byDate;
      return (b.publishedAt || b.createdAt || '').localeCompare(a.publishedAt || a.createdAt || '');
    });
  }

  async getRelease(id: string): Promise<GameRelease | null> {
    const safe = assertSafeId(id, 'release id');
    const row = this.queryOne<{data: string}>('SELECT data FROM releases WHERE id = ?', safe);
    return row ? this.parseRecord<GameRelease>(row.data, `${safe}.json`) : null;
  }

  async saveRelease(input: unknown): Promise<GameRelease> {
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
      const byKey = HASH_PATTERN.test(raw.storageKey.toLowerCase())
        ? this.getFileRecordSync(raw.storageKey)
        : null;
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
    this.run(
      `INSERT OR REPLACE INTO releases (id, data, release_date, created_at, published_at) VALUES (?, ?, ?, ?, ?)`,
      release.id,
      JSON.stringify(release),
      release.releaseDate || '',
      release.createdAt || '',
      release.publishedAt || '',
    );
    return release;
  }

  async deleteRelease(id: string): Promise<{ok: true; deleted: boolean; fileKept: true}> {
    const safe = assertSafeId(id, 'release id');
    const exists = Boolean(this.queryOne('SELECT id FROM releases WHERE id = ?', safe));
    if (exists) this.run('DELETE FROM releases WHERE id = ?', safe);
    return {ok: true, deleted: exists, fileKept: true};
  }

  async listPublications(): Promise<PublicationRecord[]> {
    const rows = this.query<{key: string; verified_at: string; fingerprint: string}>(
      'SELECT key, verified_at, fingerprint FROM publications ORDER BY key',
    );
    return rows
      .map((row) => ({
        key: String(row.key),
        verifiedAt: String(row.verified_at),
        fingerprint: String(row.fingerprint),
      }))
      .filter((item) => item.key && item.verifiedAt && item.fingerprint);
  }

  async savePublications(input: unknown): Promise<PublicationRecord[]> {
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
    for (const record of records) {
      this.run(
        `INSERT OR REPLACE INTO publications (key, verified_at, fingerprint) VALUES (?, ?, ?)`,
        record.key,
        record.verifiedAt,
        record.fingerprint,
      );
    }
    return records;
  }

  async getPublicCatalog() {
    const games = await this.listGames();
    return buildPublicCatalog(games);
  }

  async getPublicReleases() {
    const releases = await this.listReleases();
    return buildPublicReleases(releases);
  }

  async publishLibrary(): Promise<StoragePublishResult> {
    const [games, releases, files] = await Promise.all([
      this.listGames(),
      this.listReleases(),
      this.listFileRecords(),
    ]);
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
    const errors: StorageIntegrityIssue[] = [];
    const files = await this.listFileRecords();
    const fileSet = new Set(files.map((file) => file.sha256));
    for (const record of files) {
      const sha = typeof record.sha256 === 'string' ? record.sha256.toLowerCase() : '';
      if (!HASH_PATTERN.test(sha)) {
        errors.push({sha256: record.sha256, error: 'File record has an invalid SHA-256 value.'});
        continue;
      }
      const meta = this.queryOne<{chunk_count: number; total: number}>(
        'SELECT COUNT(*) AS chunk_count, COALESCE(SUM(size_bytes), 0) AS total FROM file_chunks WHERE sha256 = ?',
        sha,
      );
      const chunkCount = Number(meta?.chunk_count || 0);
      const total = Number(meta?.total || 0);
      if (chunkCount === 0) {
        errors.push({sha256: sha, error: 'Stored file bytes are missing.'});
        continue;
      }
      if (total !== record.sizeBytes) {
        errors.push({
          sha256: sha,
          error: `File size mismatch: record ${record.sizeBytes}, storage ${total}.`,
        });
      }
      const hash = new Sha256();
      let bytes = 0;
      let missingChunk = false;
      for (let i = 0; i < chunkCount; i += 1) {
        const row = this.queryOne<{data: unknown}>(
          'SELECT data FROM file_chunks WHERE sha256 = ? AND idx = ?',
          sha,
          i,
        );
        if (!row) {
          missingChunk = true;
          errors.push({sha256: sha, error: `Stored file chunk ${i} is missing.`});
          break;
        }
        const chunk = blobBytes(row.data);
        hash.update(chunk);
        bytes += chunk.length;
      }
      if (missingChunk) continue;
      const digest = hash.digestHex();
      if (digest !== sha) {
        errors.push({sha256: sha, error: 'Stored file checksum does not match its content address.'});
      }
      if (bytes !== record.sizeBytes) {
        errors.push({sha256: sha, error: `Hashed size mismatch: record ${record.sizeBytes}, read ${bytes}.`});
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
      for (const url of [
        game.downloadPackageUrl,
        game.coverImage,
        game.heroImage,
        game.trailerUrl,
        game.trailerPoster,
        ...(game.screenshots || []),
      ]) {
        const sha = parseFileShaFromUrl(url);
        if (sha && !fileSet.has(sha)) {
          errors.push({sha256: sha, error: `Game ${game.id} references a missing stored file.`});
        }
      }
    }
    return {ok: errors.length === 0, checkedFiles: files.length, errors, checkedAt: new Date().toISOString()};
  }

  async getHealth(): Promise<StorageHealth> {
    await this.cleanupExpiredUploads().catch(() => undefined);
    const fileStats = this.queryOne<{file_count: number; total: number}>(
      'SELECT COUNT(*) AS file_count, COALESCE(SUM(size_bytes), 0) AS total FROM files',
    );
    const games = this.queryOne<{count: number}>('SELECT COUNT(*) AS count FROM games');
    const releases = this.queryOne<{count: number}>('SELECT COUNT(*) AS count FROM releases');
    const pending = this.queryOne<{count: number}>(
      "SELECT COUNT(*) AS count FROM upload_sessions WHERE status = 'uploading' AND expires_at > ?",
      new Date().toISOString(),
    );
    const pendingBytes = this.queryOne<{total: number}>(
      `SELECT COALESCE(SUM(p.size_bytes), 0) AS total
       FROM upload_parts p JOIN upload_sessions s ON s.upload_id = p.upload_id
       WHERE s.status = 'uploading' AND s.expires_at > ?`,
      new Date().toISOString(),
    );
    return {
      ok: true,
      storageLabel: 'Adventure Forge Storage',
      chunkSizeBytes: CHUNK_SIZE_BYTES,
      maxUploadBytes: null,
      filesCount: Number(fileStats?.file_count || 0),
      totalBytes: Number(fileStats?.total || 0),
      gamesCount: Number(games?.count || 0),
      releasesCount: Number(releases?.count || 0),
      pendingUploads: Number(pending?.count || 0),
      pendingUploadBytes: Number(pendingBytes?.total || 0),
      disk: {totalBytes: null, freeBytes: null},
    };
  }

  async alarm(): Promise<void> {
    await this.cleanupExpiredUploads().catch(() => undefined);
  }

  private async readJsonBody(request: Request, allowEmpty = false): Promise<unknown> {
    const lengthHeader = request.headers.get('content-length');
    if (lengthHeader) {
      const length = Number(lengthHeader);
      if (Number.isFinite(length) && length > MAX_JSON_BODY_BYTES) {
        throw new StorageApiError(413, 'JSON_BODY_TOO_LARGE', 'JSON request body is too large.');
      }
    }
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_JSON_BODY_BYTES) {
      throw new StorageApiError(413, 'JSON_BODY_TOO_LARGE', 'JSON request body is too large.');
    }
    if (!text) {
      if (allowEmpty) return {};
      throw new StorageApiError(400, 'EMPTY_BODY', 'Request body is required.');
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new StorageApiError(400, 'INVALID_JSON', 'Request body is not valid JSON.');
    }
  }

  private async readPartBytes(request: Request): Promise<Uint8Array> {
    const lengthHeader = request.headers.get('content-length');
    if (lengthHeader) {
      const length = Number(lengthHeader);
      if (Number.isFinite(length) && length > CHUNK_SIZE_BYTES) {
        throw new StorageApiError(413, 'PART_TOO_LARGE', `Part cannot be larger than ${CHUNK_SIZE_BYTES} bytes.`);
      }
    }
    if (!request.body) return new Uint8Array(0);
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > CHUNK_SIZE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new StorageApiError(413, 'PART_TOO_LARGE', `Part cannot be larger than ${CHUNK_SIZE_BYTES} bytes.`);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  }

  private contentLength(request: Request): number | undefined {
    const header = request.headers.get('content-length');
    if (header === null || !header.trim()) return undefined;
    const value = Number(header);
    if (!Number.isFinite(value) || value < 0) return undefined;
    return value;
  }

  async fetch(request: Request): Promise<Response> {
    try {
      return await this.handleRequest(request);
    } catch (err) {
      if (err instanceof StorageApiError) {
        return jsonResponse(err.status, {code: err.code, error: err.message});
      }
      console.error('[adventure-forge-storage] request failed:', err);
      return jsonResponse(500, {code: 'INTERNAL_ERROR', error: 'Storage server error.'});
    }
  }

  private async handleRequest(request: Request): Promise<Response> {
    const method = (request.method || 'GET').toUpperCase();
    const url = new URL(request.url);
    const pathname = url.pathname;
    const segments = pathname.split('/').filter(Boolean);

    // Dynamic public storefront documents generated from persistent records.
    if (pathname === '/catalog.json' || pathname === '/api/storage/catalog') {
      if (method !== 'GET' && method !== 'HEAD') return jsonResponse(405, {error: 'Method not allowed.'});
      return jsonResponse(200, await this.getPublicCatalog());
    }
    if (pathname === '/releases.json' || pathname === '/api/storage/releases') {
      if (method !== 'GET' && method !== 'HEAD') return jsonResponse(405, {error: 'Method not allowed.'});
      return jsonResponse(200, await this.getPublicReleases());
    }

    if (!pathname.startsWith('/api/')) {
      return jsonResponse(404, {code: 'API_NOT_FOUND', error: 'API route not found.'});
    }

    if (pathname === '/api/storage/health' && method === 'GET') {
      return jsonResponse(200, await this.getHealth());
    }

    if (pathname === '/api/storage/uploads' && method === 'POST') {
      const body = await this.readJsonBody(request);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new StorageApiError(400, 'INVALID_UPLOAD', 'Upload request must be a JSON object.');
      }
      return jsonResponse(201, await this.createUpload(body as Record<string, unknown>));
    }

    if (
      segments[0] === 'api' &&
      segments[1] === 'storage' &&
      segments[2] === 'uploads' &&
      segments.length >= 4
    ) {
      const uploadId = decodeSegment(segments[3]);
      if (segments.length === 4 && method === 'GET') {
        return jsonResponse(200, await this.getUploadStatus(uploadId));
      }
      if (segments.length === 4 && method === 'DELETE') {
        return jsonResponse(200, await this.abortUpload(uploadId));
      }
      if (segments.length === 6 && segments[4] === 'parts' && method === 'PUT') {
        const partNumber = Number(segments[5]);
        if (!Number.isSafeInteger(partNumber) || partNumber < 0) {
          throw new StorageApiError(400, 'INVALID_PART_NUMBER', 'Part number must be a non-negative whole number.');
        }
        const bytes = await this.readPartBytes(request);
        const response = await this.receivePart(uploadId, partNumber, bytes, {
          contentLength: this.contentLength(request),
          expectedSha256: request.headers.get('x-chunk-sha256'),
        });
        return jsonResponse(200, response);
      }
      if (segments.length === 5 && segments[4] === 'complete' && method === 'POST') {
        const body = await this.readJsonBody(request, true);
        const raw = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
        const expected = typeof raw.sha256 === 'string' && raw.sha256.trim() ? raw.sha256.trim() : null;
        return jsonResponse(200, await this.completeUpload(uploadId, expected));
      }
    }

    if (segments[0] === 'api' && segments[1] === 'storage' && segments[2] === 'files') {
      if (segments.length === 3 && method === 'GET') {
        return jsonResponse(200, {files: await this.listFileRecords()});
      }
      if (segments.length === 4 || segments.length === 5) {
        const sha = decodeSegment(segments[3]);
        const requestedName = segments.length === 5 ? decodeSegment(segments[4]) : null;
        return this.serveStoredFile(request, sha, requestedName, url);
      }
    }

    if (pathname === '/api/storage/integrity' && method === 'GET') {
      return jsonResponse(200, await this.verifyIntegrity());
    }

    if (pathname === '/api/storage/publish' && method === 'POST') {
      return jsonResponse(200, await this.publishLibrary());
    }

    if (pathname === '/api/storage/games' && method === 'GET') {
      return jsonResponse(200, {games: await this.listGames()});
    }
    if (pathname === '/api/storage/games' && method === 'POST') {
      const body = await this.readJsonBody(request);
      return jsonResponse(200, {ok: true, game: await this.saveGame(body)});
    }
    if (
      segments[0] === 'api' &&
      segments[1] === 'storage' &&
      segments[2] === 'games' &&
      segments.length === 4
    ) {
      const id = decodeSegment(segments[3]);
      if (method === 'GET') {
        const game = await this.getGame(id);
        if (!game) throw new StorageApiError(404, 'GAME_NOT_FOUND', 'Game record not found.');
        return jsonResponse(200, {game});
      }
      if (method === 'PUT' || method === 'POST') {
        const body = await this.readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new StorageApiError(400, 'INVALID_GAME', 'Game record must be a JSON object.');
        }
        const record = {...(body as Record<string, unknown>), id};
        return jsonResponse(200, {ok: true, game: await this.saveGame(record)});
      }
      if (method === 'DELETE') {
        return jsonResponse(200, await this.deleteGame(id));
      }
    }

    if (pathname === '/api/storage/studio/releases' && method === 'GET') {
      return jsonResponse(200, {releases: await this.listReleases()});
    }
    if (pathname === '/api/storage/releases' && method === 'POST') {
      const body = await this.readJsonBody(request);
      return jsonResponse(200, {ok: true, release: await this.saveRelease(body)});
    }
    if (
      segments[0] === 'api' &&
      segments[1] === 'storage' &&
      segments[2] === 'releases' &&
      segments.length === 4
    ) {
      const id = decodeSegment(segments[3]);
      if (method === 'GET') {
        const release = await this.getRelease(id);
        if (!release) throw new StorageApiError(404, 'RELEASE_NOT_FOUND', 'Release record not found.');
        return jsonResponse(200, {release});
      }
      if (method === 'PUT' || method === 'POST') {
        const body = await this.readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new StorageApiError(400, 'INVALID_RELEASE', 'Release record must be a JSON object.');
        }
        const record = {...(body as Record<string, unknown>), id};
        return jsonResponse(200, {ok: true, release: await this.saveRelease(record)});
      }
      if (method === 'DELETE') {
        return jsonResponse(200, await this.deleteRelease(id));
      }
    }

    if (pathname === '/api/storage/publications' && method === 'GET') {
      return jsonResponse(200, {publications: await this.listPublications()});
    }
    if (pathname === '/api/storage/publications' && method === 'PUT') {
      const body = await this.readJsonBody(request);
      const records =
        body && typeof body === 'object' && !Array.isArray(body)
          ? (body as {publications?: unknown}).publications
          : body;
      return jsonResponse(200, {ok: true, publications: await this.savePublications(records)});
    }

    return jsonResponse(404, {code: 'API_NOT_FOUND', error: 'API route not found.'});
  }
}
