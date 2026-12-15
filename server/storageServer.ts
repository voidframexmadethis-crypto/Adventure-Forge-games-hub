// Adventure Forge first-party storage HTTP server.
// Serves resumable uploads, stored game downloads, dynamic storefront JSON,
// and Owner Studio library records from a persistent storage directory.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import type {IncomingMessage, ServerResponse} from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {StorageApiError} from '../shared/storageTypes.ts';
import {StorageEngine} from './storageEngine.ts';

const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

function contentTypeFor(filePath: string): string {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  cacheControl = 'no-store',
): void {
  if (res.headersSent || res.destroyed) return;
  const payload = `${JSON.stringify(body)}\n`;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage, allowEmpty = false): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new StorageApiError(413, 'JSON_BODY_TOO_LARGE', 'JSON request body is too large.');
    }
    chunks.push(buffer);
  }
  if (total === 0) {
    if (allowEmpty) return {};
    throw new StorageApiError(400, 'EMPTY_BODY', 'Request body is required.');
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new StorageApiError(400, 'INVALID_JSON', 'Request body is not valid JSON.');
  }
}

function readContentLength(req: IncomingMessage): number | undefined {
  const header = req.headers['content-length'];
  if (typeof header !== 'string' || !header.trim()) return undefined;
  const value = Number(header);
  if (!Number.isFinite(value) || value < 0) return undefined;
  return value;
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new StorageApiError(400, 'INVALID_URL', 'URL contains invalid encoding.');
  }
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

