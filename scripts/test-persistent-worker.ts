// Local check for the Worker's persistent storage API with an in-memory bucket
// and a fake signed-in user. Run: bun scripts/test-persistent-worker.ts
import assert from 'node:assert/strict';
import {handleRequest} from '../worker/index.ts';

const ORIGIN = 'https://adventure-forge-games-hub-ahbmti.freebuff.site';

interface StoredObject {
  bytes: Uint8Array;
  contentType: string;
  etag: string;
}

async function toBytes(value: unknown): Promise<Uint8Array> {
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  if (value && typeof (value as ReadableStream).getReader === 'function') {
    const reader = (value as ReadableStream<Uint8Array>).getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const {done, value: chunk} = await reader.read();
      if (done) break;
      if (chunk) chunks.push(chunk);
    }
    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
  throw new Error('Unsupported body type');
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

class MemoryBucket {
  objects = new Map<string, StoredObject>();
  uploads = new Map<string, {key: string; contentType: string; parts: Map<number, Uint8Array>}>();
  private etagCounter = 0;

  async get(key: string, options?: {range?: {offset: number; length?: number}}) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const bytes = options?.range
      ? stored.bytes.slice(options.range.offset, options.range.offset + (options.range.length ?? stored.bytes.length))
      : stored.bytes;
    return {
      body: streamOf(bytes),
      size: stored.bytes.length,
      etag: stored.etag,
      httpMetadata: {contentType: stored.contentType},
      text: async () => new TextDecoder().decode(bytes),
    };
  }

  async head(key: string) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    return {key, size: stored.bytes.length, etag: stored.etag};
  }

  async put(key: string, value: unknown, options?: {httpMetadata?: {contentType?: string}}) {
    const bytes = await toBytes(value);
    const etag = `"e${++this.etagCounter}"`;
    this.objects.set(key, {
      bytes,
      contentType: options?.httpMetadata?.contentType || 'application/octet-stream',
      etag,
    });
    return {key, size: bytes.length, etag};
  }

  private handle(key: string, uploadId: string) {
    return {
      uploadId,
      key,
      uploadPart: async (partNumber: number, value: unknown) => {
        const upload = this.uploads.get(uploadId);
        if (!upload) throw new Error('no upload');
        upload.parts.set(partNumber, await toBytes(value));
        return {partNumber, etag: `"p${partNumber}"`};
      },
      complete: async (parts: Array<{partNumber: number; etag: string}>) => {
        const upload = this.uploads.get(uploadId);
        if (!upload) throw new Error('no upload');
        const total = parts.reduce((sum, p) => sum + (upload.parts.get(p.partNumber)?.length || 0), 0);
        const out = new Uint8Array(total);
        let offset = 0;
        for (const part of parts) {
          const bytes = upload.parts.get(part.partNumber);
          if (!bytes) throw new Error('missing part');
          out.set(bytes, offset);
          offset += bytes.length;
        }
        this.uploads.delete(uploadId);
        return this.put(key, out, {httpMetadata: {contentType: upload.contentType}});
      },
      abort: async () => {
        this.uploads.delete(uploadId);
      },
    };
  }

  async createMultipartUpload(key: string, options?: {httpMetadata?: {contentType?: string}}) {
    const uploadId = `u${Math.random().toString(36).slice(2)}`;
    this.uploads.set(uploadId, {
      key,
      contentType: options?.httpMetadata?.contentType || 'application/octet-stream',
      parts: new Map(),
    });
    return this.handle(key, uploadId);
  }

  resumeMultipartUpload(key: string, uploadId: string) {
    return this.handle(key, uploadId);
  }
}

const bucket = new MemoryBucket();
const env = {
  ASSETS: {fetch: async () => new Response('assets')},
  FILES: bucket,
  APP_ORIGIN: ORIGIN,
};

const ownerA = {sub: 'user-a', name: 'Owner A'};
const userB = {sub: 'user-b', name: 'Other B'};
let currentUser: {sub: string; name?: string} | null = null;
const auth = {getUser: async () => currentUser};

function makeRequest(
  path: string,
  method = 'GET',
  options: {origin?: string | null; body?: string | Uint8Array; contentType?: string} = {},
) {
  const headers = new Headers();
  if (options.origin !== null) headers.set('origin', options.origin ?? ORIGIN);
  if (options.body !== undefined) headers.set('content-type', options.contentType || 'application/json');
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: options.body as BodyInit | undefined,
  });
}

