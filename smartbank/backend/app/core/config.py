"""Application configuration loaded from environment variables.

Secrets are never exposed to the frontend. The defaults are development-only;
production must override JWT_SECRET and the database URL.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    APP_NAME: str = "SmartBank API"
    ENVIRONMENT: str = "development"
    API_PREFIX: str = "/api/v1"

    # SQLite is a zero-setup local fallback. Production uses Supabase PostgreSQL.
    DATABASE_URL: str = "sqlite:///./smartbank.db"

    JWT_SECRET: str = "dev-only-change-this-secret-before-deployment"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_MINUTES: int = 15
    REFRESH_TOKEN_DAYS: int = 7
    VERIFICATION_TOKEN_HOURS: int = 24
    RESET_TOKEN_MINUTES: int = 30

    UPLOAD_DIR: str = "uploads"
    MAX_UPLOAD_MB: int = 10
    ALLOWED_DOCUMENT_TYPES: str = "application/pdf,image/png,image/jpeg,image/webp"

    ALLOWED_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3100,http://127.0.0.1:3100"
    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"

    # Optional provider integrations. Missing keys disable the integration safely.
    RAZORPAY_KEY_ID: str = ""
    RAZORPAY_KEY_SECRET: str = ""
    RAZORPAY_WEBHOOK_SECRET: str = ""
    RAZORPAY_ALLOW_LIVE: bool = False
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = "SmartBank <no-reply@smartbank.local>"

    # Configurable bank policy. These are illustrative defaults, not approval rules.
    TARGET_DTI_RATIO: float = 0.45
    LATE_FEE_FLAT: float = 100.0
    LATE_FEE_PER_DAY: float = 25.0
    LATE_FEE_MAX_PERCENT_OF_EMI: float = 0.10
    PREPAYMENT_DISCOUNT_RATE: float = 0.0
    FORECLOSURE_FEE: float = 0.0
    MIN_CREDIT_SCORE: int = 600

    @property
    def upload_path(self) -> Path:
        path = Path(self.UPLOAD_DIR)
        if not path.is_absolute():
            path = Path.cwd() / path
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def allowed_origins_list(self) -> list[str]:
        return [origin.strip() for origin in self.ALLOWED_ORIGINS.split(",") if origin.strip()]

    @property
    def is_production(self) -> bool:
        return self.ENVIRONMENT.lower() in {"production", "prod"}

    @property
    def is_sqlite(self) -> bool:
        return self.DATABASE_URL.startswith("sqlite")


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
