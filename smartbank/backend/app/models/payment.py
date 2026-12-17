"""Payments, gateway transactions and refunds."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import UUIDModel

if TYPE_CHECKING:
    from .loan import EmiSchedule, LoanAccount


class Payment(UUIDModel):
    __tablename__ = "payments"
    __table_args__ = (
        Index("ix_payments_account_paid", "loan_account_id", "paid_at"),
        Index("ix_payments_gateway_id", "gateway_payment_id"),
    )

    receipt_no: Mapped[str] = mapped_column(String(30), unique=True, nullable=False, index=True)
    loan_account_id: Mapped[str] = mapped_column(
        ForeignKey("loan_accounts.id", ondelete="CASCADE"), nullable=False
    )
    schedule_id: Mapped[str | None] = mapped_column(ForeignKey("emi_schedules.id", ondelete="SET NULL"))
    customer_id: Mapped[str] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), nullable=False)
    amount: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    principal_component: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    interest_component: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    late_fee_component: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    advance_component: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)
    payment_mode: Mapped[str] = mapped_column(String(30), nullable=False)
    gateway: Mapped[str] = mapped_column(String(30), default="internal", nullable=False)
    gateway_payment_id: Mapped[str | None] = mapped_column(String(120), unique=True)
    gateway_order_id: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(20), default="confirmed", nullable=False)
    paid_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    recorded_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    note: Mapped[str | None] = mapped_column(Text)
    refunded_amount: Mapped[float] = mapped_column(Numeric(18, 2), default=0, nullable=False)

    account: Mapped["LoanAccount"] = relationship(back_populates="payments")
    schedule: Mapped["EmiSchedule | None"] = relationship()
    transactions: Mapped[list["Transaction"]] = relationship(back_populates="payment", cascade="all, delete-orphan")
    refunds: Mapped[list["Refund"]] = relationship(back_populates="payment", cascade="all, delete-orphan")


class Transaction(UUIDModel):
    __tablename__ = "transactions"
    __table_args__ = (
        Index("ix_transactions_order", "gateway_order_id"),
        Index("ix_transactions_event", "event_id"),
    )

    payment_id: Mapped[str | None] = mapped_column(ForeignKey("payments.id", ondelete="SET NULL"))
    transaction_type: Mapped[str] = mapped_column(String(30), nullable=False)  # order|capture|failure|refund
    gateway: Mapped[str] = mapped_column(String(30), default="razorpay", nullable=False)
    gateway_order_id: Mapped[str | None] = mapped_column(String(120))
    gateway_payment_id: Mapped[str | None] = mapped_column(String(120))
    amount: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    currency: Mapped[str] = mapped_column(String(10), default="INR", nullable=False)
    status: Mapped[str] = mapped_column(String(30), nullable=False)
    event_id: Mapped[str | None] = mapped_column(String(120), unique=True)
    signature_verified: Mapped[bool] = mapped_column(default=False, nullable=False)
    payload: Mapped[dict | None] = mapped_column(JSON)

    payment: Mapped["Payment | None"] = relationship(back_populates="transactions")


class Refund(UUIDModel):
    __tablename__ = "refunds"

    payment_id: Mapped[str] = mapped_column(ForeignKey("payments.id", ondelete="CASCADE"), nullable=False)
    amount: Mapped[float] = mapped_column(Numeric(18, 2), nullable=False)
    reason: Mapped[str | None] = mapped_column(Text)
    gateway_refund_id: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(20), default="processed", nullable=False)
    processed_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    processed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    payment: Mapped[Payment] = relationship(back_populates="refunds")
