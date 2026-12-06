#!/usr/bin/env bash
set -euo pipefail
: "${GOOGLE_CLOUD_PROJECT:?Set the authorized project ID}"
service="${KIRAIVA_RUN_SERVICE:-kiraiva}"
region="${KIRAIVA_RUN_REGION:-asia-south1}"
if [[ "${1:-}" != '--delete-run-service' ]]; then
  gcloud run services describe "$service" --project "$GOOGLE_CLOUD_PROJECT" --region "$region" --format='value(status.url)'
  echo "Run with --delete-run-service to remove this service after reviewing the target."
  exit 0
fi
gcloud run services delete "$service" --project "$GOOGLE_CLOUD_PROJECT" --region "$region"
