"""Dashboard and analytics aggregations built from live database rows."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import ForbiddenError, NotFoundError
from app.models import (
    AuditLog,
    Customer,
    EmiSchedule,
    LoanAccount,
    LoanApplication,
    LoanType,
    Payment,
    User,
)
from app.services import finance


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _scalar(db: Session, expression) -> Any:
    return db.scalar(expression) or 0


def dashboard(db: Session, user: User) -> dict[str, Any]:
    empty = {
        "customers": 0,
        "applications": 0,
        "active_loans": 0,
        "disbursed_amount": "0.00",
        "outstanding_principal": "0.00",
        "collected_this_month": "0.00",
        "overdue_emis": 0,
        "pending_reviews": 0,
        "recent_payments": [],
        "application_status_counts": {},
        "portfolio_by_product": [],
    }
    own_id: str | None = None
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own:
            return empty
        own_id = own.id

    def scoped(query, column):
        return query.filter(column == own_id) if own_id else query

    customers_query = scoped(db.query(func.count(Customer.id)), Customer.id)
    applications_query = scoped(db.query(func.count(LoanApplication.id)), LoanApplication.customer_id)
    accounts_query = scoped(db.query(func.count(LoanAccount.id)), LoanAccount.customer_id)
    outstanding_query = scoped(
        db.query(func.coalesce(func.sum(LoanAccount.outstanding_principal), 0)), LoanAccount.customer_id
    )

    month_start = utcnow().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    collected_query = scoped(
        db.query(func.coalesce(func.sum(Payment.amount), 0)).filter(
            Payment.status == "confirmed", Payment.paid_at >= month_start
        ),
        Payment.customer_id,
    )

    status_query = db.query(LoanApplication.status, func.count(LoanApplication.id))
    if own_id:
        status_query = status_query.filter(LoanApplication.customer_id == own_id)
    status_rows = status_query.group_by(LoanApplication.status).all()

    overdue_query = scoped(
        db.query(func.count(EmiSchedule.id))
        .join(LoanAccount)
        .filter(EmiSchedule.status != "paid", EmiSchedule.due_date < utcnow().date()),
        LoanAccount.customer_id,
    )

    pending_reviews = 0
    if user.role_name != "customer":
        pending_reviews = _scalar(
            db,
            select(func.count(LoanApplication.id)).where(
                LoanApplication.status.in_(["submitted", "under_review", "docs_required"])
            ),
        )

    recent = (
        scoped(db.query(Payment).filter(Payment.status == "confirmed"), Payment.customer_id)
        .order_by(Payment.paid_at.desc())
        .limit(5)
        .all()
    )

    product_query = (
        db.query(
            LoanType.name,
            func.count(LoanAccount.id),
            func.coalesce(func.sum(LoanAccount.outstanding_principal), 0),
        )
        .join(LoanApplication, LoanApplication.loan_type_id == LoanType.id)
        .join(LoanAccount, LoanAccount.application_id == LoanApplication.id)
    )
    if own_id:
        product_query = product_query.filter(LoanAccount.customer_id == own_id)
    product_rows = product_query.group_by(LoanType.name).all()

    disbursed_query = scoped(
        db.query(func.coalesce(func.sum(LoanAccount.principal), 0)).filter(
            LoanAccount.disbursed_at.is_not(None)
        ),
        LoanAccount.customer_id,
    )
    accounts_query_active = scoped(
        db.query(func.count(LoanAccount.id)).filter(LoanAccount.status == "active"),
        LoanAccount.customer_id,
    )

    return {
        "customers": int(_scalar(db, customers_query)),
        "applications": int(_scalar(db, applications_query)),
        "active_loans": int(_scalar(db, accounts_query_active)),
        "disbursed_amount": str(finance.money(_scalar(db, disbursed_query))),
        "outstanding_principal": str(finance.money(_scalar(db, outstanding_query))),
        "collected_this_month": str(finance.money(_scalar(db, collected_query))),
        "overdue_emis": int(_scalar(db, overdue_query)),
        "pending_reviews": int(pending_reviews),
        "recent_payments": [
            {
                "id": payment.id,
                "receipt_no": payment.receipt_no,
                "amount": str(payment.amount),
                "paid_at": payment.paid_at.isoformat() if payment.paid_at else None,
                "gateway": payment.gateway,
            }
            for payment in recent
        ],
        "application_status_counts": {status: count for status, count in status_rows},
        "portfolio_by_product": [
            {"name": name or "Unknown", "accounts": int(count or 0), "outstanding": str(finance.money(total or 0))}
            for name, count, total in product_rows
        ],
    }


def analytics(db: Session, user: User, months: int = 6) -> dict[str, Any]:
    if user.role_name == "customer":
        raise ForbiddenError("Analytics are available to bank staff only")
    months = max(1, min(months, 24))
    today = utcnow().date()
    labels: list[str] = []
    for offset in range(months - 1, -1, -1):
        month_index = today.year * 12 + today.month - 1 - offset
        year, month0 = divmod(month_index, 12)
        labels.append(f"{year:04d}-{month0 + 1:02d}")

    disbursed: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
    for row in db.query(LoanAccount.disbursed_at, LoanAccount.principal).filter(
        LoanAccount.disbursed_at.is_not(None)
    ).all():
        key = row[0].strftime("%Y-%m") if row[0] else ""
        disbursed[key] += finance.D(row[1])

    collected: dict[str, Decimal] = defaultdict(lambda: Decimal("0"))
    for row in db.query(Payment.paid_at, Payment.amount).filter(Payment.status == "confirmed").all():
        key = row[0].strftime("%Y-%m") if row[0] else ""
        collected[key] += finance.D(row[1])

    product_rows = (
        db.query(LoanType.name, func.count(LoanAccount.id), func.coalesce(func.sum(LoanAccount.outstanding_principal), 0))
        .join(LoanApplication, LoanApplication.loan_type_id == LoanType.id)
        .join(LoanAccount, LoanAccount.application_id == LoanApplication.id)
        .group_by(LoanType.name)
        .all()
    )

    status_rows = db.query(LoanApplication.status, func.count(LoanApplication.id)).group_by(
        LoanApplication.status
    ).all()

    installment_rows = db.query(EmiSchedule.status, func.count(EmiSchedule.id)).group_by(EmiSchedule.status).all()

    return {
        "months": [
            {
                "month": label,
                "disbursed": str(finance.money(disbursed.get(label, 0))),
                "collected": str(finance.money(collected.get(label, 0))),
            }
            for label in labels
        ],
        "portfolio": [
            {"name": name, "accounts": int(count), "outstanding": str(finance.money(total or 0))}
            for name, count, total in product_rows
        ],
        "application_statuses": {status: int(count) for status, count in status_rows},
        "installment_statuses": {status: int(count) for status, count in installment_rows},
        "generated_at": utcnow().isoformat(),
    }


def export_rows(db: Session, kind: str) -> tuple[list[str], list[list[Any]]]:
    kind = kind.lower()
    if kind == "loans":
        rows = db.query(LoanAccount, Customer, LoanApplication).join(Customer).join(LoanApplication).all()
        headers = [
            "Account No", "Customer", "Product Application", "Principal", "Rate", "EMI",
            "Outstanding", "Status", "Disbursed At",
        ]
        data = [
            [
                account.account_no,
                customer.full_name,
                application.application_no,
                str(account.principal),
                str(account.interest_rate),
                str(account.emi),
                str(account.outstanding_principal),
                account.status,
                account.disbursed_at.isoformat() if account.disbursed_at else "",
            ]
            for account, customer, application in rows
        ]
        return headers, data
    if kind == "payments":
        rows = db.query(Payment, Customer, LoanAccount).join(Customer).join(LoanAccount).all()
        headers = ["Receipt", "Customer", "Account", "Amount", "Principal", "Interest", "Fee", "Mode", "Gateway", "Paid At"]
        data = [
            [
                payment.receipt_no, customer.full_name, account.account_no, str(payment.amount),
                str(payment.principal_component), str(payment.interest_component),
                str(payment.late_fee_component), payment.payment_mode, payment.gateway,
                payment.paid_at.isoformat() if payment.paid_at else "",
            ]
            for payment, customer, account in rows
        ]
        return headers, data
    if kind == "applications":
        rows = db.query(LoanApplication, Customer, LoanType).join(Customer).join(LoanType).all()
        headers = ["Application No", "Customer", "Product", "Requested", "Tenure", "Status", "Submitted At"]
        data = [
            [
                application.application_no, customer.full_name, product.name,
                str(application.requested_amount), application.tenure_months, application.status,
                application.submitted_at.isoformat() if application.submitted_at else "",
            ]
            for application, customer, product in rows
        ]
        return headers, data
    raise NotFoundError(f"Unknown export type: {kind}")
