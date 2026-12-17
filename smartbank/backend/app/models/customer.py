"""Customer master records and KYC documents."""

from __future__ import annotations

from datetime import date, datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import UUIDModel

if TYPE_CHECKING:
    from .loan import LoanAccount, LoanApplication
    from .user import User


class Customer(UUIDModel):
    __tablename__ = "customers"
    __table_args__ = (
        Index("ix_customers_name", "full_name"),
        Index("ix_customers_status", "is_active", "kyc_status"),
    )

    customer_code: Mapped[str] = mapped_column(String(30), unique=True, nullable=False, index=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), unique=True)
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    date_of_birth: Mapped[date | None] = mapped_column(Date)
    gender: Mapped[str | None] = mapped_column(String(20))
    email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    phone: Mapped[str] = mapped_column(String(20), nullable=False)
    aadhaar_number: Mapped[str | None] = mapped_column(Text)  # Fernet encrypted at rest
    pan_number: Mapped[str | None] = mapped_column(Text)  # Fernet encrypted at rest
    address_line1: Mapped[str | None] = mapped_column(Text)
    address_line2: Mapped[str | None] = mapped_column(Text)
    city: Mapped[str | None] = mapped_column(String(100))
    state: Mapped[str | None] = mapped_column(String(100))
    pincode: Mapped[str | None] = mapped_column(String(10))
    employment_type: Mapped[str | None] = mapped_column(String(40))
    employer_name: Mapped[str | None] = mapped_column(String(150))
    employment_duration_months: Mapped[int | None] = mapped_column()
    monthly_income: Mapped[float | None] = mapped_column(Numeric(18, 2))
    annual_income: Mapped[float | None] = mapped_column(Numeric(18, 2))
    existing_emi: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    existing_loans: Mapped[int] = mapped_column(default=0, nullable=False)
    credit_score: Mapped[int | None] = mapped_column()
    credit_history_notes: Mapped[str | None] = mapped_column(Text)
    kyc_status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    user: Mapped["User | None"] = relationship(back_populates="customer", foreign_keys=[user_id])
    created_by_user: Mapped["User | None"] = relationship(foreign_keys=[created_by])
    documents: Mapped[list["CustomerDocument"]] = relationship(
        back_populates="customer", cascade="all, delete-orphan", order_by="CustomerDocument.created_at.desc()"
    )
    applications: Mapped[list["LoanApplication"]] = relationship(
        back_populates="customer", cascade="all, delete-orphan", order_by="LoanApplication.created_at.desc()"
    )
    accounts: Mapped[list["LoanAccount"]] = relationship(back_populates="customer")


class CustomerDocument(UUIDModel):
    __tablename__ = "customer_documents"
    __table_args__ = (Index("ix_documents_customer_type", "customer_id", "document_type"),)

    customer_id: Mapped[str] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True)
    application_id: Mapped[str | None] = mapped_column(ForeignKey("loan_applications.id", ondelete="SET NULL"))
    document_type: Mapped[str] = mapped_column(String(50), nullable=False)
    document_name: Mapped[str] = mapped_column(String(200), nullable=False)
    storage_path: Mapped[str] = mapped_column(Text, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size: Mapped[int] = mapped_column(nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), default="uploaded", nullable=False)
    expiry_date: Mapped[date | None] = mapped_column(Date)
    rejection_reason: Mapped[str | None] = mapped_column(Text)
    uploaded_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    customer: Mapped[Customer] = relationship(back_populates="documents")
    application: Mapped["LoanApplication | None"] = relationship(back_populates="documents")
