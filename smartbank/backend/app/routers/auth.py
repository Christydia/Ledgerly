"""Authentication, profile and session endpoints."""

from __future__ import annotations

import hashlib
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
from fastapi import APIRouter, Depends, File, Request, Response, UploadFile
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.core import roles as role_defs
from app.core.config import settings
from app.core.database import get_db
from app.core.deps import ACCESS_COOKIE, REFRESH_COOKIE, client_ip, get_current_active_user
from app.core.errors import ApiError, ConflictError, ForbiddenError, NotFoundError, UnauthorizedError
from app.core.rate_limit import check_rate_limit
from app.core.security import (
    create_access_token,
    create_email_token,
    create_refresh_token,
    decode_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.models import Customer, EmailToken, LoginHistory, RefreshToken, Role, User
from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginHistoryOut,
    LoginOut,
    LoginRequest,
    MeOut,
    ProfileUpdateRequest,
    RegisterRequest,
    ResetPasswordRequest,
    SessionOut,
    UserOut,
    VerifyEmailRequest,
)
from app.services.audit import record_audit
from app.services.notification import notify_user, send_email_message

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _issue_tokens(db: Session, user: User, request: Request, remember: bool = False) -> tuple[str, str, RefreshToken]:
    access = create_access_token(user.id, role=user.role_name)
    refresh = create_refresh_token(user.id)
    token = RefreshToken(
        user_id=user.id,
        token_hash=hash_token(refresh),
        expires_at=_utcnow() + timedelta(days=settings.REFRESH_TOKEN_DAYS * (2 if remember else 1)),
        ip_address=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    db.add(token)
    db.flush()
    return access, refresh, token


def _set_cookies(response: Response, access: str, refresh: str) -> None:
    common = {
        "httponly": True,
        "secure": settings.COOKIE_SECURE,
        "samesite": settings.COOKIE_SAMESITE,
        "path": "/",
    }
    response.set_cookie(ACCESS_COOKIE, access, max_age=settings.ACCESS_TOKEN_MINUTES * 60, **common)
    response.set_cookie(REFRESH_COOKIE, refresh, max_age=settings.REFRESH_TOKEN_DAYS * 86400, **common)


def _clear_cookies(response: Response) -> None:
    response.delete_cookie(ACCESS_COOKIE, path="/")
    response.delete_cookie(REFRESH_COOKIE, path="/")


def _login_history(db: Session, user: User | None, email: str, request: Request, success: bool, reason: str | None) -> None:
    db.add(
        LoginHistory(
            user_id=user.id if user else None,
            email_attempted=email.lower(),
            succeeded=success,
            failure_reason=reason,
            ip_address=client_ip(request),
            user_agent=request.headers.get("user-agent"),
        )
    )


def _next_customer_code(db: Session) -> str:
    count = db.query(Customer).count() + 1
    while db.query(Customer).filter(Customer.customer_code == f"SB-CUST-{count:04d}").first():
        count += 1
    return f"SB-CUST-{count:04d}"


@router.post("/register", response_model=MeOut, status_code=201)
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    normalized_email = str(payload.email).lower().strip()
    check_rate_limit(f"register:{client_ip(request)}", 8, 3600)
    if db.query(User).filter(User.email == normalized_email).first():
        raise ConflictError("An account with this email already exists")
    role = db.query(Role).filter(Role.name == role_defs.CUSTOMER).first()
    if not role:
        raise ApiError(500, "Customer role is not configured")

    user = User(
        email=normalized_email,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name,
        phone=payload.phone,
        role_id=role.id,
        is_active=True,
        is_verified=False,
    )
    db.add(user)
    db.flush()

    customer = Customer(
        customer_code=_next_customer_code(db),
        user_id=user.id,
        full_name=payload.full_name,
        email=normalized_email,
        phone=payload.phone,
        kyc_status="pending",
        is_active=True,
        created_by=user.id,
    )
    db.add(customer)
    db.flush()

    token = create_email_token(user.id, "email_verification")
    db.add(
        EmailToken(
            user_id=user.id,
            token_hash=hash_token(token),
            purpose="email_verification",
            expires_at=_utcnow() + timedelta(hours=settings.VERIFICATION_TOKEN_HOURS),
        )
    )
    notify_user(
        db,
        user.id,
        title="Verify your email",
        message="Use the verification link sent to your email to activate your SmartBank account.",
        category="account",
        action_url=f"/verify-email?token={token}",
    )
    record_audit(
        db,
        action="user.registered",
        entity_type="user",
        entity_id=user.id,
        actor=user,
        after={"email": normalized_email, "role": role.name},
        ip_address=client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    db.commit()
    send_email_message(
        normalized_email,
        "Verify your SmartBank account",
        f"Your verification token is: {token}\nOpen /verify-email?token=<token> in the app.",
    )
    return MeOut(
        user=UserOut.model_validate(user),
        customer={"customer_id": customer.id, "customer_code": customer.customer_code, "full_name": customer.full_name},
        permissions=sorted(role_defs.ROLE_PERMISSIONS[role_defs.CUSTOMER]),
    )


@router.post("/login", response_model=LoginOut)
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    email = str(payload.email).lower().strip()
    ip = client_ip(request) or "unknown"
    check_rate_limit(f"login:ip:{ip}", 20, 900)
    check_rate_limit(f"login:email:{email}", 8, 900)

    user = db.query(User).filter(User.email == email).first()
    if user and user.locked_until and user.locked_until > _utcnow():
        _login_history(db, user, email, request, False, "account_locked")
        db.commit()
        raise ForbiddenError("Account temporarily locked after repeated failed logins")

    if not user or not verify_password(payload.password, user.password_hash) or not user.is_active:
        if user:
            user.failed_login_attempts += 1
            if user.failed_login_attempts >= 5:
                user.locked_until = _utcnow() + timedelta(minutes=15)
        _login_history(db, user, email, request, False, "invalid_credentials" if user else "unknown_user")
        db.commit()
        raise UnauthorizedError("Invalid email or password")

    user.failed_login_attempts = 0
    user.locked_until = None
    user.last_login_at = _utcnow()
    access, refresh, _ = _issue_tokens(db, user, request, payload.remember_me)
    _login_history(db, user, email, request, True, None)
    record_audit(
        db,
        action="user.login",
        entity_type="user",
        entity_id=user.id,
        actor=user,
        ip_address=ip,
        user_agent=request.headers.get("user-agent"),
    )
    db.commit()
    _set_cookies(response, access, refresh)

    customer = db.query(Customer).filter(Customer.user_id == user.id).first()
    return LoginOut(
        access_token=access,
        expires_in=settings.ACCESS_TOKEN_MINUTES * 60,
        user=UserOut.model_validate(user),
    )


@router.post("/refresh", response_model=LoginOut)
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    token_value = request.cookies.get(REFRESH_COOKIE)
    if not token_value:
        raise UnauthorizedError("Refresh token is missing")
    try:
        payload = decode_token(token_value, "refresh")
    except jwt.PyJWTError as exc:
        raise UnauthorizedError("Refresh token is invalid or expired") from exc

    stored = db.query(RefreshToken).filter(RefreshToken.token_hash == hash_token(token_value)).first()
    if not stored or stored.revoked_at or stored.expires_at <= _utcnow():
        raise UnauthorizedError("Refresh session is no longer active")

    user = db.get(User, str(payload.get("sub", "")))
    if not user or not user.is_active:
        raise UnauthorizedError("Account is not active")

    stored.revoked_at = _utcnow()
    access, refresh_value, _ = _issue_tokens(db, user, request)
    db.commit()
    _set_cookies(response, access, refresh_value)

    return LoginOut(
        access_token=access,
        refresh_token=refresh_value,
        expires_in=settings.ACCESS_TOKEN_MINUTES * 60,
        user=UserOut.model_validate(user),
    )


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db), user=Depends(get_current_active_user)):
    token_value = request.cookies.get(REFRESH_COOKIE)
    if token_value:
        stored = db.query(RefreshToken).filter(RefreshToken.token_hash == hash_token(token_value)).first()
        if stored and stored.user_id == user.id:
            stored.revoked_at = _utcnow()
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)).update(
        {RefreshToken.revoked_at: _utcnow()}, synchronize_session=False
    )
    record_audit(db, action="user.logout", entity_type="user", entity_id=user.id, actor=user, ip_address=client_ip(request))
    db.commit()
    _clear_cookies(response)
    return {"message": "Signed out successfully"}


