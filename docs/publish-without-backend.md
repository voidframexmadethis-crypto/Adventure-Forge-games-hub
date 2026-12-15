# Publish without a backend

Adventure Forge runs as a static site. It does not need Google Cloud Run,
Google sign-in, a server, or a database you operate.

## Upload files in Owner Studio

1. Open `/#/owner-studio`.
2. Enter a name. Owner Studio opens on this device. There is no password and no
   Google sign-in.
3. Use **Game Uploader** or **Manage Listings** to add a game package, cover
   art, screenshots, and trailers.
4. Files stay in this browser (IndexedDB). New listings show on this device
   right away.
5. Press **Download site update (.zip)**.

The zip contains:

- `public/catalog.json` — the public storefront listings.
- `public/uploads/...` — the files you added.
- `adventure-forge-studio-backup.json` — a private copy of the Studio records.
- `README-publish.txt`.

## Make it live

1. Open the repository on GitHub.
2. Go to `content/` and choose **Add file → Upload files**.
3. Upload the zip as `content/site-update.zip`.
4. Commit. The **Publish site content** workflow unpacks `public/catalog.json`
   and `public/uploads/*` and commits them. Cloudflare then serves the new
   static files.

The workflow only adds or replaces the paths in the zip. It does not delete
existing games, storefront data, or uploads.

GitHub's web upload limit is 25 MB per file. For a larger package, use the
external storage link field in Owner Studio, or upload with Git.

## What still works

- The storefront reads `public/catalog.json` and the existing public Firestore
  catalog. Existing games stay visible.
- Customer purchase lookup and Payhip webhooks need a server. They are not
  active in static mode.
- Passkeys and owner passcodes are not used. Owner Studio access is local to
  the browser profile. Keep the device private.

## Cloudflare

`wrangler.jsonc` serves only `./dist`. There is no `BACKEND_ORIGIN`, no API
proxy, and no secret to set.
