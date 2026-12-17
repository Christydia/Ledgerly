from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from pathlib import Path


def _load_dotenv(path: Path) -> None:
    """Minimal .env loader; existing environment variables always win."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


@dataclass(frozen=True)
class Settings:
    database_url: str
    session_secret: str
    environment: str = "development"
    init_db: bool = True
    bootstrap_admin_email: str = ""
    bootstrap_admin_password: str = ""
    session_ttl_seconds: int = 8 * 60 * 60
    max_upload_bytes: int = 10 * 1024 * 1024

    @property
    def is_production(self) -> bool:
        return self.environment.lower() in {"production", "prod"}

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @classmethod
    def from_env(cls, root: Path | None = None) -> "Settings":
        base = root or Path(__file__).resolve().parents[1]
        _load_dotenv(base / ".env")
        secret = os.environ.get("SESSION_SECRET", "").strip()
        environment = os.environ.get("APP_ENV", "development").strip().lower()
        if len(secret) < 32:
            if environment in {"production", "prod"}:
                raise RuntimeError("SESSION_SECRET must be at least 32 characters in production.")
            # Stable enough for a local development process; never used in production.
            secret = "dev-only-" + secrets.token_urlsafe(40)
        database_url = os.environ.get("DATABASE_URL", "").strip()
        if not database_url:
            if environment in {"production", "prod"}:
                raise RuntimeError("DATABASE_URL is required in production.")
            database_url = f"sqlite+pysqlite:///{base / 'data' / 'ledgerly.db'}"
        return cls(
            database_url=database_url,
            session_secret=secret,
            environment=os.environ.get("APP_ENV", "development").strip().lower(),
            init_db=os.environ.get("INIT_DB", "true").strip().lower() in {"1", "true", "yes"},
            bootstrap_admin_email=os.environ.get("BOOTSTRAP_ADMIN_EMAIL", "").strip().lower(),
            bootstrap_admin_password=os.environ.get("BOOTSTRAP_ADMIN_PASSWORD", ""),
            session_ttl_seconds=int(os.environ.get("SESSION_TTL_SECONDS", str(8 * 60 * 60))),
            max_upload_bytes=int(os.environ.get("MAX_UPLOAD_BYTES", str(10 * 1024 * 1024))),
        )
