# Owner Studio and Publish to Store

Adventure Forge uses its own persistent storage server for Owner Studio uploads,
public catalog data, releases, and customer downloads. Browser IndexedDB is no
longer permanent storage, and game files are no longer published by committing a
site update ZIP to GitHub.

## Running the storage server

```bash
npm run build:site
STORAGE_DIR=/path/to/persistent/storage npm run storage:serve
```

The server listens on `PORT` (default `8787`), serves the built `dist/` site,
and provides the storage API on the same origin. See
[storage-engine.md](storage-engine.md) for all environment variables and API
routes.

## Owner Studio

1. Open the site through the storage server and open `/#/owner-studio`.
2. Upload a game ZIP or artwork. The browser sends the file in resumable parts
   with real progress, automatic retry, duplicate detection, and SHA-256
   verification.
3. Uploaded files and library records stay in `STORAGE_DIR`. Draft games stay
   private.
4. Press **Publish to Store** to check that the persistent library has every
   referenced file. Then press **Verify Live Store** to confirm that the public
   `catalog.json`, `releases.json`, and stored file links are served with valid
   sizes and SHA-256 integrity.

Publication is recorded in the persistent library only after verification
succeeds. Deleting a release removes only its record; stored files stay
available.

## Game drop alerts

Visitors can open **Game Drop Alerts** from the navigation bar, the home banner,
and the **Alerts** tab in the mobile bottom bar. New games, upcoming games, and
published releases appear in the drop list and as an in-store notice.

On phones and computers, visitors can turn on device alerts to show new drops
in the notification box or lock screen. Adventure Forge checks the public
`catalog.json` and `releases.json` when the store opens, when the tab becomes
active, and about once a minute while it stays open. When visitors install the
store as an app on Android or a supported computer browser, the browser can also
run background checks while the app is closed. No account, token, or outside
service is required. The notification service worker is preserved.

## Existing data

Existing static game listings and uploads are preserved. Stored files and
records live in the persistent storage directory; deleting a game or release
does not delete stored blobs. If the storage server is not running, the static
site files remain the fallback.

## Production deployment

The static Worker host cannot provide a writable persistent disk. Production
public storage requires deploying `build/storage-server.mjs` with a persistent
`STORAGE_DIR` behind the public HTTPS URL. Until that deployment exists, the
engine works locally and is not live on the public site.
