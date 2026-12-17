from __future__ import annotations

from datetime import timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import Settings
from ..models import Borrower, User, utcnow
from ..schemas import BootstrapRequest, LoginRequest, RegisterRequest, UserOut
from ..security import (
    SESSION_COOKIE,
    Security,
    SecurityDependencies,
    client_fingerprint,
    hash_password,
    validate_password_policy,
    verify_password,
)
from ..service import LoanService


def make_router(
    deps: SecurityDependencies, settings: Settings, security: Security
) -> APIRouter:
    router = APIRouter(prefix="/api/auth", tags=["auth"])

    def get_service(request: Request, db: Session = Depends(deps.get_db)) -> LoanService:
        return LoanService(db, getattr(request.app.state, "settings", settings))

    def set_cookie(response: Response, token: str) -> None:
        response.set_cookie(
            SESSION_COOKIE,
            token,
            max_age=settings.session_ttl_seconds,
            httponly=True,
            samesite="lax",
            secure=settings.is_production,
            path="/",
        )

    @router.get("/bootstrap")
    def bootstrap_status(db: Session = Depends(deps.get_db)) -> dict[str, bool]:
        has_admin = db.scalar(select(User.id).where(User.role == "admin").limit(1)) is not None
        return {
            "available": not has_admin,
            "allowed": not settings.is_production or bool(settings.bootstrap_admin_email),
        }

    @router.post("/bootstrap", response_model=UserOut, status_code=status.HTTP_201_CREATED)
    def bootstrap(payload: BootstrapRequest, svc: LoanService = Depends(get_service)) -> User:
        if settings.is_production and not settings.bootstrap_admin_email:
            raise HTTPException(403, "Bootstrap is disabled in production.")
        email = str(payload.email).strip().lower()
        if settings.is_production and email != settings.bootstrap_admin_email:
            raise HTTPException(403, "Only the configured bootstrap administrator can be created.")
        if svc.db.scalar(select(User.id).where(User.role == "admin").limit(1)):
            raise HTTPException(409, "An administrator already exists.")
        user = User(
            email=email,
            display_name=payload.display_name.strip() or "Administrator",
            password_hash=hash_password(payload.password),
            role="admin",
            active=True,
        )
        svc.db.add(user)
        svc.audit(None, "auth.bootstrap", f"user:{email}", "First administrator created.")
        svc.db.flush()
        return user

    @router.post("/login")
    def login(
        payload: LoginRequest,
        request: Request,
        response: Response,
        svc: LoanService = Depends(get_service),
    ) -> dict[str, object]:
        email = str(payload.email).strip().lower()
        fingerprint = client_fingerprint(request)
        if security.throttle.is_throttled(fingerprint):
            raise HTTPException(429, "Too many sign-in attempts. Try again shortly.")

        user = svc.db.scalar(select(User).where(func.lower(User.email) == email))
        now = utcnow()
        locked_until = user.locked_until if user else None
        if locked_until and locked_until.tzinfo is None:
            # SQLite drops tzinfo; Postgres timestamptz keeps it.
            locked_until = locked_until.replace(tzinfo=timezone.utc)
        if locked_until and locked_until > now:
            raise HTTPException(423, "Account temporarily locked after repeated failed sign-ins.")
        valid = bool(user and user.active and verify_password(payload.password, user.password_hash))
        if not valid:
            if user:
                user.failed_attempts = (user.failed_attempts or 0) + 1
                if user.failed_attempts >= 5:
                    user.locked_until = now + timedelta(minutes=15)
                # The error response rolls back the request transaction, so
                # persist the security state explicitly before returning 401.
                svc.db.commit()
            raise HTTPException(401, "Invalid email or password.")

        security.throttle.clear(fingerprint)
        user.failed_attempts = 0
        user.locked_until = None
        user.last_login_at = now
        svc.audit(user, "auth.login", f"user:{user.id}", "Signed in.", fingerprint)
        token = security.tokens.issue(user)
        set_cookie(response, token)
        return {"user": UserOut.model_validate(user).model_dump()}

    @router.post("/logout")
    def logout(
        response: Response,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> dict[str, bool]:
        svc.audit(user, "auth.logout", f"user:{user.id}", "Signed out.")
        response.delete_cookie(SESSION_COOKIE, path="/")
        return {"ok": True}

    @router.get("/me", response_model=UserOut)
    def me(user: User = Depends(deps.current_user)) -> User:
        return user

    @router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
    def register(payload: RegisterRequest, svc: LoanService = Depends(get_service)) -> User:
        error = validate_password_policy(payload.password)
        if error:
            raise HTTPException(400, error)
        email = str(payload.email).strip().lower()
        if svc.db.scalar(select(User).where(func.lower(User.email) == email)):
            raise HTTPException(409, "An account with this email already exists.")
        borrower = Borrower(
            full_name=(payload.full_name or payload.display_name).strip(),
            email=email,
        )
        svc.db.add(borrower)
        svc.db.flush()
        user = User(
            email=email,
            display_name=(payload.display_name or borrower.full_name).strip(),
            password_hash=hash_password(payload.password),
            role="customer",
            borrower_id=borrower.id,
            active=True,
        )
        svc.db.add(user)
        svc.db.flush()
        svc.audit(user, "auth.register", f"user:{user.id}", "Customer self-registered.")
        svc.notify(
            title="Welcome to Ledgerly",
            body="Your account is ready. Submit an application whenever you need credit.",
            link="/loans",
            borrower_id=borrower.id,
        )
        svc.db.flush()
        return user

    return router
