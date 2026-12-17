"""Customer and document schemas."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, EmailStr, Field, field_validator

from .common import ORMModel


class CustomerBase(BaseModel):
    full_name: str = Field(min_length=2, max_length=150)
    email: EmailStr
    phone: str = Field(min_length=8, max_length=20)
    date_of_birth: date | None = None
    gender: str | None = Field(default=None, max_length=20)
    aadhaar_number: str | None = Field(default=None, max_length=20)
    pan_number: str | None = Field(default=None, max_length=20)
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = Field(default=None, max_length=100)
    state: str | None = Field(default=None, max_length=100)
    pincode: str | None = Field(default=None, max_length=10)
    employment_type: str | None = Field(default=None, max_length=40)
    employer_name: str | None = Field(default=None, max_length=150)
    employment_duration_months: int | None = Field(default=None, ge=0, le=600)
    monthly_income: Decimal | None = Field(default=None, ge=0)
    annual_income: Decimal | None = Field(default=None, ge=0)
    existing_emi: Decimal = Field(default=Decimal("0"), ge=0)
    existing_loans: int = Field(default=0, ge=0)
    credit_score: int | None = Field(default=None, ge=300, le=900)
    credit_history_notes: str | None = None
    kyc_status: str = Field(default="pending", pattern="^(pending|verified|rejected)$")

    @field_validator("full_name")
    @classmethod
    def trimmed(cls, value: str) -> str:
        return value.strip()


class CustomerCreate(CustomerBase):
    linked_user_id: str | None = None


class CustomerUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=150)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, min_length=8, max_length=20)
    date_of_birth: date | None = None
    gender: str | None = None
    aadhaar_number: str | None = None
    pan_number: str | None = None
    address_line1: str | None = None
    address_line2: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    employment_type: str | None = None
    employer_name: str | None = None
    employment_duration_months: int | None = None
    monthly_income: Decimal | None = None
    annual_income: Decimal | None = None
    existing_emi: Decimal | None = None
    existing_loans: int | None = None
    credit_score: int | None = None
    credit_history_notes: str | None = None
    kyc_status: str | None = None
    is_active: bool | None = None


class CustomerOut(ORMModel):
    id: str
    customer_code: str
    full_name: str
    email: EmailStr
    phone: str
    date_of_birth: date | None = None
    gender: str | None = None
    address_line1: str | None = None
    city: str | None = None
    state: str | None = None
    pincode: str | None = None
    employment_type: str | None = None
    employer_name: str | None = None
    monthly_income: Decimal | None = None
    annual_income: Decimal | None = None
    existing_emi: Decimal | None = None
    credit_score: int | None = None
    kyc_status: str
    is_active: bool
    created_at: datetime


class CustomerDetailOut(CustomerOut):
    aadhaar_masked: str | None = None
    pan_masked: str | None = None
    address_line2: str | None = None
    existing_loans: int
    employment_duration_months: int | None = None
    credit_history_notes: str | None = None
    documents: list["DocumentOut"] = []
    application_count: int = 0
    account_count: int = 0


class DocumentOut(ORMModel):
    id: str
    customer_id: str
    application_id: str | None = None
    document_type: str
    document_name: str
    mime_type: str
    file_size: int
    status: str
    expiry_date: date | None = None
    rejection_reason: str | None = None
    created_at: datetime
    reviewed_at: datetime | None = None


class DocumentReviewRequest(BaseModel):
    status: str = Field(pattern="^(verified|rejected)$")
    rejection_reason: str | None = None
    expiry_date: date | None = None


CustomerDetailOut.model_rebuild()
