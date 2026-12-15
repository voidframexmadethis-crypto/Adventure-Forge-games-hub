# Adventure Forge — Pre-Upload Storage Readiness Audit

Checked against commit `0f8c431` on `main`.

Audit date: 2026-12-15.

## Verdict

**NOT READY for real game uploads.**

The current system is a browser-local authoring tool with a manual static-file
publish step. It has no persistent, non-local storage path for an uploaded game
ZIP until the owner manually creates, downloads, uploads, and deploys a site
update ZIP. Large-file transfer, interruption recovery, end-to-end integrity
verification, and self-owned persistent storage are not implemented.

No test game package was uploaded or published during this audit. No storage
code was changed. No public catalog, release, or upload record was deleted.
`public/catalog.json` is still empty, `public/releases.json` does not exist, and
`public/uploads/` does not exist.

`npx tsc --noEmit` and `npm run build:site` passed. Those checks only prove that
the current code builds. They do not prove the upload-to-download pipeline.

## Requirement checklist

| Requirement | Status | Evidence |
| --- | --- | --- |
| Adventure Forge owns and controls its storage implementation | **Fail** | No backend storage exists in the repo. Persistent copies live in the browser and in the connected repository/static host. |
| No external hosting providers or replacement storage providers | **Fail / decision needed** | The only durable public copy is committed in an external Git repository and served by a static host or Worker runtime. No self-hosted storage component exists. |
| No API keys, tokens, subscriptions, accounts, or manual authorization | **Partial** | Upload/storage uses no user key or token. Publishing requires a manual repository upload and host deploy. A separate optional explainer route uses one optional secret and is not part of storage. |
| Actual game ZIPs have persistent, non-local storage | **Fail** | `runLocalUpload()` writes to IndexedDB only. No `/api/studio/files/*` route exists; the Worker returns 404 for unknown API routes. |
| Large files are supported | **Fail** | Publish ZIP must pass through a browser upload limit. Two uncompressed encodings make a raw file about 2.58 times larger. Practical raw game file limit is about 9.68 MiB under a 25 MiB ZIP cap. |
| Reliable transfer | **Fail** | No chunking, resumable upload, retry, or upload session. Progress is synthetic (5%, 92%, 100%). The whole publish ZIP is built in memory. |
| Recovery after interruptions | **Fail** | No resume tokens or partial upload state. A failed local save or publish build must restart. The backup JSON has no working restore UI and contains metadata only, not file bytes. |
| Accurate file verification | **Fail** | Upload returns empty `crc32c` and `md5Hash`. No ZIP integrity or file-signature check runs. No hash is carried in the public manifest. Live verification checks size and content type, not file content. |
| Published games work across devices | **Not verified** | Code supports static public files after workflow commit and deploy. No real end-to-end publish/deploy/download was tested. Local Owner Studio data is single-device only. |
| Updates/deployments do not erase uploaded games | **Partial / not verified** | Workflow merges records and does not delete public files; Vite copies `public/` to `dist/`. No deploy workflow exists, so the real host behavior is not verified. |
| Actual storage capacity, max file size, and limits are known | **Fail** | Browser quota is unknown; no quota check exists. The upload path imposes an effective raw size limit under 10 MiB. The production host and its capacity are not defined in the repo. |
| Publish and download use the same persistent storage | **Partial** | After the workflow commits, publish and download both use `public/uploads/*`. Before that, uploads and publish input use IndexedDB and a client-side ZIP, not that persistent store. |
| No unlimited-capacity claim | **Pass** | No unlimited claim is made. Every known path has a technical or policy limit. |

## Blocker 1 — Uploads are not stored in persistent, non-local storage

This is the primary blocker.

- Owner Studio uploads call `uploadGamePackageDirect()` or
  `uploadMediaFileDirect()` in `src/lib/directUpload.ts`.
- Those call `runLocalUpload()`, which calls `saveLocalFile()` in
  `src/lib/localStudioStore.ts`.
- `saveLocalFile()` writes one Blob to browser IndexedDB database
  `adventure-forge-studio`, store `files`. It creates paths such as
  `uploads/package/<timestamp>-<random>-<name>`.
- Release ZIPs from `StudioReleasesManager.tsx` also use `saveLocalFile()` only.
- No upload request leaves the device. There is no server upload handler.
- `worker/index.ts` serves static assets and one optional explainer route. Any
  other `/api/*` request gets HTTP 404.
