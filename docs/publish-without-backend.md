# Persistent storage without Google Cloud

Adventure Forge runs on the existing Cloudflare Worker. It does not use Google
Cloud Run, Google sign-in, or a separate server.

Files and listings are stored in **Cloudflare R2**. The browser uploads files
in chunks through the same Worker. There is no app-level file size or game
count cap. Cloudflare R2 has a free tier, then paid usage with no hard storage
cap.

## One-time Cloudflare setup

1. In the Cloudflare dashboard, open **R2** and create a bucket named
   `adventure-forge-content`.
2. Set a long random Worker secret named `OWNER_UPLOAD_KEY`:

   ```bash
   npx wrangler secret put OWNER_UPLOAD_KEY
   ```

3. Deploy the Worker from this repository:

   ```bash
   npm run build
   npx wrangler deploy
   ```

`wrangler.jsonc` binds the bucket as `FORGE_BUCKET` and sends `/api/*` to the
Worker. Do not put the owner upload key in the repository or in browser code.

## Upload in Owner Studio

1. Open `/#/owner-studio`.
2. Enter a name. Owner Studio opens on this device. There is no Google
   sign-in.
3. In **Persistent storage**, enter the same `OWNER_UPLOAD_KEY` value and press
   **Connect persistent storage**. The key stays in this browser only.
4. On connect, Owner Studio uploads existing local files to R2 and rewrites
   their links. Old local drafts become visible to visitors too.
5. Use **Game Uploader** or **Manage Listings**. Files go to R2 in 40 MB chunks.
6. Save or publish the listing. The public catalog is saved in R2 at the same
   time. A save merges with the remote list, so it never removes games saved by
   another device.

The storefront reads `/api/catalog` from R2, plus the existing public Firestore
catalog. Existing games stay visible.

## Limits

- No app-level limit on the number of games or on file size.
- Cloudflare Workers accept each 40 MB chunk.
- R2 supports objects up to 5 TB. Storage and operations above the free tier
  are billed by Cloudflare.
- GitHub's 25 MB web upload limit does not apply to R2 uploads. The zip export
  and `content/site-update.zip` workflow remain as a backup path.

## Backup path

Owner Studio can still export a site update zip with `public/catalog.json` and
`public/uploads/*`. Upload it to `content/site-update.zip` on GitHub, and the
`Publish site content` workflow unpacks it. This does not delete existing
games, storefront data, or uploads.

## Not active until deployment

The live Worker must be redeployed and the R2 bucket and secret must exist.
Without that access, the site falls back to browser-only storage and shows
**Persistent storage not connected**.
