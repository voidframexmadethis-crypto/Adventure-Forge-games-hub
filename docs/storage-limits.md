# Storage and bandwidth limits for Adventure Forge

Checked on 2026-12-15 from the site hosting quota record, the Freebuff docs, and
GitHub's release docs.

## Short answer

Game ZIPs uploaded from Owner Studio are stored as GitHub Release assets. They
do not count toward the Freebuff site's 2 GB object-storage quota. That quota
still covers release records (`releases.json`), the game catalog, images, and
the temporary ZIP copy used during an upload.

## Where game ZIPs live

- Repository: `voidframexmadethis-crypto/Adventure-Forge-games-hub`
  (override with the `GITHUB_REPO` Worker variable in `owner/name` form).
- Server secret: `GITHUB_TOKEN`, a GitHub token with Contents: Read and write.
  Store it as a Worker secret, never in the repository or a public asset.
- GitHub limits: each release asset must be under 2 GiB, and one release can
  hold up to 1,000 assets. GitHub's "About releases" docs state there is no
  total release size limit and no download bandwidth limit. GitHub can change
  these limits.
- The app creates one GitHub Release per uploaded game ZIP. Older releases stay
  online until the owner deletes them in Owner Studio.
- Upload flow: the browser stages the ZIP in 40 MB chunks in the site's
  temporary object storage. The Worker streams the file to GitHub Releases as
  one asset, then deletes the temporary copy. The staging copy needs enough
  free site storage while the upload runs.

## Free hosting plan limits (site storage, metadata, and media)

These limits apply across the account's sites and both environments (preview
included), per the official docs. The live quota record showed 2 GB object
storage; the public limits page listed 1 GB.

| Resource | Limit |
| --- | --- |
| Object storage (release records, catalog, images, temporary ZIP copy) | 2,000,000,000 bytes (2 GB) per live quota record |
| Site requests | 10,000 per day; 100,000 per month (official docs) |
| Storage write/list operations (Class A) | 2,500 per day; 25,000 per month (official docs) |
| Storage read operations (Class B) | 250,000 per month (official docs) |
| CPU time | 500 s per day; 5,000 s per month (official docs) |
| Database storage | 100 MB (official docs; live quota record showed 200 MB; not used by the live catalog) |
| Cache storage | 200 MB (live quota record) |
| Infrequent Access storage | Not allowed on free hosting (Standard storage only) |

## How the limits apply to uploads

- Each saved release writes `releases.json` (one storage write operation).
- A game ZIP upload uses chunked temporary storage in 40 MB parts. Each part is
  one upload request and one storage write operation.
- When the Worker finishes the GitHub Release upload, the temporary ZIP is
  deleted, so the ZIP no longer uses site storage.
- GitHub rejects assets of 2 GiB or more. The app checks this before upload.
- There is no app-level cap on the number of games, releases, or listings.
- Existing ZIPs uploaded before this change remain in site storage until their
  releases are deleted.

## What it would take to go beyond the GitHub limits

GitHub Releases has its own limits (under 2 GiB per asset, 1,000 assets per
release). Going beyond those needs another storage service and account. No
provider offers unlimited free storage.
