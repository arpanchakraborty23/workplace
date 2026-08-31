#!/usr/bin/env bash

set -euo pipefail

echo "======================================"
echo "Running Tests"
echo "======================================"

cd "$(dirname "$0")/../backend"

echo ""
echo "==> Running pytest"
uv run pytest -v

echo ""
echo "======================================"
echo "Tests passed"
echo "======================================"