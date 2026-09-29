#!/usr/bin/env bash
set -euo pipefail

echo "Building frontend..."
cd frontend

echo "Installing dependencies..."
npm ci

echo "Checking for outdated (degraded) dependencies..."
if npm outdated; then
  echo "All dependencies are up to date."
else
  echo "Outdated dependencies found — updating..."
  npm update
fi

echo "Checking for vulnerable dependencies..."
if npm audit --audit-level=moderate; then
  echo "No vulnerabilities found."
else
  echo "Vulnerabilities found — attempting safe fix..."
  npm audit fix || echo "WARNING: some vulnerabilities could not be auto-fixed."
fi

echo "Building..."
npm run build

echo "Creating zip archive..."
rm -f dist.zip
if command -v zip >/dev/null 2>&1; then
  zip -qr dist.zip dist
elif command -v python3 >/dev/null 2>&1; then
  python3 -c "import shutil; shutil.make_archive('dist', 'zip', '.', 'dist')"
else
  echo "WARNING: neither 'zip' nor 'python3' available — skipping zip creation."
fi

echo "Done: frontend/dist/ + frontend/dist.zip"
