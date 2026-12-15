# Persistent storage and GitHub Releases

Adventure Forge runs the storefront, catalog, and release records on Freebuff
Site hosting. Game ZIPs upload automatically from Owner Studio to GitHub
Releases. It does not use Google Cloud Run, Google sign-in, or a separate
server. It does not need a Cloudflare account or an R2 bucket.

Release records and game listings are stored in the site's built-in object
storage (binding `FILES`). Every visitor reads the public catalog from
`/api/catalog`, releases from `/api/releases`, and images from
`/api/media/...`. Game ZIP downloads go directly to GitHub Releases assets.

## GitHub Releases upload setup

1. Create a fine-grained GitHub token for
   `voidframexmadethis-crypto/Adventure-Forge-games-hub` with
   **Contents: Read and write** permission.
2. Add it as a server secret named `GITHUB_TOKEN` in the site environment.
   Preview and Production keep separate secrets, so add it to each environment
   you use. Never put the token in a file, a public asset, or the repository.
3. Optional: set `GITHUB_REPO` to `owner/repo` to use a different repository.
   The default is `voidframexmadethis-crypto/Adventure-Forge-games-hub`.

Without `GITHUB_TOKEN`, Owner Studio shows an error and does not upload game
ZIPs. Images, release records, and the catalog still use built-in site storage.

## How the owner saves games and releases

1. Open `/#/owner-studio` on the site (for example
   `https://adventure-forge-games-hub-ahbmti.freebuff.site/#/owner-studio`).
2. Enter a name to open Owner Studio on this device. No keys or sign-in are
   needed for Owner Studio.
3. **Persistent storage** connects automatically. Existing local drafts on this
   device upload and their links are rewritten to `/api/media/...`, so old drafts
   become visible to visitors.
4. Use **Upload Game** to select a ZIP from an iPhone or other device. The ZIP
   uploads in 40 MB chunks to temporary site storage, then the Worker sends it
   to GitHub Releases as a release asset and deletes the temporary copy. Owner
   Studio shows progress and errors, and saves a draft release.
5. Use the **Releases** tab to publish a release with its title, version,
   description, release date, and ZIP. On Publish, the ZIP uploads to GitHub
   Releases. Published releases appear on the public storefront with a download
   link. Publishing a newer version keeps older releases available.

Visitors never sign in. Owner writes are accepted only from the site's own
origin. A save merges with the saved game list, so a save never removes games
saved by another device. Deleting a game removes only that game. Deleting a
release removes its release record and its GitHub Release asset when no other
release or game uses that download.

## What is already set up

- Site ID: `8c1f2a4e-5b6d-4c7a-9e8f-1a2b3c4d5e6f` (also in `site.config.json`).
- Preview: `https://adventure-forge-games-hub-ahbmti-preview.freebuff.site`
- Production: `https://adventure-forge-games-hub-ahbmti.freebuff.site`
- Site storage: built-in object storage, binding `FILES`, in preview and
  production (records, catalog, images, temporary ZIP staging).
- GitHub Releases: game ZIPs in the connected repository.
- Auth: Freebuff auth variables are still present on the site, but Owner
  Studio no longer needs sign-in. Writes are same-origin only.
- Releases data: `releases.json` in the site bucket. Public reads use
  `GET /api/releases`; owner reads and writes use `/api/studio/releases`.

## Limits

- The app has no cap on the number of games, releases, catalog size, or uploads.
- GitHub Releases requires each asset to be under 2 GiB. One GitHub release can
  hold up to 1,000 assets; the app creates one release per uploaded ZIP.
- Each chunk sent to the Worker can be up to 40 MB. Files upload in as many
  chunks as needed to temporary site storage.
- The temporary ZIP copy uses site storage only while the upload runs. It is
  deleted after GitHub accepts the asset.
- Release records and media still count toward the site hosting plan. The free
  plan includes 2 GB of object storage, 100,000 requests per month, and related
  read/write limits. No provider offers unlimited free storage. See
  `docs/storage-limits.md` for the exact quotas.

## Backup path

Owner Studio can still export a site update zip with `public/catalog.json` and
`public/uploads/*`. Upload it to `content/site-update.zip` on GitHub, and the
`Publish site content` workflow unpacks it. This does not delete existing
games, storefront data, or uploads.

## Local development

`wrangler.jsonc` binds a local `FILES` bucket and sends `/api/*` and `/auth/*`
to the Worker. Set `GITHUB_TOKEN` in your local `.env` or shell to test ZIP
uploads to GitHub Releases. Without it, public pages and `/api/catalog` still
load, and upload errors say that GitHub is not configured.
