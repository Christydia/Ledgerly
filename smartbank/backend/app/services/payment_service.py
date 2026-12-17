"""Payment allocation, receipts, gateway integration and refunds."""

from __future__ import annotations

import hashlib
import hmac
import json
import secrets
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any
from urllib.parse import urlencode

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.errors import ApiError, BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.models import (
    AuditLog,
    Customer,
    EmiSchedule,
    LoanAccount,
    Payment,
    Refund,
    Transaction,
    User,
)
from app.schemas.payment import PaymentCreate, RazorpayOrderCreate, RazorpayVerifyRequest
from app.services import finance
from app.services.audit import record_audit, snapshot
from app.services.notification import notify_user

RAZORPAY_API = "https://api.razorpay.com/v1"


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _account_scoped(db: Session, user: User, account_id: str) -> LoanAccount:
    account = db.get(LoanAccount, account_id)
    if not account:
        raise NotFoundError("Loan account not found")
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own or account.customer_id != own.id:
            raise ForbiddenError("You can only access your own loans")
    return account


def _payment_scoped(db: Session, user: User, payment_id: str) -> Payment:
    payment = db.get(Payment, payment_id)
    if not payment:
        raise NotFoundError("Payment not found")
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own or payment.customer_id != own.id:
            raise ForbiddenError("You can only access your own payments")
    return payment


def next_receipt(db: Session) -> str:
    count = db.scalar(select(func.count()).select_from(Payment)) or 0
    candidate = f"SB-RCPT-{count + 1:06d}"
    while db.scalar(select(Payment).where(Payment.receipt_no == candidate)):
        count += 1
        candidate = f"SB-RCPT-{count + 1:06d}"
    return candidate


def allocate_payment(db: Session, account: LoanAccount, amount: Decimal, *, apply_advance: bool = True) -> dict[str, Decimal]:
    """Allocate a payment to overdue fees, interest, principal, then advance."""
    remaining = finance.money(amount)
    principal_part = Decimal("0.00")
    interest_part = Decimal("0.00")
    late_part = Decimal("0.00")
    advance = Decimal("0.00")
    today = utcnow().date()

    schedules = (
        db.query(EmiSchedule)
        .filter(EmiSchedule.loan_account_id == account.id)
        .order_by(EmiSchedule.due_date, EmiSchedule.installment_no)
        .all()
    )
    for row in schedules:
        if remaining <= 0:
            break
        if row.status == "paid":
            continue
        if row.due_date < today:
            expected_fee = finance.late_fee(row.emi_amount, (today - row.due_date).days)
            expected_fee = max(expected_fee - finance.D(row.late_fee_paid), Decimal("0"))
            fee_pay = min(remaining, finance.money(expected_fee))
            row.late_fee_paid = finance.money(finance.D(row.late_fee_paid) + fee_pay)
            row.late_fee = finance.money(max(finance.D(row.late_fee), row.late_fee_paid))
            late_part += fee_pay
            remaining = finance.money(remaining - fee_pay)

        interest_due = max(finance.money(finance.D(row.interest_component) - finance.D(row.interest_paid)), Decimal("0"))
        interest_pay = min(remaining, interest_due)
        row.interest_paid = finance.money(finance.D(row.interest_paid) + interest_pay)
        interest_part += interest_pay
        remaining = finance.money(remaining - interest_pay)

        principal_due = max(
            finance.money(finance.D(row.principal_component) - finance.D(row.principal_paid)), Decimal("0")
        )
        principal_pay = min(remaining, principal_due)
        row.principal_paid = finance.money(finance.D(row.principal_paid) + principal_pay)
        principal_part += principal_pay
        remaining = finance.money(remaining - principal_pay)

        row.paid_amount = finance.money(finance.D(row.paid_amount) + interest_pay + principal_pay + fee_pay)
        fully_paid = (
            finance.D(row.principal_paid) >= finance.D(row.principal_component)
            and finance.D(row.interest_paid) >= finance.D(row.interest_component)
            and finance.D(row.late_fee_paid) >= finance.D(row.late_fee)
        )
        row.status = "paid" if fully_paid else "partial"
        if fully_paid:
            row.paid_at = utcnow()

    if remaining > 0:
        advance = remaining if apply_advance else Decimal("0.00")
    account.outstanding_principal = finance.money(
        max(finance.D(account.outstanding_principal) - principal_part, Decimal("0"))
    )
    if finance.D(account.outstanding_principal) <= 0 and all(row.status == "paid" for row in schedules):
        account.status = "closed"
        account.closed_at = utcnow()
    return {
        "principal": finance.money(principal_part),
        "interest": finance.money(interest_part),
        "late_fee": finance.money(late_part),
        "advance": finance.money(advance),
    }


