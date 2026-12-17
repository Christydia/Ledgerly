from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _load_dotenv(env_path: Path) -> None:
    """Load simple KEY=VALUE pairs from a .env file without overriding existing env vars."""
    if not env_path.is_file():
        return

    for raw_line in env_path.read_text(encoding='utf-8').splitlines():
        line = raw_line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


@dataclass(frozen=True)
class Settings:
    """Runtime configuration for the Ledgerly FastAPI service."""

    supabase_url: str
    supabase_key: str
    supabase_bucket: str
    local_db_path: Path
    local_upload_dir: Path
    max_upload_bytes: int = 10 * 1024 * 1024  # 10 MB
    backend_api_token: str = ''
    environment: str = 'development'

    @property
    def storage_mode(self) -> str:
        return 'supabase' if (self.supabase_url and self.supabase_key) else 'local'

    @classmethod
    def from_env(cls, root_dir: Path | None = None) -> 'Settings':
        base_dir = root_dir or Path(__file__).resolve().parents[2]
        _load_dotenv(base_dir / '.env')
        backend_dir = base_dir / 'backend'
        settings = cls(
            supabase_url=os.environ.get('SUPABASE_URL', '').strip(),
            supabase_key=os.environ.get('SUPABASE_SERVICE_ROLE_KEY', '').strip(),
            supabase_bucket=os.environ.get('SUPABASE_BUCKET', 'loan-documents').strip() or 'loan-documents',
            local_db_path=Path(os.environ.get('LOCAL_DB_PATH', str(backend_dir / 'data' / 'ledgerly.db'))),
            local_upload_dir=Path(os.environ.get('LOCAL_UPLOAD_DIR', str(backend_dir / 'uploads'))),
            backend_api_token=os.environ.get('BACKEND_API_TOKEN', '').strip(),
            environment=os.environ.get('APP_ENV', 'development').strip().lower(),
        )
        if settings.environment == 'production':
            if settings.storage_mode != 'supabase':
                raise RuntimeError('Production requires Supabase storage; local SQLite is not accepted.')
            if len(settings.backend_api_token) < 32:
                raise RuntimeError('Production requires a 32-character BACKEND_API_TOKEN.')
        return settings
