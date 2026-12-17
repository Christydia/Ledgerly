from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from .config import Settings
from .db import get_db, make_session_factory
from .models import User

# Deliberately distinct from the Next.js app's cookie so both services can run
# side-by-side on the same host without sharing or overwriting sessions.
SESSION_COOKIE = "ledgerly_python_session"
ROLES = ("admin", "manager", "loan_officer", "auditor", "customer")
STAFF_ROLES = ("admin", "manager", "loan_officer", "auditor")
WRITE_ROLES = ("admin", "manager", "loan_officer")
DECISION_ROLES = ("admin", "manager")


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    key = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32, maxmem=64 * 1024 * 1024)
    return f"scrypt${salt.hex()}${key.hex()}"


def verify_password(password: str, encoded: str) -> bool:
    try:
        scheme, salt_hex, key_hex = encoded.split("$", 2)
        if scheme != "scrypt":
            return False
        candidate = hashlib.scrypt(
            password.encode(),
            salt=bytes.fromhex(salt_hex),
            n=2**14,
            r=8,
            p=1,
            dklen=32,
            maxmem=64 * 1024 * 1024,
        )
        return hmac.compare_digest(candidate.hex(), key_hex)
    except (ValueError, TypeError):
        return False


def validate_password_policy(password: str) -> str | None:
    if len(password) < 12:
        return "Password must be at least 12 characters long."
    if not re.search(r"[A-Z]", password):
        return "Password must contain an upper-case letter."
    if not re.search(r"[a-z]", password):
        return "Password must contain a lower-case letter."
    if not re.search(r"\d", password):
        return "Password must contain a number."
    if not re.search(r"[^A-Za-z0-9]", password):
        return "Password must contain a symbol."
    return None


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


class TokenManager:
    def __init__(self, secret: str, ttl_seconds: int) -> None:
        self._secret = secret.encode()
        self._ttl = ttl_seconds

    def issue(self, user: User) -> str:
        payload = {
            "sub": str(user.id),
            "email": user.email,
            "role": user.role,
            "borrower_id": user.borrower_id,
            "exp": int(time.time()) + self._ttl,
            "iat": int(time.time()),
        }
        raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode()
        body = _b64encode(raw)
        signature = _b64encode(hmac.new(self._secret, body.encode(), hashlib.sha256).digest())
        return f"{body}.{signature}"

    def decode(self, token: str | None) -> dict[str, Any] | None:
        if not token or "." not in token:
            return None
        body, signature = token.rsplit(".", 1)
        expected = _b64encode(hmac.new(self._secret, body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(signature, expected):
            return None
        try:
            payload = json.loads(_b64decode(body))
        except (ValueError, UnicodeDecodeError):
            return None
        if not isinstance(payload, dict) or int(payload.get("exp", 0)) <= int(time.time()):
            return None
        if payload.get("role") not in ROLES:
            return None
        return payload


@dataclass
class SecurityDependencies:
    get_db: Callable[[], Iterator[Session]]
    current_user: Callable[..., User]
    require_roles: Callable[..., Callable[..., User]]


class LoginThrottle:
    """Small in-process throttle; authoritative lockout lives in the users table."""

    def __init__(self) -> None:
        self._attempts: dict[str, tuple[int, float]] = {}
        self._lock = threading.Lock()

    def is_throttled(self, key: str, max_attempts: int = 20, window: int = 300) -> bool:
        now = time.time()
        with self._lock:
            count, reset_at = self._attempts.get(key, (0, 0))
            if reset_at <= now:
                count, reset_at = 0, now + window
            count += 1
            self._attempts[key] = (count, reset_at)
            if len(self._attempts) > 5000:
                self._attempts.clear()
            return count > max_attempts

    def clear(self, key: str) -> None:
        with self._lock:
            self._attempts.pop(key, None)


class Security:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.tokens = TokenManager(settings.session_secret, settings.session_ttl_seconds)
        self.throttle = LoginThrottle()

    def _unauthorized(self) -> HTTPException:
        return HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Cookie"},
        )

    def make_dependencies(self, session_factory: Any) -> SecurityDependencies:
        """Bind the auth dependencies to a session factory for one app instance."""

        def get_db_dep(request: Request) -> Iterator[Session]:
            db = session_factory()
            request.state.db = db
            try:
                yield db
            finally:
                db.close()

        def current_user(request: Request, db: Session = Depends(get_db_dep)) -> User:
            payload = self.tokens.decode(request.cookies.get(SESSION_COOKIE))
            if not payload:
                raise self._unauthorized()
            try:
                user_id = int(payload["sub"])
            except (KeyError, TypeError, ValueError):
                raise self._unauthorized()
            user = db.get(User, user_id)
            if not user or not user.active:
                raise self._unauthorized()
            return user

        def require_roles(*allowed: str) -> Callable[..., User]:
            def dependency(user: User = Depends(current_user)) -> User:
                if user.role not in allowed:
                    raise HTTPException(status_code=403, detail="Your role cannot perform this action.")
                return user

            return dependency

        return SecurityDependencies(get_db=get_db_dep, current_user=current_user, require_roles=require_roles)


def client_fingerprint(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    raw = forwarded or request.headers.get("x-real-ip") or (request.client.host if request.client else "")
    agent = request.headers.get("user-agent", "")
    return hashlib.sha256(f"{raw}|{agent}".encode()).hexdigest()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)
