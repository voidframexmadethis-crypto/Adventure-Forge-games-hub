# Adventure Forge — Independent Storage Verification

Checked against commit `fe30110` on `main`.

This was an inspection only. No storage code, uploaded file, public catalog, or
release record was changed or deleted while preparing this report.

## What works

- Owner Studio accepts game packages and media files. The upload handlers save
  the file as a Blob in this browser's IndexedDB and create or update the local
  game record. No upload leaves the device at this step.
- Local game and media previews work through in-memory object URLs created from
  IndexedDB blobs.
- **Publish to Store** builds a site update ZIP in the browser. The ZIP contains
  `public/catalog.json`, `public/releases.json`, both Base64 and Base85 copies
  of every locally stored upload, an encoded-file manifest, a studio backup
  JSON, and a README.
- The publish workflow (`content/site-update.zip` →
  `.github/workflows/publish-content.yml` → `scripts/decode-site-update.py`)
  checks both encoded copies, checks the size, writes the decoded files to
  `public/uploads/*`, merges catalog and release JSON with the existing
  repository copies, and commits `public/`.
- The public storefront loads `/catalog.json` and `/releases.json` only. Game
  pages show public releases, and **Download ZIP** links resolve to the static
  upload path (with `?download=1&filename=...`).
- **Verify Live Store** reads the public catalog, releases, and referenced
  uploads. It checks exact file sizes and rejects an HTML fallback before a
  record is marked live in this browser.
- The core storage, publishing, storefront, and download paths do not call
  Firestore or load a hosted storage SDK. The Worker has only two roles: serve
  static assets and the optional explainer API; other `/api/*` requests return
  a JSON 404.

## What is persistent

- **Same browser and origin:** IndexedDB database `adventure-forge-studio`
  version 3 has stores for `games`, `files`, `releases`, and `publication`.
  Local uploads, game records, release records, and publication status survive
  closing and reopening the app in the same browser profile and origin.
- **Public copies:** After the site update workflow commits `public/uploads/*`,
  `public/catalog.json`, and `public/releases.json`, those files are stored in
  the repository and are available to every visitor after the site is built or
  deployed from that repository.
- **Not guaranteed:** Browser storage can be cleared by the user, evicted under
  quota pressure, blocked in private browsing, or lost when the browser profile
  is removed. The app does not request persistent browser storage. A deployment
  or site rebuild does not carry browser-only local drafts or local release
  state to another device.

## What remains local-only

- All Owner Studio drafts and files before **Publish to Store** is completed.
- Local release records and publication status that have not been included in
  an uploaded site update and verified live.
- The local folder/session identity used to open Owner Studio on one device.
- A local backup that exists only inside the downloaded site update ZIP. There
  is no working browser restore screen for that backup.

## What needs fixing

1. **Draft and unreferenced files are still placed in the public update ZIP.**
   `prepareSiteUpdate()` filters draft games out of `catalog.json`, but it
   encodes every file in the local `files` store, not only files referenced by
   public-ready games or releases. The workflow then writes all manifest files
   to `public/uploads/*`. A draft file is not listed in the catalog, but it can
   still be present at a public URL if its name or path is known. The publish
   message also implies drafts are never included. Filter the manifest to
   referenced files, or explicitly exclude draft files and release records,
   before the next public publish.
2. **A published release can be included even when its parent game is a draft.**
   The game filter and release filter are independent. Check the parent game's
   status before including a release in a public update.
3. **Restore and recover are broken in the static setup.** The legacy
   `Verify & Restore Backup` control and its `/api/studio/storage/restore`
   endpoint are hidden in local mode, and the endpoint no longer exists. The
   backup JSON inside the site update ZIP has no browser restore path.
   Add a local restore/import path using IndexedDB, or remove the misleading
   backup claim from the publish documentation.
4. **Dormant legacy API calls remain in the shipped Owner Studio code.**
   Old calls for `/api/studio/storage/migrate`, `/api/studio/storage/backup`,
   `/api/studio/storage/restore`, `/api/studio/webauthn/*`,
   `/api/studio/change-password`, and `/api/studio/purchases*` remain in
   `OwnerStudioPage.tsx`; some are hidden by `localMode`, but the strings are
   in the bundle and would receive a 404 if triggered. `shared/uploadProtocol.ts`
   still exports `/api/studio/files/init` and `/api/studio/files/complete`
   constants that no route serves. Remove or clearly isolate these leftovers.
