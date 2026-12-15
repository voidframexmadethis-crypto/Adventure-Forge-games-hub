// Worker for the Adventure Forge static site and persistent content.
// Files and listings live in the site's built-in object storage (env.FILES).
// Visitors can read the catalog and media without signing in. The owner signs
// in with Freebuff to upload and save listings. There are no keys to configure.
import {createFreebuffAuth, isSameOriginRequest} from '@freebuff/auth';
import type {FreebuffAuth, FreebuffUser} from '@freebuff/auth';
import {
  createSplainExplainer,
  SplainApiError,
  SPLAIN_MAX_QUESTION_LENGTH,
} from '../server/splain.ts';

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
  FILES?: R2Bucket;
  FREEBUFF_CLIENT_ID?: string;
  FREEBUFF_ISSUER?: string;
  APP_ORIGIN?: string;
  SPLAIN_API_KEY?: string;
}

interface OwnerAuth {
  getUser(request: Request): Promise<FreebuffUser | null>;
}

const PART_SIZE = 40 * 1024 * 1024;
const DATA_KEY = 'studio-games.json';
const CATALOG_KEY = 'catalog.json';
const OWNER_KEY = 'owner.json';

function json(status: number, body: unknown, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cache,
    },
  });
}

function requireBucket(env: WorkerEnv): R2Bucket | null {
  return env.FILES || null;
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

// The first Freebuff account that signs in to Owner Studio claims this storage.
// After that, only that account can save listings or upload files.
async function isStorageOwner(bucket: R2Bucket, user: FreebuffUser): Promise<boolean> {
  const existing = await bucket.get(OWNER_KEY);
  if (existing) {
    try {
      const parsed = JSON.parse(await existing.text()) as {sub?: unknown};
      return parsed?.sub === user.sub;
    } catch {
      return false;
    }
  }
  await bucket.put(
    OWNER_KEY,
    JSON.stringify({sub: user.sub, claimedAt: new Date().toISOString()}),
    {httpMetadata: {contentType: 'application/json; charset=utf-8'}},
  );
  const verify = await bucket.get(OWNER_KEY);
  if (!verify) return false;
  try {
    const parsed = JSON.parse(await verify.text()) as {sub?: unknown};
    return parsed?.sub === user.sub;
  } catch {
    return false;
  }
}

async function requireOwner(
  request: Request,
  env: WorkerEnv,
  auth: OwnerAuth | null,
  bucket: R2Bucket,
): Promise<{user: FreebuffUser} | Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (!env.APP_ORIGIN || !isSameOriginRequest(request, env.APP_ORIGIN)) {
      return json(403, {
        code: 'BAD_ORIGIN',
        error: 'State-changing requests must come from this site.',
      });
    }
  }
  if (!auth) {
    return json(503, {
      code: 'AUTH_NOT_CONFIGURED',
      error: 'Sign in with Freebuff is not configured for this site yet.',
    });
  }
  const user = await auth.getUser(request);
  if (!user || !user.sub) {
    return json(401, {
      code: 'SIGN_IN_REQUIRED',
      error: 'Sign in with Freebuff to save uploads for all visitors.',
    });
  }
  if (!(await isStorageOwner(bucket, user))) {
    return json(403, {
      code: 'NOT_OWNER',
      error: 'This storage belongs to a different Freebuff account. Sign out and use the owner account.',
    });
  }
  return {user};
}

export async function handleRequest(
  request: Request,
  env: WorkerEnv,
  auth: OwnerAuth | null,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/catalog' && request.method === 'GET') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    return new Response(await getCatalogText(bucket), {
      status: 200,
      headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'},
    });
  }

  if (path === '/api/studio/explainers' && request.method === 'POST') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
    if (!env.SPLAIN_API_KEY) {
      return json(503, {
        code: 'SPLAIN_KEY_NOT_CONFIGURED',
        error: 'Set SPLAIN_API_KEY as a secret before creating explainer videos.',
      });
    }
    const body = await readJsonBody<{question?: unknown}>(request);
    const question = body && typeof body.question === 'string' ? body.question.trim() : '';
    if (!question) {
      return json(400, {code: 'INVALID_QUESTION', error: 'Expected a JSON body with a question string.'});
    }
    if (question.length > SPLAIN_MAX_QUESTION_LENGTH) {
      return json(400, {
        code: 'QUESTION_TOO_LONG',
        error: `The question must be at most ${SPLAIN_MAX_QUESTION_LENGTH} characters.`,
      });
    }
    try {
      const explainer = await createSplainExplainer(env.SPLAIN_API_KEY, {
        question,
        audience: 'public',
      });
      return json(201, explainer);
    } catch (err) {
      if (err instanceof SplainApiError) {
        return json(502, {
          code: 'SPLAIN_REQUEST_FAILED',
          error: err.message,
          splainStatus: err.status,
          splainCode: err.code,
        });
      }
      throw err;
    }
  }

  if (path === '/api/studio/data' && request.method === 'GET') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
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
      user: {sub: owner.user.sub, name: owner.user.name || '', email: owner.user.email || ''},
    });
  }

  if (path === '/api/studio/data' && request.method === 'PUT') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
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
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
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
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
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
        code: 'UPLOAD_PART_FAILED',
        error: err instanceof Error ? err.message : 'Storage rejected the upload part.',
      });
    }
  }

  if (path === '/api/studio/upload/complete' && request.method === 'POST') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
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
        code: 'UPLOAD_COMPLETE_FAILED',
        error: err instanceof Error ? err.message : 'Storage could not complete the upload.',
      });
    }
  }

  if (path === '/api/studio/upload/abort' && request.method === 'POST') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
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
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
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

let cachedAuthKey = '';
let cachedWrapped:
  | ((request: Request, env: WorkerEnv) => Promise<Response>)
  | undefined;

function getWrappedHandler(env: WorkerEnv): ((request: Request, env: WorkerEnv) => Promise<Response>) | null {
  if (!env.FREEBUFF_CLIENT_ID || !env.APP_ORIGIN) return null;
  const key = `${env.FREEBUFF_CLIENT_ID}|${env.FREEBUFF_ISSUER || ''}|${env.APP_ORIGIN}`;
  if (cachedWrapped && cachedAuthKey === key) return cachedWrapped;
  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(env.APP_ORIGIN);
  const auth: FreebuffAuth = createFreebuffAuth({
    clientId: env.FREEBUFF_CLIENT_ID,
    baseUrl: env.APP_ORIGIN,
    issuer: env.FREEBUFF_ISSUER || undefined,
    ...(isLocal ? {allowInsecureLocalhost: true} : {}),
  });
  cachedAuthKey = key;
  cachedWrapped = auth.wrap((request: Request, workerEnv: WorkerEnv) =>
    handleRequest(request, workerEnv, auth),
  );
  return cachedWrapped;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (!env || !env.ASSETS) {
      return new Response('Static assets are not bound.', {status: 500});
    }
    try {
      let wrapped: ((request: Request, workerEnv: WorkerEnv) => Promise<Response>) | null = null;
      try {
        wrapped = getWrappedHandler(env);
      } catch {
        wrapped = null;
      }
      if (wrapped) return await wrapped(request, env);
      return await handleRequest(request, env, null);
    } catch (err) {
      return json(500, {
        code: 'WORKER_ERROR',
        error: err instanceof Error ? err.message : 'Unexpected Worker error.',
      });
    }
  },
};
