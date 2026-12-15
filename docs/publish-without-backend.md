# Persistent storage with no setup

Adventure Forge runs on Freebuff Site hosting. It does not use Google Cloud Run,
Google sign-in, or a separate server. It does not need a Cloudflare account,
an R2 bucket, or API keys.

Uploaded files and game listings are stored in the site's built-in object
storage (binding `FILES`), for both the preview and production environments.
Every visitor reads the public catalog from `/api/catalog` and files from
`/api/media/...`.

## How the owner saves games

1. Open `/#/owner-studio` on the site (for example
   `https://adventure-forge-games-hub-ahbmti.freebuff.site/#/owner-studio`).
2. Enter a name to open Owner Studio on this device.
3. In **Persistent storage**, press **Sign in with Freebuff**. There are no keys
   or settings to fill in.
4. The first Freebuff account that signs in becomes the storage owner. Later
   saves and uploads from that account go online for all visitors.
5. Existing local drafts on this device upload automatically and their links
   are rewritten to `/api/media/...`, so old drafts become visible to visitors.
6. Use **Game Uploader** or **Manage Listings**. Files go online in 40 MB
   chunks.

Visitors never sign in. Only writing listings or files needs the owner sign-in.
A save merges with the saved game list, so a save never removes games saved by
another device. Deleting a game removes only that game.

## What is already set up

- Site ID: `8c1f2a4e-5b6d-4c7a-9e8f-1a2b3c4d5e6f` (also in `site.config.json`).
- Preview: `https://adventure-forge-games-hub-ahbmti-preview.freebuff.site`
- Production: `https://adventure-forge-games-hub-ahbmti.freebuff.site`
- Storage: built-in object storage, binding `FILES`, in preview and production.
- Auth: Sign in with Freebuff, enabled in preview and production. The hosting
  adds `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER`, and `APP_ORIGIN`.

## Limits

- No app-level limit on the number of games or on file size.
- Each chunk sent to the Worker can be up to 40 MB. Files upload in as many
  chunks as needed.
- Hosting free-plan quotas apply: 2 GB object storage, 200,000 requests per
  month, 20,000 per day, and related read/write limits. Usage beyond the plan
  requires an upgrade; storage itself has no hard object-count cap.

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