@router.get("/me", response_model=MeOut)
def me(db: Session = Depends(get_db), user=Depends(get_current_active_user)):
    customer = db.query(Customer).filter(Customer.user_id == user.id).first()
    return MeOut(
        user=UserOut.model_validate(user),
        customer=(
            {
                "customer_id": customer.id,
                "customer_code": customer.customer_code,
                "full_name": customer.full_name,
            }
            if customer
            else None
        ),
        permissions=sorted(role_defs.ROLE_PERMISSIONS.get(user.role_name, set())),
    )


@router.patch("/profile", response_model=UserOut)
def update_profile(payload: ProfileUpdateRequest, db: Session = Depends(get_db), user=Depends(get_current_active_user)):
    if payload.full_name:
        user.full_name = payload.full_name.strip()
    if payload.phone:
        user.phone = payload.phone
    customer = db.query(Customer).filter(Customer.user_id == user.id).first()
    if customer:
        if payload.full_name:
            customer.full_name = user.full_name
        if payload.phone:
            customer.phone = payload.phone
    db.commit()
    return UserOut.model_validate(user)


@router.post("/change-password")
def change_password(payload: ChangePasswordRequest, request: Request, db: Session = Depends(get_db), user=Depends(get_current_active_user)):
    if not verify_password(payload.current_password, user.password_hash):
        raise UnauthorizedError("Current password is incorrect")
    if payload.current_password == payload.new_password:
        raise ConflictError("New password must be different from the current password")
    user.password_hash = hash_password(payload.new_password)
    user.password_changed_at = _utcnow()
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)).update(
        {RefreshToken.revoked_at: _utcnow()}, synchronize_session=False
    )
    record_audit(db, action="user.password_changed", entity_type="user", entity_id=user.id, actor=user, ip_address=client_ip(request))
    db.commit()
    return {"message": "Password updated. Please sign in again."}


