#!/bin/sh
set -e

echo "Starting production server..."
echo "PORT=${PORT:-8000}"

exec uvicorn app.main:app \
    --host 0.0.0.0 \
    --port "${PORT:-8000}" \
    --workers "${WEB_CONCURRENCY:-1}" \
    --timeout-keep-alive 5 \
    --access-log