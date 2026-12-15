// End-to-end check for the universal direct-to-cloud upload.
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
    contentType: session.contentType || 'application/octet-stream',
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
    const uploadBucket = decodeURIComponent(/^\/upload\/storage\/v1\/b\/([^/]+)\/o/.exec(p)?.[1] || '');
    if (uploadBucket !== BUCKET) {
      sendJson(res, 404, {
        error: {code: 404, message: `The specified bucket does not exist: ${uploadBucket}`},
      });
      return;
    }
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
      // Real Cloud Storage takes the type from X-Upload-Content-Type.
      contentType:
        req.headers['x-upload-content-type'] || payload.contentType || 'application/octet-stream',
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

  // Bucket existence probe.
  const bucketMatch = /^\/storage\/v1\/b\/([^/]+)$/.exec(p);
  if (bucketMatch && req.method === 'GET') {
    const bucketName = decodeURIComponent(bucketMatch[1]);
    if (bucketName === BUCKET) {
      sendJson(res, 200, {kind: 'storage#bucket', id: BUCKET, name: BUCKET, location: 'US'});
    } else {
      sendJson(res, 404, {
        error: {code: 404, message: `The specified bucket does not exist: ${bucketName}`},
      });
    }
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
// Test file builders. The PNG, WAV and ZIP files are real files, not headers only.
// ---------------------------------------------------------------------------
function runPython(script, args) {
  return execFileSync('python3', ['-c', script, ...args], {maxBuffer: 64 * 1024 * 1024});
}

const PY_MAKE_PNG = `
import os, random, struct, sys, zlib
out, width, height, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
rng = random.Random(seed)
raw = bytearray()
row_bytes = width * 3
for y in range(height):
    raw.append(0)
    raw.extend(rng.randbytes(row_bytes))
def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
png = b'\\x89PNG\\r\\n\\x1a\\n'
png += chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
png += chunk(b'IDAT', zlib.compress(bytes(raw), 6))
png += chunk(b'IEND', b'')
open(out, 'wb').write(png)
`;

function makePng(width, height, seed) {
  const target = path.join(WORK_DIR, `img-${width}x${height}-${seed}.png`);
  runPython(PY_MAKE_PNG, [target, String(width), String(height), String(seed)]);
  return fs.readFileSync(target);
}

const PY_MAKE_WAV = `
import random, sys, wave
out, seconds, rate, channels, seed = sys.argv[1], float(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
rng = random.Random(seed)
frames = int(seconds * rate)
with wave.open(out, 'wb') as w:
    w.setnchannels(channels)
    w.setsampwidth(2)
    w.setframerate(rate)
    w.writeframes(rng.randbytes(frames * channels * 2))
`;

function makeWav(seconds, rate, channels, seed) {
  const target = path.join(WORK_DIR, `audio-${seed}.wav`);
  runPython(PY_MAKE_WAV, [target, String(seconds), String(rate), String(channels), String(seed)]);
  return fs.readFileSync(target);
}

function makeZip(entries) {
  const target = path.join(WORK_DIR, `pkg-${Date.now()}-${Math.random().toString(16).slice(2)}.zip`);
  const specPath = `${target}.json`;
  fs.writeFileSync(specPath, JSON.stringify(entries));
  const script = `
import base64, json, sys, zipfile
out = sys.argv[1]
entries = json.load(open(sys.argv[2], encoding='utf-8'))
with zipfile.ZipFile(out, 'w', zipfile.ZIP_STORED) as z:
    for item in entries:
        if item.get('base64'):
            z.writestr(item['name'], base64.b64decode(item['data']))
        else:
            z.writestr(item['name'], item['data'])
`;
  execFileSync('python3', ['-c', script, target, specPath], {
    maxBuffer: 64 * 1024 * 1024,
  });
  fs.rmSync(specPath, {force: true});
  return fs.readFileSync(target);
}

const PNG_ICON = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function makeGlb() {
  const json = Buffer.from(
    JSON.stringify({
      asset: {version: '2.0', generator: 'adventure-forge-test'},
      scene: 0,
      scenes: [{nodes: [0]}],
      nodes: [{mesh: 0}],
    }),
    'utf8',
  );
  const padding = (4 - (json.length % 4)) % 4;
  const chunkData = Buffer.concat([json, Buffer.alloc(padding, 0x20)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + chunkData.length, 8);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.writeUInt32LE(chunkData.length, 0);
  chunkHeader.writeUInt32LE(0x4e4f534a, 4); // JSON
  return Buffer.concat([header, chunkHeader, chunkData]);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function putChunk(sessionUrl, buffer, start, end, total, contentType = 'application/octet-stream') {
  return fetch(sessionUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'Content-Range': `bytes ${start}-${end}/${total}`,
    },
    body: buffer.subarray(start, end + 1),
  });
}

async function initUpload(cookie, payload) {
  const res = await fetch(`${APP_BASE}/api/studio/files/init`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', cookie},
    body: JSON.stringify(payload),
  });
  return {status: res.status, body: await res.json()};
}

