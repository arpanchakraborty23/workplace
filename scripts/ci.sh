#!/usr/bin/env bash
set -euo pipefail

echo "=============================="
echo "  Markom Workplace — CI Check"
echo "=============================="

ERRORS=0

# ── Frontend ─────────────────────────────────────────────
echo ""
echo "▸ Frontend: typecheck"
cd "$(dirname "$0")/../frontend"
if npm run typecheck 2>&1; then
  echo "  ✓ typecheck passed"
else
  echo "  ✗ typecheck FAILED"
  ERRORS=$((ERRORS + 1))
fi

echo ""
echo "▸ Frontend: lint"
if npm run lint 2>&1; then
  echo "  ✓ lint passed"
else
  echo "  ✗ lint FAILED (see above)"
  ERRORS=$((ERRORS + 1))
fi

# ── Backend ──────────────────────────────────────────────
echo ""
echo "▸ Backend: compile check"
cd "$(dirname "$0")/../backend"
VENV_PYTHON=".venv/Scripts/python.exe"
if [ ! -f "$VENV_PYTHON" ]; then
  VENV_PYTHON=".venv/bin/python"
fi

COMPILE_OK=true
for f in app/main.py app/routers/*.py app/models/*.py app/utils/*.py; do
  if ! "$VENV_PYTHON" -m py_compile "$f" 2>&1; then
    echo "  ✗ $f"
    COMPILE_OK=false
    ERRORS=$((ERRORS + 1))
  fi
done
if $COMPILE_OK; then
  echo "  ✓ all backend files compile OK"
fi

# ── Summary ──────────────────────────────────────────────
echo ""
echo "=============================="
if [ "$ERRORS" -gt 0 ]; then
  echo "  FAILED — $ERRORS error(s)"
  exit 1
else
  echo "  ALL CHECKS PASSED ✓"
  exit 0
fi