- `shared/uploadProtocol.ts` still describes a direct-to-cloud resumable upload
  with `/api/studio/files/init` and `/api/studio/files/complete`, but no route
  serves those paths. The functions in `directUpload.ts` never call them.
- Local IndexedDB data is bound to one browser profile and origin. It can be
  evicted, cleared, blocked in private mode, or lost when the profile is
  removed. The app does not request persistent browser storage and does not
  check quota.

Result: if the browser loses its local data before a manual publish completes,
the uploaded ZIP is gone. This violates the requirement that actual game ZIP
files have persistent storage that is not only browser-local.

## Blocker 2 — Ownership and provider constraints are not met

The current durable path is:

1. Browser IndexedDB.
2. **Publish to Store** downloads a site update ZIP to the owner's computer.
3. The owner manually uploads that file to the connected repository as
   `content/site-update.zip`.
4. A repository workflow runs `scripts/decode-site-update.py`, commits files
   under `public/`, and pushes.
5. The separate site host must rebuild or deploy from the repository.

The repository and static host are external services. No self-hosted storage
service or storage component exists in the repo. If the rules forbid all
external hosting providers, the current persistent layer violates them. If the
existing repository and site host are accepted as Adventure Forge's own
storage, that decision must be written down and the manual steps and provider
limits must still be accepted.

Also:

- The workflow relies on the repository's automatic write permission
  (`contents: write`); no user token is stored in the app.
- The publish step still needs a manual repository file upload and a separate
  deploy action. This is not an automatic upload-to-storage flow.
- The optional explainer route uses `SPLAIN_API_KEY`. It is unrelated to game
  storage, but it conflicts with a strict repo-wide "no API keys" rule.

## Blocker 3 — Large files are not supported by the publish path

### Actual size math

`prepareSiteUpdate()` in `src/lib/sitePublisher.ts`:

- Reads each local file into memory with `blob.arrayBuffer()`.
- Encodes the same bytes in Base64 and Base85 using
  `src/lib/fileEncoding.ts`.
- Adds both encoded copies to the ZIP. `createStoredZip()` in
  `src/lib/zipStore.ts` stores files without compression.
- Base64 adds 4/3 bytes of text per raw byte. Base85 adds 5/4 bytes per raw
  byte. Combined overhead is `4/3 + 5/4 = 2.5833...` times the raw file size,
  plus headers and metadata.

The official repository host documentation states that browser file upload is
limited to **25 MiB per file** and **100 files at once**. The app docs and UI
say 25 MB.

If `content/site-update.zip` is capped at 25 MiB:

- Maximum raw payload in the ZIP is about `25 MiB / 2.5833 = 9.677 MiB`, or
  about `10.15 MB` decimal.
- This assumes one file and negligible metadata. The backup JSON, catalog,
  release records, and ZIP headers take some of that space.
- A larger single game ZIP cannot pass the current publish path even though
  Owner Studio accepts it locally.

Other documented repository limits:

- Git warns above 50 MiB per file and blocks files above 100 MiB per file.
- A push is limited to 2 GB.
- Recommended single object size is 1 MB; enforced maximum is 100 MB.
- Repository guidance is ideally under 1 GB, strongly under 5 GB, with 10 GB
  on-disk recommended maximum.
- Directory width guidance is 3,000 entries per directory.

These larger limits do not help the current browser-upload path. Using a
command-line Git push would also be a manual step and would hit the host's
static-file limit.

### Host static-asset limits

`wrangler.jsonc` configures the Worker static-asset runtime with `dist` as the
asset directory. The runtime's published limits (accessed 2026-12-15) are:

- **25 MiB maximum per individual static file**, on free and paid plans.
- **20,000 files per Worker version** on the free plan; **100,000** on paid.
- **Range requests are not honored**: a request with `Range` returns `200 OK`
  with the full file, without `Content-Range` or `Accept-Ranges`. Interrupted
  downloads cannot resume through this runtime.

The current decoded public file is small if it came through the 25 MiB update
ZIP, so the per-file host limit does not raise the ceiling. File count becomes
a limit because the workflow never deletes old public uploads.

The production host is not proven by the repo: there is no deploy workflow. If
the live site uses a different host, that host's limits are unknown and must be
measured before uploads.

### Memory behavior

