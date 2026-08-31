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
./scripts/quality.sh

echo ""
echo "==> Tests"
./scripts/test.sh

echo ""
echo "======================================"
echo "CI PASSED"
echo "======================================"