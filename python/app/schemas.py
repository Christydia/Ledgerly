from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from .security import validate_password_policy

Role = Literal["admin", "manager", "loan_officer", "auditor", "customer"]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=1024)


class BootstrapRequest(BaseModel):
    email: EmailStr
    password: str
    display_name: str = "Administrator"

    @field_validator("password")
    @classmethod
    def strong_password(cls, value: str) -> str:
        error = validate_password_policy(value)
        if error:
            raise ValueError(error)
        return value


class RegisterRequest(BootstrapRequest):
    full_name: str = ""


class UserOut(ORMModel):
    id: int
    email: str
    display_name: str
    role: str
    borrower_id: int | None = None
    active: bool


class BorrowerCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    phone: str | None = None
    credit_score: int | None = Field(default=None, ge=300, le=900)
    monthly_income: float | None = Field(default=None, ge=0)
    address: str | None = None


class BorrowerUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    phone: str | None = None
    credit_score: int | None = Field(default=None, ge=300, le=900)
    monthly_income: float | None = Field(default=None, ge=0)
    address: str | None = None


class BorrowerOut(ORMModel):
    id: int
    full_name: str
    email: str
    phone: str | None = None
    credit_score: int | None = None
    monthly_income: float | None = None
    created_at: datetime


class ProductCreate(BaseModel):
    code: str = Field(min_length=2, max_length=40, pattern=r"^[a-z0-9_-]+$")
    name: str = Field(min_length=2, max_length=120)
    description: str | None = None
    min_amount: float = Field(gt=0)
    max_amount: float = Field(gt=0)
    min_term_months: int = Field(gt=0)
    max_term_months: int = Field(gt=0)
    interest_rate: float = Field(ge=0, le=100)
    processing_fee_pct: float = Field(default=0, ge=0, le=50)
    active: bool = True

    @field_validator("max_amount")
    @classmethod
    def amount_band(cls, value: float, info: Any) -> float:
        minimum = info.data.get("min_amount")
        if minimum is not None and value < minimum:
            raise ValueError("max_amount must be greater than or equal to min_amount")
        return value

    @field_validator("max_term_months")
    @classmethod
    def term_band(cls, value: int, info: Any) -> int:
        minimum = info.data.get("min_term_months")
        if minimum is not None and value < minimum:
            raise ValueError("max_term_months must be greater than or equal to min_term_months")
        return value


class ProductOut(ORMModel):
    code: str
    name: str
    description: str | None = None
    min_amount: float
    max_amount: float
    min_term_months: int
    max_term_months: int
    interest_rate: float
    processing_fee_pct: float
    active: bool


class NewBorrowerInput(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    phone: str | None = None
    credit_score: int | None = Field(default=None, ge=300, le=900)
    monthly_income: float | None = Field(default=None, ge=0)


class LoanCreate(BaseModel):
    borrower_id: int | None = None
    new_borrower: NewBorrowerInput | None = None
    product_code: str | None = None
    principal: float = Field(gt=0)
    interest_rate: float | None = Field(default=None, ge=0, le=100)
    term_months: int = Field(gt=0, le=360)
    purpose: str | None = None

    @field_validator("purpose")
    @classmethod
    def clean_purpose(cls, value: str | None) -> str | None:
        cleaned = (value or "").strip()
        return cleaned or None


class DecisionRequest(BaseModel):
    action: Literal["approve", "reject", "default", "reactivate"]
    reason: str | None = None


class DisburseRequest(BaseModel):
    reference_number: str | None = None
    disbursed_amount: float | None = Field(default=None, gt=0)
    disbursement_date: datetime | None = None


class PaymentCreate(BaseModel):
    amount: float = Field(gt=0)
    method: Literal["upi", "bank_transfer", "card", "cash", "check", "razorpay"]
    note: str | None = None
    gateway_payment_id: str | None = None


class InstallmentOut(BaseModel):
    id: int
    installment_no: int
    due_date: datetime
    principal_component: float
    interest_component: float
    total_due: float
    amount_paid: float
    status: str
    paid_at: datetime | None = None


class PaymentOut(ORMModel):
    id: int
    loan_id: int
    amount: float
    method: str
    note: str | None = None
    gateway_payment_id: str | None = None
    paid_at: datetime


class LoanOut(BaseModel):
    id: int
    borrower_id: int
    borrower_name: str
    borrower_email: str
    product_code: str | None = None
    product_name: str | None = None
    principal: float
    interest_rate: float
    term_months: int
    purpose: str | None = None
    status: str
    start_date: datetime | None = None
    disbursed_at: datetime | None = None
    loan_account_number: str | None = None
    monthly_payment: float
    total_due: float
    total_paid: float
    outstanding: float
    next_due_date: datetime | None = None
    installments_paid: int
    documents_count: int
    manual_review: bool
    created_at: datetime


class DocumentOut(ORMModel):
    id: int
    loan_id: int
    borrower_id: int
    file_name: str
    mime_type: str
    size_bytes: int
    category: str
    verification_status: str
    review_note: str | None = None
    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    uploaded_at: datetime


class DocumentReviewRequest(BaseModel):
    decision: Literal["verified", "rejected"]
    note: str | None = None

    @model_validator(mode="after")
    def rejection_needs_note(self) -> "DocumentReviewRequest":
        if self.decision == "rejected" and not (self.note or "").strip():
            raise ValueError("A rejection reason is required.")
        return self


class NotificationOut(ORMModel):
    id: int
    title: str
    body: str
    link: str | None = None
    is_read: bool
    created_at: datetime


class StatementOut(BaseModel):
    generated_at: datetime
    loan: LoanOut
    borrower: BorrowerOut
    installments: list[InstallmentOut]
    payments: list[PaymentOut]
    totals: dict[str, float]


class RiskAssessmentOut(BaseModel):
    score: int
    level: str
    summary: str
    factors: list[dict[str, str]]
    recommendation: str
    suggested_rate: float


class DashboardOut(BaseModel):
    stats: dict[str, float | int]
    status_counts: dict[str, int]
    loans: list[LoanOut]
    recent_payments: list[PaymentOut]
    collections_by_month: list[dict[str, Any]]


class InsightsOut(BaseModel):
    headline: str
    insights: list[str]
    alerts: list[str]
