#!/usr/bin/env bash
set -euo pipefail

command -v gcloud >/dev/null || { echo 'Install Google Cloud CLI first.' >&2; exit 1; }
: "${GOOGLE_CLOUD_PROJECT:?Set the authorized project ID}"
: "${FIREBASE_WEB_API_KEY:?Set the Firebase Web API key}"
: "${KIRAIVA_STORAGE_BUCKET:?Set the private asset bucket name}"
: "${KIRAIVA_RUN_SERVICE_ACCOUNT:?Set the Cloud Run workload service account email}"
region="${KIRAIVA_RUN_REGION:-asia-south1}"
repo="${KIRAIVA_REGISTRY:-kiraiva}"
service="${KIRAIVA_RUN_SERVICE:-kiraiva}"
model="${GEMINI_MODEL:-gemini-3.5-flash}"
model_region="${KIRAIVA_MODEL_LOCATION:-global}"
tag="${KIRAIVA_RELEASE_TAG:-$(date -u +%Y%m%d%H%M%S)}"
image="$region-docker.pkg.dev/$GOOGLE_CLOUD_PROJECT/$repo/kiraiva:$tag"

gcloud auth list --filter=status:ACTIVE --format='value(account)' | grep -q .
gcloud projects describe "$GOOGLE_CLOUD_PROJECT" --format='value(projectId)' >/dev/null
gcloud firestore databases describe --project "$GOOGLE_CLOUD_PROJECT" --database='(default)' --format='value(locationId)'
gcloud artifacts repositories describe "$repo" --project "$GOOGLE_CLOUD_PROJECT" --location "$region" --format='value(name)'
gcloud storage buckets describe "gs://$KIRAIVA_STORAGE_BUCKET" --project "$GOOGLE_CLOUD_PROJECT" --format='value(location)'
enabled="$(gcloud services list --enabled --project "$GOOGLE_CLOUD_PROJECT" --format='value(config.name)')"
for api in run cloudbuild artifactregistry firestore storage aiplatform identitytoolkit; do
  grep -qx "$api.googleapis.com" <<< "$enabled" || { echo "Missing API: $api.googleapis.com" >&2; exit 1; }
done
if [[ "${1:-}" == "--check" ]]; then exit 0; fi
if [[ "${1:-}" != "--deploy" ]]; then echo 'Use --check or --deploy.' >&2; exit 1; fi

gcloud builds submit --project "$GOOGLE_CLOUD_PROJECT" --region "$region" --config cloudbuild.yaml --substitutions "_IMAGE=$image"
envs="GOOGLE_CLOUD_PROJECT=$GOOGLE_CLOUD_PROJECT,GOOGLE_CLOUD_LOCATION=$model_region,GOOGLE_GENAI_USE_VERTEXAI=true,KIRAIVA_DATABASE_BACKEND=firestore,FIREBASE_WEB_API_KEY=$FIREBASE_WEB_API_KEY,KIRAIVA_STORAGE_BUCKET=$KIRAIVA_STORAGE_BUCKET,GEMINI_MODEL=$model,KIRAIVA_MODEL_LOCATION=$model_region,KIRAIVA_AGENT_RESOURCE=${KIRAIVA_AGENT_RESOURCE:-},KIRAIVA_DEMO_ENABLED=${KIRAIVA_DEMO_ENABLED:-1}"
secret_args=()
if [[ -n "${KIRAIVA_SANDBOX_SECRET_VERSION:-}" ]]; then
  secret_args+=(--set-secrets "KIRAIVA_SANDBOX_SECRET=$KIRAIVA_SANDBOX_SECRET_VERSION")
fi
gcloud run deploy "$service" --image "$image" --project "$GOOGLE_CLOUD_PROJECT" --region "$region" \
  --service-account "$KIRAIVA_RUN_SERVICE_ACCOUNT" --no-invoker-iam-check --port 8080 \
  --min-instances 0 --max-instances 2 --concurrency 8 --timeout 60s --cpu 1 --memory 1024Mi \
  --set-env-vars "$envs" "${secret_args[@]}"
url="$(gcloud run services describe "$service" --project "$GOOGLE_CLOUD_PROJECT" --region "$region" --format='value(status.url)')"
python scripts/smoke.py "$url"
