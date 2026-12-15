// Worker for the Adventure Forge static site and persistent content.
// Files, listings, and releases live in the site's built-in object storage
// (env.FILES). Visitors and Owner Studio need no sign-in or keys to read and
// write from the site's own origin.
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
  delete(key: string): Promise<void>;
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
const RELEASES_KEY = 'releases.json';

interface StoredRelease {
  id: string;
  gameId?: string;
  title: string;
  version: string;
  description: string;
  releaseDate: string;
  fileName: string;
  sizeBytes: number;
  downloadUrl: string;
  storageKey: string;
  contentType: string;
  status: 'draft' | 'published';
  createdAt: string;
  publishedAt?: string;
}

function normalizeRelease(raw: unknown): StoredRelease | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  const version = typeof value.version === 'string' ? value.version.trim() : '';
  const downloadUrl = typeof value.downloadUrl === 'string' ? value.downloadUrl.trim() : '';
  if (!id || !title || !version || !downloadUrl) return null;
  const fileName = typeof value.fileName === 'string' ? value.fileName.trim() : '';
  const createdAt =
    typeof value.createdAt === 'string' && value.createdAt
      ? value.createdAt
      : new Date().toISOString();
  const release: StoredRelease = {
    id,
    title,
    version,
    description: typeof value.description === 'string' ? value.description : '',
    releaseDate: typeof value.releaseDate === 'string' ? value.releaseDate : '',
    fileName,
    sizeBytes:
      typeof value.sizeBytes === 'number' && Number.isFinite(value.sizeBytes) && value.sizeBytes >= 0
        ? value.sizeBytes
        : 0,
    downloadUrl,
    storageKey: typeof value.storageKey === 'string' ? value.storageKey : '',
    contentType: typeof value.contentType === 'string' ? value.contentType : 'application/zip',
    status: value.status === 'published' ? 'published' : 'draft',
    createdAt,
  };
  if (typeof value.gameId === 'string' && value.gameId.trim()) {
    release.gameId = value.gameId.trim();
  }
  if (typeof value.publishedAt === 'string' && value.publishedAt) {
    release.publishedAt = value.publishedAt;
  }
  return release;
}

async function readReleases(bucket: R2Bucket): Promise<StoredRelease[]> {
  const object = await bucket.get(RELEASES_KEY);
  if (!object) return [];
  try {
    const parsed = JSON.parse(await object.text()) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as {releases?: unknown})?.releases)
        ? (parsed as {releases: unknown[]}).releases
        : [];
    return list.map(normalizeRelease).filter((item): item is StoredRelease => item !== null);
  } catch {
    return [];
  }
}

function sortReleasesNewestFirst(releases: StoredRelease[]): StoredRelease[] {
  return [...releases].sort((a, b) => {
    const dateCompare = (b.releaseDate || '').localeCompare(a.releaseDate || '');
    if (dateCompare !== 0) return dateCompare;
    return (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt);
  });
}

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