5. **Publication is not automatic and is not reversible by the app.**
   The browser cannot write to the repository. The site update ZIP must be
   uploaded to `content/site-update.zip`, the workflow must run, and the site
   host must rebuild or deploy from the repository. The workflow commits
   repository files but does not deploy the site. Existing public records and
   files are merged and never deleted; changing a local game to draft or
   deleting a local record does not remove the old public entry or file.
6. **Public downloads are direct static URLs.** Once a release is published,
   anyone with the game page or file path can use its `/uploads/...` link.
   The **My purchase** page also says purchase lookup needs a server and always
   shows an error in static mode. If paid access needs to be enforced, that is
   not implemented by this storage system.
7. **Storage limits need a clear warning.** The app sets no cap, but browser
   quota, ZIP upload size, repository size, and site-host limits still apply.
   With the stated 25 MB web-upload limit, two uncompressed encodings make a
   raw upload roughly 2.58 times its original size (Base64 plus Base85), so
   the practical raw payload is roughly 9–10 MB or less per site update ZIP,
   not 25 MB. There is no unlimited storage guarantee.
8. **Missing public release file is expected but should stay documented.**
   `public/releases.json` does not exist yet, and the storefront handles that
   gracefully. Verify that the first real publish creates it through the
   workflow before relying on download links.

## 1. Complete path trace

### Upload

- Owner Studio entry points are in `src/components/OwnerStudioPage.tsx` and
  `src/components/StudioUploaderView.tsx`.
- Both call `uploadGamePackageDirect()` or `uploadMediaFileDirect()` in
  `src/lib/directUpload.ts`.
- Those functions run `runLocalUpload()`, which calls `saveLocalFile()` in
  `src/lib/localStudioStore.ts`.
- `saveLocalFile()` writes a `LocalFileRecord` with a Blob to the IndexedDB
  `files` store. The path is generated as
  `uploads/package/<timestamp>-<random>-<safe-name>` or
  `uploads/media/<timestamp>-<random>-<safe-name>`.
- For a game package, `saveLocalGamePatch()` updates the `games` store with
  `hasDownloadPackage`, `downloadPackageUrl`, `downloadPackageName`, the
  storage path in `gcsObjectKey`, and package metadata.
- Release creation and editing use `src/lib/releasesStore.ts` and save records
  to the IndexedDB `releases` store. Published local releases also get a
  public release record when the site update is prepared.

### Local display and preview

- `resolveMediaUrl()` maps a stored `uploads/...` path to an object URL created
  from the IndexedDB Blob. `primeLocalMediaUrls()` creates these object URLs on
  load. The Blob exists only in this browser.

### Publish to Store

- `prepareSiteUpdate()` in `src/lib/sitePublisher.ts` reads local games,
  releases, and files from IndexedDB and reads the currently served
  `/catalog.json` and `/releases.json`.
- It keeps non-draft local games, local published releases, and existing public
  records by ID. New IDs are added; matching IDs are replaced by the newer
  local record.
- It makes a synthetic public release for a public-ready game that has a local
  ZIP and no matching release record.
- It writes a stored (uncompressed) ZIP with `createStoredZip()` from
  `src/lib/zipStore.ts`. Every local file is encoded twice, as Base64 and
  Base85, and listed in `encoded-manifest.json`. It also adds
  `adventure-forge-studio-backup.json` and `README-publish.txt`.
- The browser downloads the ZIP as
  `adventure-forge-site-update-YYYY-MM-DD.zip`. The download does not make the
  site live.

### Repository workflow

- `.github/workflows/publish-content.yml` runs when
  `content/site-update.zip` is pushed to the repository.
- It unpacks the ZIP to a temporary directory and runs
  `scripts/decode-site-update.py`.
- `decode_manifest()` validates manifest paths, decodes both encodings, checks
  that Base64 and Base85 bytes are identical, checks the decoded byte size, and
  writes each file to `public/<path>`. It does not delete files that are absent
  from the manifest.
- `merge_public_data()` merges incoming non-draft games into
  `public/catalog.json` and incoming published releases into
  `public/releases.json`, keeping existing entries by ID. It does not delete
  records that are missing from the update.
- The workflow commits changes under `public/` and pushes them. It does not
  build or deploy the site.

