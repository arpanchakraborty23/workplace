# Deployment Guide — Backend to GCP Cloud Run

Step-by-step guide from local setup to production deployment on Google Cloud Run via Artifact Registry.

---

## Prerequisites

- [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) (`gcloud`) installed and authenticated
- A GCP project with billing enabled
- A PostgreSQL database (e.g. Neon, Cloud SQL, Supabase)
- A LiveKit Cloud account (or self-hosted LiveKit)
- A Resend account for transactional emails
- Docker installed locally (for testing builds)

---

## 1. GCP Project Setup

```bash
# Set your project ID
export GCP_PROJECT_ID="your-gcp-project-id"
gcloud config set project $GCP_PROJECT_ID

# Enable required APIs
gcloud services enable \
  artifactregistry.googleapis.com \
  run.googleapis.com \
  iam.googleapis.com \
  cloudbuild.googleapis.com
```

### Create Artifact Registry Repository

```bash
gcloud artifacts repositories create cloud-run \
  --repository-format=docker \
  --location=asia-south1 \
  --description="Docker images for Cloud Run services"
```

### Create Service Account for Cloud Run

```bash
# Create a service account
gcloud iam service-accounts create markom-backend \
  --display-name="Markom Backend Cloud Run"

# Grant it access to your database, GCP buckets, etc.
# (Adjust roles based on your needs)
gcloud projects add-iam-policy-binding $GCP_PROJECT_ID \
  --member="serviceAccount:markom-backend@$GCP_PROJECT_ID.iam.gserviceaccount.com" \
  --role="roles/storage.objectAdmin"
```

---

## 2. Workforce Identity Federation (for GitHub Actions)

This lets GitHub Actions deploy to GCP without storing service account keys.

```bash
# Create a Workforce Identity Pool
gcloud iam workforce-pools create markom-github \
  --location="global" \
  --display-name="GitHub Actions"

# Add GitHub as an OIDC provider
gcloud iam workforce-pools providers create-oidc markom-github-oidc \
  --workforce-pool="markom-github" \
  --location="global" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.actor=assertion.actor" \
  --attribute-condition="assertion.repository_owner=='YOUR_GITHUB_ORG'"

# Create a binding for your repo
gcloud iam workforce-pools bindings create deployer \
  --workforce-pool="markom-github" \
  --location="global" \
  --member="principalSet://iam.googleapis.com/locations/global/workforcePools/markom-github/attribute.repository/YOUR_GITHUB_ORG/YOUR_REPO" \
  --role="roles/run.admin"

# Also grant the service account impersonation
gcloud iam service-accounts add-iam-policy-binding markom-backend@$GCP_PROJECT_ID.iam.gserviceaccount.com \
  --role="roles/iam.serviceAccountUser" \
  --member="principalSet://iam.googleapis.com/locations/global/workforcePools/markom-github/attribute.repository/YOUR_GITHUB_ORG/YOUR_REPO"
```

### Set GitHub Repository Variables

In your GitHub repo → Settings → Secrets and variables → Actions → Variables:

| Variable | Value |
|----------|-------|
| `GCP_PROJECT_ID` | `your-gcp-project-id` |
| `WIF_PROVIDER` | `projects/YOUR_PROJECT_ID/locations/global/workforcePools/markom-github/providers/markom-github-oidc` |
| `WIF_SERVICE_ACCOUNT` | `markom-backend@your-gcp-project-id.iam.gserviceaccount.com` |

---

## 3. Backend `.env` Configuration

Create `backend/.env` (not committed to git — use Cloud Run env vars in production):

```bash
# ── Database ──────────────────────────────────────────────
DATABASE_URL=postgresql+asyncpg://user:pass@ep-xxx.neon.tech/markom?sslmode=require

# ── Auth ──────────────────────────────────────────────────
JWT_SECRET=<generate-a-64-char-random-string>
JWT_EXPIRY=864000

# ── GCP Storage ───────────────────────────────────────────
GCP_PROJECT_ID=your-gcp-project-id
GCP_BUCKET_AVATARS=markom-avatars
GCP_BUCKET_FILES=markom-workplace-files
GOOGLE_APPLICATION_CREDENTIALS=./gcp-key.json

# ── CORS ──────────────────────────────────────────────────
# Add your production frontend URL here
CORS_ORIGINS=http://localhost:8080,https://your-frontend-url.run.app

# ── LiveKit ───────────────────────────────────────────────
LIVEKIT_URL=wss://your-space.livekit.cloud
LIVEKIT_API_KEY=your-livekit-api-key
LIVEKIT_API_SECRET=your-livekit-api-secret

# ── Resend (email) ────────────────────────────────────────
RESEND_API_KEY=re_xxxxxxxxxxxxxxxx
RESEND_FROM_EMAIL=Markom Workplace <noreply@yourdomain.com>

# ── App URL ───────────────────────────────────────────────
APP_URL=https://your-backend-url.run.app
```

### Generate a Secure JWT Secret

```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

---

## 4. GCP Service Account Key (for local dev only)

For **local development only**, download a service account key:

```bash
gcloud iam service-accounts keys create backend/gcp-key.json \
  --iam-account=markom-backend@$GCP_PROJECT_ID.iam.gserviceaccount.com
```

> **Never commit `gcp-key.json` to git.** It is in `.gitignore`.

For **Cloud Run deployment**, the service account is attached automatically — no key file needed.

---

## 5. Local Testing (Docker)

Build and test the Docker image locally before pushing:

```bash
cd backend

# Build
docker build -t markom-backend .

# Run (mount .env for local testing)
docker run -p 8080:8080 --env-file .env markom-backend