`prepareSiteUpdate()` builds every encoded copy and the complete ZIP in memory.
`createStoredZip()` writes all entries into one contiguous `Uint8Array`, then
returns it for a Blob. For a file of size S, the code holds the raw bytes plus
both encoded copies plus the finished ZIP at the same time. This is several
times the raw size and has no streaming or chunking. Large files can crash the
tab before any ZIP is downloaded. No large-file test was run, and no stable
memory limit is established by this code.

### Stale limits file

`shared/uploadLimits.ts` still says there is "no application-level minimum or
maximum file size" and lists limits such as `25 * 1024 ** 4` uncompressed bytes
(25 TiB) and 200,000 ZIP entries. That file was for the removed server
inspector. The current upload and publish code does not enforce those guards.
Its comments about server signature validation are stale and misleading.

## Blocker 4 — Reliability and interruption recovery are not implemented

- Local upload progress is not real transfer progress. `runLocalUpload()`
  emits 5%, then 92%, then 100%. It does not report bytes copied or storage
  quota progress.
- `saveLocalFile()` performs one IndexedDB `put()` transaction. If the tab
  closes or the quota is exceeded, there is no partial file, chunk, resume
  point, retry, or cleanup record.
- Upload errors are reported with messages such as "Check your connection and
  try again" even though the upload is local and may have failed due to quota
  or browser storage restrictions.
- No upload session, chunk table, retry backoff, or resumable-transfer code
  exists in `src/lib/directUpload.ts`, `src/lib/localStudioStore.ts`, or
  `worker/index.ts`.
- Publish generation has no checkpoint. If encoding or ZIP creation fails, the
  whole build must start again.
- The manual upload of `content/site-update.zip` has no app-level progress,
  retry, or resume. A failed browser upload must be restarted manually.
- If the download of the update ZIP is interrupted, the owner must build it
  again. There is no checksum shown for the downloaded ZIP and no verification
  before the repository upload.
- Public downloads use a normal `Download ZIP` link. There is no resumable
  download code and no checksum check on the downloaded file. On the configured
  Worker runtime, Range requests are not supported.

## Blocker 5 — Verification is incomplete

### At upload

- `emptyChecksums()` in `src/lib/directUpload.ts` returns empty `crc32c` and
  `md5Hash` strings.
- `buildPwaBundle()` in `src/lib/localStudioStore.ts` returns fixed metadata:
  `entryFile: file.name`, `manifestFound: false`, `fileCount: 1`, and
  `zipSizeBytes: file.size`. It does not inspect the ZIP central directory or
  verify that the file is a valid ZIP.
- The only local rejection is an empty file (0 bytes). There is no signature
  check, no ZIP entry validation, no CRC check, no SHA-256 hash, and no
  corruption test at upload.
- `StudioReleasesManager.tsx` checks only that the name ends with `.zip` and the
  file is not empty.

### At publish and decode

- `encoded-manifest.json` lists path, size, Base64 path, and Base85 path. It
  does not list a SHA-256 hash of the original file or of the decoded file.
- `scripts/decode-site-update.py` checks that Base64 and Base85 decode to the
  same bytes and that the decoded length matches `sizeBytes`. This catches
  disagreement between the two copies, but both copies come from the same
  in-memory encoding. It does not compare against an independent hash of the
  original upload.
- The workflow's ZIP extraction fails on a corrupt archive, but there is no
  content or malware/signature validation and no package structure check.

### At Verify Live Store

- `checkUploadedFile()` in `src/lib/sitePublisher.ts` checks HTTP status,
  rejects `text/html`, and compares response size to `sizeBytes`.
- When `Content-Length` is present, it trusts that header from a `HEAD`
  response. It does not download and hash the file. A same-size different file
  would pass.
- `verifyPublishedSite()` compares catalog and release metadata fields and
  release `sizeBytes`, but does not verify a file hash or ZIP validity.
- The public catalog, releases, and UI do not expose a checksum for visitors to
  verify a downloaded game ZIP.

Result: size and encoding consistency are checked. Accurate content identity
is not established end to end.

## Blocker 6 — Draft files and draft-parent releases can become public

This is a privacy and correctness issue in the current publish code.

- `prepareSiteUpdate()` filters draft games out of `catalog.json`, but it loops
  over **all** local files from `listLocalFiles()` and encodes every one into
  the ZIP.
- The workflow decodes every file listed in `encoded-manifest.json` to
  `public/uploads/*`.
