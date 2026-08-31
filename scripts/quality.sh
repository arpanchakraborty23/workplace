#!/usr/bin/env bash

set -euo pipefail

echo "======================================"
echo "CODE QUALITY"
echo "======================================"

echo ""
echo "==> Ruff lint"
uv run \
  --project backend \
  ruff check backend

echo ""
echo "==> Ruff format"
uv run \
  --project backend \
  ruff format --check backend

echo ""
echo "==> MyPy"
uv run \
  --project backend \
  mypy backend/app --disable-error-code=import-untyped

echo ""
echo "==> Bandit"
uv run \
  --project backend \
  bandit -r backend/app

echo ""
echo "======================================"
echo "QUALITY CHECKS PASSED"
echo "======================================"