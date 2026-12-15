# Direct cloud upload for Owner Studio files

Owner Studio uploads game files and storefront media straight from the browser into the
Google Cloud Storage bucket that the store already uses. The app server creates the upload
session, then checks the finished object and registers it.

There is no application minimum or maximum file size. A valid small image, audio clip,
HTML file and a large game package are all accepted. File size limits come from the storage
provider and the configured infrastructure.

## Supported file types

| Group | Extensions |
| --- | --- |
| Game package | ZIP, HTML, HTM, JS, MJS, CSS, JSON, TXT, MD, XML, CSV, GLB, GLTF, OBJ, STL, FBX |
| Images (storefront media) | PNG, JPG, JPEG, WEBP, GIF, AVIF |
| Audio (storefront media) | MP3, WAV, OGG, OGA, OPUS, M4A, AAC, FLAC |
| Video (storefront media) | MP4, M4V, WEBM, MOV, OGV |

A ZIP is inspected as an archive: unsafe paths, encrypted entries, unsupported compression
methods, the entry limit and decompression-bomb ratios are rejected. Every other type is
checked by its real content signature (for example `89 50 4E 47` for PNG and `glTF` for GLB).
A file that does not match its extension is rejected for that reason, not for its size.

Only images, audio and video can be published through the public `/uploads/` route.
HTML, JavaScript and other active content stay private because they would run on the
storefront origin.

## How the upload runs

1. `POST /api/studio/files/init` (Owner Studio session required) checks the file type and
   creates a Cloud Storage resumable session. The request has a `kind` field:
   - `package` — a game file or game ZIP package. Completion registers or updates the game.
   - `media` — public storefront media for cover art, banners, screenshots and trailers.
2. The browser sends the file to the session URL with `PUT` and shows real progress.
   If the connection drops, the browser asks Cloud Storage for the last accepted byte and
   continues from there.
3. `POST /api/studio/files/complete` verifies the object (size, generation, CRC32C, MD5,
   owner marker), checks the real file format, moves it to the `releases/` or `media/` prefix
   and registers the game or publishes the media file.

The file never passes through the app server, so its size does not depend on server memory
or on the request body limit of the host. The app server only parses small JSON bodies.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `GCS_BUCKET_NAME` | Existing bucket used for releases, media and backups. Required for direct upload. |
| `GCS_PREFIX` | Key prefix inside the bucket. Default `adventure-forge`. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Service-account key file for a host outside Google Cloud. On Cloud Run the runtime service account is used. |
| `STUDIO_OWNER_PASSCODE` | Owner passcode. The upload owner marker is derived from it. |
| `STUDIO_MAX_UNCOMPRESSED_BYTES` | Optional ZIP inspection guard for how far an archive may expand. Default `27487790694400` (25 TB). This is a decompression-safety limit, not a file size limit. |

If the storage setup is wrong, `/api/studio/files/init` answers `503` with a specific code
and a hint that names the fix. It never falls back to local disk:

| Code | Meaning |
| --- | --- |
| `GCS_BUCKET_NOT_CONFIGURED` | `GCS_BUCKET_NAME` is not set on the backend. |
| `GCS_CREDENTIALS_MISSING` | No Google Cloud credentials on the backend host. |
| `GCS_AUTH_FAILED` | Google rejected the credentials (expired key, wrong service account). |
| `GCS_BUCKET_NOT_FOUND` | The bucket name does not exist in the service account project. |
| `GCS_PERMISSION_DENIED` | The service account lacks the bucket permissions listed below. |
| `GCS_API_DISABLED` | The Cloud Storage API is disabled for the project. |
| `GCS_UNREACHABLE` | The backend cannot reach `storage.googleapis.com`. |

## Production connection: Cloudflare site → Express backend

