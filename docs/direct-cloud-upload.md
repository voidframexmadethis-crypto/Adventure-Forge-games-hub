# Direct cloud upload for game packages

Owner Studio uploads game ZIP packages straight from the browser into the Google Cloud
Storage bucket that the store already uses. The app server creates the upload session,
then checks the finished object and registers the game.

## How the upload runs

1. `POST /api/studio/pwa-upload/init` (Owner Studio session required) checks the file size
   against the active policy and creates a Cloud Storage resumable session.
   The response holds `uploadId` and a session URL.
2. The browser sends the ZIP to that session URL with `PUT` and shows real progress.
   If the connection drops, the browser asks Cloud Storage for the last accepted byte and
   continues from there.
3. `POST /api/studio/pwa-upload/complete` verifies the object (size, generation, CRC32C, MD5,
   owner marker), inspects the ZIP with ranged reads, moves it to the private `releases/`
   prefix and registers the game.

The ZIP never passes through the app server, so file size does not depend on server memory
or on the request body limit of the host.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `GCS_BUCKET_NAME` | Existing bucket used for releases, media and backups. Required for direct upload. |
| `GCS_PREFIX` | Key prefix inside the bucket. Default `adventure-forge`. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Service-account key file for a host outside Google Cloud. On Cloud Run the runtime service account is used. |
| `STUDIO_MIN_ZIP_BYTES` | Smallest accepted package. Default `524288000` (500 MB). |
| `STUDIO_MAX_ZIP_BYTES` | Largest accepted package. Default `27487790694400` (25 TB). |
| `STUDIO_OWNER_PASSCODE` | Owner passcode. The upload owner marker is derived from it. |

If `GCS_BUCKET_NAME` is missing, `/api/studio/pwa-upload/init` answers `503` with code
`GCS_UPLOAD_UNAVAILABLE`. It does not fall back to local disk.

## Service account permissions

The runtime service account needs these permissions on the bucket:

- `storage.objects.create` — create the resumable session and the object.
- `storage.objects.get` — read object metadata and byte ranges for inspection.
- `storage.objects.delete` — move the object to `releases/` and remove abandoned uploads.
- `storage.objects.list` — optional, for the storage status page.

Cloud Storage roles `roles/storage.objectAdmin` or a custom role with the permissions above
are sufficient. No bucket-wide IAM change is needed for the browser: the session URL is the
short-lived write credential.

## Required bucket CORS rule

Browser uploads do not work until the bucket CORS rule lists the storefront origin.
Replace `https://YOUR-STORE-ORIGIN` with the real production origin, including the scheme
and no trailing slash. Add a second entry for a local development origin only for testing.

`cors.json`:

```json
[
  {
    "origin": ["https://YOUR-STORE-ORIGIN"],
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
      "condition": {"age": 2, "matchesPrefix": ["uploads/incoming/"]}
    }
  ]
}
JSON
gcloud storage buckets update gs://YOUR_BUCKET_NAME --lifecycle-file=lifecycle.json
```

The prefix above assumes `GCS_PREFIX=adventure-forge`, so full keys start with
`adventure-forge/uploads/incoming/`. Add the prefix to the rule if you change `GCS_PREFIX`.

## Safeguards

- Package size policy: `STUDIO_MIN_ZIP_BYTES` to `STUDIO_MAX_ZIP_BYTES`.
- Entry limit: 200,000 files per archive.
- Uncompressed limit: the package maximum, read from the archive directory.
- Compression-ratio guard: one entry that expands more than 1000 times and is larger than
  64 MB is rejected as a possible archive bomb.
- Unsafe paths (`..`, absolute paths, drive letters, control characters) are rejected.
- Encrypted entries and unsupported compression methods are rejected.
- Only the manifest (2 MB) and the cover image (8 MB) are decompressed, by ranged read.
- Each session belongs to one studio owner. The owner marker is stored in the object
  metadata and checked again at completion, so one creator cannot register another
  creator's object.
- A finished session is idempotent: asking again returns the same game, it does not
  create a second listing.

Storage is not unlimited. The real limits are the bucket quota, the project quota and the
billing account limits of the Google Cloud project.
