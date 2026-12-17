"""Loan product, application, approval and account schemas."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from .common import ORMModel


class LoanTypeOut(ORMModel):
    id: str
    code: str
    name: str
    description: str | None = None
    interest_rate: Decimal
    min_amount: Decimal
    max_amount: Decimal
    min_tenure_months: int
    max_tenure_months: int
    processing_fee_rate: Decimal
    is_active: bool


class ApplicationCreate(BaseModel):
    customer_id: str
    loan_type_id: str
    requested_amount: Decimal = Field(gt=0)
    tenure_months: int = Field(gt=0, le=480)
    purpose: str | None = None
    employment_type: str | None = None
    monthly_income: Decimal | None = Field(default=None, ge=0)
    existing_emi: Decimal = Field(default=Decimal("0"), ge=0)
    credit_score: int | None = Field(default=None, ge=300, le=900)
    submit: bool = True


class ApplicationUpdate(BaseModel):
    requested_amount: Decimal | None = Field(default=None, gt=0)
    tenure_months: int | None = Field(default=None, gt=0, le=480)
    purpose: str | None = None
    employment_type: str | None = None
    monthly_income: Decimal | None = None
    existing_emi: Decimal | None = None


class ApplicationOut(ORMModel):
    id: str
    application_no: str
    customer_id: str
    loan_type_id: str
    requested_amount: Decimal
    tenure_months: int
    interest_rate: Decimal
    status: str
    submitted_at: datetime | None = None
    created_at: datetime
    customer_name: str | None = None
    loan_type_name: str | None = None


class ApplicationDetailOut(ApplicationOut):
    purpose: str | None = None
    employment_type: str | None = None
    monthly_income: Decimal | None = None
    existing_emi: Decimal | None = None
    credit_score: int | None = None
    rejection_reason: str | None = None
    eligibility_snapshot: dict | None = None
    notes: list["NoteOut"] = []
    approvals: list["ApprovalOut"] = []
    account: "AccountOut | None" = None


class NoteCreate(BaseModel):
    note: str = Field(min_length=1, max_length=2000)


class NoteOut(ORMModel):
    id: str
    note: str
    author_id: str | None = None
    author_name: str | None = None
    created_at: datetime


class ApprovalCreate(BaseModel):
    decision: str = Field(pattern="^(approve|reject|request_documents)$")
    recommendation: str | None = None
    reason: str | None = None
    kyc_verified: bool = False
    documents_verified: bool = False
    credit_assessment: str | None = None
    approved_amount: Decimal | None = Field(default=None, gt=0)
    approved_rate: Decimal | None = Field(default=None, ge=0)
    approved_tenure_months: int | None = Field(default=None, gt=0, le=480)


class ApprovalOut(ORMModel):
    id: str
    decision: str
    level: str
    recommendation: str | None = None
    reason: str | None = None
    decided_at: datetime
    decided_by: str | None = None
    approved_amount: Decimal | None = None
    approved_rate: Decimal | None = None
    approved_tenure_months: int | None = None


class DisbursementCreate(BaseModel):
    amount: Decimal = Field(gt=0)
    reference_no: str = Field(min_length=3, max_length=80)
    mode: str = "bank_transfer"
    disbursed_at: datetime | None = None
    note: str | None = None


class AccountOut(ORMModel):
    id: str
    account_no: str
    application_id: str
    customer_id: str
    principal: Decimal
    interest_rate: Decimal
    tenure_months: int
    emi: Decimal
    outstanding_principal: Decimal
    status: str
    disbursed_at: datetime | None = None
    closed_at: datetime | None = None


class EmiScheduleOut(ORMModel):
    id: str
    installment_no: int
    due_date: date
    opening_principal: Decimal
    principal_component: Decimal
    interest_component: Decimal
    emi_amount: Decimal
    paid_amount: Decimal
    principal_paid: Decimal
    interest_paid: Decimal
    late_fee: Decimal
    late_fee_paid: Decimal
    status: str
    paid_at: datetime | None = None
    days_overdue: int = 0


class CalculationRequest(BaseModel):
    principal: Decimal = Field(gt=0)
    annual_rate: Decimal = Field(ge=0, le=100)
    tenure_months: int = Field(gt=0, le=480)


class EligibilityRequest(BaseModel):
    monthly_income: Decimal = Field(ge=0)
    existing_emi: Decimal = Field(default=Decimal("0"), ge=0)
    credit_score: int | None = Field(default=None, ge=300, le=900)
    employment_type: str | None = None
    employment_duration_months: int | None = Field(default=None, ge=0, le=600)
    requested_amount: Decimal = Field(gt=0)
    annual_rate: Decimal = Field(ge=0, le=100)
    tenure_months: int = Field(gt=0, le=480)
    target_dti: float | None = Field(default=None, ge=0.05, le=0.9)


class CalculationOut(BaseModel):
    monthly_emi: Decimal
    total_interest: Decimal
    total_repayment: Decimal
    principal: Decimal
    annual_rate: Decimal
    tenure_months: int
    schedule: list[dict] | None = None
    note: str = "Illustrative monthly reducing-balance calculation; excludes fees and charges."


class EligibilityOut(BaseModel):
    monthly_emi: Decimal
    debt_to_income: Decimal | None
    affordable_emi: Decimal
    eligible_amount: Decimal
    requested_amount: Decimal
    shortfall: Decimal
    max_tenure_months: int
    advisory_only: bool = True
    reasons: list[str]
    note: str = "Advisory estimate only. Authorized human review and bank policy determine approval."


ApplicationDetailOut.model_rebuild()
