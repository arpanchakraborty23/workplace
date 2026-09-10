from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE = str(Path(__file__).resolve().parents[2] / ".env")

# Eagerly load .env so GOOGLE_APPLICATION_CREDENTIALS is available to google.auth
try:
    for line in Path(_ENV_FILE).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip()
            import os

            if k == "GOOGLE_APPLICATION_CREDENTIALS":
                creds_p = (Path(_ENV_FILE).parent / v).resolve()
                if creds_p.is_file():
                    os.environ[k] = str(creds_p)
                elif Path(v).is_file():
                    os.environ[k] = str(Path(v).resolve())
                # If the credentials file doesn't exist, don't set it so ADC can work cleanly
                continue

            os.environ.setdefault(k, v)
except FileNotFoundError:
    pass


class Settings(BaseSettings):
    database_url: str = "postgresql+asyncpg://user:pass@localhost:5432/markom"
    jwt_secret: str = "change-me-32-chars-min"
    jwt_expiry: int = 28800  # 8 hours — session length (Option 3: keep JWT but short session). When it expires frontend re-logins and backend re-reads Profile+UserRole from DB (cache miss).
    gcp_project_id: str = ""
    gcp_bucket_avatars: str = "markom-workplace"
    gcp_bucket_files: str = "markom-workplace"
    google_application_credentials: str = ""
    cors_origins: str = "http://localhost:8080,http://localhost:8081"
    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    resend_api_key: str = ""
    resend_from_email: str = "Markom Workplace <onboarding@resend.dev>"
    app_url: str = "http://localhost:8080"
    gemini_api_key: str = ""
    startup_db_init: bool = True

    # Database Pool
    db_pool_size: int = 20
    db_max_overflow: int = 20
    db_pool_timeout: int = 30
    db_pool_recycle: int = 300

    # Redis / Cache
    redis_url: str = "redis://localhost:6379/0"
    cache_ttl_user: int = 60
    cache_ttl_permissions: int = 300
    cache_ttl_clients: int = 300
    cache_ttl_projects: int = 300
    cache_ttl_employees: int = 600
    cache_ttl_roles: int = 1800
    cache_ttl_department: int = 1800
    cache_ttl_chat: int = 60
    cache_ttl_ai_chat: int = 3600   # 1 hour — AI Studio text responses (chat/web/policy)

    model_config = SettingsConfigDict(
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def resolved_credentials_path(self) -> str:
        raw = self.google_application_credentials or os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "")
        if raw:
            p = Path(raw)
            if not p.is_absolute():
                base = Path(__file__).resolve().parents[2]
                candidate = (base / p).resolve()
                if candidate.is_file():
                    return str(candidate)
            elif p.is_file():
                return str(p)
        # Fallback check for service account json in backend folder
        backend_dir = Path(__file__).resolve().parents[2]
        for f in backend_dir.glob("*realestate*.json"):
            if f.is_file():
                return str(f)
        return ""


settings = Settings()

# Ensure GOOGLE_APPLICATION_CREDENTIALS is set in env ONLY if valid file exists on disk,
# otherwise remove it so Google SDKs can transparently use Application Default Credentials (ADC).
if settings.resolved_credentials_path and os.path.exists(settings.resolved_credentials_path):
    os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = settings.resolved_credentials_path
elif "GOOGLE_APPLICATION_CREDENTIALS" in os.environ and not os.path.exists(
    os.environ["GOOGLE_APPLICATION_CREDENTIALS"]
):
    del os.environ["GOOGLE_APPLICATION_CREDENTIALS"]
