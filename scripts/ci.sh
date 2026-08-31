#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "======================================"
echo "CI"
echo "======================================"

echo ""
echo "==> Syncing dependencies"
cd "$ROOT_DIR/backend"
uv sync --frozen

echo ""
echo "==> Code quality"
bash "$ROOT_DIR/scripts/quality.sh"

echo ""
echo "==> Tests"
bash "$ROOT_DIR/scripts/test.sh"

echo ""
echo "======================================"
echo "CI PASSED"
echo "======================================"