def record_payment(
    db: Session,
    user: User,
    payload: PaymentCreate,
    *,
    gateway: str = "internal",
    gateway_payment_id: str | None = None,
    gateway_order_id: str | None = None,
    signature_verified: bool = False,
) -> Payment:
    account = _account_scoped(db, user, payload.loan_account_id)
    if account.status == "closed":
        raise BusinessRuleError("This loan is already closed")
    if gateway_payment_id:
        existing = db.query(Payment).filter(Payment.gateway_payment_id == gateway_payment_id).first()
        if existing:
            raise ConflictError("This gateway payment has already been recorded")
    paid_at = payload.paid_at or utcnow()
    if paid_at.tzinfo is None:
        paid_at = paid_at.replace(tzinfo=timezone.utc)

    allocation = allocate_payment(db, account, payload.amount, apply_advance=payload.apply_advance)
    payment = Payment(
        receipt_no=next_receipt(db),
        loan_account_id=account.id,
        customer_id=account.customer_id,
        amount=payload.amount,
        principal_component=allocation["principal"],
        interest_component=allocation["interest"],
        late_fee_component=allocation["late_fee"],
        advance_component=allocation["advance"],
        payment_mode=payload.payment_mode,
        gateway=gateway,
        gateway_payment_id=gateway_payment_id,
        gateway_order_id=gateway_order_id,
        status="confirmed",
        paid_at=paid_at,
        recorded_by=user.id,
        note=payload.note,
    )
    db.add(payment)
    db.flush()

    if gateway_order_id or gateway_payment_id:
        db.add(
            Transaction(
                payment_id=payment.id,
                transaction_type="capture",
                gateway=gateway,
                gateway_order_id=gateway_order_id,
                gateway_payment_id=gateway_payment_id,
                amount=payload.amount,
                status="captured",
                signature_verified=signature_verified,
                payload={"simulated": gateway_payment_id.startswith("sim_") if gateway_payment_id else False},
            )
        )

    record_audit(
        db,
        action="payment.recorded",
        entity_type="payment",
        entity_id=payment.id,
        actor=user,
        after=snapshot(payment),
    )
    customer = db.get(Customer, account.customer_id)
    notify_user(
        db,
        customer.user_id if customer else None,
        title="Payment received",
        message=f"Payment of ₹{finance.dollars_to_inr(payload.amount).lstrip('₹')} was recorded for {account.account_no}.",
        category="payment",
        entity_type="payment",
        entity_id=payment.id,
        action_url=f"/payments/{payment.id}",
    )
    db.commit()
    db.refresh(payment)
    return payment


def create_razorpay_order(db: Session, user: User, payload: RazorpayOrderCreate) -> dict[str, Any]:
    account = _account_scoped(db, user, payload.loan_account_id)
    if account.status == "closed":
        raise BusinessRuleError("This loan is already closed")
    amount_paise = int(finance.money(payload.amount * 100))
    receipt = f"SB-{account.account_no}-{secrets.token_hex(4)}"

    if not settings.RAZORPAY_KEY_ID or not settings.RAZORPAY_KEY_SECRET:
        if settings.is_production:
            raise ApiError(503, "Payment gateway is not configured")
        order_id = f"order_sim_{secrets.token_hex(8)}"
        db.add(
            Transaction(
                transaction_type="order",
                gateway="razorpay_simulated",
                gateway_order_id=order_id,
                amount=payload.amount,
                currency="INR",
                status="created",
                signature_verified=False,
                payload={"receipt": receipt, "simulated": True},
            )
        )
        db.commit()
        return {
            "order_id": order_id,
            "key_id": "rzp_test_simulated",
            "amount": amount_paise,
            "currency": "INR",
            "receipt": receipt,
            "environment": "simulation",
        }

    if settings.is_production and not settings.RAZORPAY_ALLOW_LIVE:
        raise ApiError(403, "Live payments are disabled. Enable RAZORPAY_ALLOW_LIVE explicitly.")

    try:
        with httpx.Client(timeout=15) as client:
            response = client.post(
                f"{RAZORPAY_API}/orders",
                auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET),
                json={
                    "amount": amount_paise,
                    "currency": "INR",
                    "receipt": receipt,
                    "notes": {"loan_account_id": account.id, "account_no": account.account_no},
                },
            )
            response.raise_for_status()
            data = response.json()
    except httpx.HTTPError as exc:
        raise ApiError(502, "Payment gateway is temporarily unavailable") from exc

    db.add(
        Transaction(
            transaction_type="order",
            gateway="razorpay",
            gateway_order_id=data["id"],
            amount=payload.amount,
            currency="INR",
            status="created",
            payload=data,
        )
    )
    db.commit()
    return {
        "order_id": data["id"],
        "key_id": settings.RAZORPAY_KEY_ID,
        "amount": data["amount"],
        "currency": data.get("currency", "INR"),
        "receipt": receipt,
        "environment": "test" if settings.RAZORPAY_KEY_ID.startswith("rzp_test_") else "live",
    }


