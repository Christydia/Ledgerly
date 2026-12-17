from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable

PAYMENT_METHODS = ("upi", "bank_transfer", "card", "cash", "check", "razorpay")
DOCUMENT_CATEGORIES = ("id_proof", "income_proof", "bank_statement", "contract", "other")
LOAN_STATUSES = ("pending", "active", "paid", "defaulted", "rejected")


def monthly_payment(principal: float, annual_rate_pct: float, months: int) -> float:
    """Fixed reducing-balance EMI. Zero interest divides principal evenly."""
    if principal <= 0 or months <= 0:
        return 0.0
    rate = annual_rate_pct / 1200.0
    if rate == 0:
        return round(principal / months, 2)
    return round((principal * rate) / (1.0 - math.pow(1.0 + rate, -months)), 2)


def _add_months(value: datetime, months: int) -> datetime:
    total = value.year * 12 + (value.month - 1) + months
    year, month_index = divmod(total, 12)
    day = min(value.day, [31, 29 if year % 4 == 0 and (year % 100 != 0 or year % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month_index])
    return value.replace(year=year, month=month_index + 1, day=day)


def amortization_schedule(
    principal: float,
    annual_rate_pct: float,
    term_months: int,
    start_date: datetime | None = None,
) -> list[dict[str, Any]]:
    """Build a reducing-balance schedule that always closes at zero balance."""
    if principal <= 0 or term_months <= 0:
        return []
    start = start_date or datetime.now(timezone.utc)
    rate = annual_rate_pct / 1200.0
    emi = monthly_payment(principal, annual_rate_pct, term_months)
    balance = round(principal, 2)
    rows: list[dict[str, Any]] = []

    for number in range(1, term_months + 1):
        interest = round(balance * rate, 2)
        if number == term_months:
            principal_component = round(balance, 2)
        else:
            principal_component = round(emi - interest, 2)
            principal_component = min(principal_component, balance)
            if principal_component <= 0:
                principal_component = round(balance / (term_months - number + 1), 2)
        balance = round(balance - principal_component, 2)
        rows.append(
            {
                "installment_no": number,
                "due_date": _add_months(start, number),
                "principal_component": principal_component,
                "interest_component": interest,
                "total_due": round(principal_component + interest, 2),
                "amount_paid": 0.0,
                "status": "upcoming",
                "paid_at": None,
            }
        )

    if rows and balance != 0:
        rows[-1]["principal_component"] = round(rows[-1]["principal_component"] + balance, 2)
        rows[-1]["total_due"] = round(rows[-1]["principal_component"] + rows[-1]["interest_component"], 2)
    return rows


def outstanding_balance(installments: Iterable[dict[str, Any]]) -> float:
    return round(
        sum(
            max(0.0, float(row["total_due"]) - float(row.get("amount_paid") or 0))
            for row in installments
        ),
        2,
    )


def allocate_payment(
    amount: float,
    installments: list[dict[str, Any]],
    paid_at: datetime | None = None,
) -> tuple[float, list[dict[str, Any]]]:
    """Allocate a payment to the oldest unpaid installments. Returns (balance, changed rows)."""
    remaining = round(amount, 2)
    changed: list[dict[str, Any]] = []
    stamp = paid_at or datetime.now(timezone.utc)

    for row in sorted(installments, key=lambda item: int(item["installment_no"])):
        if remaining <= 0:
            break
        due = max(0.0, round(float(row["total_due"]) - float(row.get("amount_paid") or 0), 2))
        if due <= 0:
            continue
        applied = min(due, remaining)
        row["amount_paid"] = round(float(row.get("amount_paid") or 0) + applied, 2)
        remaining = round(remaining - applied, 2)
        row["status"] = "paid" if row["amount_paid"] >= float(row["total_due"]) - 0.01 else "partially_paid"
        row["paid_at"] = stamp
        changed.append(row)

    return remaining, changed


def assess_risk(
    *,
    principal: float,
    interest_rate: float,
    term_months: int,
    credit_score: int | None,
    monthly_income: float | None,
    payments_count: int,
    total_paid: float,
    total_due: float,
    status: str,
    documents_count: int,
) -> dict[str, Any]:
    """Explainable, non-bureau risk score. Lower score means lower risk."""
    score = 48.0
    factors: list[dict[str, str]] = []

    if credit_score is None:
        score += 10
        factors.append({"label": "No credit score on file", "impact": "negative"})
    elif credit_score >= 740:
        score -= 18
        factors.append({"label": f"Strong credit ({credit_score})", "impact": "positive"})
    elif credit_score >= 670:
        score -= 8
        factors.append({"label": f"Prime credit ({credit_score})", "impact": "positive"})
    elif credit_score >= 600:
        score += 8
        factors.append({"label": f"Fair credit ({credit_score})", "impact": "neutral"})
    else:
        score += 22
        factors.append({"label": f"Subprime credit ({credit_score})", "impact": "negative"})

    installment = monthly_payment(principal, interest_rate, term_months)
    if monthly_income and monthly_income > 0:
        dti = installment / monthly_income * 100
        if dti <= 20:
            score -= 12
            factors.append({"label": f"Low payment-to-income ({dti:.0f}%)", "impact": "positive"})
        elif dti <= 35:
            factors.append({"label": f"Manageable DTI ({dti:.0f}%)", "impact": "neutral"})
        else:
            score += 18
            factors.append({"label": f"High payment-to-income ({dti:.0f}%)", "impact": "negative"})
    else:
        score += 6
        factors.append({"label": "Unverified monthly income", "impact": "neutral"})

    if documents_count >= 2:
        score -= 6
        factors.append({"label": f"{documents_count} verification documents attached", "impact": "positive"})
    elif documents_count == 0:
        score += 6
        factors.append({"label": "No supporting documents uploaded", "impact": "negative"})

    if status == "defaulted":
        score += 28
        factors.append({"label": "Loan currently in default", "impact": "negative"})
    elif payments_count > 0 and total_due > 0:
        repaid = total_paid / total_due * 100
        if repaid >= 50:
            score -= 10
            factors.append({"label": f"{repaid:.0f}% repaid", "impact": "positive"})
        else:
            score -= 4
            factors.append({"label": f"{payments_count} on-book payments", "impact": "positive"})

    risk_score = max(5, min(95, round(score)))
    if risk_score < 30:
        level, recommendation = "low", "approve"
    elif risk_score < 55:
        level, recommendation = "moderate", "approve with standard terms"
    elif risk_score < 75:
        level, recommendation = "elevated", "review documents"
    else:
        level, recommendation = "high", "decline or require collateral"

    return {
        "score": risk_score,
        "level": level,
        "summary": (
            f"Risk score {risk_score}/100 ({level}). EMI ₹{installment:,.2f} over "
            f"{term_months} months; recommendation: {recommendation}."
        ),
        "factors": factors[:5],
        "recommendation": recommendation,
        "suggested_rate": round(max(4.5, min(29.9, 5.5 + risk_score * 0.16)), 2),
    }


def next_due_date(installments: Iterable[dict[str, Any]]) -> datetime | None:
    pending = [row for row in installments if float(row.get("amount_paid") or 0) < float(row["total_due"])]
    if not pending:
        return None
    return min(row["due_date"] for row in pending)


def add_business_days(value: datetime, days: int) -> datetime:
    result = value
    remaining = days
    while remaining > 0:
        result += timedelta(days=1)
        if result.weekday() < 5:
            remaining -= 1
    return result