The production storefront (`adventure-forge-games-hub.voidframexmadethis.workers.dev`) is
a Cloudflare Worker with static assets. It has no Google Cloud credentials and cannot create
upload sessions itself. It must forward `/api/*` and `/uploads/*` to the Express backend
(`server.ts`) that runs with the Google Cloud service account.

The Worker entry is `worker/index.ts` (configured by `wrangler.jsonc`). It uses the shared
bridge in `worker/apiBridge.ts`. Pages deployments use `functions/api/_middleware.ts` and
`functions/uploads/_middleware.ts`. Both read one setting:

| Setting | Where | Value |
| --- | --- | --- |
| `BACKEND_ORIGIN` | Cloudflare Worker / Pages environment variables | Base URL of the Express backend, for example `https://adventure-forge-api-xxxx.us-west1.run.app` |

The bridge also reads the older names `BACKEND_URL`, `API_ORIGIN`, `API_URL`,
`EXPRESS_ORIGIN`, `SERVER_URL`, `APP_URL` and `CLOUD_RUN_URL`, so an existing deployment
variable is used without a new setting.

If no backend URL is set, or it is unreachable or points to a login page, the bridge answers
JSON with code `API_BACKEND_NOT_CONFIGURED`, `API_BACKEND_UNREACHABLE`,
`API_BACKEND_REDIRECTED` or `API_BACKEND_HTML` and a hint. It never passes an HTML page to
the storefront.

Open `https://<storefront>/api/backend-status` for a public diagnostic. It lists the
backend variable names that are set (names only, never values), the backend host, and the
result of a real `GET /api/health` probe: status, content type and redirect host. If the
probe redirects to `aistudio.google.com`, the configured URL is an AI Studio preview app
behind Google sign-in and cannot serve the storefront. Use a public Express URL instead.

The Express backend answers `GET /api/health` with
`{"ok":true,"service":"adventure-forge-games-hub","storage":{"provider":"Google Cloud Storage","bucketConfigured":true}}`.
That endpoint is public and contains no secrets.

Steps for an administrator:

1. Deploy this commit so the Worker contains `worker/index.ts` and `wrangler.jsonc`.
2. In Cloudflare → Workers & Pages → `adventure-forge-games-hub` → Settings → Variables,
   add `BACKEND_ORIGIN` with the Express backend URL. Redeploy.
3. Make sure the Express backend is a publicly reachable Cloud Run service (not an AI Studio
   preview URL with a login wall) and set its environment:
   - `GCS_BUCKET_NAME` = the existing bucket (the one with `storageBucket` in
     `firebase-applet-config.json`, for example `promising-nation-hn50x.firebasestorage.app`).
   - `STUDIO_OWNER_PASSCODE`, `STUDIO_SESSION_SECRET`, `STUDIO_RP_ID` (the storefront host).
   - `GCS_PREFIX` (optional, default `adventure-forge`).
4. Grant the Cloud Run runtime service account the bucket permissions below.
5. Add the production origin to the bucket CORS rule.

Check the backend identity from a Cloud Run shell or any host with the same service account:

```bash
gcloud run services describe YOUR_SERVICE --region=YOUR_REGION \
  --format="value(spec.template.spec.serviceAccountName)"
gcloud storage buckets get-iam-policy gs://YOUR_BUCKET_NAME
```

Grant the bucket role to that service account:

```bash
gcloud storage buckets add-iam-policy-binding gs://YOUR_BUCKET_NAME \
  --member="serviceAccount:YOUR_SERVICE_ACCOUNT@YOUR_PROJECT.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin"
```

`roles/storage.objectAdmin` covers create, read, delete and list for objects. Firestore
metadata sync also needs `roles/datastore.user` on the project. Never put service-account
keys, `BACKEND_ORIGIN` credentials or any secret in browser code or commit them.

## Storage status panel

