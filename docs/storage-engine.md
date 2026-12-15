# Adventure Forge Storage Engine

Adventure Forge now uses its own first-party storage server for game ZIPs,
media, library records, public catalog data, and customer downloads. The browser
is no longer the permanent storage layer, and GitHub is no longer used to carry
game files into the public store.

## Architecture

The storage server is a Node.js HTTP server built from this repository:

- `server/storageEngine.ts` owns the persistent filesystem library.
- `server/storageServer.ts` exposes the upload/download/library API and serves
  the built `dist/` site, dynamic `/catalog.json`, and dynamic `/releases.json`.
- `shared/sha256.ts` provides incremental browser SHA-256 hashing.
- `src/lib/storageClient.ts` provides resumable multipart uploads with retries,
  real progress reporting, duplicate detection, and integrity checks.
- Owner Studio, the game catalog, release management, the public storefront, and
  customer download links read and write through that same library.

No external storage provider, account, API key, token, or manual authorization is
required.

## Persistent data directory

All state is stored under `STORAGE_DIR` (default: `.data/storage`):

- `blobs/sha256/ab/<sha256>`: immutable, content-addressed stored files.
- `files/<sha256>.json`: permanent file records.
- `games/<id>.json`: persistent Owner Studio game metadata.
- `releases/<id>.json`: persistent release records.
- `uploads/<uploadId>/`: resumable upload sessions and received parts.
- `publications.json`: verified public publication records.

`STORAGE_DIR` must be a directory that survives restarts and deployments (for
example, a persistent volume on the hosting machine). The server never stores
game files or library records in browser storage.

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

Deploy the built storage server (`build/storage-server.mjs`) and the built
frontend (`dist/`) together on a host that provides a persistent disk for
`STORAGE_DIR`. Visit the site through that server so Owner Studio, the storefront,
and customer downloads all use the same library.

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

The repository's static Worker host cannot provide the writable persistent disk
required by this Node.js storage server. Production public storage requires
deploying `build/storage-server.mjs` with a persistent `STORAGE_DIR` behind the
public HTTPS URL. Until that deployment exists, the storage engine is verified
locally, not live on the public site.