# Verify
curl http://localhost:8080/health
```

---

## 6. CI/CD Pipeline

The pipeline runs for pull requests targeting `main`, then deploys after the
successful squash merge:

```
Create PR → CI (.github/workflows/ci.yml)
      ├─ backend lint, format, typecheck, and tests
      └─ frontend typecheck, tests, and build
        └─→ Auto-merge (.github/workflows/auto-merge.yml)
          └─ squash merge after CI succeeds
            └─→ CD (.github/workflows/cd.yml)
              ├─ docker build and Trivy scan
              ├─ push to Artifact Registry
              └─ gcloud run deploy
```

Enable **Allow auto-merge** in the repository settings. Configure `main` branch
protection to require the CI checks before merging.

### Manual Deploy (if needed)

```bash
# Build and push
docker build -f backend/Dockerfile -t asia-south1-docker.pkg.dev/$GCP_PROJECT_ID/cloud-run/my-api:latest backend

docker push asia-south1-docker.pkg.dev/$GCP_PROJECT_ID/cloud-run/my-api:latest

# Deploy to Cloud Run
gcloud run deploy my-api \
  --image=asia-south1-docker.pkg.dev/$GCP_PROJECT_ID/cloud-run/my-api:latest \
  --region=asia-south1 \
  --platform=managed \
  --port=8080 \
  --memory=512Mi \
  --cpu=1 \
  --min-instances=0 \
  --max-instances=10 \
  --set-env-vars="STARTUP_DB_INIT=false" \
  --set-env-vars="DATABASE_URL=postgresql+asyncpg://...,JWT_SECRET=...,LIVEKIT_URL=...,LIVEKIT_API_KEY=...,LIVEKIT_API_SECRET=...,RESEND_API_KEY=...,RESEND_FROM_EMAIL=...,APP_URL=https://your-backend.run.app,CORS_ORIGINS=https://your-frontend.run.app"
```

---

## 7. Cloud Run Environment Variables

Set these via the GCP Console or `gcloud`:

```bash
gcloud run services update my-api \
  --region=asia-south1 \
  --set-env-vars="DATABASE_URL=postgresql+asyncpg://...,JWT_SECRET=...,APP_URL=https://your-backend.run.app"
```

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | PostgreSQL connection string (asyncpg) |
| `JWT_SECRET` | Yes | Secret for signing JWT tokens |
| `JWT_EXPIRY` | No | Token TTL in seconds (default: 864000) |
| `CORS_ORIGINS` | Yes | Comma-separated allowed origins |
| `LIVEKIT_URL` | Yes | LiveKit WebSocket URL |
| `LIVEKIT_API_KEY` | Yes | LiveKit API key |
| `LIVEKIT_API_SECRET` | Yes | LiveKit API secret |
| `RESEND_API_KEY` | No | Resend API key for emails |
| `RESEND_FROM_EMAIL` | No | Sender email address |
| `APP_URL` | Yes | Public backend URL |
| `STARTUP_DB_INIT` | No | Set to `false` after the production database schema is provisioned |
| `GCP_PROJECT_ID` | Yes | GCP project for storage |
| `GCP_BUCKET_AVATARS` | No | Avatars bucket name |
| `GCP_BUCKET_FILES` | No | Files bucket name |

> **Note:** `GOOGLE_APPLICATION_CREDENTIALS` is NOT needed on Cloud Run — the attached service account is used automatically.

---

## 8. Cloud SQL (if not using Neon)

If you switch from Neon to Cloud SQL:

```bash
# Create a Cloud SQL instance
gcloud sql instances create markom-db \
  --database-version=POSTGRES_16 \
  --tier=db-f1-micro \
  --region=asia-south1

# Create the database
gcloud sql databases create markom --instance=markom-db

# Connect via Cloud Run with Cloud SQL Proxy
gcloud run deploy my-api \
  --add-cloudsql-instances=$GCP_PROJECT_ID:asia-south1:markom-db \
  --set-env-vars="DATABASE_URL=postgresql+asyncpg://user:pass@localhost/markom?host=/cloudsql/$GCP_PROJECT_ID:asia-south1:markom-db"
```

---

## 9. Custom Domain (optional)

```bash
# Map a domain to your Cloud Run service
gcloud run domain-mappings create \
  --service=my-api \
  --domain=api.yourdomain.com \
  --region=asia-south1

# Get the DNS records to configure
gcloud run domain-mappings describe \
  --domain=api.yourdomain.com \
  --region=asia-south1
```

---

## 10. Monitoring & Logs

```bash
# View logs
gcloud logging read "resource.type=cloud_run_revision AND resource.labels.service_name=my-api" \
  --limit=50 \
  --format="table(timestamp,textPayload)"

# Stream logs in real time
gcloud logging tail "resource.type=cloud_run_revision AND resource.labels.service_name=my-api"
```

---

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `ModuleNotFoundError: No module named 'app'` | Dockerfile copies wrong dir — ensure `COPY app ./app` (not `src`) |
| `gunicorn: command not found` | gunicorn is in the venv — entrypoint uses full path via `PATH="/app/.venv/bin:$PATH"` |
| `Connection refused` to database | Check `DATABASE_URL` and ensure the Cloud Run service account has network access |
| `403 Forbidden` on GCP storage | Service account needs `roles/storage.objectAdmin` |
| LiveKit fails to connect | Verify `LIVEKIT_URL` uses `wss://` and credentials are correct |
| Emails not sending | Check `RESEND_API_KEY` is set; dev mode logs emails to stdout instead |
| CI fails on `uv sync` | Ensure `working-directory: backend` is set in the workflow step |
| Docker build fails | Build from repo root: `docker build -f backend/Dockerfile backend` |