- A local draft game file or unreferenced media file is not in the catalog or
  release list, but it can still be written to a public static path when any
  other public-ready item makes Publish to Store run. The public URL may be
  guessable from the generated path or from a leaked manifest.
- Published releases are included regardless of their parent game's status.
  A game changed to draft can still have a published release and downloadable
  file in the update.
- The UI text says local drafts stay private, so the behavior does not match
  the user-facing statement.

This must be fixed before any real game upload is published.

## Blocker 7 — The upload path and the public storage path are not one system

- Before publish, game ZIPs live only in IndexedDB. Publishing reads them from
  IndexedDB and puts encoded copies into a locally generated ZIP.
- After the manual repository upload and workflow, decoded files live in
  `public/uploads/*` in the repository and are served by the host.
- The download path uses static `/uploads/...` URLs from `public/` copied into
  `dist/`.

So the publish artifact and download URL refer to the same permanent files
once the workflow runs. However, the upload operation does not write into that
permanent store. There is no single persistent storage system that accepts the
upload and later serves the download. This fails the "same persistent storage
system" requirement at the upload step.

## Blocker 8 — Backup, restore, and cross-device authoring are missing

- `adventure-forge-studio-backup.json` inside the update ZIP contains only
  `version`, `exportedAt`, `games`, and `localReleases`. It does **not** contain
  the uploaded file bytes. It cannot restore lost game ZIPs.
- The legacy restore control is hidden in local mode and calls
  `/api/studio/storage/restore`, which no longer exists.
- There is no working local export/import screen for Owner Studio data.
- A second device cannot open the same Owner Studio library. It can only see
  public catalog and release files that were already published and deployed.
- `localAuth.ts` stores only a local display-name session in `localStorage`
  with a fixed token; it does not provide account recovery or cross-device
  ownership.

## Blocker 9 — Deployment preservation is only partly proven

What the code guarantees:

- `.github/workflows/publish-content.yml` checks out the repo, decodes files,
  merges JSON by ID with existing entries, stages `public`, and commits. It
  does not delete public files.
- `scripts/decode-site-update.py` keeps existing catalog games and releases
  when they are not in the incoming update. Same IDs are overwritten by the
  incoming entry.
- Vite copies `public/` into `dist/`, so a clean build from the repository
  restores public files.

What is not guaranteed or verified:

- No deployment workflow exists in the repo.
- The live host must rebuild from the repository for new `public/uploads/*`
  files to appear for visitors.
- If a deploy process uses a different directory or replaces the site from a
  separate build, preservation is unproven.
- The Worker static-asset runtime limit of 20,000/100,000 files per version
  eventually blocks growth. Old files are never deleted, so capacity is used
  up permanently.
- No deploy or update test was run because that would alter production state.

## Blocker 10 — Capacity and limits are not fully established

### Known and evidenced

- **Browser-local uploads:** no fixed app limit; capacity is the browser's
  IndexedDB quota, which varies by browser, device, and free disk space. Not
  measured and not guaranteed. No quota reservation exists.
- **Publish ZIP:** practical raw game file limit about **9.68 MiB** under the
  25 MiB browser upload cap because of the two uncompressed encodings.
- **Intermediate Git path:** 50 MiB warning, 100 MiB per-file hard block, 2 GB
  push limit, 100 files per browser upload.
- **Repository guidance:** ideally under 1 GB, strongly under 5 GB; 10 GB
  on-disk recommended maximum; directory width 3,000; directory depth 50.
- **Worker static assets:** 25 MiB per file; 20,000 files per version on free
  plan and 100,000 on paid; no Range support.
- **Current repository use:** `git count-objects -vH` reports a 7.84 MiB pack;
  `public/` is about 2.4 MB. `public/uploads/` and `public/releases.json` are
  absent.

### Not established

- The actual production host and plan are not defined in the repo, so its
  storage, file-size, request, and download limits are unknown.
- No actual quota was measured in any target browser.
- No large-file transfer was tested.
- No maximum game count, release count, or total site size has been verified
  against the real host.
- There is no technical evidence for unlimited capacity. The current path has
  a hard practical ceiling well below 10 MiB per raw game ZIP.

## Blocker 11 — Stale and misleading legacy references

These do not create a Firestore dependency, but they must be cleaned before a
readiness sign-off:

- `shared/uploadProtocol.ts` still says uploads go direct to cloud storage and
  defines `/api/studio/files/init`, `/api/studio/files/complete`, upload session
  TTLs, and checksum fields that the Worker does not serve.
