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

  async delete(key: string) {
    this.objects.delete(key);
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

  // 2. Owner data opens without sign-in, keys, or credentials.
  currentUser = null;
  res = await handleRequest(makeRequest('/api/studio/data'), env, auth);
  assert.equal(res.status, 200);
  data = await res.json();
  assert.deepEqual(data.games, []);

  // 3. Owner write from a foreign origin is rejected.
  res = await handleRequest(
    makeRequest('/api/studio/data', 'PUT', {origin: 'https://evil.example', body: JSON.stringify({games: []})}),
    env,
    auth,
  );
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, 'BAD_ORIGIN');

  // 4. Owner saves a game from the site origin without signing in.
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

  // 5. A signed-in Freebuff account is optional and does not block writes.
  currentUser = userB;
  res = await handleRequest(
    makeRequest('/api/studio/data', 'PUT', {body: JSON.stringify({games: [game], catalog})}),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  currentUser = null;

  // 6. Chunked upload without sign-in.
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

  // 10. Releases: owner saves a draft and a published release; older releases stay.
  const draftRelease = {
    id: 'rel-draft',
    title: 'Test Game',
    version: '1.1.0',
    description: 'Draft build',
    releaseDate: '2026-12-20',
    fileName: 'test-game-1.1.0.zip',
    sizeBytes: 8,
    downloadUrl: '/api/media/uploads/package/test-game-1.1.0.zip',
    storageKey: 'uploads/package/test-game-1.1.0.zip',
    contentType: 'application/zip',
    status: 'draft',
    createdAt: new Date().toISOString(),
  };
  const oldRelease = {
    id: 'rel-old',
    title: 'Test Game',
    version: '1.0.0',
    description: 'Older build',
    releaseDate: '2026-12-01',
    fileName: 'test-game-1.0.0.zip',
    sizeBytes: 8,
    downloadUrl: '/api/media/uploads/package/test-game-1.0.0.zip',
    storageKey: 'uploads/package/test-game-1.0.0.zip',
    contentType: 'application/zip',
    status: 'published',
    createdAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
  };
  res = await handleRequest(
    makeRequest('/api/studio/releases', 'PUT', {
      body: JSON.stringify({releases: [draftRelease, oldRelease]}),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const savedReleases = await res.json();
  assert.equal(savedReleases.releases.length, 2);

  // Public endpoint lists only published releases.
  currentUser = null;
  res = await handleRequest(makeRequest('/api/releases'), env, auth);
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.releases.length, 1);
  assert.equal(data.releases[0].id, 'rel-old');

  // Publishing the newer release keeps the older one available.
  const publishedRelease = {
    ...draftRelease,
    status: 'published',
    publishedAt: new Date().toISOString(),
  };
  res = await handleRequest(
    makeRequest('/api/studio/releases', 'PUT', {
      body: JSON.stringify({releases: [publishedRelease]}),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).releases.length, 2);
  currentUser = null;
  res = await handleRequest(makeRequest('/api/releases'), env, auth);
  data = await res.json();
  assert.equal(data.releases.length, 2);
  assert.equal(data.releases[0].id, 'rel-draft');
  assert.ok(data.releases.some((r: {id: string}) => r.id === 'rel-old'), 'older release is kept');

  // Owner release routes open without sign-in, and reject foreign origins.
  res = await handleRequest(makeRequest('/api/studio/releases'), env, auth);
  assert.equal(res.status, 200);
  res = await handleRequest(
    makeRequest('/api/studio/releases', 'PUT', {
      origin: 'https://evil.example',
      body: JSON.stringify({releases: []}),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 403);

  // 11. ZIP upload/complete is served as a downloadable attachment.
  const zipKey = 'uploads/package/test-game-release.zip';
  res = await handleRequest(
    makeRequest('/api/studio/upload/start', 'POST', {
      body: JSON.stringify({key: zipKey, name: 'test-game-release.zip', contentType: 'application/octet-stream'}),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const zipStart = await res.json();
  const zipBytes = new Uint8Array([80, 75, 3, 4, 1, 2, 3, 4]);
  res = await handleRequest(
    makeRequest(
      `/api/studio/upload/part?key=${encodeURIComponent(zipKey)}&uploadId=${zipStart.uploadId}&partNumber=1`,
      'PUT',
      {body: zipBytes, contentType: 'application/octet-stream'},
    ),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const zipPart = await res.json();
  res = await handleRequest(
    makeRequest('/api/studio/upload/complete', 'POST', {
      body: JSON.stringify({key: zipKey, uploadId: zipStart.uploadId, parts: [zipPart]}),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  currentUser = null;
  res = await handleRequest(
    makeRequest('/api/media/uploads/package/test-game-release.zip?download=1&filename=test-game-release.zip'),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.equal(
    res.headers.get('content-disposition'),
    'attachment; filename="test-game-release.zip"',
  );
  assert.deepEqual(Array.from(new Uint8Array(await res.arrayBuffer())), Array.from(zipBytes));

  // 12. Deleting a release leaves other releases intact. A ZIP still used by
  // another release is kept until the last release using it is deleted.
  const linkedRelease = {
    ...publishedRelease,
    id: 'rel-zip',
    downloadUrl: `/api/media/${zipKey}`,
    storageKey: zipKey,
  };
  const sharedRelease = {
    ...linkedRelease,
    id: 'rel-zip-shared',
  };
  res = await handleRequest(
    makeRequest('/api/studio/releases', 'PUT', {
      body: JSON.stringify({releases: [linkedRelease, sharedRelease]}),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  res = await handleRequest(
    makeRequest('/api/studio/releases/rel-zip?deleteFile=1', 'DELETE'),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const afterFirstDelete = await res.json();
  assert.equal(afterFirstDelete.releases.length, 3);
  assert.equal(afterFirstDelete.fileKeptByReference, true);
  assert.equal(
    afterFirstDelete.releases.some((item: {id: string}) => item.id === 'rel-zip-shared'),
    true,
  );
  assert.equal(bucket.objects.has(zipKey), true);
  res = await handleRequest(makeRequest(`/api/media/${zipKey}`), env, auth);
  assert.equal(res.status, 200);

  res = await handleRequest(
    makeRequest('/api/studio/releases/rel-zip-shared?deleteFile=1', 'DELETE'),
    env,
    auth,
  );
  assert.equal(res.status, 200);
  const afterSecondDelete = await res.json();
  assert.equal(afterSecondDelete.releases.length, 2);
  assert.equal(afterSecondDelete.fileDeleted, true);
  assert.equal(bucket.objects.has(zipKey), false);
  res = await handleRequest(makeRequest(`/api/media/${zipKey}`), env, auth);
  assert.equal(res.status, 404);

  // 13. Without auth config, owner routes and the public catalog both work.
  res = await handleRequest(makeRequest('/api/studio/data'), env, null);
  assert.equal(res.status, 200);
  res = await handleRequest(makeRequest('/api/catalog'), env, null);
  assert.equal(res.status, 200);

  // 14. Game ZIPs upload to GitHub Releases and delete with their release.
  res = await handleRequest(makeRequest('/api/studio/github/status'), env, auth);
  assert.equal(res.status, 200);
  data = await res.json();
  assert.equal(data.configured, false);
  assert.match(data.error, /GITHUB_TOKEN/);

  const stageZip = async (key: string, name: string, bytes: Uint8Array) => {
    const startRes = await handleRequest(
      makeRequest('/api/studio/upload/start', 'POST', {
        body: JSON.stringify({key, name, contentType: 'application/zip'}),
      }),
      env,
      auth,
    );
    assert.equal(startRes.status, 200);
    const startData = await startRes.json();
    const partRes = await handleRequest(
      makeRequest(
        `/api/studio/upload/part?key=${encodeURIComponent(key)}&uploadId=${startData.uploadId}&partNumber=1`,
        'PUT',
        {body: bytes, contentType: 'application/octet-stream'},
      ),
      env,
      auth,
    );
    assert.equal(partRes.status, 200);
    const partData = await partRes.json();
    const completeRes = await handleRequest(
      makeRequest('/api/studio/upload/complete', 'POST', {
        body: JSON.stringify({key, uploadId: startData.uploadId, parts: [partData]}),
      }),
      env,
      auth,
    );
    assert.equal(completeRes.status, 200);
  };

  const ghKey = 'uploads/package/github-test.zip';
  const ghBytes = new Uint8Array([80, 75, 3, 4, 9, 8, 7, 6]);
  await stageZip(ghKey, 'github-test.zip', ghBytes);
  res = await handleRequest(
    makeRequest('/api/studio/github/releases', 'POST', {
      body: JSON.stringify({
        key: ghKey,
        fileName: 'github-test.zip',
        title: 'GitHub Test',
        version: '2.0.0',
      }),
    }),
    env,
    auth,
  );
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'GITHUB_NOT_CONFIGURED');
  assert.equal(bucket.objects.has(ghKey), false, 'staged ZIP is removed when GitHub is not configured');

  const githubEnv = {...env, GITHUB_TOKEN: 'test-token', GITHUB_REPO: 'owner/repo'};
  const githubCalls: Array<{
    url: string;
    method: string;
    headers: Headers;
    body?: Uint8Array | null;
  }> = [];
  let githubUploadFails = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;
    const method = init?.method || 'GET';
    const headers = new Headers(init?.headers);
    let body: Uint8Array | null = null;
    if (method !== 'GET' && method !== 'HEAD' && init?.body != null) {
      body = await toBytes(init.body);
    }
    githubCalls.push({url, method, headers, body});
    if (url === 'https://api.github.com/repos/owner/repo/releases' && method === 'POST') {
      return new Response(
        JSON.stringify({
          id: 4242,
          html_url: 'https://github.com/owner/repo/releases/tag/github-test-tag',
          upload_url:
            'https://uploads.github.com/repos/owner/repo/releases/4242/assets{?name,label}',
        }),
        {status: 201, headers: {'content-type': 'application/json'}},
      );
    }
    if (
      url.startsWith('https://uploads.github.com/repos/owner/repo/releases/4242/assets') &&
      method === 'POST'
    ) {
      if (githubUploadFails) {
        return new Response(JSON.stringify({message: 'Validation Failed'}), {
          status: 422,
          headers: {'content-type': 'application/json'},
        });
      }
      return new Response(
        JSON.stringify({
          id: 777,
          name: 'github-test.zip',
          browser_download_url:
            'https://github.com/owner/repo/releases/download/github-test-tag/github-test.zip',
          size: ghBytes.length,
        }),
        {status: 201, headers: {'content-type': 'application/json'}},
      );
    }
    if (
      url.startsWith('https://api.github.com/repos/owner/repo/releases/') &&
      method === 'DELETE'
    ) {
      return new Response(null, {status: 204});
    }
    return new Response(
      JSON.stringify({message: `Unexpected GitHub call ${method} ${url}`}),
      {status: 500, headers: {'content-type': 'application/json'}},
    );
  }) as typeof fetch;

  try {
    await stageZip(ghKey, 'github-test.zip', ghBytes);
    res = await handleRequest(
      makeRequest('/api/studio/github/releases', 'POST', {
        body: JSON.stringify({
          key: ghKey,
          fileName: 'github-test.zip',
          title: 'GitHub Test',
          version: '2.0.0',
          description: 'GitHub-hosted build',
        }),
      }),
      githubEnv,
      auth,
    );
    assert.equal(res.status, 200);
    const ghUpload = await res.json();
    assert.equal(ghUpload.ok, true);
    assert.equal(
      ghUpload.release.downloadUrl,
      'https://github.com/owner/repo/releases/download/github-test-tag/github-test.zip',
    );
    assert.equal(ghUpload.release.githubReleaseId, 4242);
    assert.equal(ghUpload.release.githubAssetId, 777);
    assert.ok(ghUpload.release.githubTag.startsWith('af-github-test-v2.0.0-'));
    assert.equal(
      bucket.objects.has(ghKey),
      false,
      'temporary ZIP is removed after GitHub upload',
    );

    const createCall = githubCalls.find(
      (call) =>
        call.url === 'https://api.github.com/repos/owner/repo/releases' && call.method === 'POST',
    );
    assert.ok(createCall);
    assert.equal(createCall.headers.get('authorization'), 'Bearer test-token');
    const createBody = JSON.parse(
      new TextDecoder().decode(createCall.body as Uint8Array),
    ) as {tag_name: string; name: string; body: string; draft: boolean};
    assert.equal(createBody.tag_name, ghUpload.release.githubTag);
    assert.equal(createBody.name, 'GitHub Test v2.0.0');
    assert.equal(createBody.body, 'GitHub-hosted build');
    assert.equal(createBody.draft, false);

    const assetCall = githubCalls.find((call) =>
      call.url.startsWith('https://uploads.github.com/'),
    );
    assert.ok(assetCall);
    assert.equal(assetCall.headers.get('authorization'), 'Bearer test-token');
    assert.equal(assetCall.headers.get('content-type'), 'application/zip');
    assert.equal(assetCall.headers.get('content-length'), String(ghBytes.length));
    assert.deepEqual(Array.from(assetCall.body as Uint8Array), Array.from(ghBytes));

    const ghRelease = {
      id: 'rel-gh',
      title: 'GitHub Test',
      version: '2.0.0',
      description: 'GitHub-hosted build',
      releaseDate: '2026-12-15',
      fileName: 'github-test.zip',
      sizeBytes: ghBytes.length,
      downloadUrl: ghUpload.release.downloadUrl,
      storageKey: ghUpload.release.storageKey,
      storageProvider: 'github',
      githubReleaseId: ghUpload.release.githubReleaseId,
      githubAssetId: ghUpload.release.githubAssetId,
      githubTag: ghUpload.release.githubTag,
      githubHtmlUrl: ghUpload.release.htmlUrl,
      contentType: 'application/zip',
      status: 'published',
      createdAt: new Date().toISOString(),
      publishedAt: new Date().toISOString(),
    };
    res = await handleRequest(
      makeRequest('/api/studio/releases', 'PUT', {
        body: JSON.stringify({releases: [ghRelease]}),
      }),
      githubEnv,
      auth,
    );
    assert.equal(res.status, 200);
    currentUser = null;
    res = await handleRequest(makeRequest('/api/releases'), githubEnv, auth);
    data = await res.json();
    const publicGh = data.releases.find((item: {id: string}) => item.id === 'rel-gh');
    assert.ok(publicGh);
    assert.equal(publicGh.githubReleaseId, 4242);
    assert.equal(publicGh.githubTag, ghUpload.release.githubTag);

    res = await handleRequest(
      makeRequest('/api/studio/releases/rel-gh?deleteFile=1', 'DELETE'),
      githubEnv,
      auth,
    );
    assert.equal(res.status, 200);
    const ghDeleted = await res.json();
    assert.equal(ghDeleted.fileDeleted, true);
    assert.equal(ghDeleted.fileKeptByReference, false);
    const deleteCall = githubCalls.find(
      (call) =>
        call.method === 'DELETE' &&
        call.url === 'https://api.github.com/repos/owner/repo/releases/4242',
    );
    assert.ok(deleteCall, 'GitHub release is deleted with the release record');

    // A failed asset upload removes both the staged copy and the empty GitHub release.
    await stageZip(ghKey, 'github-test.zip', ghBytes);
    githubUploadFails = true;
    res = await handleRequest(
      makeRequest('/api/studio/github/releases', 'POST', {
        body: JSON.stringify({
          key: ghKey,
          fileName: 'github-test.zip',
          title: 'GitHub Test',
          version: '2.0.1',
        }),
      }),
      githubEnv,
      auth,
    );
    assert.equal(res.status, 502);
    assert.equal((await res.json()).code, 'GITHUB_UPLOAD_FAILED');
    assert.equal(bucket.objects.has(ghKey), false);
    assert.ok(
      githubCalls.filter(
        (call) =>
          call.method === 'DELETE' &&
          call.url === 'https://api.github.com/repos/owner/repo/releases/4242',
      ).length >= 2,
      'failed upload deletes the created GitHub release',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log('PASS  persistent storage worker checks');
}

main().catch((err) => {
  console.error('FAIL', err);
  process.exitCode = 1;
});
