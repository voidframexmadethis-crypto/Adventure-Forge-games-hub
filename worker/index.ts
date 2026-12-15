// Cloudflare Worker for the Adventure Forge static site and persistent content.
// No Google Cloud Run, no Google sign-in, and no separate server.
// Uploads go to Cloudflare R2 in chunks. The owner key is a Worker secret.
interface R2ObjectBody {
  body: ReadableStream<Uint8Array>;
  size: number;
  etag?: string;
  httpMetadata?: {contentType?: string};
  text(): Promise<string>;
}

interface R2Object {
  key: string;
  size: number;
  etag?: string;
}

interface R2UploadedPart {
  partNumber: number;
  etag: string;
}

interface R2MultipartUpload {
  uploadId: string;
  key: string;
  uploadPart(
    partNumber: number,
    value: ReadableStream<Uint8Array> | ArrayBuffer | Blob,
  ): Promise<R2UploadedPart>;
  complete(parts: R2UploadedPart[]): Promise<R2Object>;
  abort(): Promise<void>;
}

interface R2Bucket {
  get(
    key: string,
    options?: {range?: {offset: number; length?: number}},
  ): Promise<R2ObjectBody | null>;
  head(key: string): Promise<R2Object | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array> | ArrayBuffer | string | Blob | null,
    options?: {httpMetadata?: {contentType?: string}},
  ): Promise<R2Object>;
  createMultipartUpload(
    key: string,
    options?: {httpMetadata?: {contentType?: string}},
  ): Promise<R2MultipartUpload>;
  resumeMultipartUpload(key: string, uploadId: string): R2MultipartUpload;
}

interface StaticAssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: StaticAssetsBinding;
  FORGE_BUCKET?: R2Bucket;
  OWNER_UPLOAD_KEY?: string;
}

const PART_SIZE = 40 * 1024 * 1024;
const DATA_KEY = 'studio-games.json';
const CATALOG_KEY = 'catalog.json';

function json(status: number, body: unknown, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
    },
  });
}

function bearer(request: Request): string {
  const value = request.headers.get('authorization') || '';
  return value.toLowerCase().startsWith('bearer ') ? value.slice(7).trim() : '';
}

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function requireOwner(request: Request, env: WorkerEnv): Response | null {
  if (!env.OWNER_UPLOAD_KEY) {
    return json(503, {
      code: 'UPLOAD_KEY_NOT_CONFIGURED',
      error: 'Set OWNER_UPLOAD_KEY as a Worker secret before enabling persistent uploads.',
    });
  }
  const token = bearer(request);
  if (!token || !sameSecret(token, env.OWNER_UPLOAD_KEY)) {
    return json(401, {
      code: 'OWNER_KEY_INVALID',
      error: 'The owner upload key is missing or wrong.',
    });
  }
  return null;
}

function requireBucket(env: WorkerEnv): R2Bucket | null {
  return env.FORGE_BUCKET || null;
}

function isValidUploadKey(key: string): boolean {
  return (
    /^uploads\/(media|package)\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(key) &&
    !key.includes('..')
  );
}

function parseRange(
  header: string,
  size: number,
): {offset: number; length: number; end: number} | null {
  const match = /^bytes=(\d+)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const offset = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(offset) || !Number.isFinite(requestedEnd)) return null;
  if (offset >= size) return null;
  const end = Math.min(requestedEnd, size - 1);
  if (end < offset) return null;
  return {offset, length: end - offset + 1, end};
}

async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

async function getCatalogText(bucket: R2Bucket): Promise<string> {
  const object = await bucket.get(CATALOG_KEY);
  if (object) return object.text();
  return JSON.stringify({version: 1, generatedAt: new Date().toISOString(), games: []});
}

