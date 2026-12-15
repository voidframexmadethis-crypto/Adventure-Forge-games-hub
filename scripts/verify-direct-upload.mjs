// End-to-end check for the direct-to-cloud game package upload.
// Runs the real server against a local Cloud Storage emulator and drives the same
// resumable PUT protocol that the browser uses.
//
// Run: node scripts/verify-direct-upload.mjs
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const PORT_BASE = 24000 + (process.pid % 500) * 2;
const GCS_PORT = PORT_BASE;
const APP_PORT = PORT_BASE + 1;
const BUCKET = 'adventure-forge-test';
const DATA_DIR = path.join(os.tmpdir(), `af-direct-upload-${Date.now()}`);
const WORK_DIR = path.join(os.tmpdir(), `af-direct-upload-files-${Date.now()}`);
const GCS_BASE = `http://127.0.0.1:${GCS_PORT}`;
const APP_BASE = `http://127.0.0.1:${APP_PORT}`;

const objects = new Map();
const sessions = new Map();
let generationCounter = 1;
let sessionCounter = 0;

// ---------------------------------------------------------------------------
// Minimal Cloud Storage emulator: resumable sessions, metadata, ranged reads,
// rewrite + delete. Enough for the paths the store uses.
// ---------------------------------------------------------------------------
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': String(body.length),
    ...headers,
  });
  res.end(body);
}

function objectResource(name, entry) {
  return {
    kind: 'storage#object',
    id: name,
    name,
    bucket: BUCKET,
    size: String(entry.data.length),
    generation: entry.generation,
    metageneration: '1',
    contentType: entry.contentType,
    crc32c: entry.crc32c,
    md5Hash: entry.md5Hash,
    metadata: entry.metadata,
    updated: entry.updated,
  };
}

function storeObject(name, data, session) {
  const entry = {
    data,
    contentType: session.contentType || 'application/zip',
    metadata: session.metadata || {},
    generation: String(generationCounter++),
    crc32c: 'AAAAAA==',
    md5Hash: crypto.createHash('md5').update(data).digest('base64'),
    updated: new Date().toISOString(),
  };
  objects.set(name, entry);
  return entry;
}

const gcsServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, GCS_BASE);
  const body = await readBody(req);
  const p = url.pathname;

  // Start a resumable session.
  if (req.method === 'POST' && p.startsWith('/upload/storage/v1/b/') && p.endsWith('/o')) {
    let payload = {};
    try {
      payload = JSON.parse(body.toString('utf8') || '{}');
    } catch {
      payload = {};
    }
    const name = payload.name || url.searchParams.get('name');
    if (!name) {
      sendJson(res, 400, {error: {message: 'missing object name'}});
      return;
    }
    const uploadId = `sess-${sessionCounter++}`;
    sessions.set(uploadId, {
      name,
      contentType: payload.contentType,
      metadata: payload.metadata || {},
      received: Buffer.alloc(0),
      total: null,
    });
    res.writeHead(200, {
      Location: `${GCS_BASE}/upload/storage/v1/b/${BUCKET}/o?uploadType=resumable&upload_id=${uploadId}`,
      'x-guploader-uploadid': uploadId,
    });
    res.end();
    return;
  }

  // Cancel a session.
  if (req.method === 'DELETE' && p.startsWith('/upload/storage/v1/b/')) {
    sessions.delete(url.searchParams.get('upload_id'));
    res.writeHead(204);
    res.end();
    return;
  }

  // Upload a chunk to a session.
  if (req.method === 'PUT' && p.startsWith('/upload/storage/v1/b/')) {
    const session = sessions.get(url.searchParams.get('upload_id'));
    if (!session) {
      res.writeHead(404);
      res.end();
      return;
    }
    const range = String(req.headers['content-range'] || '');
    const statusOnly = /^bytes \*\/(\d+)$/.exec(range);
    if (statusOnly) {
      session.total = Number(statusOnly[1]);
      if (session.received.length === session.total) {
        const entry = storeObject(session.name, session.received, session);
        sendJson(res, 200, objectResource(session.name, entry));
        return;
      }
      const headers = {};
      if (session.received.length > 0) {
        headers.Range = `bytes=0-${session.received.length - 1}`;
      }
      res.writeHead(308, headers);
      res.end();
      return;
    }
    const chunk = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
    if (!chunk) {
      sendJson(res, 400, {error: {message: 'missing content-range'}});
      return;
    }
    const start = Number(chunk[1]);
    const end = Number(chunk[2]);
    const total = Number(chunk[3]);
    if (start !== session.received.length) {
      sendJson(res, 400, {error: {message: 'unexpected offset'}});
      return;
    }
    if (body.length !== end - start + 1) {
      sendJson(res, 400, {error: {message: 'content length does not match range'}});
      return;
    }
    session.received = Buffer.concat([session.received, body]);
    session.total = total;
    if (session.received.length < total) {
      res.writeHead(308, {Range: `bytes=0-${session.received.length - 1}`});
      res.end();
      return;
    }
    const entry = storeObject(session.name, session.received, session);
    sendJson(res, 200, objectResource(session.name, entry));
    return;
  }

  // Server-side move.
  const rewrite = /^\/storage\/v1\/b\/[^/]+\/o\/(.+)\/rewriteTo\/b\/[^/]+\/o\/(.+)$/.exec(p);
  if (rewrite && req.method === 'POST') {
    const fromName = decodeURIComponent(rewrite[1]);
    const toName = decodeURIComponent(rewrite[2]);
    const entry = objects.get(fromName);
    if (!entry) {
      sendJson(res, 404, {error: {message: 'not found'}});
      return;
    }
    const copy = {...entry, generation: String(generationCounter++)};
    objects.set(toName, copy);
    sendJson(res, 200, objectResource(toName, copy));
    return;
  }

  // Object metadata, media, delete.
  const objectMatch = /^\/storage\/v1\/b\/[^/]+\/o\/(.+)$/.exec(p);
  if (objectMatch) {
    const name = decodeURIComponent(objectMatch[1]);
    const entry = objects.get(name);
    if (!entry) {
      sendJson(res, 404, {error: {message: 'No such object'}});
      return;
    }
    if (req.method === 'DELETE') {
      objects.delete(name);
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === 'GET' && url.searchParams.get('alt') === 'media') {
      const range = /^bytes=(\d+)-(\d+)$/.exec(String(req.headers.range || ''));
      if (range) {
        const start = Number(range[1]);
        const end = Math.min(Number(range[2]), entry.data.length - 1);
        const slice = entry.data.subarray(start, end + 1);
        res.writeHead(206, {
          'Content-Type': entry.contentType,
          'Content-Length': String(slice.length),
          'Content-Range': `bytes ${start}-${end}/${entry.data.length}`,
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, {
        'Content-Type': entry.contentType,
        'Content-Length': String(entry.data.length),
      });
      res.end(entry.data);
      return;
    }
    sendJson(res, 200, objectResource(name, entry));
    return;
  }

  sendJson(res, 404, {error: {message: `unhandled ${req.method} ${p}`}});
});

// ---------------------------------------------------------------------------
// Helpers for the app and the browser protocol.
// ---------------------------------------------------------------------------
const PNG_ICON = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function buildZip(entries) {
  // Entries are written as text; the icon is written as base64 so Python can keep bytes.
  const target = path.join(WORK_DIR, `pkg-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`);
  const script = `
import base64, json, sys, zipfile
out = sys.argv[1]
entries = json.loads(sys.argv[2])
with zipfile.ZipFile(out, 'w', zipfile.ZIP_STORED) as z:
    for item in entries:
        if item.get('base64'):
            z.writestr(item['name'], base64.b64decode(item['data']))
        else:
            z.writestr(item['name'], item['data'])
`;
  execFileSync('python3', ['-c', script, target, JSON.stringify(entries)]);
  return fs.readFileSync(target);
}

function waitForPort(port, timeoutMs = 60000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = new net.Socket();
      socket.setTimeout(1000);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`port ${port} did not open`));
          return;
        }
        setTimeout(attempt, 250);
      });
      socket.connect(port, '127.0.0.1');
    };
    attempt();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForClose(port, timeoutMs = 15000) {
  const started = Date.now();
  return new Promise((resolve) => {
    const attempt = () => {
      const socket = new net.Socket();
      socket.setTimeout(500);
      socket.once('connect', () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) {
          resolve();
          return;
        }
        setTimeout(attempt, 200);
      });
      socket.once('error', () => {
        socket.destroy();
        resolve();
      });
      socket.connect(port, '127.0.0.1');
    };
    attempt();
  });
}

const childProcesses = [];

function startApp(extraEnv = {}) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(APP_PORT),
      STORE_DATA_DIR: DATA_DIR,
      STUDIO_OWNER_PASSCODE: 'testpass123',
      GCS_BUCKET_NAME: BUCKET,
      GCS_PREFIX: 'adventure-forge',
      STORAGE_EMULATOR_HOST: GCS_BASE,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (chunk) => process.stdout.write(`[app] ${chunk}`));
  child.stderr.on('data', (chunk) => process.stderr.write(`[app] ${chunk}`));
  childProcesses.push(child);
  return child;
}

