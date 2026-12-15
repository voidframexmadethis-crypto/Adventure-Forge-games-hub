# Storage capacity and limits

Adventure Forge stores game ZIPs, media, and library metadata in persistent
storage owned by Adventure Forge. Browser IndexedDB and GitHub repository
uploads are not used as permanent storage.

## Where data lives

- Stored files are written to the persistent `STORAGE_DIR` directory on the
  storage server (default `.data/storage`) as immutable, content-addressed
  blobs with SHA-256 verification.
- Game records, release records, file records, and publication records are JSON
  files in the same persistent directory.
- Owner Studio uploads directly to the storage server in resumable parts with
  automatic retry, progress, duplicate detection, and integrity checks.
- The public storefront and customer downloads read the same persistent library
  through the storage server.

## Capacity

- The application sets no artificial upload-size ceiling and no game, release,
  or file-count quota. `maxUploadBytes` is `null`.
- Capacity is limited by the actual disk configured for `STORAGE_DIR` and by the
  host's network and compute capacity. The engine does not claim unlimited
  storage.
- The health endpoint reports the real filesystem free and total bytes. Add disk
  capacity on the host as the library grows.
- Each stored file is kept while its file record exists; deleting a release
  record keeps the stored file and its download link data intact.

## Deployment requirement

The static Worker host has no writable persistent disk, so it cannot run this
storage engine. Production use requires deploying `build/storage-server.mjs`
with a persistent `STORAGE_DIR` and the built `dist/` frontend behind the public
HTTPS URL.