Owner Studio reads `GET /api/studio/storage/status`. The response lists the provider
(`storageProviderLabel`), bucket name, project, credential source (`gcsCredentials`:
`service-account-key`, `runtime-service-account`, `emulator` or `none`), service-account
email when known, whether the bucket exists (`gcsReachable`), whether the backend actually
created and cancelled a test resumable session (`gcsUploadSessionReady`), Firestore Admin
reachability, `durableReady` and the exact `storageBlockers` list. `durableReady` is true
only when Firestore is reachable and Cloud Storage accepts a resumable upload session.

## Service account permissions

The runtime service account needs these permissions on the bucket:

- `storage.objects.create` — create the resumable session and the object.
- `storage.objects.get` — read object metadata and byte ranges for inspection.
- `storage.objects.delete` — move the object to its final prefix and remove abandoned uploads.
- `storage.objects.list` — optional, for the storage status page.

Cloud Storage roles `roles/storage.objectAdmin` or a custom role with the permissions above
are sufficient. No bucket-wide IAM change is needed for the browser: the session URL is the
short-lived write credential.

## Required bucket CORS rule

Browser uploads do not work until the bucket CORS rule lists the storefront origin.
Replace `https://YOUR-STORE-ORIGIN` with the real production origin (for example a custom
domain), including the scheme and no trailing slash. The `workers.dev` origin above is this
repository's production storefront. Direct uploads from the browser go straight to
`storage.googleapis.com` with the session URL from the backend, so CORS must list the exact
origin the browser shows in the address bar. Do not claim browser uploads work until a real
file reaches the bucket from the production origin.

`cors.json`:

```json
[
  {
    "origin": [
      "https://YOUR-STORE-ORIGIN",
      "https://adventure-forge-games-hub.voidframexmadethis.workers.dev"
    ],
    "method": ["PUT", "POST", "GET", "HEAD", "DELETE"],
    "responseHeader": [
      "Content-Type",
      "Content-Length",
      "Content-Range",
      "Range",
      "Location",
      "ETag",
      "x-goog-resumable",
      "x-goog-generation",
      "x-goog-hash"
    ],
    "maxAgeSeconds": 3600
  }
]
```

Apply it:

```bash
gcloud storage buckets update gs://YOUR_BUCKET_NAME --cors-file=cors.json
gcloud storage buckets describe gs://YOUR_BUCKET_NAME --format="default(cors_config)"
```

`responseHeader` does two jobs in Cloud Storage: it allows the request headers on the
preflight request and it exposes the response headers to page JavaScript. `Content-Range`
must be allowed, and `Range` must be exposed, for resuming after an interrupted upload.

## Lifecycle rule for abandoned uploads

The server cancels sessions that are not finished within 24 hours and deletes their partial
objects every 10 minutes. Add a lifecycle rule as a second line of defence:

```bash
cat > lifecycle.json <<'JSON'
{
  "rule": [
    {
      "action": {"type": "Delete"},
      "condition": {"age": 2, "matchesPrefix": ["adventure-forge/uploads/incoming/"]}
    }
  ]
}
JSON
gcloud storage buckets update gs://YOUR_BUCKET_NAME --lifecycle-file=lifecycle.json
```

The prefix above assumes `GCS_PREFIX=adventure-forge`. Add your own prefix if it differs.

## Safeguards

- Real format checks: file signatures are verified from the first bytes of the object.
- ZIP archives: entry limit (200,000), directory guard, unsafe paths (`..`, absolute paths,
  drive letters, control characters), encrypted entries and compression-ratio checks.
- Only the manifest (2 MB) and the cover image (8 MB) are decompressed, by ranged read.
- Each session belongs to one studio owner. The owner marker is stored in the object
  metadata and checked again at completion, so one creator cannot register another
  creator's object.
- A finished session is idempotent: asking again returns the same game or media file.
- When Cloud Storage returns a real error (quota, permission, bucket policy), the browser
  shows that error instead of a size message.

Storage is not unlimited. The real limits are the bucket quota, the project quota, the
Google Cloud Storage object limit (5 TiB per object) and the billing account limits of the
Google Cloud project.