async function login() {
  const res = await fetch(`${APP_BASE}/api/studio/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({password: 'testpass123'}),
  });
  assert.equal(res.status, 200, `login failed: ${res.status} ${await res.text()}`);
  const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : [])
    .map((value) => value.split(';')[0])
    .join('; ');
  assert.ok(cookie, 'login returned no session cookie');
  return cookie;
}

function putChunk(sessionUrl, buffer, start, end, total) {
  return fetch(sessionUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/zip',
      'Content-Range': `bytes ${start}-${end}/${total}`,
    },
    body: buffer.subarray(start, end + 1),
  });
}

async function initUpload(cookie, payload) {
  const res = await fetch(`${APP_BASE}/api/studio/pwa-upload/init`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', cookie},
    body: JSON.stringify(payload),
  });
  return {status: res.status, body: await res.json()};
}

async function completeUpload(cookie, uploadId) {
  const res = await fetch(`${APP_BASE}/api/studio/pwa-upload/complete`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', cookie},
    body: JSON.stringify({uploadId}),
  });
  return {status: res.status, body: await res.json()};
}

async function uploadWholeFile(cookie, payload, buffer) {
  const init = await initUpload(cookie, payload);
  assert.equal(init.status, 201, `init failed: ${JSON.stringify(init.body)}`);
  const res = await putChunk(init.body.sessionUrl, buffer, 0, buffer.length - 1, buffer.length);
  assert.ok([200, 201].includes(res.status), `storage PUT failed: ${res.status}`);
  return init.body;
}

const results = [];
function pass(name, detail = '') {
  results.push({name, ok: true, detail});
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}
function fail(name, error) {
  results.push({name, ok: false, detail: error});
  console.log(`FAIL  ${name} — ${error}`);
}

async function main() {
  fs.mkdirSync(WORK_DIR, {recursive: true});
  await new Promise((resolve) => gcsServer.listen(GCS_PORT, '127.0.0.1', resolve));

  const app = startApp({STUDIO_MIN_ZIP_BYTES: '64'});
  await waitForPort(APP_PORT);
  const cookie = await login();

  // 1. Full upload with an interrupted transfer that resumes from the last byte.
  {
    const zip = buildZip([
      {name: 'index.html', data: '<html><head><link rel="manifest" href="manifest.json"></head><body>Game</body></html>'},
      {name: 'manifest.json', data: JSON.stringify({name: 'Resume Test Game', description: 'Uploaded directly'})},
      {name: 'icons/icon-192.png', data: PNG_ICON.toString('base64'), base64: true},
      {name: 'js/game.js', data: 'console.log("play");'},
    ]);
    const payload = {
      filename: 'Resume Test Game.zip',
      sizeBytes: zip.length,
      title: 'Resume Test Game',
      publish: true,
    };
    const init = await initUpload(cookie, payload);
    assert.equal(init.status, 201, JSON.stringify(init.body));
    const sessionUrl = init.body.sessionUrl;
    const mid = Math.floor(zip.length / 2);

    const first = await putChunk(sessionUrl, zip, 0, mid - 1, zip.length);
    assert.equal(first.status, 308, `first chunk: ${first.status}`);

    const status = await fetch(sessionUrl, {
      method: 'PUT',
      headers: {'Content-Range': `bytes */${zip.length}`},
    });
    assert.equal(status.status, 308);
    const range = status.headers.get('range');
    assert.match(String(range), /^bytes=0-\d+$/, 'storage did not report the resume offset');
    const offset = Number(/bytes=0-(\d+)/.exec(range)[1]) + 1;
    assert.equal(offset, mid, 'resume offset does not match the uploaded bytes');

    const second = await putChunk(sessionUrl, zip, offset, zip.length - 1, zip.length);
    assert.ok([200, 201].includes(second.status), `second chunk: ${second.status}`);

    const done = await completeUpload(cookie, init.body.uploadId);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    const game = done.body.game;
    assert.equal(game.title, 'Resume Test Game');
    assert.equal(game.status, 'published');
    assert.ok(
      String(game.gcsObjectKey).startsWith('adventure-forge/releases/'),
      `unexpected object key ${game.gcsObjectKey}`,
    );
    assert.ok(objects.has(game.gcsObjectKey), 'release object is missing from the bucket');
    assert.ok(!objects.has(init.body.objectKey), 'incoming object was not moved');
    assert.equal(game.coverImage.startsWith('/uploads/'), true, 'cover image was not extracted');
    assert.ok(done.body.pwaBundle.manifestFound, 'manifest was not detected');
    assert.ok(done.body.upload.crc32c && done.body.upload.md5Hash, 'checksums were not recorded');
    assert.equal(game.packageCrc32c, done.body.upload.crc32c);
    pass('resumable upload with resume from the last accepted byte', `${zip.length} bytes, 2 chunks`);

    const cover = await fetch(`${APP_BASE}${game.coverImage}`);
    const coverBytes = Buffer.from(await cover.arrayBuffer());
    assert.equal(cover.status, 200);
    assert.equal(cover.headers.get('content-type'), 'image/png');
    assert.ok(coverBytes.equals(PNG_ICON), 'served cover is not the icon from the package');
    pass('package icon becomes the game cover art', game.coverImage);

    const repeated = await completeUpload(cookie, init.body.uploadId);
    assert.equal(repeated.status, 200, 'repeat completion should be idempotent');
    assert.equal(repeated.body.game.id, game.id);
    pass('duplicate completion returns the same game');

    const studioGames = await fetch(`${APP_BASE}/api/studio/games`, {headers: {cookie}});
    const studioBody = await studioGames.json();
    assert.ok(
      studioBody.games.some((item) => item.id === game.id),
      'game is missing from Owner Studio',
    );
    pass('game registered in Owner Studio');

    const publicList = await fetch(`${APP_BASE}/api/catalog`);
    const publicBody = await publicList.json();
    assert.ok(
      Array.isArray(publicBody.games) && publicBody.games.some((item) => item.id === game.id),
      'published game is missing from the public catalog',
    );
    pass('published game appears in the public catalog');

    const privateDownload = await fetch(`${APP_BASE}/api/downloads/authorized/not-a-token`);
    assert.equal(privateDownload.status, 403, 'private download accepted an invalid token');
    pass('private download still rejects an invalid token');

    const uploadsZip = await fetch(`${APP_BASE}/uploads/${path.basename(game.gcsObjectKey)}`);
    assert.equal(uploadsZip.status, 403, 'release archive was served from the media route');
    pass('release archive is not served as public media');
  }

  // 2. Not a ZIP.
  {
    const blob = crypto.randomBytes(4096);
    const init = await initUpload(cookie, {
      filename: 'not-a-zip.zip',
      sizeBytes: blob.length,
      title: 'Not A Zip',
    });
    assert.equal(init.status, 201, JSON.stringify(init.body));
    const put = await putChunk(init.body.sessionUrl, blob, 0, blob.length - 1, blob.length);
    assert.ok([200, 201].includes(put.status));
    const done = await completeUpload(cookie, init.body.uploadId);
    assert.equal(done.status, 400, JSON.stringify(done.body));
    assert.match(done.body.error, /ZIP/i);
    assert.ok(!objects.has(init.body.objectKey), 'rejected object was not removed');
    pass('non-ZIP upload is rejected and removed', done.body.error);
  }

  // 3. Path traversal inside the archive.
  {
    const zip = buildZip([
      {name: 'index.html', data: '<html>ok</html>'},
      {name: '../escape.html', data: 'bad'},
    ]);
    const init = await initUpload(cookie, {
      filename: 'traversal.zip',
      sizeBytes: zip.length,
      title: 'Traversal',
    });
    assert.equal(init.status, 201, JSON.stringify(init.body));
    await putChunk(init.body.sessionUrl, zip, 0, zip.length - 1, zip.length);
    const done = await completeUpload(cookie, init.body.uploadId);
    assert.equal(done.status, 400, JSON.stringify(done.body));
    assert.match(done.body.error, /Unsafe path/i);
    assert.ok(!objects.has(init.body.objectKey), 'unsafe archive was not removed');
    pass('archive with path traversal is rejected', done.body.error);
  }

  // 4. Declared size does not match the stored object.
  {
    const zip = buildZip([{name: 'index.html', data: '<html>size</html>'}]);
    const init = await initUpload(cookie, {
      filename: 'size-mismatch.zip',
      sizeBytes: zip.length + 32,
      title: 'Size Mismatch',
    });
    assert.equal(init.status, 201, JSON.stringify(init.body));
    await putChunk(init.body.sessionUrl, zip, 0, zip.length - 1, zip.length);
    const done = await completeUpload(cookie, init.body.uploadId);
    assert.equal(done.status, 409, JSON.stringify(done.body));
    assert.equal(done.body.code, 'UPLOAD_SIZE_MISMATCH');
    pass('size mismatch is rejected', done.body.error);
  }

  // 5. Another studio owner cannot register the object.
  {
    const zip = buildZip([{name: 'index.html', data: '<html>owner</html>'}]);
    const init = await initUpload(cookie, {
      filename: 'owner-check.zip',
      sizeBytes: zip.length,
      title: 'Owner Check',
    });
    assert.equal(init.status, 201, JSON.stringify(init.body));
    await putChunk(init.body.sessionUrl, zip, 0, zip.length - 1, zip.length);
    const stored = objects.get(init.body.objectKey);
    stored.metadata = {...stored.metadata, studioOwner: 'someone-else'};
    const done = await completeUpload(cookie, init.body.uploadId);
    assert.equal(done.status, 403, JSON.stringify(done.body));
    assert.equal(done.body.code, 'UPLOAD_OWNER_MISMATCH');
    pass('object owned by another studio cannot be registered');
  }

  // 6. Size policy and limits.
  {
    const tooSmall = await initUpload(cookie, {
      filename: 'tiny.zip',
      sizeBytes: 10,
      title: 'Tiny',
    });
    assert.equal(tooSmall.status, 400);
    assert.match(tooSmall.body.error, /too small/i);

    const tooBig = await initUpload(cookie, {
      filename: 'huge.zip',
      sizeBytes: 30 * 1024 ** 4,
      title: 'Huge',
    });
    assert.equal(tooBig.status, 413);
    assert.match(tooBig.body.error, /too large/i);

    const badName = await initUpload(cookie, {
      filename: 'game.exe',
      sizeBytes: 4096,
      title: 'Bad Name',
    });
    assert.equal(badName.status, 400);
    pass('size policy and filename checks', 'min, max, extension');
  }

  // 7. Large sizes are accepted by policy (no transfer needed).
  {
    const big = await initUpload(cookie, {
      filename: 'big-game.zip',
      sizeBytes: 20 * 1024 ** 4,
      title: 'Big Game',
    });
    assert.equal(big.status, 201, JSON.stringify(big.body));
    assert.equal(big.body.policy.maxBytes, 25 * 1024 ** 4);
    const stored = objects.get(big.body.objectKey);
    assert.equal(stored, undefined);
    pass('20 TB package is accepted by the upload policy');
  }

  app.kill('SIGTERM');
  await waitForClose(APP_PORT);
  await sleep(300);

  // 8. Default policy: 500 MB minimum, 25 TB maximum.
  {
    const strictApp = startApp({STUDIO_MIN_ZIP_BYTES: ''});
    await waitForPort(APP_PORT);
    const strictCookie = await login();
    const small = await initUpload(strictCookie, {
      filename: 'small.zip',
      sizeBytes: 300 * 1024 * 1024,
      title: 'Small',
    });
    assert.equal(small.status, 400);
    assert.match(small.body.error, /500 MB/);
    const exactMin = await initUpload(strictCookie, {
      filename: 'min.zip',
      sizeBytes: 500 * 1024 * 1024,
      title: 'Minimum',
    });
    assert.equal(exactMin.status, 201, JSON.stringify(exactMin.body));
    assert.equal(exactMin.body.policy.minLabel, '500 MB');
    strictApp.kill('SIGTERM');
    await waitForClose(APP_PORT);
    await sleep(300);
    pass('default policy keeps the 500 MB minimum and 25 TB maximum');
  }

  // 9. No cloud storage: the upload refuses, it does not fall back to local disk.
  {
    const noCloudApp = startApp({GCS_BUCKET_NAME: '', STUDIO_MIN_ZIP_BYTES: '64'});
    await waitForPort(APP_PORT);
    const noCloudCookie = await login();
    const blocked = await initUpload(noCloudCookie, {
      filename: 'game.zip',
      sizeBytes: 4096,
      title: 'No Cloud',
    });
    assert.equal(blocked.status, 503);
    assert.equal(blocked.body.code, 'GCS_UPLOAD_UNAVAILABLE');
    noCloudApp.kill('SIGTERM');
    pass('missing cloud storage returns a clear error, no local fallback');
  }

  const failed = results.filter((item) => !item.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error('TEST RUN FAILED:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const child of childProcesses) {
      if (!child.killed) child.kill('SIGTERM');
    }
    await sleep(400);
    gcsServer.close();
    fs.rmSync(DATA_DIR, {recursive: true, force: true});
    fs.rmSync(WORK_DIR, {recursive: true, force: true});
  });