@router.post("/avatar")
async def upload_avatar(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user=Depends(get_current_active_user),
):
    allowed = {"image/png", "image/jpeg", "image/webp"}
    if file.content_type not in allowed:
        raise ApiError(400, "Only PNG, JPEG and WEBP images are allowed")
    content = await file.read()
    if len(content) > 3 * 1024 * 1024:
        raise ApiError(400, "Avatar must be smaller than 3 MB")
    ext = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}[file.content_type]
    directory = settings.upload_path / "avatars"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{user.id}{ext}"
    path.write_bytes(content)
    user.avatar_path = str(path.relative_to(settings.upload_path))
    db.commit()
    return {"avatar_path": user.avatar_path}


@router.post("/verify-email")
def verify_email(payload: VerifyEmailRequest, db: Session = Depends(get_db)):
    try:
        token_payload = decode_token(payload.token, "email_verification")
    except jwt.PyJWTError as exc:
        raise ApiError(400, "Verification token is invalid or expired") from exc
    user = db.get(User, str(token_payload.get("sub", "")))
    if not user:
        raise NotFoundError("Account not found")
    stored = db.query(EmailToken).filter(
        EmailToken.token_hash == hash_token(payload.token),
        EmailToken.purpose == "email_verification",
        EmailToken.consumed_at.is_(None),
    ).first()
    if not stored:
        raise ApiError(400, "Verification token was already used or is invalid")
    stored.consumed_at = _utcnow()
    user.is_verified = True
    db.commit()
    return {"message": "Email verified successfully"}


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, request: Request, db: Session = Depends(get_db)):
    email = str(payload.email).lower().strip()
    check_rate_limit(f"forgot:{client_ip(request)}", 5, 3600)
    user = db.query(User).filter(User.email == email).first()
    if user:
        token = create_email_token(user.id, "password_reset")
        db.add(
            EmailToken(
                user_id=user.id,
                token_hash=hash_token(token),
                purpose="password_reset",
                expires_at=_utcnow() + timedelta(minutes=settings.RESET_TOKEN_MINUTES),
            )
        )
        db.commit()
        send_email_message(email, "Reset your SmartBank password", f"Your password reset token is: {token}")
    # Always return the same response to avoid account enumeration.
    return {"message": "If an account exists, a reset link has been sent."}


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    try:
        token_payload = decode_token(payload.token, "password_reset")
    except jwt.PyJWTError as exc:
        raise ApiError(400, "Reset token is invalid or expired") from exc
    user = db.get(User, str(token_payload.get("sub", "")))
    stored = db.query(EmailToken).filter(
        EmailToken.token_hash == hash_token(payload.token),
        EmailToken.purpose == "password_reset",
        EmailToken.consumed_at.is_(None),
        EmailToken.expires_at > _utcnow(),
    ).first()
    if not user or not stored:
        raise ApiError(400, "Reset token is invalid or expired")
    user.password_hash = hash_password(payload.password)
    user.password_changed_at = _utcnow()
    user.failed_login_attempts = 0
    user.locked_until = None
    stored.consumed_at = _utcnow()
    db.query(RefreshToken).filter(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)).update(
        {RefreshToken.revoked_at: _utcnow()}, synchronize_session=False
    )
    db.commit()
    return {"message": "Password reset successfully. You can now sign in."}


@router.get("/login-history", response_model=list[LoginHistoryOut])
def login_history(db: Session = Depends(get_db), user=Depends(get_current_active_user)):
    return (
        db.query(LoginHistory)
        .filter(LoginHistory.user_id == user.id)
        .order_by(LoginHistory.occurred_at.desc())
        .limit(100)
        .all()
    )


@router.get("/sessions", response_model=list[SessionOut])
def sessions(db: Session = Depends(get_db), user=Depends(get_current_active_user)):
    return (
        db.query(RefreshToken)
        .filter(RefreshToken.user_id == user.id, RefreshToken.expires_at > _utcnow())
        .order_by(RefreshToken.created_at.desc())
        .all()
    )


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: str, db: Session = Depends(get_db), user=Depends(get_current_active_user)):
    session = db.get(RefreshToken, session_id)
    if not session or session.user_id != user.id:
        raise NotFoundError("Session not found")
    session.revoked_at = _utcnow()
    db.commit()
    return {"message": "Session revoked"}