async function serveStoredFile(
  req: IncomingMessage,
  res: ServerResponse,
  engine: StorageEngine,
  shaRaw: string,
  requestedName: string | null,
  url: URL,
): Promise<void> {
  const sha = shaRaw.toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha)) {
    throw new StorageApiError(400, 'INVALID_SHA256', 'Invalid file identifier.');
  }
  const {record, filePath, sizeBytes} = await engine.getDownload(sha);
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, {Allow: 'GET, HEAD'});
    res.end();
    return;
  }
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

  const range = parseRange(typeof req.headers.range === 'string' ? req.headers.range : undefined, sizeBytes);
  if (range === 'invalid') {
    res.writeHead(416, {
      ...baseHeaders,
      'Content-Range': `bytes */${sizeBytes}`,
      'Content-Length': '0',
    });
    res.end();
    return;
  }
  if (range) {
    const length = range.end - range.start + 1;
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Length': String(length),
      'Content-Range': `bytes ${range.start}-${range.end}/${sizeBytes}`,
    });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(filePath, {start: range.start, end: range.end});
    stream.on('error', () => res.destroy());
    stream.pipe(res);
    return;
  }
  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': String(sizeBytes),
  });
  if (method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

async function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  distDir: string,
  url: URL,
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, {Allow: 'GET, HEAD'});
    res.end();
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, {'Content-Type': 'text/plain; charset=utf-8'});
    res.end('Bad request');
    return;
  }
  const distRoot = path.resolve(distDir);
  const relative = pathname.replace(/^\/+/, '');
  const resolved = path.resolve(distRoot, relative || 'index.html');
  const withinRoot = resolved === distRoot || resolved.startsWith(`${distRoot}${path.sep}`);
  if (!withinRoot) {
    res.writeHead(403, {'Content-Type': 'text/plain; charset=utf-8'});
    res.end('Forbidden');
    return;
  }
  let filePath = resolved;
  let stat = await fsp.stat(filePath).catch(() => null);
  if (stat?.isDirectory()) {
    filePath = path.join(filePath, 'index.html');
    stat = await fsp.stat(filePath).catch(() => null);
  }
  if (!stat || !stat.isFile()) {
    const accept = String(req.headers.accept || '');
    if (!path.extname(pathname) && accept.includes('text/html')) {
      const fallback = path.join(distRoot, 'index.html');
      const fallbackStat = await fsp.stat(fallback).catch(() => null);
      if (fallbackStat?.isFile()) {
        filePath = fallback;
        stat = fallbackStat;
      }
    }
  }
  if (!stat || !stat.isFile()) {
    res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'});
    res.end('Not found');
    return;
  }
  const headers: Record<string, string> = {
    'Content-Type': contentTypeFor(filePath),
    'Content-Length': String(stat.size),
    'X-Content-Type-Options': 'nosniff',
  };
  if (path.basename(filePath) === 'index.html' || path.basename(filePath) === 'sw.js') {
    headers['Cache-Control'] = 'no-cache';
  } else if (pathname.startsWith('/assets/') || pathname.startsWith('/uploads/')) {
    headers['Cache-Control'] = 'public, max-age=604800';
  }
  res.writeHead(200, headers);
  if (method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  engine: StorageEngine,
  distDir: string,
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  const host = req.headers.host || 'localhost';
  const url = new URL(req.url || '/', `http://${host}`);
  const pathname = url.pathname;
  const segments = pathname.split('/').filter(Boolean);

  // Dynamic public storefront documents. These are generated from persistent
  // library records so visitors on every device see the same live data.
  if (pathname === '/catalog.json' || pathname === '/api/storage/catalog') {
    if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, {error: 'Method not allowed.'});
    const catalog = await engine.getPublicCatalog();
    return sendJson(res, 200, catalog);
  }
  if (pathname === '/releases.json' || pathname === '/api/storage/releases') {
    if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, {error: 'Method not allowed.'});
    const releases = await engine.getPublicReleases();
    return sendJson(res, 200, releases);
  }

  if (!pathname.startsWith('/api/')) {
    return serveStaticFile(req, res, distDir, url);
  }

  // Health and capacity information.
  if (pathname === '/api/storage/health' && method === 'GET') {
    return sendJson(res, 200, await engine.getHealth());
  }

  // Resumable multipart uploads.
  if (pathname === '/api/storage/uploads' && method === 'POST') {
    const body = await readJsonBody(req);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new StorageApiError(400, 'INVALID_UPLOAD', 'Upload request must be a JSON object.');
    }
    const session = await engine.createUpload(body as Record<string, unknown>);
    return sendJson(res, 201, session);
  }

  if (segments[0] === 'api' && segments[1] === 'storage' && segments[2] === 'uploads' && segments.length >= 4) {
    const uploadId = decodeSegment(segments[3]);
    if (segments.length === 4 && method === 'GET') {
      return sendJson(res, 200, await engine.getUploadStatus(uploadId));
    }
    if (segments.length === 4 && method === 'DELETE') {
      return sendJson(res, 200, await engine.abortUpload(uploadId));
    }
    if (segments.length === 6 && segments[4] === 'parts' && method === 'PUT') {
      const partNumber = Number(segments[5]);
      if (!Number.isSafeInteger(partNumber) || partNumber < 0) {
        throw new StorageApiError(400, 'INVALID_PART_NUMBER', 'Part number must be a non-negative whole number.');
      }
      const header = req.headers['x-chunk-sha256'];
      const expected = typeof header === 'string' ? header : null;
      const response = await engine.receivePart(uploadId, partNumber, req, {
        contentLength: readContentLength(req),
        expectedSha256: expected,
      });
      return sendJson(res, 200, response);
    }
    if (segments.length === 5 && segments[4] === 'complete' && method === 'POST') {
      const body = await readJsonBody(req, true);
      const raw = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      const expected = typeof raw.sha256 === 'string' && raw.sha256.trim() ? raw.sha256.trim() : null;
      return sendJson(res, 200, await engine.completeUpload(uploadId, expected));
    }
  }

  // Stored file retrieval and full download links.
  if (segments[0] === 'api' && segments[1] === 'storage' && segments[2] === 'files') {
    if (segments.length === 3 && method === 'GET') {
      return sendJson(res, 200, {files: await engine.listFileRecords()});
    }
    if (segments.length === 4 || segments.length === 5) {
      const sha = decodeSegment(segments[3]);
      const requestedName = segments.length === 5 ? decodeSegment(segments[4]) : null;
      return serveStoredFile(req, res, engine, sha, requestedName, url);
    }
  }

  // Library integrity check.
  if (pathname === '/api/storage/integrity' && method === 'GET') {
    const result = await engine.verifyIntegrity();
    return sendJson(res, 200, result);
  }

  // Publish/check the public library.
  if (pathname === '/api/storage/publish' && method === 'POST') {
    return sendJson(res, 200, await engine.publishLibrary());
  }

  // Owner Studio game records.
  if (pathname === '/api/storage/games' && method === 'GET') {
    return sendJson(res, 200, {games: await engine.listGames()});
  }
  if (pathname === '/api/storage/games' && method === 'POST') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, {ok: true, game: await engine.saveGame(body)});
  }
  if (segments[0] === 'api' && segments[1] === 'storage' && segments[2] === 'games' && segments.length === 4) {
    const id = decodeSegment(segments[3]);
    if (method === 'GET') {
      const game = await engine.getGame(id);
      if (!game) throw new StorageApiError(404, 'GAME_NOT_FOUND', 'Game record not found.');
      return sendJson(res, 200, {game});
    }
    if (method === 'PUT' || method === 'POST') {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new StorageApiError(400, 'INVALID_GAME', 'Game record must be a JSON object.');
      }
      const record = {...(body as Record<string, unknown>), id};
      return sendJson(res, 200, {ok: true, game: await engine.saveGame(record)});
    }
    if (method === 'DELETE') {
      return sendJson(res, 200, await engine.deleteGame(id));
    }
  }

  // Owner Studio release records (includes drafts).
  if (pathname === '/api/storage/studio/releases' && method === 'GET') {
    return sendJson(res, 200, {releases: await engine.listReleases()});
  }
  if (pathname === '/api/storage/releases' && method === 'POST') {
    const body = await readJsonBody(req);
    return sendJson(res, 200, {ok: true, release: await engine.saveRelease(body)});
  }
  if (segments[0] === 'api' && segments[1] === 'storage' && segments[2] === 'releases' && segments.length === 4) {
    const id = decodeSegment(segments[3]);
    if (method === 'GET') {
      const release = await engine.getRelease(id);
      if (!release) throw new StorageApiError(404, 'RELEASE_NOT_FOUND', 'Release record not found.');
      return sendJson(res, 200, {release});
    }
    if (method === 'PUT' || method === 'POST') {
      const body = await readJsonBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new StorageApiError(400, 'INVALID_RELEASE', 'Release record must be a JSON object.');
      }
      const record = {...(body as Record<string, unknown>), id};
      return sendJson(res, 200, {ok: true, release: await engine.saveRelease(record)});
    }
    if (method === 'DELETE') {
      return sendJson(res, 200, await engine.deleteRelease(id));
    }
  }

  // Owner Studio publication verification records.
  if (pathname === '/api/storage/publications' && method === 'GET') {
    return sendJson(res, 200, {publications: await engine.listPublications()});
  }
  if (pathname === '/api/storage/publications' && method === 'PUT') {
    const body = await readJsonBody(req);
    const records =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as {publications?: unknown}).publications
        : body;
    return sendJson(res, 200, {ok: true, publications: await engine.savePublications(records)});
  }

  return sendJson(res, 404, {code: 'API_NOT_FOUND', error: 'API route not found.'});
}

