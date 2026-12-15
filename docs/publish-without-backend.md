# Local Owner Studio and Publish to Store

Adventure Forge runs as a static site. It uses no backend server, hosted
persistent storage, external accounts, or API keys.

Owner Studio saves games, releases, and uploaded files in this browser's
IndexedDB. No file is sent to a hosted storage provider.

## Owner Studio

1. Open `/#/owner-studio`.
2. Enter a name to open Owner Studio on this device.
3. Use **Upload Game** or the **Releases** tab to choose a ZIP or image. It is
   saved in this browser.
4. Games marked **Local draft — not public** stay private in this browser.
5. Press **Publish to Store** in the Publish to Store section to download the
   site update ZIP. This does not make anything live by itself.

## What the Publish to Store ZIP contains

- `public/catalog.json`: public-ready game listings merged with the existing
  public catalog that this browser can read.
- `public/releases.json`: local published releases merged with existing public
  releases.
- `encoded/base64/public/uploads/...b64`: each uploaded file encoded in Base64.
- `encoded/base85/public/uploads/...b85`: each uploaded file encoded in Base85.
- `encoded-manifest.json`: the list of encoded files and their sizes.
- `adventure-forge-studio-backup.json`: games and releases backup.

Base85 is used as the text encoding that uses a smaller alphabet than Base64.
The publish workflow decodes both copies and checks that they match before
writing the files to `public/uploads/*`.

## Publishing a site update

1. Press **Publish to Store** in Owner Studio. It downloads
   `adventure-forge-site-update-YYYY-MM-DD.zip`.
2. Upload it to the repository as `content/site-update.zip` (GitHub → Add file
   → Upload files).
3. The `Publish site content` workflow runs `scripts/decode-site-update.py`.
   It checks both encoded copies, writes the decoded files to `public/uploads/*`,
   and merges the uploaded `public/catalog.json` and `public/releases.json`
   with the existing repository copies.
4. Existing games, older releases, and existing uploads are kept. Nothing is
   deleted.
5. Deploy or rebuild the public site from the repository if the site host does
   not do that automatically.
6. Return to Owner Studio and press **Verify Live Store**. Verification checks
   the public `catalog.json`, `releases.json`, and every referenced uploaded
   file (including exact file size and that an HTML fallback is not returned).
   A game is marked **Live in store** only after verification succeeds.

## Why the repository update is not automatic

The connected workflow can decode, merge, and commit a ZIP after
`content/site-update.zip` exists in the repository. A browser page without a
GitHub token, external storage provider, or another account cannot write files
into the repository. Uploading the ZIP to GitHub is therefore still a manual
step. The workflow also cannot deploy the public website by itself unless the
site host is connected to the repository; use the site host's deploy action if
needed, then run verification.

GitHub's web upload accepts files up to 25 MB. Files larger than that need
another delivery method, such as the external storage link field in Owner
Studio.

## Game drop alerts

Visitors can open **Game Drop Alerts** from the navigation bar, the home banner,
and the **Alerts** tab in the mobile bottom bar. New games, upcoming games, and
published releases appear in the drop list and as an in-store notice.

On phones and computers, visitors can turn on device alerts to show new drops
in the notification box or lock screen. Adventure Forge checks the public
`catalog.json` and `releases.json` when the store opens, when the tab becomes
active, and about once a minute while it stays open.

When visitors install the store as an app on Android or a supported computer
browser, the browser can also run background checks while the app is closed.
The browser decides when those checks run. iPhone Safari tabs and console
browsers cannot run background checks without a push server, so they show drop
alerts while the store is open. Xbox One, Xbox One S, Xbox Series S,
Xbox Series X, Xbox Scorpio, and Wii U browsers show drop alerts inside the store
page. No account, token, or outside service is required.

## Existing data

Removing hosted storage does not delete stored releases or game files. No
existing release or game file was deleted during this change.
