from pydantic_settings import BaseSettings, SettingsConfigDict
from pathlib import Path

class Settings(BaseSettings):
    database_url: str = "postgresql+asyncpg://user:pass@localhost:5432/markom"
    jwt_secret: str = "change-me-32-chars-min"
    jwt_expiry: int = 864000  # 10 days, in seconds
    gcp_project_id: str = ""
    gcp_bucket_avatars: str = "markom-avatars"
    gcp_bucket_files: str = "markom-workplace-files"
    google_application_credentials: str = "./gcp-key.json"
    cors_origins: str = "http://localhost:8080,http://localhost:8081"
    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    resend_api_key: str = ""
    resend_from_email: str = "Markom Workplace <onboarding@resend.dev>"
    app_url: str = "http://localhost:8080"

    model_config = SettingsConfigDict(
        env_file=str(Path(__file__).resolve().parents[2] / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

settings = Settings()
