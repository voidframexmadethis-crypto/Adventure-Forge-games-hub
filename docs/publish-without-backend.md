# Persistent storage with no setup

Adventure Forge runs on Freebuff Site hosting. It does not use Google Cloud Run,
Google sign-in, or a separate server. It does not need a Cloudflare account,
an R2 bucket, or API keys.

Uploaded files and game listings are stored in the site's built-in object
storage (binding `FILES`), for both the preview and production environments.
Every visitor reads the public catalog from `/api/catalog` and files from
`/api/media/...`.

## How the owner saves games and releases

1. Open `/#/owner-studio` on the site (for example
   `https://adventure-forge-games-hub-ahbmti.freebuff.site/#/owner-studio`).
2. Enter a name to open Owner Studio on this device. No keys, sign-in, or
   settings are needed.
3. **Persistent storage** connects automatically. Existing local drafts on this
   device upload and their links are rewritten to `/api/media/...`, so old drafts
   become visible to visitors.
4. Use **Upload Game** to select a ZIP from an iPhone or other device. The ZIP
   uploads in 40 MB chunks, shows progress, and saves a draft release.
5. Use the **Releases** tab to publish a release with its title, version,
   description, release date, and ZIP. Published releases appear on the public
   storefront with a download link. Publishing a newer version keeps older
   releases available.

Visitors never sign in. Owner writes are accepted only from the site's own
origin. A save merges with the saved game list, so a save never removes games
saved by another device. Deleting a game removes only that game.

## What is already set up

- Site ID: `8c1f2a4e-5b6d-4c7a-9e8f-1a2b3c4d5e6f` (also in `site.config.json`).
- Preview: `https://adventure-forge-games-hub-ahbmti-preview.freebuff.site`
- Production: `https://adventure-forge-games-hub-ahbmti.freebuff.site`
- Storage: built-in object storage, binding `FILES`, in preview and production.
- Auth: Freebuff auth variables are still present on the site, but Owner
  Studio no longer needs sign-in. Writes are same-origin only.
- Releases data: `releases.json` in the same bucket. Public reads use
  `GET /api/releases`; owner reads and writes use `/api/studio/releases`.

## Limits

- The app has no cap on the number of games, releases, catalog size, uploads,
  or file size.
- Each chunk sent to the Worker can be up to 40 MB. Files upload in as many
  chunks as needed.
- Files go straight to persistent storage and are not copied into browser
  storage, so browser storage quota is not a limit.
- The hosting plan sets the outer limit: the free plan includes 2 GB of object
  storage, 200,000 requests per month, and related read/write limits. No
  provider offers unlimited free storage. See `docs/storage-limits.md` for the
  exact quotas.

## GitHub Releases uploads

Automatic GitHub Releases uploads are not enabled. Uploading a release asset
requires an authenticated GitHub API request. The deployed Worker has no GitHub
credential, and the connected GitHub integration only supports git fetch, pull,
and push. It cannot create releases or upload assets. Owner Studio therefore
keeps the direct upload workflow to the site's built-in storage. No API token
or extra authorization is required for that workflow.

## Backup path

Owner Studio can still export a site update zip with `public/catalog.json` and
`public/uploads/*`. Upload it to `content/site-update.zip` on GitHub, and the
`Publish site content` workflow unpacks it. This does not delete existing
games, storefront data, or uploads.

## Local development

`wrangler.jsonc` binds a local `FILES` bucket and sends `/api/*` and `/auth/*`
to the Worker. Sign in needs the site's Freebuff auth variables; they are
injected on deploy. Without them, public pages and `/api/catalog` still load
and owner writes return `AUTH_NOT_CONFIGURED`.
