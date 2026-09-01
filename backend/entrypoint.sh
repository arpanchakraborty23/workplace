#!/bin/sh
set -e

PORT_VALUE="${PORT:-8080}"

echo "Starting production server..."
echo "PORT=${PORT_VALUE}"

exec uvicorn app.main:app \
    --host 0.0.0.0 \
    --port "${PORT_VALUE}" \
    --workers "${WEB_CONCURRENCY:-1}" \
    --timeout-keep-alive 5 \
    --access-log