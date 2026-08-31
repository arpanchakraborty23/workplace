#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

REGION="${REGION:?REGION is required}"
PROJECT_ID="${PROJECT_ID:?PROJECT_ID is required}"
REPOSITORY="${REPOSITORY:?REPOSITORY is required}"
SERVICE_NAME="${SERVICE_NAME:?SERVICE_NAME is required}"
IMAGE_TAG="${IMAGE_TAG:?IMAGE_TAG is required}"

LOCAL_IMAGE="${SERVICE_NAME}:${IMAGE_TAG}"

REGISTRY_IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${SERVICE_NAME}:${IMAGE_TAG}"

echo "======================================"
echo "CD - Build & Security"
echo "======================================"

cd "$ROOT_DIR"

echo ""
echo "==> Building Docker image"

docker build \
  --pull \
  -f backend/Dockerfile \
  -t "$LOCAL_IMAGE" \
  backend

echo ""
echo "==> Checking image size"

SIZE=$(docker image inspect "$LOCAL_IMAGE" --format='{{.Size}}')
SIZE_MB=$((SIZE / 1024 / 1024))

echo "Image size: ${SIZE_MB} MB"

MAX_SIZE_MB=1000

if [ "$SIZE_MB" -gt "$MAX_SIZE_MB" ]; then
  echo "::error::Image size ${SIZE_MB} MB exceeds ${MAX_SIZE_MB} MB"
  exit 1
fi

echo ""
echo "==> Scanning Docker image"

trivy image \
  --severity CRITICAL,HIGH \
  --ignore-unfixed \
  --exit-code 1 \
  "$LOCAL_IMAGE"

echo ""
echo "==> Tagging image"

docker tag \
  "$LOCAL_IMAGE" \
  "$REGISTRY_IMAGE"

echo ""
echo "==> Pushing image"

docker push "$REGISTRY_IMAGE"

echo ""
echo "======================================"
echo "CD PASSED"
echo "======================================"

echo "Image:"
echo "$REGISTRY_IMAGE"