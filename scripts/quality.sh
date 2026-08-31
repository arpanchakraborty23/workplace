#!/usr/bin/env bash

set -euo pipefail

echo "======================================"
echo "Code Quality Checks"
echo "======================================"

cd "$(dirname "$0")/../backend"

echo ""
echo "==> Ruff lint"
uv run ruff check .

echo ""
echo "==> Ruff format check"
uv run ruff format --check .

echo ""
echo "==> MyPy"
uv run mypy app

echo ""
echo "======================================"
echo "Code quality checks passed"
echo "======================================"