async function completeUpload(cookie, uploadId) {
  const res = await fetch(`${APP_BASE}/api/studio/files/complete`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', cookie},
    body: JSON.stringify({uploadId}),
  });
  return {status: res.status, body: await res.json()};
}

// Runs init -> PUT -> complete for one file the way the browser does.
async function uploadWholeFile(cookie, payload, buffer) {
  const init = await initUpload(cookie, payload);
  return uploadWithInit(cookie, init, payload, buffer);
}

async function uploadWithInit(cookie, init, payload, buffer) {
  if (init.status !== 201) return {init, complete: null};
  const put = await putChunk(
    init.body.sessionUrl,
    buffer,
    0,
    buffer.length - 1,
    buffer.length,
    init.body.contentType,
  );
  if (![200, 201].includes(put.status)) {
    return {init, complete: {status: put.status, body: await put.text()}};
  }
  const complete = await completeUpload(cookie, init.body.uploadId);
  return {init, complete};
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

  const app = startApp();
  await waitForPort(APP_PORT);
  const cookie = await login();

  // 1. ZIP game package with an interrupted transfer that resumes from the last byte.
  {
    const zip = makeZip([
      {name: 'index.html', data: '<html><head><link rel="manifest" href="manifest.json"></head><body>Game</body></html>'},
      {name: 'manifest.json', data: JSON.stringify({name: 'Resume Test Game', description: 'Uploaded directly'})},
      {name: 'icons/icon-192.png', data: PNG_ICON.toString('base64'), base64: true},
      {name: 'js/game.js', data: 'console.log("play");'},
    ]);
    const init = await initUpload(cookie, {
      filename: 'Resume Test Game.zip',
      sizeBytes: zip.length,
      kind: 'package',
      title: 'Resume Test Game',
      publish: true,
    });
    assert.equal(init.status, 201, JSON.stringify(init.body));
    const sessionUrl = init.body.sessionUrl;
    const mid = Math.floor(zip.length / 2);

    const first = await putChunk(sessionUrl, zip, 0, mid - 1, zip.length, init.body.contentType);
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

    const second = await putChunk(sessionUrl, zip, offset, zip.length - 1, zip.length, init.body.contentType);
    assert.ok([200, 201].includes(second.status), `second chunk: ${second.status}`);

    const done = await completeUpload(cookie, init.body.uploadId);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.equal(done.body.kind, 'package');
    const game = done.body.game;
    assert.equal(game.title, 'Resume Test Game');
    assert.equal(game.status, 'published');
    assert.ok(
      String(game.gcsObjectKey).startsWith('adventure-forge/releases/'),
      `unexpected object key ${game.gcsObjectKey}`,
    );
    assert.ok(objects.has(game.gcsObjectKey), 'release object is missing from the bucket');
    assert.ok(!objects.has(init.body.objectKey), 'incoming object was not moved');
    assert.ok(done.body.pwaBundle.manifestFound, 'manifest was not detected');
    assert.ok(done.body.upload.crc32c && done.body.upload.md5Hash, 'checksums were not recorded');
    assert.equal(game.packageCrc32c, done.body.upload.crc32c);
    pass('ZIP game package with resumable upload', `${zip.length} bytes, 2 chunks`);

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

  // 2. Very small valid image (67 bytes) — no minimum size.
  {
    const png = PNG_ICON;
    const out = await uploadWholeFile(
      cookie,
      {filename: 'tiny-icon.png', sizeBytes: png.length, kind: 'media'},
      png,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    assert.equal(out.complete.body.kind, 'media');
    assert.match(out.complete.body.asset.url, /^\/uploads\/.+\.png$/);
    assert.equal(out.complete.body.asset.sizeBytes, png.length);
    const served = await fetch(`${APP_BASE}${out.complete.body.asset.url}`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(await served.arrayBuffer()).equals(png));
    pass('very small valid PNG is accepted', `${png.length} bytes`);
  }

  // 3. Normal-sized image.
  {
    const png = makePng(256, 256, 7);
    const out = await uploadWholeFile(
      cookie,
      {filename: 'cover.png', sizeBytes: png.length, kind: 'media'},
      png,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    const served = await fetch(`${APP_BASE}${out.complete.body.asset.url}`);
    assert.equal(served.status, 200);
    assert.ok(Buffer.from(await served.arrayBuffer()).equals(png));
    pass('normal-sized PNG is accepted', `${Math.round(png.length / 1024)} KB`);
  }

  // 4. Large image.
  {
    const png = makePng(1024, 1024, 11);
    const out = await uploadWholeFile(
      cookie,
      {filename: 'banner.png', sizeBytes: png.length, kind: 'media'},
      png,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    assert.equal(objects.get(out.complete.body.asset.gcsObjectKey).data.length, png.length);
    pass('large PNG is accepted', `${(png.length / 1024 / 1024).toFixed(2)} MB`);
  }

  // 5. Small audio file.
  {
    const wav = makeWav(0.05, 8000, 1, 3);
    const out = await uploadWholeFile(
      cookie,
      {filename: 'blip.wav', sizeBytes: wav.length, kind: 'media'},
      wav,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    assert.equal(out.complete.body.asset.contentType, 'audio/wav');
    pass('small WAV audio is accepted', `${wav.length} bytes`);
  }

  // 6. Larger audio file.
  {
    const wav = makeWav(4, 44100, 2, 9);
    const out = await uploadWholeFile(
      cookie,
      {filename: 'theme.wav', sizeBytes: wav.length, kind: 'media'},
      wav,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    assert.equal(out.complete.body.asset.sizeBytes, wav.length);
    pass('larger WAV audio is accepted', `${(wav.length / 1024 / 1024).toFixed(2)} MB`);
  }

  // 7. HTML game file as the game package (no ZIP required).
  {
    const html = Buffer.from(
      '<!doctype html><html><head><title>HTML Game</title></head><body><canvas id="game"></canvas><script src="game.js"></script></body></html>',
      'utf8',
    );
    const out = await uploadWholeFile(
      cookie,
      {
        filename: 'index.html',
        sizeBytes: html.length,
        kind: 'package',
        title: 'HTML Game',
        publish: true,
      },
      html,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    assert.equal(out.complete.body.kind, 'package');
    assert.equal(out.complete.body.pwaBundle.entryFile, 'index.html');
    assert.equal(out.complete.body.pwaBundle.fileCount, 1);
    assert.ok(String(out.complete.body.game.gcsObjectKey).startsWith('adventure-forge/releases/'));
    pass('HTML game file is accepted as a game package', `${html.length} bytes`);
  }

  // 8. 3D model (GLB) as a game file.
  {
    const glb = makeGlb();
    const out = await uploadWholeFile(
      cookie,
      {
        filename: 'hero.glb',
        sizeBytes: glb.length,
        kind: 'package',
        title: 'GLB Model Game',
      },
      glb,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    assert.equal(out.complete.body.pwaBundle.fileCount, 1);
    assert.match(out.complete.body.game.downloadFormatLabel, /GLB/);
    pass('GLB 3D model is accepted', `${glb.length} bytes`);
  }

  // 9. Larger game package.
  {
    const zip = makeZip([
      {name: 'index.html', data: '<html><body><script src="bundle.js"></script></body></html>'},
      {name: 'bundle.js', data: 'x'.repeat(2 * 1024 * 1024)},
    ]);
    const out = await uploadWholeFile(
      cookie,
      {
        filename: 'Large Game.zip',
        sizeBytes: zip.length,
        kind: 'package',
        title: 'Large Game',
      },
      zip,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    assert.equal(out.complete.body.pwaBundle.fileCount, 2);
    pass('larger ZIP game package is accepted', `${(zip.length / 1024 / 1024).toFixed(2)} MB`);
  }

  // 10. Size policy: no minimum and no maximum from the application.
  {
    const png = PNG_ICON;
    const tiny = await initUpload(cookie, {
      filename: 'tiny.png',
      sizeBytes: png.length,
      kind: 'media',
    });
    assert.equal(tiny.status, 201, JSON.stringify(tiny.body));

    const huge = await initUpload(cookie, {
      filename: 'big-game.zip',
      sizeBytes: 500 * 1024 ** 3,
      kind: 'package',
      title: 'Huge Game',
    });
    assert.equal(huge.status, 201, JSON.stringify(huge.body));
    pass('no application minimum or maximum file size', '67 B and 500 GB sessions opened');
  }

  // 11. Unsupported and mismatched types are rejected for the right reason.
  {
    const exe = await initUpload(cookie, {
      filename: 'setup.exe',
      sizeBytes: 4096,
      kind: 'package',
    });
    assert.equal(exe.status, 400);
    assert.equal(exe.body.code, 'UNSUPPORTED_FILE_TYPE');

    const htmlAsMedia = await initUpload(cookie, {
      filename: 'page.html',
      sizeBytes: 4096,
      kind: 'media',
    });
    assert.equal(htmlAsMedia.status, 400);
    assert.equal(htmlAsMedia.body.code, 'UNSUPPORTED_MEDIA_TYPE');

    const empty = await initUpload(cookie, {
      filename: 'empty.png',
      sizeBytes: 0,
      kind: 'media',
    });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.code, 'EMPTY_FILE');
    pass('unsupported types, media rules and empty files are rejected clearly');
  }

  // 12. Spoofed file content: a .png that is not a PNG.
  {
    const fake = Buffer.from('this is plain text, not a png image', 'utf8');
    const out = await uploadWholeFile(
      cookie,
      {filename: 'cover.png', sizeBytes: fake.length, kind: 'media'},
      fake,
    );
    assert.equal(out.complete.status, 400, JSON.stringify(out.complete.body));
    assert.equal(out.complete.body.code, 'FILE_CONTENT_REJECTED');
    assert.match(out.complete.body.error, /PNG header/i);
    assert.ok(!objects.has(out.init.body.objectKey), 'rejected object was not removed');
    pass('spoofed image content is rejected by signature', out.complete.body.error);
  }

  // 13. Path traversal inside a ZIP.
  {
    const zip = makeZip([
      {name: 'index.html', data: '<html>ok</html>'},
      {name: '../escape.html', data: 'bad'},
    ]);
    const out = await uploadWholeFile(
      cookie,
      {filename: 'traversal.zip', sizeBytes: zip.length, kind: 'package', title: 'Traversal'},
      zip,
    );
    assert.equal(out.complete.status, 400, JSON.stringify(out.complete.body));
    assert.match(out.complete.body.error, /Unsafe path/i);
    assert.ok(!objects.has(out.init.body.objectKey), 'unsafe archive was not removed');
    pass('archive with path traversal is rejected', out.complete.body.error);
  }

  // 14. Declared size does not match the stored object.
  {
    const zip = makeZip([{name: 'index.html', data: '<html>size</html>'}]);
    const out = await uploadWholeFile(
      cookie,
      {
        filename: 'size-mismatch.zip',
        sizeBytes: zip.length + 32,
        kind: 'package',
        title: 'Size Mismatch',
      },
      zip,
    );
    assert.equal(out.complete.status, 409, JSON.stringify(out.complete.body));
    assert.equal(out.complete.body.code, 'UPLOAD_SIZE_MISMATCH');
    assert.match(out.complete.body.error, /expected/i);
    pass('size mismatch between session and object is rejected');
  }

  // 15. Another studio owner cannot register the object.
  {
    const zip = makeZip([{name: 'index.html', data: '<html>owner</html>'}]);
    const init = await initUpload(cookie, {
      filename: 'owner-check.zip',
      sizeBytes: zip.length,
      kind: 'package',
      title: 'Owner Check',
    });
    assert.equal(init.status, 201, JSON.stringify(init.body));
    await putChunk(init.body.sessionUrl, zip, 0, zip.length - 1, zip.length, init.body.contentType);
    const stored = objects.get(init.body.objectKey);
    stored.metadata = {...stored.metadata, studioOwner: 'someone-else'};
    const done = await completeUpload(cookie, init.body.uploadId);
    assert.equal(done.status, 403, JSON.stringify(done.body));
    assert.equal(done.body.code, 'UPLOAD_OWNER_MISMATCH');
    pass('object owned by another studio cannot be registered');
  }

  // 16. Media is served through the public media route only.
  {
    const html = Buffer.from('<!doctype html><html><body>x</body></html>', 'utf8');
    const out = await uploadWholeFile(
      cookie,
      {filename: 'page.html', sizeBytes: html.length, kind: 'package', title: 'Page Game'},
      html,
    );
    assert.equal(out.complete.status, 201, JSON.stringify(out.complete.body));
    const key = out.complete.body.game.gcsObjectKey;
    const served = await fetch(`${APP_BASE}/uploads/${path.basename(key)}`);
    assert.equal(served.status, 403, 'HTML package was served from the public media route');
    pass('HTML game file stays private, not served as public media');
  }

  // 17. Public health check for the Cloudflare bridge.
  {
    const res = await fetch(`${APP_BASE}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'adventure-forge-games-hub');
    assert.equal(body.storage.provider, 'Google Cloud Storage');
    assert.equal(body.storage.bucketConfigured, true);
    pass('backend health check returns JSON with storage configuration');
  }

  // 18. Storage status reports the real provider, bucket, identity and session readiness.
  {
    const res = await fetch(`${APP_BASE}/api/studio/storage/status`, {headers: {cookie}});
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const status = await res.json();
    assert.equal(status.storageProviderLabel, 'Google Cloud Storage');
    assert.equal(status.gcsBucketName, BUCKET);
    assert.equal(status.gcsReachable, true);
    assert.equal(status.gcsUploadSessionReady, true);
    assert.equal(status.gcsCredentials, 'emulator');
    assert.equal(status.durableReady, false, 'Firestore Admin is not available in this test');
    assert.ok(Array.isArray(status.storageBlockers) && status.storageBlockers.length > 0);
    pass('storage status reports provider, bucket, identity and upload-session readiness');
  }

  app.kill('SIGTERM');
  await waitForClose(APP_PORT);
  await sleep(300);

  // 19. Missing bucket name: clear error, no local fallback.
  {
    const noCloudApp = startApp({GCS_BUCKET_NAME: ''});
    await waitForPort(APP_PORT);
    const noCloudCookie = await login();
    const blocked = await initUpload(noCloudCookie, {
      filename: 'game.png',
      sizeBytes: 67,
      kind: 'media',
    });
    assert.equal(blocked.status, 503);
    assert.equal(blocked.body.code, 'GCS_BUCKET_NOT_CONFIGURED');
    assert.match(blocked.body.error, /GCS_BUCKET_NAME/);
    const statusRes = await fetch(`${APP_BASE}/api/studio/storage/status`, {
      headers: {cookie: noCloudCookie},
    });
    const status = await statusRes.json();
    assert.equal(status.gcsReachable, false);
    assert.equal(status.gcsUploadSessionReady, false);
    assert.equal(status.durableReady, false);
    assert.match(String(status.gcsBlocker), /GCS_BUCKET_NAME/);
    const again = await initUpload(noCloudCookie, {filename: 'setup.exe', sizeBytes: 10, kind: 'package'});
    assert.equal(again.status, 400, 'type check still runs before the storage check');
    noCloudApp.kill('SIGTERM');
    pass('missing GCS_BUCKET_NAME returns GCS_BUCKET_NOT_CONFIGURED, no local fallback');
  }
  await waitForClose(APP_PORT);
  await sleep(300);

  // 20. Bucket that does not exist: the real reason, with the bucket name.
  {
    const wrongApp = startApp({GCS_BUCKET_NAME: 'adventure-forge-missing-bucket'});
    await waitForPort(APP_PORT);
    const wrongCookie = await login();
    const res = await initUpload(wrongCookie, {
      filename: 'game.png',
      sizeBytes: 67,
      kind: 'media',
    });
    assert.equal(res.status, 503, JSON.stringify(res.body));
    assert.equal(res.body.code, 'GCS_BUCKET_NOT_FOUND');
    assert.match(res.body.error, /adventure-forge-missing-bucket/);
    const statusRes = await fetch(`${APP_BASE}/api/studio/storage/status`, {
      headers: {cookie: wrongCookie},
    });
    const status = await statusRes.json();
    assert.equal(status.gcsReachable, false);
    assert.equal(status.gcsUploadSessionReady, false);
    assert.match(String(status.gcsBlocker), /adventure-forge-missing-bucket/);
    wrongApp.kill('SIGTERM');
    pass('missing bucket returns GCS_BUCKET_NOT_FOUND with the bucket name');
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
