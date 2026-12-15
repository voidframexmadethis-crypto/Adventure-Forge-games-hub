#!/usr/bin/env bash
# Deploys the existing Adventure Forge Express backend (server.ts) to Cloud Run.
#
# Run this on a machine that is signed in to the intended Google Cloud project:
#   gcloud auth login
#   gcloud config set project YOUR_PROJECT
#   export GCS_BUCKET_NAME=... STUDIO_OWNER_PASSCODE=... STUDIO_SESSION_SECRET=...
#   export STUDIO_RP_ID=adventure-forge-games-hub.voidframexmadethis.workers.dev
#   export STUDIO_ORIGIN=https://adventure-forge-games-hub.voidframexmadethis.workers.dev
#   export APP_URL=https://adventure-forge-games-hub.voidframexmadethis.workers.dev
#   ./scripts/deploy-cloud-run.sh
#
# Secrets are read from the shell environment and passed to Cloud Run. They are
# never written to the repository and never printed by this script.
set -euo pipefail

: "${GCP_PROJECT:?Set GCP_PROJECT to the existing Google Cloud project id}"
: "${GCP_REGION:=us-west1}"
: "${SERVICE_NAME:=adventure-forge-api}"
: "${STUDIO_OWNER_PASSCODE:?Set STUDIO_OWNER_PASSCODE (existing owner passcode)}"
: "${STUDIO_SESSION_SECRET:?Set STUDIO_SESSION_SECRET (existing session secret)}"
: "${STUDIO_RP_ID:?Set STUDIO_RP_ID to the storefront host}"
: "${STUDIO_ORIGIN:?Set STUDIO_ORIGIN to the storefront https origin}"
: "${APP_URL:?Set APP_URL to the storefront https origin}"

if [[ -z "${GCS_BUCKET_NAME:-}" ]]; then
  GCS_BUCKET_NAME=$(node -e "console.log(require('./firebase-applet-config.json').storageBucket || '')")
fi
: "${GCS_BUCKET_NAME:?Set GCS_BUCKET_NAME or add storageBucket to firebase-applet-config.json}"

GCS_PREFIX="${GCS_PREFIX:-adventure-forge}"

echo "Project:  $GCP_PROJECT"
echo "Region:   $GCP_REGION"
echo "Service:  $SERVICE_NAME"
echo "Bucket:   $GCS_BUCKET_NAME"
echo "Storefront: $STUDIO_ORIGIN"

gcloud config set project "$GCP_PROJECT" >/dev/null

# Write the environment to a private temporary file so values with commas, equals
# signs or quotes are passed exactly. The file is deleted right after the deploy.
ENV_FILE=$(mktemp)
chmod 600 "$ENV_FILE"
node - "$ENV_FILE" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
const env = {
  NODE_ENV: 'production',
  GCS_BUCKET_NAME: process.env.GCS_BUCKET_NAME,
  GCS_PREFIX: process.env.GCS_PREFIX,
  STUDIO_OWNER_PASSCODE: process.env.STUDIO_OWNER_PASSCODE,
  STUDIO_SESSION_SECRET: process.env.STUDIO_SESSION_SECRET,
  STUDIO_RP_ID: process.env.STUDIO_RP_ID,
  STUDIO_ORIGIN: process.env.STUDIO_ORIGIN,
  APP_URL: process.env.APP_URL,
};
const lines = Object.entries(env).map(([key, value]) =>
  `${key}: "${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`,
);
fs.writeFileSync(file, `${lines.join('\n')}\n`, {mode: 0o600});
NODE

# Build and deploy the existing server.ts from this repository.
gcloud run deploy "$SERVICE_NAME" \
  --source . \
  --region "$GCP_REGION" \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --quiet \
  --env-vars-file "$ENV_FILE"
rm -f "$ENV_FILE"

URL=$(gcloud run services describe "$SERVICE_NAME" --region "$GCP_REGION" --format='value(status.url)')
echo
echo "Backend URL: $URL"
echo

# The runtime service account needs the bucket and Firestore roles.
SA=$(gcloud run services describe "$SERVICE_NAME" --region "$GCP_REGION" \
  --format='value(spec.template.spec.serviceAccountName)')
if [[ -z "$SA" ]]; then
  SA=$(gcloud iam service-accounts list --format='value(email)' --filter='displayName:Compute Engine default service account' | head -1)
fi
if [[ -n "$SA" ]]; then
  echo "Granting storage and Firestore roles to $SA ..."
  if ! gcloud storage buckets add-iam-policy-binding "gs://${GCS_BUCKET_NAME}" \
    --member="serviceAccount:${SA}" \
    --role="roles/storage.objectAdmin" >/dev/null; then
    echo "WARNING: could not grant storage role. Grant roles/storage.objectAdmin on gs://${GCS_BUCKET_NAME} to ${SA}."
  fi
  if ! gcloud projects add-iam-policy-binding "$GCP_PROJECT" \
    --member="serviceAccount:${SA}" \
    --role="roles/datastore.user" >/dev/null; then
    echo "WARNING: could not grant Firestore role. Grant roles/datastore.user on ${GCP_PROJECT} to ${SA}."
  fi
fi

# Browser uploads go straight to Cloud Storage, so the storefront origin must be allowed.
CORS_FILE=$(mktemp)
cat > "$CORS_FILE" <<JSON
[
  {
    "origin": ["${STUDIO_ORIGIN}"],
    "method": ["PUT", "POST", "GET", "HEAD", "DELETE"],
    "responseHeader": ["Content-Type", "Content-Length", "Content-Range", "Range", "Location", "ETag", "x-goog-resumable", "x-goog-generation", "x-goog-hash"],
    "maxAgeSeconds": 3600
  }
]
JSON
if ! gcloud storage buckets update "gs://${GCS_BUCKET_NAME}" --cors-file="$CORS_FILE" >/dev/null; then
  echo "WARNING: could not set bucket CORS. Allow origin ${STUDIO_ORIGIN} on gs://${GCS_BUCKET_NAME}."
fi
rm -f "$CORS_FILE"

echo
echo "Health check:"
curl -fsS "${URL}/api/health" || true
echo
echo
echo "Next step: set BACKEND_ORIGIN=${URL} in the Cloudflare Worker settings"
echo "(Workers & Pages -> adventure-forge-games-hub -> Settings -> Variables), then redeploy."
echo "Verify: https://adventure-forge-games-hub.voidframexmadethis.workers.dev/api/backend-status"
