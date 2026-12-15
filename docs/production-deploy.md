# Production deployment: Cloudflare storefront + Express backend

The storefront is a Cloudflare Worker with static assets. It has no Google Cloud
credentials. The Express backend (`server.ts`) creates the Cloud Storage resumable
upload sessions and holds the service-account identity. The Worker forwards
`/api/*` and `/uploads/*` to that backend.

## Current blocker (verified 2026-12-15)

The agent sandbox has no Google Cloud credentials and no deployment tools:

- no `gcloud`, no Docker, no `GOOGLE_APPLICATION_CREDENTIALS`, no ADC file;
- no metadata server (the sandbox is not in Google Cloud);
- no Cloudflare API token, so the Worker variable cannot be set from here;
- the only deployed Express app is the AI Studio preview URL, and every path on it
  redirects to `aistudio.google.com/applet-auth-bridge` (Google sign-in). It cannot
  serve the public storefront.

Production `/api/backend-status` confirms no backend URL is set:
`{"ok":false,"code":"API_BACKEND_NOT_CONFIGURED","variablesSet":[]}`.

## Deploy the existing backend

Run on a machine signed in to the existing Google Cloud project:

```bash
gcloud auth login
export GCP_PROJECT=promising-nation-hn50x
export GCP_REGION=us-west1
export GCS_BUCKET_NAME=promising-nation-hn50x.firebasestorage.app
export STUDIO_OWNER_PASSCODE='<existing owner passcode>'
export STUDIO_SESSION_SECRET='<existing session secret>'
export STUDIO_RP_ID=adventure-forge-games-hub.voidframexmadethis.workers.dev
export STUDIO_ORIGIN=https://adventure-forge-games-hub.voidframexmadethis.workers.dev
export APP_URL=https://adventure-forge-games-hub.voidframexmadethis.workers.dev
./scripts/deploy-cloud-run.sh
```

The script deploys this repository's `server.ts` with the included `Dockerfile`,
grants the runtime service account `roles/storage.objectAdmin` on the bucket and
`roles/datastore.user` on the project, sets the bucket CORS rule for the
storefront origin, and prints the public backend URL.

`--allow-unauthenticated` is required for the public storefront API. Owner Studio
routes stay protected by the application session (`requireStudioAuth`), so public
reachability does not mean public administrative access.

## Connect the Worker

In Cloudflare → Workers & Pages → `adventure-forge-games-hub` → Settings →
Variables, add:

| Name | Value |
| --- | --- |
| `BACKEND_ORIGIN` | the Cloud Run service URL printed by the script |

Redeploy the Worker (a push to `main` also deploys it). The bridge also reads
`BACKEND_URL`, `API_ORIGIN`, `API_URL`, `EXPRESS_ORIGIN`, `SERVER_URL`, `APP_URL`
and `CLOUD_RUN_URL`, so an existing variable name works too.

## Verify

```bash
curl -sS https://adventure-forge-games-hub.voidframexmadethis.workers.dev/api/backend-status
curl -sS https://adventure-forge-games-hub.voidframexmadethis.workers.dev/api/health
curl -sS https://adventure-forge-games-hub.voidframexmadethis.workers.dev/api/catalog
```

`/api/backend-status` must return `"ok": true` with `probe.status: 200`.
Then open Owner Studio, check the storage panel (provider, bucket, service
account, upload sessions ready), and upload one small file and one larger file.
Confirm the objects in the bucket:

```bash
gcloud storage ls "gs://promising-nation-hn50x.firebasestorage.app/adventure-forge/releases/**"
gcloud storage ls "gs://promising-nation-hn50x.firebasestorage.app/adventure-forge/media/**"
```

## If the AI Studio app must be used instead

The AI Studio preview URL cannot be used as a public API. Publish the app from AI
Studio so it no longer requires Google sign-in, or deploy this repository's
`server.ts` as above. Do not point `BACKEND_ORIGIN` at the `ais-dev-...run.app`
URL: `/api/backend-status` will report a redirect to `aistudio.google.com`.
