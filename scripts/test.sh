#!/usr/bin/env bash

set -euo pipefail

echo "======================================"
echo "TESTS"
echo "======================================"

echo ""
echo "==> Pytest"

uv run \
  --project backend \
  pytest backend/tests -v

echo ""
echo "======================================"
echo "TESTS PASSED"
echo "======================================"