### Catalog, release, and download paths

- `src/App.tsx` fetches `/catalog.json` and `/releases.json` with
  `cache: 'no-store'` and builds the storefront from those public files only.
  Browser-local IndexedDB records are not merged into the public storefront.
- `src/components/GameDetailPage.tsx` passes matching releases to
  `src/components/ReleasesList.tsx`.
- `ReleasesList.tsx` uses `releaseDownloadHref()` in
  `src/lib/releasesStore.ts`. For a published `/uploads/...` path, a visitor's
  browser gets the static URL plus `?download=1&filename=...`. In Owner Studio
  on the authoring device, the same helper can resolve to a local `blob:` URL.
- The public file is served from `public/uploads/...` after it is copied into
  `dist/uploads/...` by the build or served directly by the static host.

## 2. Exact storage locations

| Data | Owner Studio local copy | Public copy after publish workflow |
| --- | --- | --- |
| Game ZIP / uploaded media | IndexedDB `adventure-forge-studio`, store `files`, Blob under `uploads/package/...` or `uploads/media/...` | `public/uploads/package/...` or `public/uploads/media/...` |
| Game listing | IndexedDB `games` store (private fields included) | `public/catalog.json` (public fields only, non-draft games) |
| Release record | IndexedDB `releases` store | `public/releases.json` (published releases) |
| Publication / live status | IndexedDB `publication` store | None; stays in the verifying browser |
| Backup of local games/releases | Not stored separately by the UI | `adventure-forge-studio-backup.json` inside the uploaded ZIP |
| Uploaded update archive | Downloaded ZIP on the author's device | `content/site-update.zip` in the repository (not served as a game file) |

The repository currently has an empty catalog:

```json
{"version":1,"generatedAt":"2026-12-15T00:00:00.000Z","games":[]}
```

`public/releases.json` and `public/uploads/` are not present in the current
tree. `.data/` is not present. `content/` contains only `.gitkeep`.

## 3. Persistence after close and reopen

- **Local to one browser profile:** IndexedDB normally survives closing the tab,
  browser restart, and app reinstall under the same origin and profile. Media
  previews are rebuilt from stored Blobs on the next load.
- **Conditions:** the browser can remove IndexedDB data when the user clears
  site data, when storage is under pressure, in private browsing, or when the
  profile is reset. The app does not request persistent storage status, so the
  browser may evict local uploads.
- **Public:** committed files under `public/` are part of git history and are
  durable across local browser resets and deployments that build from the
  repository. A host deploy must actually run for visitors to see them.

## 4. Cross-device and cross-browser access

- **Published games:** Yes, after all three steps: the site update ZIP is
  uploaded to `content/site-update.zip`, the workflow commits the decoded
  files and merged JSON, and the public site is rebuilt or deployed from the
  repository. A visitor on any device or browser can then load the catalog,
  releases, and static download links.
- **Owner Studio local files and drafts:** No. IndexedDB is per device, browser,
  profile, and origin. Another browser does not share local games, files,
  releases, or publication status.
- **Authoring on a second device:** There is no working browser import/restore
  path for the backup JSON today. Public site files are readable, but the
  local authoring store is not copied to it.

## 5. Existing published games and release records

- At `fe30110`, the repository has **no existing published games or public
  release records** to check: `public/catalog.json` has an empty `games` array,
  `public/releases.json` does not exist, and `public/uploads/` does not exist.
  The only commit that touched these paths is the initial static publish commit
  `a7cab82`; no public files were deleted in later history.
- `fe30110` added only `public/notification-sw.js` under `public/`; it did not
  remove or alter catalog, release, or upload data.
- Local IndexedDB data in an owner's browser is not present in the repository
  and was not inspected or modified from this workspace. If that browser has
  local records, they remain local until included in a published update.
- Merge behavior preserves existing public entries and files by ID and never
  deletes public files. This protects existing public data against removal by
  a new update. The cost is that unpublishing or deleting a local item does not
  remove its old public copy.

## 6. Update and deployment preservation

- **Repository level:** Yes. Checkout preserves existing `public/`; the
  workflow writes decoded files, merges JSON, stages all of `public/`, and does
  not delete public files. Existing IDs remain unless the same ID is updated.
  Because `public/` is copied into `dist/` by the build, a later rebuild or
  deploy from the repository keeps the published uploads.