// Owner Studio writes need no keys or sign-in. State-changing requests must
// still come from this site's own origin so other websites cannot write here.
async function requireOwner(
  request: Request,
  env: WorkerEnv,
  _auth: OwnerAuth | null,
  _bucket: R2Bucket,
): Promise<{user: {sub: string; name?: string; email?: string}} | Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (!env.APP_ORIGIN || !isSameOriginRequest(request, env.APP_ORIGIN)) {
      return json(403, {
        code: 'BAD_ORIGIN',
        error: 'State-changing requests must come from this site.',
      });
    }
  }
  return {user: {sub: 'owner', name: 'Owner', email: ''}};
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

  if (path === '/api/releases' && request.method === 'GET') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const releases = (await readReleases(bucket)).filter((item) => item.status === 'published');
    return json(200, {
      version: 1,
      generatedAt: new Date().toISOString(),
      releases: sortReleasesNewestFirst(releases),
    });
  }

  if (path === '/api/studio/releases' && request.method === 'GET') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
    return json(200, {releases: sortReleasesNewestFirst(await readReleases(bucket))});
  }

  if (path === '/api/studio/releases' && request.method === 'PUT') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
    const body = await readJsonBody<{releases?: unknown}>(request);
    if (!body || !Array.isArray(body.releases)) {
      return json(400, {code: 'INVALID_RELEASES', error: 'Expected a JSON body with a releases array.'});
    }
    const incoming = body.releases
      .map(normalizeRelease)
      .filter((item): item is StoredRelease => item !== null);
    // Merge by id so a save never drops releases published from another device.
    const byId = new Map<string, StoredRelease>();
    for (const existing of await readReleases(bucket)) byId.set(existing.id, existing);
    for (const release of incoming) byId.set(release.id, release);
    const merged = sortReleasesNewestFirst(Array.from(byId.values()));
    await bucket.put(RELEASES_KEY, JSON.stringify(merged), {
      httpMetadata: {contentType: 'application/json; charset=utf-8'},
    });
    return json(200, {ok: true, releases: merged});
  }

  if (path.startsWith('/api/studio/releases/') && request.method === 'DELETE') {
    const bucket = requireBucket(env);
    if (!bucket) {
      return json(503, {code: 'STORAGE_NOT_CONFIGURED', error: 'Persistent storage is not bound.'});
    }
    const owner = await requireOwner(request, env, auth, bucket);
    if (owner instanceof Response) return owner;
    let releaseId = '';
    try {
      releaseId = decodeURIComponent(path.slice('/api/studio/releases/'.length));
    } catch {
      return json(400, {code: 'INVALID_RELEASE_ID', error: 'Invalid release id.'});
    }
    const existing = await readReleases(bucket);
    const target = existing.find((item) => item.id === releaseId);
    if (!target) {
      return json(404, {code: 'RELEASE_NOT_FOUND', error: 'Release not found.'});
    }
    const remaining = existing.filter((item) => item.id !== releaseId);
    await bucket.put(RELEASES_KEY, JSON.stringify(sortReleasesNewestFirst(remaining)), {
      httpMetadata: {contentType: 'application/json; charset=utf-8'},
    });
    let fileDeleted = false;
    let fileKeptByReference = false;
    if (url.searchParams.get('deleteFile') === '1' && target.storageKey && isValidUploadKey(target.storageKey)) {
      const referencedByRelease = remaining.some(
        (item) =>
          item.storageKey === target.storageKey ||
          (Boolean(target.downloadUrl) && item.downloadUrl === target.downloadUrl),
      );
      let referencedByGame = false;
      if (!referencedByRelease) {
        const gamesObject = await bucket.get(DATA_KEY);
        if (gamesObject) {
          try {
            const parsed = JSON.parse(await gamesObject.text()) as unknown;
            if (Array.isArray(parsed)) {
              referencedByGame = parsed.some((raw) => {
                if (!raw || typeof raw !== 'object') return false;
                const game = raw as {gcsObjectKey?: unknown; downloadPackageUrl?: unknown};
                return (
                  (typeof game.gcsObjectKey === 'string' &&
                    game.gcsObjectKey === target.storageKey) ||
                  (typeof game.downloadPackageUrl === 'string' &&
                    Boolean(target.downloadUrl) &&
                    game.downloadPackageUrl === target.downloadUrl)
                );
              });
            }
          } catch {
            referencedByGame = false;
          }
        }
      }
      if (referencedByRelease || referencedByGame) {
        fileKeptByReference = true;
      } else {
        await bucket.delete(target.storageKey);
        fileDeleted = true;
      }
    }
    return json(200, {
      ok: true,
      releases: sortReleasesNewestFirst(remaining),
      fileDeleted,
      fileKeptByReference,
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
    const contentType = body.key.toLowerCase().endsWith('.zip')
      ? 'application/zip'
      : body.contentType || 'application/octet-stream';
    const upload = await bucket.createMultipartUpload(body.key, {
      httpMetadata: {contentType},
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
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength === 0) {
        return json(400, {code: 'EMPTY_PART', error: 'No bytes were sent.'});
      }
      if (bytes.byteLength > PART_SIZE) {
        return json(413, {code: 'PART_TOO_LARGE', error: 'Upload part is larger than 40 MB.'});
      }
      const upload = bucket.resumeMultipartUpload(key, uploadId);
      const part = await upload.uploadPart(partNumber, bytes);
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
    headers.set(
      'Content-Type',
      key.toLowerCase().endsWith('.zip')
        ? 'application/zip'
        : object.httpMetadata?.contentType || 'application/octet-stream',
    );
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    if (url.searchParams.get('download') === '1') {
      const requested =
        url.searchParams.get('filename') || key.split('/').pop() || 'download';
      const safeName = requested.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 120) || 'download';
      headers.set('Content-Disposition', `attachment; filename="${safeName}"`);
    }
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
