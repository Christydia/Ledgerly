"""Authentication and user profile schemas."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, EmailStr, Field, field_validator

from .common import ORMModel


class RegisterRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=150)
    email: EmailStr
    phone: str = Field(min_length=8, max_length=20)
    password: str = Field(min_length=12, max_length=72)
    confirm_password: str
    accept_terms: bool = True

    @field_validator("full_name")
    @classmethod
    def strip_name(cls, value: str) -> str:
        return value.strip()

    @field_validator("confirm_password")
    @classmethod
    def passwords_match(cls, value: str, info) -> str:
        if value != info.data.get("password"):
            raise ValueError("Passwords do not match")
        return value

    @field_validator("password")
    @classmethod
    def strong_password(cls, value: str) -> str:
        if not any(char.isupper() for char in value):
            raise ValueError("Password must include an uppercase letter")
        if not any(char.islower() for char in value):
            raise ValueError("Password must include a lowercase letter")
        if not any(char.isdigit() for char in value):
            raise ValueError("Password must include a number")
        if not any(not char.isalnum() for char in value):
            raise ValueError("Password must include a special character")
        return value


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1)
    remember_me: bool = False


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str
    password: str = Field(min_length=12, max_length=72)


class VerifyEmailRequest(BaseModel):
    token: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=12, max_length=72)


class ProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=150)
    phone: str | None = Field(default=None, min_length=8, max_length=20)


class RoleOut(ORMModel):
    id: str
    name: str
    description: str | None = None


class UserOut(ORMModel):
    id: str
    email: EmailStr
    full_name: str
    phone: str | None = None
    role: RoleOut
    is_active: bool
    is_verified: bool
    avatar_path: str | None = None
    last_login_at: datetime | None = None
    created_at: datetime


class LoginOut(BaseModel):
    """Login response. Refresh tokens are sent only in HttpOnly cookies."""

    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class LoginHistoryOut(ORMModel):
    id: str
    email_attempted: str
    succeeded: bool
    failure_reason: str | None = None
    ip_address: str | None = None
    occurred_at: datetime


class SessionOut(ORMModel):
    id: str
    expires_at: datetime
    revoked_at: datetime | None = None
    ip_address: str | None = None
    user_agent: str | None = None


class CustomerLink(BaseModel):
    customer_id: str
    customer_code: str
    full_name: str


class MeOut(BaseModel):
    user: UserOut
    customer: CustomerLink | None = None
    permissions: list[str]


class UserCreateRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=150)
    email: EmailStr
    phone: str | None = None
    password: str = Field(min_length=12, max_length=72)
    role: str
    is_active: bool = True
