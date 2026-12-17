"""Payments, gateway test mode, refunds and transaction ledger."""

from __future__ import annotations

import json
from decimal import Decimal

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_active_user, require_permission
from app.core.errors import ApiError
from app.models import Customer, LoanAccount, Payment, Transaction, User
from app.schemas.payment import (
    ForeclosureRequest,
    PaymentCreate,
    PaymentOut,
    PrepaymentRequest,
    RazorpayOrderCreate,
    RazorpayOrderOut,
    RazorpayVerifyRequest,
    ReceiptOut,
    RefundCreate,
    TransactionOut,
)
from app.services import finance, payment_service

router = APIRouter(prefix="/payments", tags=["Payments"])


@router.post("", response_model=PaymentOut, status_code=201)
def record_payment(
    payload: PaymentCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("payments.write")),
):
    return payment_service.record_payment(db, user, payload)


@router.get("", response_model=list[PaymentOut])
def list_payments(
    account_id: str | None = Query(default=None),
    customer_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("payments.read")),
):
    query = db.query(Payment)
    if account_id:
        query = query.filter(Payment.loan_account_id == account_id)
    if customer_id:
        query = query.filter(Payment.customer_id == customer_id)
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        query = query.filter(Payment.customer_id == own.id if own else Payment.id.is_(None))
    return query.order_by(Payment.paid_at.desc()).limit(limit).all()


@router.get("/transactions", response_model=list[TransactionOut])
def transactions(
    limit: int = Query(default=100, ge=1, le=300),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("payments.read")),
):
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        account_ids = [row[0] for row in db.query(LoanAccount.id).filter(LoanAccount.customer_id == own.id if own else LoanAccount.id.is_(None))]
        return (
            db.query(Transaction)
            .filter(Transaction.payment_id.in_(db.query(Payment.id).filter(Payment.loan_account_id.in_(account_ids))))
            .order_by(Transaction.created_at.desc())
            .limit(limit)
            .all()
        )
    return db.query(Transaction).order_by(Transaction.created_at.desc()).limit(limit).all()


@router.post("/razorpay/order", response_model=RazorpayOrderOut)
def create_order(
    payload: RazorpayOrderCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("payments.write")),
):
    return RazorpayOrderOut.model_validate(payment_service.create_razorpay_order(db, user, payload))


@router.post("/razorpay/verify", response_model=PaymentOut)
def verify_payment(
    payload: RazorpayVerifyRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("payments.write")),
):
    return PaymentOut.model_validate(payment_service.verify_gateway_payment(db, user, payload))


@router.post("/razorpay/webhook")
async def razorpay_webhook(request: Request, db: Session = Depends(get_db)):
    raw = await request.body()
    signature = request.headers.get("x-razorpay-signature")
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ApiError(400, "Invalid webhook payload") from exc
    return payment_service.process_webhook(db, raw, signature, payload)


@router.post("/refund", status_code=201)
def refund(
    payload: RefundCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("payments.refund")),
):
    item = payment_service.refund_payment(
        db, user, payload.payment_id, payload.amount, payload.reason, payload.gateway_refund_id
    )
    return {"id": item.id, "amount": str(item.amount), "status": item.status, "processed_at": item.processed_at}


@router.post("/prepayment-quote")
def prepayment_quote(
    payload: PrepaymentRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    account = payment_service._account_scoped(db, user, payload.loan_account_id)
    quote = finance.prepayment_quote(
        account.outstanding_principal, account.interest_rate, payload.amount, payload.discount_rate
    )
    return {key: str(value) for key, value in quote.items()} | {
        "note": "Illustrative quote only. No principal is changed until authorized confirmation."
    }


@router.post("/foreclosure-quote")
def foreclosure_quote(
    payload: ForeclosureRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    account = payment_service._account_scoped(db, user, payload.loan_account_id)
    fee = None if payload.waive_fee else payload.fee
    quote = finance.foreclosure_quote(
        account.outstanding_principal,
        account.interest_rate,
        fee=fee,
        interest_adjustment_days=payload.interest_adjustment_days,
    )
    return {key: str(value) for key, value in quote.items()} | {
        "note": "Illustrative quote only. A human must confirm the final settlement."
    }


@router.get("/{payment_id}/receipt", response_model=ReceiptOut)
def receipt(
    payment_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("payments.read")),
):
    payment = payment_service._payment_scoped(db, user, payment_id)
    out = ReceiptOut.model_validate(payment)
    customer = db.get(Customer, payment.customer_id)
    account = db.get(LoanAccount, payment.loan_account_id)
    out.customer_name = customer.full_name if customer else None
    out.account_no = account.account_no if account else None
    outstanding_after = finance.money(
        max(finance.D(account.outstanding_principal) - Decimal("0"), finance.D(0))
    ) if account else None
    out.outstanding_after = outstanding_after
    return out
