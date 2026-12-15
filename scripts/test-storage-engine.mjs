// End-to-end integration test for the first-party Adventure Forge storage server.
// Uses a temporary storage directory under .data/storage-test and never touches
// production game data or the default .data/storage directory.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {execFileSync, spawn} from 'node:child_process';

const ROOT = process.cwd();
const TEST_ROOT = path.join(ROOT, '.data', 'storage-test');
const STORAGE_DIR = path.join(TEST_ROOT, 'storage');
const FIXTURE_DIR = path.join(TEST_ROOT, 'fixtures');
const PORT = 8899;
const BASE = `http://127.0.0.1:${PORT}`;
const LARGE_NAME = 'large-game.zip';
const SMALL_NAME = 'small-game.zip';

function log(message) {
  console.log(`[test-storage] ${message}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const input = fs.createReadStream(filePath);
  for await (const chunk of input) hash.update(chunk);
  return hash.digest('hex');
}

async function api(pathname, init = {}) {
  const headers = {...(init.headers || {})};
  if (init.body && typeof init.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  let response;
  try {
    response = await fetch(`${BASE}${pathname}`, {...init, headers});
  } catch (err) {
    throw new Error(`Request ${init.method || 'GET'} ${pathname} failed: ${err.message}`);
  }
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return {response, body, status: response.status};
}

async function startServer(extraEnv = {}) {
  const child = spawn(process.execPath, ['build/storage-server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      STORAGE_DIR,
      DIST_DIR: path.join(ROOT, 'dist'),
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    output += chunk.toString();
  });
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Storage server exited early with code ${child.exitCode}.\n${output}`);
    }
    try {
      const res = await fetch(`${BASE}/api/storage/health`);
      if (res.ok) {
        return {
          child,
          output: () => output,
          async stop() {
            if (child.exitCode !== null) return;
            await new Promise((resolve) => {
              const timer = setTimeout(() => {
                child.kill('SIGKILL');
                resolve();
              }, 3000);
              child.once('exit', () => {
                clearTimeout(timer);
                resolve();
              });
              child.kill('SIGTERM');
            });
          },
        };
      }
    } catch {
      // Server not ready yet.
    }
    await sleep(100);
  }
  child.kill('SIGKILL');
  throw new Error(`Storage server did not become healthy in time.\n${output}`);
}

function buildFixtures() {
  const script = `
import os, sys, zipfile
root = sys.argv[1]
os.makedirs(root, exist_ok=True)
def make(name, payload_bytes):
    path = os.path.join(root, name)
    with zipfile.ZipFile(path, 'w', compression=zipfile.ZIP_STORED) as archive:
        archive.writestr('game/index.html', '<!doctype html><title>Adventure Forge Test Game</title>')
        block = os.urandom(1024 * 1024)
        with archive.open('game/payload.bin', 'w') as entry:
            remaining = payload_bytes
            while remaining > 0:
                count = min(len(block), remaining)
                entry.write(block[:count])
                remaining -= count
    print(path, os.path.getsize(path))
make('large-game.zip', 36 * 1024 * 1024)
make('small-game.zip', 1024 * 1024)
`;
  execFileSync('python3', ['-c', script, FIXTURE_DIR], {stdio: 'inherit'});
}

async function initUpload(filePath, fileName, kind = 'package') {
  const stat = await fsp.stat(filePath);
  const {status, body} = await api('/api/storage/uploads', {
    method: 'POST',
    body: JSON.stringify({
      fileName,
      sizeBytes: stat.size,
      contentType: 'application/zip',
      kind,
    }),
  });
  assert.equal(status, 201, `create upload returned ${status}: ${JSON.stringify(body)}`);
  assert.ok(body.uploadId);
  assert.ok(body.chunkSizeBytes > 0);
  assert.equal(body.totalParts, Math.ceil(stat.size / body.chunkSizeBytes));
  return body;
}

