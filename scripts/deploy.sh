#!/usr/bin/env bash

set -euo pipefail

REGION="${REGION:?REGION is required}"
PROJECT_ID="${PROJECT_ID:?PROJECT_ID is required}"
REPOSITORY="${REPOSITORY:?REPOSITORY is required}"
SERVICE_NAME="${SERVICE_NAME:?SERVICE_NAME is required}"
IMAGE_TAG="${IMAGE_TAG:?IMAGE_TAG is required}"

IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${SERVICE_NAME}:${IMAGE_TAG}"

echo "======================================"
echo "Deploying to Cloud Run"
echo "======================================"

echo ""
echo "Service: $SERVICE_NAME"
echo "Region: $REGION"
echo "Image: $IMAGE"

echo ""
echo "==> Deploying"

gcloud run deploy "$SERVICE_NAME" \
  --image="$IMAGE" \
  --region="$REGION" \
  --platform=managed \
  --quiet

echo ""
echo "==> Service URL"

gcloud run services describe "$SERVICE_NAME" \
  --region="$REGION" \
  --format="value(status.url)"

echo ""
echo "======================================"
echo "DEPLOYMENT PASSED"
echo "======================================"