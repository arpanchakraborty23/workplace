# syntax=docker/dockerfile:1.7

# ============================================================
# Stage 1 — Builder
# ============================================================

FROM python:3.13-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy

WORKDIR /app

# Install uv
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

# Build dependencies
RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
        build-essential \
        gcc \
    && rm -rf /var/lib/apt/lists/*

# Copy dependency metadata first
# This maximizes Docker layer caching.
COPY pyproject.toml uv.lock README.md ./

# Install production dependencies
RUN uv sync \
    --frozen \
    --no-dev \
    --no-install-project

# Copy application
COPY app ./app

# Copy entrypoint
COPY entrypoint.sh ./entrypoint.sh

# Install project
RUN uv sync \
    --frozen \
    --no-dev


# ============================================================
# Stage 2 — Runtime
# ============================================================

FROM python:3.13-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/app/.venv/bin:$PATH"

WORKDIR /app

# Runtime libraries only
RUN apt-get update \
    && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
        libpq5 \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m pip install --upgrade setuptools msgpack || true

# Create non-root user
RUN useradd \
        --create-home \
        --shell /usr/sbin/nologin \
        appuser

# Copy virtual environment
COPY --from=builder /app/.venv /app/.venv

# Copy application
COPY --from=builder /app/app /app/app

# Copy entrypoint
COPY --from=builder /app/entrypoint.sh /app/entrypoint.sh

# Make executable
RUN chmod +x /app/entrypoint.sh \
    && chown -R appuser:appuser /app

# Don't run as root
USER appuser

# Cloud Run uses PORT, normally 8080
EXPOSE 8080

ENTRYPOINT ["/app/entrypoint.sh"]