def _verify_signature(order_id: str, payment_id: str, signature: str) -> bool:
    secret = settings.RAZORPAY_KEY_SECRET or settings.RAZORPAY_WEBHOOK_SECRET
    if not secret:
        return False
    expected = hmac.new(secret.encode(), f"{order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


def verify_gateway_payment(db: Session, user: User, payload: RazorpayVerifyRequest) -> Payment:
    account = _account_scoped(db, user, payload.loan_account_id)
    simulated = payload.razorpay_order_id.startswith("order_sim_") and payload.razorpay_payment_id.startswith("sim_")
    stored_order = (
        db.query(Transaction)
        .filter(
            Transaction.gateway_order_id == payload.razorpay_order_id,
            Transaction.transaction_type == "order",
        )
        .first()
    )
    if not stored_order:
        raise NotFoundError("Payment order not found or expired")

    if simulated:
        if settings.is_production:
            raise BusinessRuleError("Simulated payments are not accepted in production")
        signature_verified = False
        amount = finance.D(stored_order.amount)
        mode = "upi"
        note = "Simulated test-mode payment; no money was moved."
    else:
        if not _verify_signature(payload.razorpay_order_id, payload.razorpay_payment_id, payload.razorpay_signature):
            raise BusinessRuleError("Payment signature verification failed")
        try:
            with httpx.Client(timeout=15) as client:
                response = client.get(
                    f"{RAZORPAY_API}/payments/{payload.razorpay_payment_id}",
                    auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET),
                )
                response.raise_for_status()
                gateway_payment = response.json()
        except httpx.HTTPError as exc:
            raise ApiError(502, "Unable to verify payment with the gateway") from exc
        if gateway_payment.get("order_id") != payload.razorpay_order_id:
            raise BusinessRuleError("Payment does not belong to this order")
        if gateway_payment.get("status") != "captured":
            raise BusinessRuleError("Payment has not been captured")
        amount = finance.D(gateway_payment["amount"]) / Decimal("100")
        mode = "online"
        note = f"Verified Razorpay payment {payload.razorpay_payment_id}"

    if finance.money(amount) != finance.D(stored_order.amount):
        raise BusinessRuleError("Captured amount does not match the order amount")

    return record_payment(
        db,
        user,
        PaymentCreate(
            loan_account_id=account.id,
            amount=finance.money(amount),
            payment_mode=mode,
            note=note,
        ),
        gateway=stored_order.gateway,
        gateway_payment_id=payload.razorpay_payment_id,
        gateway_order_id=payload.razorpay_order_id,
        signature_verified=not simulated,
    )


def process_webhook(db: Session, raw_body: bytes, signature: str | None, event_payload: dict[str, Any]) -> dict[str, str]:
    if not signature or not settings.RAZORPAY_WEBHOOK_SECRET:
        raise ApiError(401, "Webhook signature is required")
    expected = hmac.new(settings.RAZORPAY_WEBHOOK_SECRET.encode(), raw_body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise ApiError(401, "Invalid webhook signature")

    event = event_payload.get("event", "unknown")
    event_id = event_payload.get("event_id") or event_payload.get("id")
    if event_id and db.query(Transaction).filter(Transaction.event_id == event_id).first():
        return {"status": "duplicate", "event": event}

    payment_entity = (event_payload.get("payload") or {}).get("payment", {}).get("entity", {})
    order_id = payment_entity.get("order_id")
    payment_id = payment_entity.get("id")
    amount = finance.D(payment_entity.get("amount", 0)) / Decimal("100")
    db.add(
        Transaction(
            transaction_type=event.split(".")[-1],
            gateway="razorpay",
            gateway_order_id=order_id,
            gateway_payment_id=payment_id,
            amount=finance.money(amount),
            status=event_payload.get("status", "received"),
            event_id=event_id,
            signature_verified=True,
            payload=event_payload,
        )
    )
    db.commit()
    return {"status": "received", "event": event}


def refund_payment(
    db: Session,
    user: User,
    payment_id: str,
    amount: Decimal,
    reason: str | None,
    gateway_refund_id: str | None,
) -> Refund:
    if user.role_name not in {"super_admin", "bank_admin", "accountant"}:
        raise ForbiddenError("Only administrators and accountants can issue refunds")
    payment = _payment_scoped(db, user, payment_id)
    already = finance.money(payment.refunded_amount)
    refundable = finance.money(finance.D(payment.amount) - already)
    if finance.money(amount) <= 0 or finance.money(amount) > refundable:
        raise BusinessRuleError(f"Refund amount must be between 0 and {refundable}")
    refund = Refund(
        payment_id=payment.id,
        amount=amount,
        reason=reason,
        gateway_refund_id=gateway_refund_id,
        status="processed",
        processed_by=user.id,
        processed_at=utcnow(),
    )
    payment.refunded_amount = finance.money(already + finance.D(amount))
    db.add(refund)
    record_audit(
        db,
        action="payment.refunded",
        entity_type="payment",
        entity_id=payment.id,
        actor=user,
        after={"amount": str(amount), "reason": reason},
    )
    db.commit()
    db.refresh(refund)
    return refund