async function putPartFromFile(session, partNumber, filePath, overrideChecksum = null) {
  const start = partNumber * session.chunkSizeBytes;
  const end = Math.min(session.sizeBytes, start + session.chunkSizeBytes);
  const length = end - start;
  const buffer = Buffer.allocUnsafe(length);
  const handle = await fsp.open(filePath, 'r');
  try {
    await handle.read(buffer, 0, length, start);
  } finally {
    await handle.close();
  }
  const chunkSha = overrideChecksum ?? crypto.createHash('sha256').update(buffer).digest('hex');
  const response = await fetch(`${BASE}/api/storage/uploads/${encodeURIComponent(session.uploadId)}/parts/${partNumber}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(length),
      'X-Chunk-SHA256': chunkSha,
    },
    body: buffer,
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return {status: response.status, body};
}

async function uploadWhole(filePath, fileName) {
  const session = await initUpload(filePath, fileName);
  for (let part = 0; part < session.totalParts; part += 1) {
    const result = await putPartFromFile(session, part, filePath);
    assert.equal(result.status, 200, `part ${part} failed: ${JSON.stringify(result.body)}`);
    assert.equal(result.body.partNumber, part);
  }
  const digest = await sha256File(filePath);
  const completed = await api(`/api/storage/uploads/${encodeURIComponent(session.uploadId)}/complete`, {
    method: 'POST',
    body: JSON.stringify({sha256: digest}),
  });
  return {session, digest, completed};
}

async function countBlobs() {
  let count = 0;
  async function walk(dir) {
    let entries = [];
    try {
      entries = await fsp.readdir(dir, {withFileTypes: true});
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) count += 1;
    }
  }
  await walk(path.join(STORAGE_DIR, 'blobs'));
  return count;
}

async function downloadAndHash(url) {
  const response = await fetch(`${BASE}${url}`);
  assert.equal(response.status, 200, `download ${url} returned ${response.status}`);
  const headers = response.headers;
  assert.equal(headers.get('accept-ranges'), 'bytes');
  const buffer = Buffer.from(await response.arrayBuffer());
  const digest = crypto.createHash('sha256').update(buffer).digest('hex');
  return {response, buffer, digest};
}

async function main() {
  await fsp.rm(TEST_ROOT, {recursive: true, force: true});
  await fsp.mkdir(TEST_ROOT, {recursive: true});
  buildFixtures();
  const largePath = path.join(FIXTURE_DIR, LARGE_NAME);
  const smallPath = path.join(FIXTURE_DIR, SMALL_NAME);
  const largeStat = await fsp.stat(largePath);
  const smallStat = await fsp.stat(smallPath);
  const largeSha = await sha256File(largePath);
  const smallSha = await sha256File(smallPath);
  log(`Large fixture: ${LARGE_NAME} ${largeStat.size} bytes sha256=${largeSha.slice(0, 16)}...`);
  assert.ok(largeStat.size > 25 * 1024 * 1024, 'large fixture must exceed old upload caps');
  let server = null;

  try {
    server = await startServer();
    const health0 = await api('/api/storage/health');
    assert.equal(health0.status, 200);
    assert.equal(health0.body.maxUploadBytes, null);
    assert.equal(health0.body.storageLabel, 'Adventure Forge Storage');
    assert.ok(health0.body.chunkSizeBytes > 0);
    assert.ok(health0.body.disk.totalBytes === null || health0.body.disk.totalBytes > 0);
    log(`Health OK: chunk=${health0.body.chunkSizeBytes}, maxUploadBytes=null, diskFree=${health0.body.disk.freeBytes}`);

    // 1. Large resumable upload, interrupted by a server restart.
    const session = await initUpload(largePath, LARGE_NAME);
    log(`Created upload ${session.uploadId}, ${session.totalParts} parts of ${session.chunkSizeBytes} bytes`);
    for (const part of [0, 1]) {
      const result = await putPartFromFile(session, part, largePath);
      assert.equal(result.status, 200, JSON.stringify(result.body));
    }
    await server.stop();
    server = await startServer();
    const resumed = await api(`/api/storage/uploads/${encodeURIComponent(session.uploadId)}`);
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.uploadedBytes, 2 * session.chunkSizeBytes);
    assert.deepEqual(resumed.body.receivedParts.map((part) => part.partNumber), [0, 1]);
    log('Session survived server restart with 2 received parts.');
    const incomplete = await api(`/api/storage/uploads/${encodeURIComponent(session.uploadId)}/complete`, {
      method: 'POST',
      body: JSON.stringify({sha256: largeSha}),
    });
    assert.equal(incomplete.status, 409);
    assert.equal(incomplete.body.code, 'UPLOAD_INCOMPLETE');
    for (let part = 2; part < session.totalParts; part += 1) {
      const result = await putPartFromFile(session, part, largePath);
      assert.equal(result.status, 200, `resume part ${part} failed: ${JSON.stringify(result.body)}`);
    }
    const completed = await api(`/api/storage/uploads/${encodeURIComponent(session.uploadId)}/complete`, {
      method: 'POST',
      body: JSON.stringify({sha256: largeSha}),
    });
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.equal(completed.body.duplicate, false);
    assert.equal(completed.body.file.sha256, largeSha);
    assert.equal(completed.body.file.sizeBytes, largeStat.size);
    assert.match(completed.body.file.downloadUrl, new RegExp(`/api/storage/files/${largeSha}/`));
    assert.equal(await countBlobs(), 1);
    log('Large 36 MiB upload resumed, verified, and completed without a size ceiling.');

    // 2. Duplicate detection reuses the existing stored blob.
    const duplicateRun = await uploadWhole(largePath, 'large-game-copy.zip');
    assert.equal(duplicateRun.completed.status, 200, JSON.stringify(duplicateRun.completed.body));
    assert.equal(duplicateRun.completed.body.duplicate, true);
    assert.equal(duplicateRun.completed.body.file.sha256, largeSha);
    assert.equal(await countBlobs(), 1);
    const filesAfterDuplicate = await api('/api/storage/files');
    assert.equal(filesAfterDuplicate.body.files.length, 1);
    log('Duplicate upload detected and reused the single stored blob.');

    // 3. Corrupt part and wrong full-file checksum are rejected safely.
    const corrupt = await initUpload(smallPath, 'corrupt-check.zip');
    const badPart = await putPartFromFile(corrupt, 0, smallPath, '0'.repeat(64));
    assert.equal(badPart.status, 400);
    assert.equal(badPart.body.code, 'PART_CHECKSUM_MISMATCH');
    const afterBadPart = await api(`/api/storage/uploads/${encodeURIComponent(corrupt.uploadId)}`);
    assert.equal(afterBadPart.body.uploadedBytes, 0);
    const goodPart = await putPartFromFile(corrupt, 0, smallPath);
    assert.equal(goodPart.status, 200);
    const badComplete = await api(`/api/storage/uploads/${encodeURIComponent(corrupt.uploadId)}/complete`, {
      method: 'POST',
      body: JSON.stringify({sha256: '1'.repeat(64)}),
    });
    assert.equal(badComplete.status, 422);
    assert.equal(badComplete.body.code, 'FILE_CHECKSUM_MISMATCH');
    const goodComplete = await api(`/api/storage/uploads/${encodeURIComponent(corrupt.uploadId)}/complete`, {
      method: 'POST',
      body: JSON.stringify({sha256: smallSha}),
    });
    assert.equal(goodComplete.status, 200, JSON.stringify(goodComplete.body));
    assert.equal(goodComplete.body.file.sha256, smallSha);
    log('Corrupt part and wrong checksum rejected; retry succeeded.');

    // 4. Aborted incomplete upload is removed and never appears in the library.
    const aborted = await initUpload(largePath, 'aborted-upload.zip');
    const abortedPart = await putPartFromFile(aborted, 0, largePath);
    assert.equal(abortedPart.status, 200);
    const abortRes = await api(`/api/storage/uploads/${encodeURIComponent(aborted.uploadId)}`, {method: 'DELETE'});
    assert.equal(abortRes.status, 200);
    const afterAbort = await api(`/api/storage/uploads/${encodeURIComponent(aborted.uploadId)}`);
    assert.equal(afterAbort.status, 404);
    assert.equal(await countBlobs(), 2);
    const healthAfterAbort = await api('/api/storage/health');
    assert.equal(healthAfterAbort.body.pendingUploads, 0);
    log('Aborted incomplete upload removed; stored blobs unchanged.');

    // 5. Persistent game, release, catalog, release feed, and customer download.
    const saveGame = await api('/api/storage/games/game-large', {
      method: 'PUT',
      body: JSON.stringify({
        id: 'game-large',
        title: 'Large Test Adventure',
        tagline: 'Persistent storage test',
        category: 'Adventure Games',
        status: 'published',
        description: 'End-to-end storage test game.',
        versionPlaceholder: '1.0.0',
        releasePlaceholder: '2026-12-15',
        coverImage: '',
        downloadPackageUrl: completed.body.file.downloadUrl,
        externalStoragePath: completed.body.file.downloadUrl,
        downloadPackageName: LARGE_NAME,
        gcsObjectKey: largeSha,
        packageSha256: largeSha,
        hasDownloadPackage: true,
        storageProviderLabel: 'Adventure Forge Storage',
      }),
    });
    assert.equal(saveGame.status, 200, JSON.stringify(saveGame.body));
    assert.equal(saveGame.body.game.id, 'game-large');
    assert.equal(saveGame.body.game.status, 'published');
    const saveRelease = await api('/api/storage/releases/rel-large-1', {
      method: 'PUT',
      body: JSON.stringify({
        id: 'rel-large-1',
        gameId: 'game-large',
        title: 'Large Test Adventure',
        version: '1.0.0',
        description: 'First persistent release.',
        releaseDate: '2026-12-15',
        fileName: LARGE_NAME,
        downloadUrl: completed.body.file.downloadUrl,
        storageKey: largeSha,
        sha256: largeSha,
        status: 'published',
      }),
    });
    assert.equal(saveRelease.status, 200, JSON.stringify(saveRelease.body));
    assert.equal(saveRelease.body.release.sha256, largeSha);
    assert.equal(saveRelease.body.release.sizeBytes, largeStat.size);
    assert.equal(saveRelease.body.release.status, 'published');
    const catalog = await api('/catalog.json');
    assert.equal(catalog.status, 200);
    assert.equal(catalog.response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.ok(catalog.body.games.some((game) => game.id === 'game-large'));
    const publicGame = catalog.body.games.find((game) => game.id === 'game-large');
    assert.equal(publicGame.downloadPackageUrl, undefined);
    assert.equal(publicGame.packageSha256, undefined);
    const releases = await api('/releases.json');
    assert.equal(releases.status, 200);
    const publicRelease = releases.body.releases.find((release) => release.id === 'rel-large-1');
    assert.ok(publicRelease);
    assert.equal(publicRelease.sha256, largeSha);
    assert.equal(publicRelease.downloadUrl, completed.body.file.downloadUrl);
    log('Persistent game, release, catalog, and public release feed saved.');

    const customerHref = `${publicRelease.downloadUrl}?download=1&filename=${encodeURIComponent(publicRelease.fileName)}`;
    const download = await downloadAndHash(customerHref);
    assert.equal(download.digest, largeSha);
    assert.equal(download.buffer.length, largeStat.size);
    assert.equal(download.response.headers.get('x-content-sha256'), largeSha);
    assert.match(download.response.headers.get('content-disposition') || '', /^attachment;/);
    const head = await fetch(`${BASE}${customerHref}`, {method: 'HEAD'});
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(largeStat.size));
    const range = await fetch(`${BASE}${customerHref}`, {
      headers: {Range: 'bytes=100-1123'},
    });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), `bytes 100-1123/${largeStat.size}`);
    assert.equal(range.headers.get('content-length'), '1024');
    const rangeBuffer = Buffer.from(await range.arrayBuffer());
    const fixtureHandle = await fsp.open(largePath, 'r');
    const expectedSlice = Buffer.alloc(1024);
    try {
      await fixtureHandle.read(expectedSlice, 0, 1024, 100);
    } finally {
      await fixtureHandle.close();
    }
    assert.deepEqual(rangeBuffer, expectedSlice);
    const invalidRange = await fetch(`${BASE}${customerHref}`, {
      headers: {Range: `bytes=${largeStat.size + 10}-${largeStat.size + 20}`},
    });
    assert.equal(invalidRange.status, 416);
    log('Customer download hash matches; Range request returns correct 206 bytes.');

    const integrity = await api('/api/storage/integrity');
    assert.equal(integrity.status, 200);
    assert.equal(integrity.body.ok, true, JSON.stringify(integrity.body));
    assert.equal(integrity.body.checkedFiles, 2);
    log('Storage integrity check passed for all stored blobs.');

    // 6. Restart persistence: library, catalog, releases, downloads remain.
    await server.stop();
    server = await startServer();
    const persistedHealth = await api('/api/storage/health');
    assert.equal(persistedHealth.body.filesCount, 2);
    assert.equal(persistedHealth.body.gamesCount, 1);
    assert.equal(persistedHealth.body.releasesCount, 1);
    const persistedCatalog = await api('/catalog.json');
    assert.ok(persistedCatalog.body.games.some((game) => game.id === 'game-large'));
    const persistedReleases = await api('/releases.json');
    assert.ok(persistedReleases.body.releases.some((release) => release.id === 'rel-large-1'));
    const persistedDownload = await downloadAndHash(customerHref);
    assert.equal(persistedDownload.digest, largeSha);
    log('Restart persistence verified: metadata, catalog, releases, and download still work.');

    // 7. New release and game update keep the previous valid file and link.
    const smallUpload = await uploadWhole(smallPath, SMALL_NAME);
    assert.equal(smallUpload.completed.status, 200, JSON.stringify(smallUpload.completed.body));
    assert.equal(smallUpload.completed.body.duplicate, true);
    assert.equal((await countBlobs()), 2);
    const rel2 = await api('/api/storage/releases/rel-small-2', {
      method: 'PUT',
      body: JSON.stringify({
        id: 'rel-small-2',
        gameId: 'game-large',
        title: 'Large Test Adventure',
        version: '1.0.1',
        description: 'Second release update.',
        releaseDate: '2026-12-16',
        fileName: SMALL_NAME,
        downloadUrl: smallUpload.completed.body.file.downloadUrl,
        storageKey: smallSha,
        sha256: smallSha,
        status: 'published',
      }),
    });
    assert.equal(rel2.status, 200, JSON.stringify(rel2.body));
    const updatedGame = await api('/api/storage/games/game-large', {
      method: 'PUT',
      body: JSON.stringify({
        id: 'game-large',
        title: 'Large Test Adventure',
        tagline: 'Updated metadata after second release',
        category: 'Adventure Games',
        status: 'published',
        description: 'Updated description.',
        versionPlaceholder: '1.0.1',
        releasePlaceholder: '2026-12-16',
        downloadPackageUrl: smallUpload.completed.body.file.downloadUrl,
        externalStoragePath: smallUpload.completed.body.file.downloadUrl,
        downloadPackageName: SMALL_NAME,
        gcsObjectKey: smallSha,
        packageSha256: smallSha,
        hasDownloadPackage: true,
        storageProviderLabel: 'Adventure Forge Storage',
      }),
    });
    assert.equal(updatedGame.status, 200);
    const releasesAfterUpdate = await api('/releases.json');
    const ids = releasesAfterUpdate.body.releases.map((release) => release.id).sort();
    assert.deepEqual(ids, ['rel-large-1', 'rel-small-2']);
    const oldStillWorks = await downloadAndHash(customerHref);
    assert.equal(oldStillWorks.digest, largeSha);
    const newRelease = releasesAfterUpdate.body.releases.find((release) => release.id === 'rel-small-2');
    const newDownload = await downloadAndHash(`${newRelease.downloadUrl}?download=1`);
    assert.equal(newDownload.digest, smallSha);
    const catalogAfterUpdate = await api('/catalog.json');
    const updatedPublicGame = catalogAfterUpdate.body.games.find((game) => game.id === 'game-large');
    assert.equal(updatedPublicGame.tagline, 'Updated metadata after second release');
    const integrity2 = await api('/api/storage/integrity');
    assert.equal(integrity2.body.ok, true, JSON.stringify(integrity2.body));
    assert.equal(integrity2.body.checkedFiles, 2);
    const publishCheck = await api('/api/storage/publish', {method: 'POST', body: '{}'});
    assert.equal(publishCheck.status, 200);
    assert.equal(publishCheck.body.ok, true, JSON.stringify(publishCheck.body));
    assert.equal(publishCheck.body.includedGames, 1);
    assert.equal(publishCheck.body.includedReleases, 2);
    log('Game update and second release preserved the previous valid file and link.');

    // 8. Public frontend and notification worker are served by the same server.
    const index = await fetch(`${BASE}/`);
    assert.equal(index.status, 200);
    const indexHtml = await index.text();
    assert.match(indexHtml, /<div id="root">|<div id="root" /);
    const notificationSw = await fetch(`${BASE}/notification-sw.js`);
    assert.equal(notificationSw.status, 200);
    assert.match(notificationSw.headers.get('content-type') || '', /javascript/);
    log('Built public frontend and notification service worker are served with the storage API.');

    // 9. Incomplete and expired sessions are cleaned safely after a TTL.
    await server.stop();
    server = await startServer({STORAGE_UPLOAD_TTL_MS: '200'});
    const expiring = await initUpload(largePath, 'expiring-upload.zip');
    assert.ok(expiring.uploadId);
    await sleep(400);
    const expired = await api(`/api/storage/uploads/${encodeURIComponent(expiring.uploadId)}`);
    assert.equal(expired.status, 404);
    const expiredDir = await fsp.stat(path.join(STORAGE_DIR, 'uploads', expiring.uploadId)).catch(() => null);
    assert.equal(expiredDir, null);
    log('Expired incomplete upload cleaned up; no incomplete data exposed.');

    log('ALL STORAGE ENGINE TESTS PASSED');
  } finally {
    if (server) await server.stop();
    await fsp.rm(TEST_ROOT, {recursive: true, force: true});
  }
}

main().catch((err) => {
  console.error('[test-storage] FAILED:', err);
  process.exitCode = 1;
});