- `shared/uploadLimits.ts` still describes server-side ZIP signature checks,
  huge limits, and no maximum file size. None are enforced now.
- `OwnerStudioPage.tsx` still contains hidden legacy calls to
  `/api/studio/storage/migrate`, `/api/studio/storage/backup`,
  `/api/studio/storage/restore`, `/api/studio/webauthn/*`,
  `/api/studio/change-password`, and `/api/studio/purchases*`.
- The built bundle still contains those dead `/api/studio/*` strings and
  `firestore*` field names. No Firestore SDK is imported and the core upload,
  local store, publish, catalog, release, and download paths do not use
  Firestore. The dead identifiers should be removed for clarity.
- UI messages still say "Check your connection" for local IndexedDB failures.

## What was checked

- Read `src/lib/directUpload.ts`, `src/lib/localStudioStore.ts`,
  `src/lib/releasesStore.ts`, `src/lib/fileEncoding.ts`,
  `src/lib/zipStore.ts`, `src/lib/sitePublisher.ts`,
  `src/components/OwnerStudioPage.tsx`,
  `src/components/StudioUploaderView.tsx`,
  `src/components/StudioReleasesManager.tsx`, `src/App.tsx`, `worker/index.ts`,
  `shared/uploadProtocol.ts`, `shared/uploadTypes.ts`,
  `shared/uploadLimits.ts`, `shared/types.ts`.
- Read `scripts/decode-site-update.py` and
  `.github/workflows/publish-content.yml`.
- Checked `public/catalog.json`, absence of `public/releases.json` and
  `public/uploads/`, repository pack size, and packed public file count.
- Ran `npx tsc --noEmit` and `npm run build:site`: both passed.
- Did not upload a test package or site update. Did not run the workflow or
  deploy. Did not inspect or modify any owner browser's IndexedDB data.

## Required before any real game upload is permitted

1. Provide a persistent storage path for actual uploaded game ZIPs that does
   not depend on browser IndexedDB as the first durable copy. This must match
   the ownership and no-provider constraints; that choice is not present in the
   repository today.
2. Remove the manual transfer chain from the critical path, or explicitly
   accept it as a blocker exception. The upload should be written to the same
   persistent storage that serves downloads, with no manual repository file
   upload or separate deploy needed to keep it safe.
3. Replace or redesign the large-file path. Current raw limit is about 9.68 MiB
   because of the 25 MiB ZIP cap and the 2.58x double encoding. Required:
   streaming or chunked transfer, retry, resumable upload, checksum per chunk,
   and a tested large-file limit. Do not introduce another provider.
4. Implement interruption recovery: resumable upload sessions or chunk records,
   retry with backoff, resumable publish transfer, and resumable or verifiable
   downloads. On the Worker runtime, Range requests are unsupported, so that
   runtime cannot meet a resumable-download requirement as configured.
5. Add end-to-end integrity verification: SHA-256 or equivalent hash of the
   original upload, stored in the release record and public catalog/manifest;
   verify it after upload, after decode, after publish, and in the browser
   download. Current checks cover only size and Base64/Base85 agreement.
6. Add real ZIP validation at upload: check ZIP structure, entries, central
   directory, declared sizes, and file signatures. Replace the always-fixed
   `buildPwaBundle()` result and stale limits file.
7. Fix draft leakage: encode and publish only files referenced by public-ready
   games and published releases. Do not include draft-parent releases. Enforce
   this in both the client publisher and the decode workflow.
8. Add a working local backup/restore path and a cross-device authoring
   recovery path. The current backup JSON does not contain file bytes.
9. Define and verify the production host: document its actual capacity,
   maximum file size, file count, request rate, download/range behavior, and
   deployment process. Test update and deployment preservation on a safe
   preview, not on production data.
10. Verify the complete pipeline end to end in a safe non-production test:
    upload a known ZIP, interrupt and resume it, publish it, run the decoder
    and merge, deploy, download from a different browser and device, and match
    the SHA-256 hash. Until that passes, keep real uploads blocked.

## Recommended decision

Do not permit real game uploads yet. The current system does not meet the
persistent non-local storage requirement, ownership requirement, large-file
requirement, resumable transfer requirement, or accurate integrity requirement.
The next step is an architecture decision for Adventure Forge-controlled
persistent storage under the stated no-provider and no-key constraints, not a
catalog or UI change.
