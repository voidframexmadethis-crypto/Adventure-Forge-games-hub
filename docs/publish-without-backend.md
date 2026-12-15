# Local Owner Studio and site update ZIP

Adventure Forge runs as a static site. It does not use Google Cloud Run,
Google sign-in, hosted persistent storage, a Cloudflare R2 bucket, or API keys.

Owner Studio saves games, releases, and uploaded files in this browser's
IndexedDB. No file is sent to a hosted storage provider.

## Owner Studio

1. Open `/#/owner-studio`.
2. Enter a name to open Owner Studio on this device.
3. Use **Upload Game** or the **Releases** tab to choose a ZIP or image. It is
   saved in this browser.
4. Use **Download site update (.zip)** in the Local draft and backup section.

Games and releases stay on the device that made them until you publish the
site update ZIP.

## What the site update ZIP contains

- `public/catalog.json`: the public game listings.
- `public/releases.json`: the published releases.
- `encoded/base64/public/uploads/...b64`: each uploaded file encoded in Base64.
- `encoded/base85/public/uploads/...b85`: each uploaded file encoded in Base85.
- `encoded-manifest.json`: the list of encoded files and their sizes.
- `adventure-forge-studio-backup.json`: games and releases backup.

Base82 is not a standard encoding. Base85 is used as the text encoding that
uses a smaller alphabet than Base64. The publish workflow decodes both copies
and checks that they match before writing the files to `public/uploads/*`.

## Publishing a site update

1. Download `adventure-forge-site-update-YYYY-MM-DD.zip` from Owner Studio.
2. Upload it to the repository as `content/site-update.zip`.
3. The `Publish site content` workflow runs `scripts/decode-site-update.py`.
   It checks both encoded copies, writes the decoded files to `public/uploads/*`,
   copies `public/catalog.json` and `public/releases.json`, and commits the
   changes.
4. Existing games, storefront data, and uploads are kept. Nothing is deleted.

GitHub's web upload accepts files up to 25 MB. Files larger than that need
another delivery method, such as the external storage link field in Owner
Studio.

## Existing data

Removing this storage path does not delete stored releases or game files. No
existing release or game file was deleted during this change.