async function main() {
  // 1. Public catalog starts empty.
  let res = await handleRequest(makeRequest('/api/catalog'), env, auth);
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.deepEqual(data.games, []);

  // 2. Owner data needs sign-in.
  currentUser = null;
  res = await handleRequest(makeRequest('/api/studio/data'), env, auth);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, 'SIGN_IN_REQUIRED');

  // 3. Owner write from a foreign origin is rejected.
  currentUser = ownerA;
  res = await handleRequest(
    makeRequest('/api/studio/data', 'PUT', {origin: 'https://evil.example', body: JSON.stringify({games: []})}),
    env,
    auth,
  );
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'BAD_ORIGIN');

  // 4. First signed-in account claims ownership and can read data.
  res = await handleRequest(makeRequest('/api/studio/data'), env, auth);
  assert.equal(res.status, 200);
  data = await res.json();
  assert.deepEqual(data.games, []);
  assert.equal(data.user.sub, 'user-a');
  assert.ok(bucket.objects.has('owner.json'), 'owner record should be claimed');

  // 5. Owner saves a game; visitor sees it without signing in.
  const game = {id: 'game-1', title: 'Test Game', status: 'published'};
  const catalog = {version: 1, generatedAt: new Date().toISOString(), games: [{id: 'game-1', title: 'Test Game'}]};
  res = await handleRequest(
    makeRequest('/api/studio/data', 'PUT', {body: JSON.stringify({games: [game], catalog})}),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  currentUser = null;
  res = await handleRequest(makeRequest('/api/catalog'), env, auth);
  data = await res.json();
  assert.equal(data.games.length, 1);
  assert.equal(data.games[0].title, 'Test Game');

  // 6. A different Freebuff account cannot write.
  currentUser = userB;
  res = await handleRequest(
    makeRequest('/api/studio/data', 'PUT', {body: JSON.stringify({games: [], catalog: {games: []}})}),
    env,
    auth,
  );
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'NOT_OWNER');

  // 7. Chunked upload as the owner.
  currentUser = ownerA;
  const key = 'uploads/media/abc123-cover.png';
  res = await handleRequest(
    makeRequest('/api/studio/upload/start', 'POST', {
      body: JSON.stringify({key, name: 'cover.png', contentType: 'image/png'}),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const start = await res.json();
  assert.equal(start.partSize, 40 * 1024 * 1024);
  assert.ok(start.uploadId);

  const part1 = new Uint8Array([1, 2, 3, 4, 5]);
  const part2 = new Uint8Array([6, 7, 8, 9]);
  res = await handleRequest(
    makeRequest(
      `/api/studio/upload/part?key=${encodeURIComponent(key)}&uploadId=${start.uploadId}&partNumber=1`,
      'PUT',
      {body: part1, contentType: 'application/octet-stream'},
    ),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const p1 = await res.json();
  res = await handleRequest(
    makeRequest(
      `/api/studio/upload/part?key=${encodeURIComponent(key)}&uploadId=${start.uploadId}&partNumber=2`,
      'PUT',
      {body: part2, contentType: 'application/octet-stream'},
    ),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const p2 = await res.json();

  res = await handleRequest(
    makeRequest('/api/studio/upload/complete', 'POST', {
      body: JSON.stringify({key, uploadId: start.uploadId, parts: [p1, p2]}),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const done = await res.json();
  assert.equal(done.url, `/api/media/${key}`);
  assert.equal(done.size, 9);

  // 8. Visitor reads the file without signing in, including a byte range.
  currentUser = null;
  res = await handleRequest(makeRequest(done.url), env, auth);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  const uploaded = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual(Array.from(uploaded), [1, 2, 3, 4, 5, 6, 7, 8, 9]);

  const rangeReq = new Request(`${ORIGIN}${done.url}`, {headers: {range: 'bytes=2-5'}});
  res = await handleRequest(rangeReq, env, auth);
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-range'), 'bytes 2-5/9');
  assert.deepEqual(Array.from(new Uint8Array(await res.arrayBuffer())), [3, 4, 5, 6]);

  res = await handleRequest(makeRequest(done.url, 'HEAD'), env, auth);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), '9');

  // 9. Missing uploads are 404, traversal is rejected.
  res = await handleRequest(makeRequest('/api/media/uploads/media/missing.png'), env, auth);
  assert.equal(res.status, 404);
  res = await handleRequest(makeRequest('/api/media/uploads/media/..%2Fsecret.txt'), env, auth);
  assert.equal(res.status, 404);

  // 10. Without auth config, owner routes say so and the public catalog works.
  res = await handleRequest(makeRequest('/api/studio/data'), env, null);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'AUTH_NOT_CONFIGURED');
  res = await handleRequest(makeRequest('/api/catalog'), env, null);
  assert.equal(res.status, 200);

  console.log('PASS  persistent storage worker checks');
}

main().catch((err) => {
  console.error('FAIL', err);
  process.exitCode = 1;
});
