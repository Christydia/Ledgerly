"""Loan products, applications, approvals, accounts and repayment schedules."""

from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Index, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import UUIDModel

if TYPE_CHECKING:
    from .customer import Customer, CustomerDocument
    from .payment import Payment


class LoanType(UUIDModel):
    __tablename__ = "loan_types"

    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    interest_rate: Mapped[float] = mapped_column(Numeric(6, 3), nullable=False)
    min_amount: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    max_amount: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    min_tenure_months: Mapped[int] = mapped_column(nullable=False)
    max_tenure_months: Mapped[int] = mapped_column(nullable=False)
    processing_fee_rate: Mapped[float] = mapped_column(Numeric(6, 3), default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)

    applications: Mapped[list["LoanApplication"]] = relationship(back_populates="loan_type")


class LoanApplication(UUIDModel):
    __tablename__ = "loan_applications"
    __table_args__ = (
        Index("ix_applications_customer_status", "customer_id", "status"),
        Index("ix_applications_status_submitted", "status", "submitted_at"),
    )

    application_no: Mapped[str] = mapped_column(String(30), unique=True, nullable=False, index=True)
    customer_id: Mapped[str] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), nullable=False)
    loan_type_id: Mapped[str] = mapped_column(ForeignKey("loan_types.id"), nullable=False)
    requested_amount: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    tenure_months: Mapped[int] = mapped_column(nullable=False)
    interest_rate: Mapped[float] = mapped_column(Numeric(6, 3), nullable=False)
    purpose: Mapped[str | None] = mapped_column(Text)
    employment_type: Mapped[str | None] = mapped_column(String(40))
    monthly_income: Mapped[float | None] = mapped_column(Numeric(18, 2))
    existing_emi: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    credit_score: Mapped[int | None] = mapped_column()
    status: Mapped[str] = mapped_column(String(30), default="draft", nullable=False)
    eligibility_snapshot: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rejection_reason: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    customer: Mapped["Customer"] = relationship(back_populates="applications")
    loan_type: Mapped[LoanType] = relationship(back_populates="applications")
    documents: Mapped[list["CustomerDocument"]] = relationship(back_populates="application")
    notes: Mapped[list["ApplicationNote"]] = relationship(
        back_populates="application", cascade="all, delete-orphan", order_by="ApplicationNote.created_at.desc()"
    )
    approvals: Mapped[list["LoanApproval"]] = relationship(
        back_populates="application", cascade="all, delete-orphan", order_by="LoanApproval.created_at.desc()"
    )
    account: Mapped["LoanAccount | None"] = relationship(back_populates="application", uselist=False)


class ApplicationNote(UUIDModel):
    __tablename__ = "application_notes"

    application_id: Mapped[str] = mapped_column(
        ForeignKey("loan_applications.id", ondelete="CASCADE"), nullable=False, index=True
    )
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    note: Mapped[str] = mapped_column(Text, nullable=False)
    is_internal: Mapped[bool] = mapped_column(default=True, nullable=False)

    application: Mapped[LoanApplication] = relationship(back_populates="notes")


class LoanApproval(UUIDModel):
    """One immutable decision event; a full trail is kept for every action."""

    __tablename__ = "loan_approvals"

    application_id: Mapped[str] = mapped_column(
        ForeignKey("loan_applications.id", ondelete="CASCADE"), nullable=False, index=True
    )
    decision: Mapped[str] = mapped_column(String(20), nullable=False)  # approve | reject | request_documents
    level: Mapped[str] = mapped_column(String(20), default="officer", nullable=False)  # officer | manager
    recommendation: Mapped[str | None] = mapped_column(Text)
    reason: Mapped[str | None] = mapped_column(Text)
    kyc_verified: Mapped[bool] = mapped_column(default=False, nullable=False)
    documents_verified: Mapped[bool] = mapped_column(default=False, nullable=False)
    credit_assessment: Mapped[str | None] = mapped_column(Text)
    approved_amount: Mapped[float | None] = mapped_column(Numeric(18, 2))
    approved_rate: Mapped[float | None] = mapped_column(Numeric(6, 3))
    approved_tenure_months: Mapped[int | None] = mapped_column()
    decided_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    application: Mapped[LoanApplication] = relationship(back_populates="approvals")


class LoanAccount(UUIDModel):
    __tablename__ = "loan_accounts"
    __table_args__ = (Index("ix_accounts_customer_status", "customer_id", "status"),)

    account_no: Mapped[str] = mapped_column(String(30), unique=True, nullable=False, index=True)
    application_id: Mapped[str] = mapped_column(
        ForeignKey("loan_applications.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    customer_id: Mapped[str] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), nullable=False)
    principal: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    interest_rate: Mapped[float] = mapped_column(Numeric(6, 3), nullable=False)
    tenure_months: Mapped[int] = mapped_column(nullable=False)
    emi: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    outstanding_principal: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    total_interest: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False)
    disbursed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closure_amount: Mapped[float | None] = mapped_column(Numeric(18, 2))

    application: Mapped[LoanApplication] = relationship(back_populates="account")
    customer: Mapped["Customer"] = relationship(back_populates="accounts")
    disbursement: Mapped["LoanDisbursement | None"] = relationship(
        back_populates="account", uselist=False, cascade="all, delete-orphan"
    )
    schedules: Mapped[list["EmiSchedule"]] = relationship(
        back_populates="account", cascade="all, delete-orphan", order_by="EmiSchedule.installment_no"
    )
    payments: Mapped[list["Payment"]] = relationship(back_populates="account", order_by="Payment.paid_at")


class LoanDisbursement(UUIDModel):
    __tablename__ = "loan_disbursements"

    loan_account_id: Mapped[str] = mapped_column(
        ForeignKey("loan_accounts.id", ondelete="CASCADE"), unique=True, nullable=False, index=True
    )
    amount: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    reference_no: Mapped[str] = mapped_column(String(80), nullable=False)
    mode: Mapped[str] = mapped_column(String(30), default="bank_transfer", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="confirmed", nullable=False)
    disbursed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    confirmed_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    note: Mapped[str | None] = mapped_column(Text)

    account: Mapped[LoanAccount] = relationship(back_populates="disbursement")


class EmiSchedule(UUIDModel):
    __tablename__ = "emi_schedules"
    __table_args__ = (Index("ix_emi_account_due", "loan_account_id", "due_date"),)

    loan_account_id: Mapped[str] = mapped_column(
        ForeignKey("loan_accounts.id", ondelete="CASCADE"), nullable=False
    )
    installment_no: Mapped[int] = mapped_column(nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    opening_principal: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    principal_component: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    interest_component: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    emi_amount: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    paid_amount: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    principal_paid: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    interest_paid: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    late_fee: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    late_fee_paid: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    account: Mapped[LoanAccount] = relationship(back_populates="schedules")
