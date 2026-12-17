"""Payment, receipt, gateway and refund schemas."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, Field

from .common import ORMModel


class PaymentCreate(BaseModel):
    loan_account_id: str
    amount: Decimal = Field(gt=0)
    payment_mode: str = Field(default="cash", pattern="^(cash|bank_transfer|upi|cheque|online|adjustment)$")
    paid_at: datetime | None = None
    note: str | None = None
    apply_advance: bool = True


class PaymentOut(ORMModel):
    id: str
    receipt_no: str
    loan_account_id: str
    customer_id: str
    amount: Decimal
    principal_component: Decimal
    interest_component: Decimal
    late_fee_component: Decimal
    advance_component: Decimal
    payment_mode: str
    gateway: str
    status: str
    paid_at: datetime
    refunded_amount: Decimal


class ReceiptOut(PaymentOut):
    customer_name: str | None = None
    account_no: str | None = None
    outstanding_after: Decimal | None = None


class RazorpayOrderCreate(BaseModel):
    loan_account_id: str
    amount: Decimal = Field(gt=0)


class RazorpayOrderOut(BaseModel):
    order_id: str
    key_id: str
    amount: int
    currency: str = "INR"
    receipt: str
    environment: str


class RazorpayVerifyRequest(BaseModel):
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str
    loan_account_id: str


class TransactionOut(ORMModel):
    id: str
    transaction_type: str
    gateway: str
    gateway_order_id: str | None = None
    gateway_payment_id: str | None = None
    amount: Decimal
    status: str
    signature_verified: bool
    created_at: datetime


class RefundCreate(BaseModel):
    payment_id: str
    amount: Decimal = Field(gt=0)
    reason: str | None = None
    gateway_refund_id: str | None = None


class ForeclosureRequest(BaseModel):
    loan_account_id: str
    interest_adjustment_days: int = Field(default=0, ge=0, le=365)
    fee: Decimal | None = None
    waive_fee: bool = False


class PrepaymentRequest(BaseModel):
    loan_account_id: str
    amount: Decimal = Field(gt=0)
    discount_rate: float | None = Field(default=None, ge=0, le=1)
