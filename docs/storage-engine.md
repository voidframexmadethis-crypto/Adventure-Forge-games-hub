# Adventure Forge Storage Engine

Adventure Forge now uses its own first-party storage server for game ZIPs,
media, library records, public catalog data, and customer downloads. The browser
is no longer the permanent storage layer, and GitHub is no longer used to carry
game files into the public store.

## Architecture

The repository contains two interchangeable implementations of the same storage
API:

**Cloudflare production deployment (deployed site):**

- `worker/storageDo.ts` implements `StorageDurableObject`, a SQLite-backed
  Cloudflare Durable Object that owns file bytes, upload sessions, game and
  release records, and publication records in its durable object storage.
- `worker/index.ts` routes `/api/storage/*`, `/catalog.json`, and `/releases.json`
  to the Durable Object bound as `STORAGE_LIBRARY` in `wrangler.jsonc`.
- No R2 bucket, external storage provider, extra account, API key, or manual
  authorization is required. Stored files are split into 4 MiB rows inside the
  Durable Object's SQLite database.

**Local/self-hosted mode:**

- `server/storageEngine.ts` owns a persistent filesystem library.
- `server/storageServer.ts` exposes the upload/download/library API and serves
  the built `dist/` site, dynamic `/catalog.json`, and dynamic `/releases.json`.

Shared pieces:

- `shared/sha256.ts` provides incremental browser and server SHA-256 hashing.
- `src/lib/storageClient.ts` provides resumable multipart uploads with retries,
  real progress reporting, duplicate detection, and integrity checks.
- Owner Studio, the game catalog, release management, the public storefront, and
  customer download links read and write through the same storage API.

## Persistent data

Cloudflare production state is stored in the `StorageDurableObject` SQLite
tables `files`, `file_chunks`, `upload_sessions`, `upload_parts`, `games`,
`releases`, and `publications`. The object lives under the existing
`adventure-forge-games-hub` Worker deployment and survives request restarts and
new Worker deployments.

Local Node mode stores the same records under `STORAGE_DIR` (default:
`.data/storage`):

- `blobs/sha256/ab/<sha256>`: immutable, content-addressed stored files.
- `files/<sha256>.json`: permanent file records.
- `games/<id>.json`: persistent Owner Studio game metadata.
- `releases/<id>.json`: persistent release records.
- `uploads/<uploadId>/`: resumable upload sessions and received parts.
- `publications.json`: verified public publication records.

Neither implementation stores game files or library records in browser storage.
The default chunk size is 8 MiB for local Node mode and 4 MiB for the Cloudflare
Durable Object; clients discover the chunk size from the server.

## Upload protocol

1. `POST /api/storage/uploads` starts a session with file name, byte size,
   content type, and kind (`package` or `media`).
2. `PUT /api/storage/uploads/:id/parts/:n` uploads one resumable part as raw
   bytes with an optional `X-Chunk-SHA256` checksum. Each part is written to a
   temporary file, verified, and atomically renamed into place.
3. `GET /api/storage/uploads/:id` reports received parts and uploaded bytes so an
   interrupted transfer can resume after a network failure or server restart.
4. `POST /api/storage/uploads/:id/complete` assembles the parts, verifies the
   full SHA-256, detects duplicates by content hash, and saves the permanent
   file record.
5. `DELETE /api/storage/uploads/:id` aborts an incomplete upload. Expired
   incomplete sessions are cleaned up automatically and are never exposed in the
   catalog, release feed, or file records.

There is no application-level upload size ceiling (`maxUploadBytes` is `null`).
Default part size is 8 MiB and can be changed with
`STORAGE_CHUNK_SIZE_BYTES`. Incomplete sessions expire after 24 hours by default
(`STORAGE_UPLOAD_TTL_MS`).

## Downloads and library API

- `GET /api/storage/files/:sha256/:filename` serves the stored bytes with
  `Accept-Ranges`, `ETag`, `X-Content-SHA256`, and support for Range requests.
  Add `?download=1` for an attachment download link.
- `GET /catalog.json` returns public-ready game listings from persistent records.
- `GET /releases.json` returns published release records from persistent records.
- `GET /api/storage/health` reports stored file counts, library counts, pending
  uploads, chunk size, and actual filesystem free/total capacity.
- `GET /api/storage/integrity` rehashes stored files and verifies that games and
  releases reference existing files.
- `POST /api/storage/publish` checks the publishable library and reports missing
  referenced files.

## Build, run, and test

```bash
npm run build:site      # builds frontend, optional Worker, and storage server
npm run test:storage   # large file, resume, restart, download, and integrity tests
npm run storage:serve  # starts build/storage-server.mjs with STORAGE_DIR
```

Environment variables:

- `PORT` (default `8787`)
- `HOST` (default `0.0.0.0`)
- `STORAGE_DIR` (default `.data/storage`)
- `DIST_DIR` (default `dist`)
- `STORAGE_CHUNK_SIZE_BYTES` (default `8388608`)
- `STORAGE_UPLOAD_TTL_MS` (default `86400000`)

On Cloudflare, push to `main`; Cloudflare Workers Builds deploys `worker/index.ts`
with the SQLite Durable Object binding from `wrangler.jsonc`, and the existing
Adventure Forge domain serves both the site and storage API. For local Node mode,
run `build/storage-server.mjs` with a persistent `STORAGE_DIR` and `dist/`.

## Capacity

The engine has no artificial application-level file or library quotas and grows
until the underlying disk is full. It does not claim unlimited capacity: actual
free/total disk space is reported by `/api/storage/health` and grows with the
storage configured on the host. Back up the persistent `STORAGE_DIR` to protect
stored files and metadata.

## Existing listings and notifications

Existing static site data and the drop-alert notification service worker are
kept. When the storage server runs, its dynamic `catalog.json` and
`releases.json` come from persistent library records; if no server is present,
the static site files remain the fallback. Deleting a release removes only its
release record and keeps stored files; deleting a game keeps its stored files
and releases.

## Deployment note

The Cloudflare Worker cannot run the Node.js filesystem server, so production
uses the equivalent `StorageDurableObject` backend in `worker/storageDo.ts`.
Both backends preserve the same HTTP API, upload protocol, records, catalog
views, integrity checks, and Range downloads.
