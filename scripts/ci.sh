#!/usr/bin/env bash

set -euo pipefail

echo "======================================"
echo "CI"
echo "======================================"

echo ""
echo "==> Sync dependencies"
uv sync \
  --project backend \
  --frozen

echo ""
echo "==> Code quality"
./backend/scripts/quality.sh

echo ""
echo "==> Tests"
./backend/scripts/test.sh

echo ""
echo "======================================"
echo "CI PASSED"
echo "======================================"