async function handleRequest(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/catalog' && request.method === 'GET') {
    const bucket = requireBucket(env);
    if (!bucket) return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'R2 bucket is not bound.'});
    return new Response(await getCatalogText(bucket), {
      status: 200,
      headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'},
    });
  }

  if (path === '/api/studio/data' && request.method === 'GET') {
    const auth = requireOwner(request, env);
    if (auth) return auth;
    const bucket = requireBucket(env);
    if (!bucket) return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'R2 bucket is not bound.'});
    const gamesObject = await bucket.get(DATA_KEY);
    let games: unknown[] = [];
    if (gamesObject) {
      try {
        const parsed = JSON.parse(await gamesObject.text());
        if (Array.isArray(parsed)) games = parsed;
      } catch {
        games = [];
      }
    }
    return json(200, {
      games,
      catalog: JSON.parse(await getCatalogText(bucket)),
    });
  }

  if (path === '/api/studio/data' && request.method === 'PUT') {
    const auth = requireOwner(request, env);
    if (auth) return auth;
    const bucket = requireBucket(env);
    if (!bucket) return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'R2 bucket is not bound.'});
    const body = await readJsonBody<{games?: unknown; catalog?: unknown}>(request);
    if (!body || !Array.isArray(body.games)) {
      return json(400, {code: 'INVALID_DATA', error: 'Expected a JSON body with a games array.'});
    }
    const catalog = Array.isArray((body.catalog as {games?: unknown})?.games)
      ? body.catalog
      : {version: 1, generatedAt: new Date().toISOString(), games: []};
    await bucket.put(DATA_KEY, JSON.stringify(body.games), {
      httpMetadata: {contentType: 'application/json; charset=utf-8'},
    });
    await bucket.put(CATALOG_KEY, JSON.stringify(catalog), {
      httpMetadata: {contentType: 'application/json; charset=utf-8'},
    });
    return json(200, {ok: true, games: body.games.length});
  }

  if (path === '/api/studio/upload/start' && request.method === 'POST') {
    const auth = requireOwner(request, env);
    if (auth) return auth;
    const bucket = requireBucket(env);
    if (!bucket) return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'R2 bucket is not bound.'});
    const body = await readJsonBody<{key?: string; contentType?: string}>(request);
    if (!body || typeof body.key !== 'string' || !isValidUploadKey(body.key)) {
      return json(400, {code: 'INVALID_UPLOAD_KEY', error: 'Invalid upload key.'});
    }
    const upload = await bucket.createMultipartUpload(body.key, {
      httpMetadata: {contentType: body.contentType || 'application/octet-stream'},
    });
    return json(200, {key: body.key, uploadId: upload.uploadId, partSize: PART_SIZE});
  }

  if (path === '/api/studio/upload/part' && request.method === 'PUT') {
    const auth = requireOwner(request, env);
    if (auth) return auth;
    const bucket = requireBucket(env);
    if (!bucket) return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'R2 bucket is not bound.'});
    const key = url.searchParams.get('key') || '';
    const uploadId = url.searchParams.get('uploadId') || '';
    const partNumber = Number(url.searchParams.get('partNumber') || '0');
    if (!isValidUploadKey(key) || !uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      return json(400, {code: 'INVALID_PART', error: 'Invalid upload part request.'});
    }
    if (!request.body) return json(400, {code: 'EMPTY_PART', error: 'No bytes were sent.'});
    try {
      const upload = bucket.resumeMultipartUpload(key, uploadId);
      const part = await upload.uploadPart(partNumber, request.body);
      return json(200, {partNumber: part.partNumber, etag: part.etag});
    } catch (err) {
      return json(502, {
        code: 'R2_PART_FAILED',
        error: err instanceof Error ? err.message : 'R2 rejected the upload part.',
      });
    }
  }

  if (path === '/api/studio/upload/complete' && request.method === 'POST') {
    const auth = requireOwner(request, env);
    if (auth) return auth;
    const bucket = requireBucket(env);
    if (!bucket) return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'R2 bucket is not bound.'});
    const body = await readJsonBody<{key?: string; uploadId?: string; parts?: R2UploadedPart[]}>(request);
    if (!body || typeof body.key !== 'string' || !isValidUploadKey(body.key) || !body.uploadId || !Array.isArray(body.parts)) {
      return json(400, {code: 'INVALID_COMPLETE', error: 'Invalid complete upload request.'});
    }
    try {
      const upload = bucket.resumeMultipartUpload(body.key, body.uploadId);
      const object = await upload.complete(body.parts);
      return json(200, {ok: true, key: body.key, url: `/api/media/${body.key}`, size: object.size});
    } catch (err) {
      return json(502, {
        code: 'R2_COMPLETE_FAILED',
        error: err instanceof Error ? err.message : 'R2 could not complete the upload.',
      });
    }
  }

  if (path === '/api/studio/upload/abort' && request.method === 'POST') {
    const auth = requireOwner(request, env);
    if (auth) return auth;
    const bucket = requireBucket(env);
    if (!bucket) return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'R2 bucket is not bound.'});
    const body = await readJsonBody<{key?: string; uploadId?: string}>(request);
    if (!body || typeof body.key !== 'string' || !isValidUploadKey(body.key) || !body.uploadId) {
      return json(400, {code: 'INVALID_ABORT', error: 'Invalid abort request.'});
    }
    try {
      await bucket.resumeMultipartUpload(body.key, body.uploadId).abort();
      return json(200, {ok: true});
    } catch {
      return json(200, {ok: false});
    }
  }

  if (path.startsWith('/api/media/') && (request.method === 'GET' || request.method === 'HEAD')) {
    const bucket = requireBucket(env);
    if (!bucket) return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'R2 bucket is not bound.'});
    let key = '';
    try {
      key = decodeURIComponent(path.slice('/api/media/'.length));
    } catch {
      return json(400, {code: 'INVALID_MEDIA_KEY', error: 'Invalid media key.'});
    }
    if (!isValidUploadKey(key)) return json(404, {code: 'MEDIA_NOT_FOUND', error: 'Media not found.'});
    const meta = await bucket.head(key);
    if (!meta) return json(404, {code: 'MEDIA_NOT_FOUND', error: 'Media not found.'});
    const rangeHeader = request.headers.get('range');
    const range = rangeHeader ? parseRange(rangeHeader, meta.size) : null;
    const object = await bucket.get(key, range ? {range: {offset: range.offset, length: range.length}} : undefined);
    if (!object) return json(404, {code: 'MEDIA_NOT_FOUND', error: 'Media not found.'});
    const headers = new Headers();
    headers.set('Content-Type', object.httpMetadata?.contentType || 'application/octet-stream');
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    if (object.etag) headers.set('ETag', object.etag);
    if (range) {
      headers.set('Content-Range', `bytes ${range.offset}-${range.end}/${meta.size}`);
      headers.set('Content-Length', String(range.length));
    } else {
      headers.set('Content-Length', String(meta.size));
    }
    if (request.method === 'HEAD') {
      return new Response(null, {status: range ? 206 : 200, headers});
    }
    return new Response(object.body, {status: range ? 206 : 200, headers});
  }

  if (path.startsWith('/api/')) {
    return json(404, {code: 'API_NOT_FOUND', error: 'API route not found.'});
  }

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (!env || !env.ASSETS) {
      return new Response('Static assets are not bound.', {status: 500});
    }
    try {
      return await handleRequest(request, env);
    } catch (err) {
      return json(500, {
        code: 'WORKER_ERROR',
        error: err instanceof Error ? err.message : 'Unexpected Worker error.',
      });
    }
  },
};