export function createStorageServer(
  engine: StorageEngine,
  options: {distDir?: string} = {},
): http.Server {
  const distDir = path.resolve(options.distDir || process.env.DIST_DIR || path.join(process.cwd(), 'dist'));
  return http.createServer((req, res) => {
    void handleRequest(req, res, engine, distDir).catch((err) => {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      if (err instanceof StorageApiError) {
        sendJson(res, err.status, {code: err.code, error: err.message});
        return;
      }
      console.error('[adventure-forge-storage] request failed:', err);
      sendJson(res, 500, {code: 'INTERNAL_ERROR', error: 'Storage server error.'});
    });
  });
}

export interface StartedStorageServer {
  server: http.Server;
  engine: StorageEngine;
  port: number;
  host: string;
  url: string;
  close: () => Promise<void>;
}

export async function startStorageServer(
  options: {
    rootDir?: string;
    port?: number;
    host?: string;
    distDir?: string;
    chunkSizeBytes?: number;
    uploadTtlMs?: number;
  } = {},
): Promise<StartedStorageServer> {
  const rootDir =
    options.rootDir || process.env.STORAGE_DIR || path.join(process.cwd(), '.data', 'storage');
  const port =
    options.port !== undefined
      ? options.port
      : Number(process.env.PORT || 8787);
  const host = options.host || process.env.HOST || '0.0.0.0';
  const engine = new StorageEngine({
    rootDir,
    ...(options.chunkSizeBytes ? {chunkSizeBytes: options.chunkSizeBytes} : {}),
    ...(options.uploadTtlMs ? {uploadTtlMs: options.uploadTtlMs} : {}),
  });
  await engine.init();
  const server = createStorageServer(engine, {distDir: options.distDir});
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const interval = setInterval(() => {
    void engine.cleanupExpiredUploads().catch((err) => {
      console.error('[adventure-forge-storage] cleanup failed:', err);
    });
  }, 10 * 60 * 1000);
  interval.unref?.();
  server.on('close', () => clearInterval(interval));
  const close = async () => {
    clearInterval(interval);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return {
    server,
    engine,
    port: actualPort,
    host,
    url: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${actualPort}`,
    close,
  };
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startStorageServer()
    .then(({server, url, engine}) => {
      console.log(`[adventure-forge-storage] listening on ${url}`);
      console.log(`[adventure-forge-storage] storage directory: ${engine.rootDir}`);
      const shutdown = () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 2500).unref();
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[adventure-forge-storage] failed to start:', err);
      process.exit(1);
    });
}
