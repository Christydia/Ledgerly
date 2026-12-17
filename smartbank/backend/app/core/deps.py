"""FastAPI dependencies for authentication, RBAC and request context."""

from __future__ import annotations

from collections.abc import Callable

import jwt
from fastapi import Depends, Request
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from . import roles
from .config import settings
from .database import get_db
from .errors import ForbiddenError, UnauthorizedError
from .security import decode_token

ACCESS_COOKIE = "sb_access"
REFRESH_COOKIE = "sb_refresh"

oauth2_scheme = OAuth2PasswordBearer(
    tokenUrl=f"{settings.API_PREFIX}/auth/login", auto_error=False, scheme_name="SmartBankAccess"
)


def client_ip(request: Request) -> str | None:
    """Only trust forwarded headers when TRUST_PROXY=1 is explicitly configured."""
    import os

    if os.getenv("TRUST_PROXY") == "1":
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


def _token_from_request(request: Request, bearer_token: str | None) -> str | None:
    if bearer_token:
        return bearer_token
    return request.cookies.get(ACCESS_COOKIE)


def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
    bearer_token: str | None = Depends(oauth2_scheme),
):
    from app.models import User

    token = _token_from_request(request, bearer_token)
    if not token:
        raise UnauthorizedError("Please sign in to continue")
    try:
        payload = decode_token(token, "access")
    except jwt.PyJWTError as exc:
        raise UnauthorizedError("Session is invalid or expired") from exc
    user = db.get(User, str(payload.get("sub", "")))
    if not user:
        raise UnauthorizedError("Account no longer exists")
    if not user.is_active:
        raise ForbiddenError("This account has been deactivated")
    request.state.user = user
    return user


def get_current_active_user(user=Depends(get_current_user)):
    if not user.is_active:
        raise ForbiddenError("This account has been deactivated")
    return user


def require_roles(*allowed: str) -> Callable:
    """Dependency factory restricting an endpoint to specific role names."""

    def dependency(user=Depends(get_current_active_user)):
        if user.role_name not in allowed:
            raise ForbiddenError("Your role cannot perform this action")
        return user

    return dependency


def require_permission(permission: str) -> Callable:
    """Dependency factory checking a role's permission code."""

    def dependency(user=Depends(get_current_active_user)):
        granted = roles.ROLE_PERMISSIONS.get(user.role_name, set())
        if permission not in granted:
            raise ForbiddenError(f"Missing required permission: {permission}")
        return user

    return dependency


def require_staff(user=Depends(get_current_active_user)):
    if user.role_name not in roles.STAFF_ROLES:
        raise ForbiddenError("Staff access required")
    return user


def require_customer(user=Depends(get_current_active_user)):
    if user.role_name != roles.CUSTOMER:
        raise ForbiddenError("Customer access required")
    return user


def get_customer_for_user(db: Session = Depends(get_db), user=Depends(get_current_active_user)):
    from app.models import Customer
    from .errors import NotFoundError

    customer = db.query(Customer).filter(Customer.user_id == user.id).first()
    if not customer:
        raise NotFoundError("Customer profile not linked to this account")
    return customer
