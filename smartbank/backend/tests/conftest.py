"""Shared pytest fixtures. Run from the smartbank directory."""

from __future__ import annotations

import os
from pathlib import Path

TEST_DB = Path(__file__).resolve().parents[1] / f".pytest_smartbank_{os.getpid()}.db"

os.environ["ENVIRONMENT"] = "test"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB}"
os.environ["JWT_SECRET"] = "test-only-secret-with-at-least-32-characters"
os.environ.pop("SMARTBANK_SKIP_DEMO", None)
os.environ["UPLOAD_DIR"] = str(Path(__file__).resolve().parents[1] / ".pytest_uploads")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core.database import SessionLocal, init_db, session_scope  # noqa: E402
from app.core.rate_limit import reset_rate_limit  # noqa: E402
from app.main import app  # noqa: E402
from app.services.bootstrap import bootstrap_database, seed_demo_data  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def prepared_database():
    if TEST_DB.exists():
        try:
            TEST_DB.unlink()
        except OSError:
            TEST_DB.write_bytes(b"")
    init_db()
    with session_scope() as db:
        bootstrap_database(db)
        seed_demo_data(db)
    yield
    # The SQLAlchemy engine keeps Windows file handles open until process exit.
    # The next test session deletes the file at setup instead.


@pytest.fixture(autouse=True)
def clean_rate_limits():
    reset_rate_limit()
    yield
    reset_rate_limit()


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


def _login(client: TestClient, email: str, password: str) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert response.status_code == 200, response.text
    token = response.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def admin_headers(client):
    return _login(client, "super.admin@smartbank.demo", "Super@123456")


@pytest.fixture
def manager_headers(client):
    return _login(client, "manager@smartbank.demo", "Manager@123456")


@pytest.fixture
def officer_headers(client):
    return _login(client, "officer@smartbank.demo", "Officer@123456")


@pytest.fixture
def customer_headers(client):
    return _login(client, "customer@smartbank.demo", "Customer@123456")


@pytest.fixture
def db_session():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