- **Host level:** Not guaranteed by the repository. The workflow has no deploy
  step. If the site host is connected to the repository and rebuilds from it,
  new files deploy. If the host deploys from another directory or requires a
  separate deploy action, the files stay in the repository only until that
  action runs.
- **Browser level:** Deployments do not change IndexedDB. Clearing site data
  or using another browser does not carry local drafts.

## 7. Limits, missing persistence, and broken references

- **No fixed app limit:** There is no cap on the number of games, releases, or
  files in the UI. This is not a statement of unlimited storage. Local storage
  is bounded by browser quota, and public publishing is bounded by ZIP and
  repository/host limits.
- **ZIP overhead:** `createStoredZip()` stores files without compression. Each
  uploaded file is encoded once in Base64 and once in Base85, so raw bytes take
  about 2.58 times their size in the ZIP, plus metadata and backup JSON.
- **Upload limit:** The app text and docs state a 25 MB web-upload limit for
  `content/site-update.zip`. Even if that limit is the only cap, a single raw
  package cannot approach 25 MB inside the ZIP. Plan for roughly 9–10 MB or
  less of raw payload per update, and leave room for the backup and catalog.
- **No automatic publish:** A manual ZIP upload to the repository is required.
  This is the current no-backend design, not an automatic sync.
- **No backup restore UI:** The legacy restore handler posts to a removed
  endpoint and the storage panel is hidden by `localMode`. The backup inside
  the ZIP is not usable by a normal Owner Studio user today.
- **Dormant legacy calls and names:** The built Owner Studio bundle still
  contains old `/api/studio/...` strings and `firestore*` field names used only
  by the hidden legacy storage panel and dormant code. No Firestore SDK is
  imported and no Firestore request is made by the core flow. The legacy
  strings should be removed in a cleanup change.
- **Publish content leak risk:** As noted in "What needs fixing", all local
  files are encoded into the ZIP even when they are drafts or unreferenced.
  The catalog hides draft metadata, but the decoded file can still land under
  `public/uploads/`.
- **No deletion propagation:** Removing a local record or file does not remove
  the old public copy. The workflow only adds or replaces files and records.
- **Purchase lookup:** `src/components/AccessPage.tsx` always shows that
  purchase lookup needs a server in static mode. Published release downloads
  themselves are public static URLs.
- **Missing release file before first publish:** Handled by a catch in
  `fetchPublicReleases()`. It will be created when the first site update with
  releases is processed.

## 8. Firestore dependency check

- `package.json` and `bun.lock` contain no Firestore or hosted-storage package.
- No runtime source imports a Firestore client or admin SDK. The old client
  config and `src/lib/studioCloudSync.ts`, the server storage code, and the old
  upload workflow are removed.
- `src/App.tsx`, `src/lib/localStudioStore.ts`, `src/lib/directUpload.ts`,
  `src/lib/releasesStore.ts`, and `src/lib/sitePublisher.ts` do not reference
  Firestore.
- `public/catalog.json`, `public/releases.json`, and `public/uploads/*` are
  read as static files. The Worker does not provide a Firestore-backed route.
- Residual mentions are dead identifiers in `shared/types.ts` and hidden legacy
  Owner Studio code (`firestoreConfigured`, `firestoreAdminReachable`,
  `firestoreSynced`, and labels in the hidden storage panel). They do not
  implement storage and are not needed by upload, local preview, publish,
  catalog, release, download, or verification.
- `npx tsc --noEmit` passed while checking this tree. `dist/assets` was also
  checked: it contains no Firestore or hosted-storage runtime import, but it
  still includes the dormant legacy API strings and `firestore` field names
  described above.

## Recommended next work (not applied here)

1. Fix `prepareSiteUpdate()` so the published manifest includes only files
   referenced by public catalog entries and published releases. Do not encode
   private draft or unreferenced files.
2. Require a public parent game for any release included in a public update.
3. Add a local IndexedDB restore/import path for the backup JSON, or remove the
   unsupported backup claim from the UI and docs.
4. Remove the dead `/api/studio/*` calls, stale upload-protocol constants, and
   hidden Firestore fields from Owner Studio.
5. Add a clear size estimate and limit warning before generating the update
   ZIP so users know the effective raw payload is below the upload cap.
6. Decide and document whether public release links are meant to be open
   downloads. If not, fix the delivery path without adding an unrequested
   provider.
