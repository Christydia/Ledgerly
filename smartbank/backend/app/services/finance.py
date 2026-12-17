"""Financial calculations using Decimal for money.

All functions are pure so they can be unit-tested independently of the API.
Interest is monthly reducing-balance unless explicitly stated otherwise.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP, getcontext
from typing import Any, Iterable

from app.core.config import settings

getcontext().prec = 28
CENT = Decimal("0.01")


def D(value: Any) -> Decimal:
    if isinstance(value, Decimal):
        return value
    if value is None:
        return Decimal("0")
    return Decimal(str(value))


def money(value: Any) -> Decimal:
    return D(value).quantize(CENT, rounding=ROUND_HALF_UP)


def monthly_rate(annual_rate_percent: Any) -> Decimal:
    return D(annual_rate_percent) / Decimal("1200")


def calculate_emi(principal: Any, annual_rate_percent: Any, tenure_months: int) -> Decimal:
    """EMI = P * R * (1+R)^N / ((1+R)^N - 1); zero interest handled exactly."""
    if tenure_months <= 0:
        raise ValueError("Tenure must be greater than zero")
    principal_d = money(principal)
    if principal_d <= 0:
        return Decimal("0.00")
    rate = monthly_rate(annual_rate_percent)
    if rate == 0:
        return money(principal_d / Decimal(tenure_months))
    factor = (Decimal(1) + rate) ** tenure_months
    emi = principal_d * rate * factor / (factor - Decimal(1))
    return money(emi)


def amortization_schedule(
    principal: Any,
    annual_rate_percent: Any,
    tenure_months: int,
    start_date: date | None = None,
    emi: Any | None = None,
) -> list[dict[str, Any]]:
    """Build a monthly reducing-balance repayment schedule."""
    if tenure_months <= 0:
        raise ValueError("Tenure must be greater than zero")
    start = start_date or date.today()
    installment = calculate_emi(principal, annual_rate_percent, tenure_months) if emi is None else money(emi)
    rate = monthly_rate(annual_rate_percent)
    balance = money(principal)
    rows: list[dict[str, Any]] = []

    for number in range(1, tenure_months + 1):
        interest = money(balance * rate)
        principal_component = money(installment - interest)
        if number == tenure_months:
            # Final installment clears rounding residue.
            principal_component = balance
        if principal_component > balance:
            principal_component = balance
        closing = money(balance - principal_component)
        rows.append(
            {
                "installment_no": number,
                "due_date": _add_month(start, number - 1),
                "opening_principal": balance,
                "principal_component": principal_component,
                "interest_component": interest,
                "emi_amount": money(principal_component + interest),
                "closing_principal": closing,
            }
        )
        balance = closing
        if balance <= 0:
            break
    return rows


def _add_month(value: date, months: int) -> date:
    month_index = value.year * 12 + (value.month - 1) + months
    year, month0 = divmod(month_index, 12)
    month = month0 + 1
    import calendar

    day = min(value.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def outstanding_balance(
    principal: Any,
    annual_rate_percent: Any,
    tenure_months: int,
    payments_made: int,
    emi: Any | None = None,
) -> Decimal:
    if payments_made <= 0:
        return money(principal)
    if payments_made >= tenure_months:
        return Decimal("0.00")
    rate = monthly_rate(annual_rate_percent)
    principal_d = money(principal)
    installment = calculate_emi(principal, annual_rate_percent, tenure_months) if emi is None else money(emi)
    if rate == 0:
        return money(principal_d - installment * Decimal(payments_made))
    growth = (Decimal(1) + rate) ** payments_made
    return money(principal_d * growth - installment * ((growth - Decimal(1)) / rate))


def debt_to_income(monthly_income: Any, existing_emi: Any, proposed_emi: Any) -> Decimal | None:
    income = money(monthly_income)
    if income <= 0:
        return None
    return ((D(existing_emi) + D(proposed_emi)) / income).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)


def affordable_emi(monthly_income: Any, existing_emi: Any, target_dti: float | None = None) -> Decimal:
    target = D(target_dti if target_dti is not None else settings.TARGET_DTI_RATIO)
    capacity = money(D(monthly_income) * target - D(existing_emi))
    return max(capacity, Decimal("0.00"))


def eligible_principal(monthly_income: Any, existing_emi: Any, annual_rate_percent: Any, tenure_months: int, target_dti: float | None = None) -> Decimal:
    capacity = affordable_emi(monthly_income, existing_emi, target_dti)
    rate = monthly_rate(annual_rate_percent)
    if capacity <= 0 or tenure_months <= 0:
        return Decimal("0.00")
    if rate == 0:
        return money(capacity * Decimal(tenure_months))
    discount = Decimal(1) - (Decimal(1) + rate) ** (-tenure_months)
    return money(capacity * discount / rate)


def late_fee(emi_amount: Any, days_overdue: int, as_of: date | None = None) -> Decimal:
    """Policy-driven late fee capped at a percentage of the EMI."""
    from app.core.config import settings as cfg

    if days_overdue <= 0:
        return Decimal("0.00")
    emi_d = money(emi_amount)
    fee = D(cfg.LATE_FEE_FLAT) + D(max(days_overdue - 1, 0)) * D(cfg.LATE_FEE_PER_DAY)
    cap = money(emi_d * D(cfg.LATE_FEE_MAX_PERCENT_OF_EMI))
    return money(min(fee, cap))


def prepayment_quote(
    outstanding_principal: Any,
    annual_rate_percent: Any,
    prepayment_amount: Any,
    discount_rate: float | None = None,
) -> dict[str, Decimal]:
    """Quote a part-prepayment: reduces principal immediately, keeps tenure or EMI optional."""
    outstanding = money(outstanding_principal)
    amount = money(prepayment_amount)
    if amount <= 0:
        raise ValueError("Prepayment amount must be positive")
    if amount > outstanding:
        raise ValueError("Prepayment cannot exceed outstanding principal")
    discount = D(discount_rate if discount_rate is not None else settings.PREPAYMENT_DISCOUNT_RATE)
    effective = money(amount * (Decimal(1) - discount))
    return {
        "prepayment_amount": amount,
        "discount": money(amount - effective),
        "principal_reduction": effective,
        "remaining_principal": money(outstanding - effective),
    }


def foreclosure_quote(
    outstanding_principal: Any,
    annual_rate_percent: Any,
    fee: Any | None = None,
    interest_adjustment_days: int = 0,
) -> dict[str, Decimal]:
    """Quote full loan closure. Accrued interest is based on simple daily interest."""
    outstanding = money(outstanding_principal)
    accrued = money(outstanding * D(annual_rate_percent) / Decimal("36500") * D(interest_adjustment_days))
    closure_fee = money(fee if fee is not None else settings.FORECLOSURE_FEE)
    return {
        "outstanding_principal": outstanding,
        "accrued_interest": accrued,
        "foreclosure_fee": closure_fee,
        "total_foreclosure_amount": money(outstanding + accrued + closure_fee),
    }


def total_repayment(principal: Any, annual_rate_percent: Any, tenure_months: int) -> dict[str, Decimal]:
    schedule = amortization_schedule(principal, annual_rate_percent, tenure_months)
    total = sum((row["emi_amount"] for row in schedule), Decimal("0"))
    interest = sum((row["interest_component"] for row in schedule), Decimal("0"))
    return {
        "monthly_emi": calculate_emi(principal, annual_rate_percent, tenure_months),
        "total_repayment": money(total),
        "total_interest": money(interest),
    }


def validate_loan_terms(amount: Any, rate: Any, tenure: int, *, min_amount: Any = 0, max_amount: Any | None = None, min_tenure: int = 1, max_tenure: int | None = None) -> None:
    amt = D(amount)
    if amt <= 0:
        raise ValueError("Loan amount must be positive")
    if D(rate) < 0:
        raise ValueError("Interest rate cannot be negative")
    if tenure < 1:
        raise ValueError("Tenure must be at least one month")
    if amt < D(min_amount):
        raise ValueError(f"Loan amount must be at least {min_amount}")
    if max_amount is not None and amt > D(max_amount):
        raise ValueError(f"Loan amount cannot exceed {max_amount}")
    if tenure < min_tenure:
        raise ValueError(f"Tenure must be at least {min_tenure} months")
    if max_tenure is not None and tenure > max_tenure:
        raise ValueError(f"Tenure cannot exceed {max_tenure} months")


def dollars_to_inr(value: Any) -> str:
    """Format a Decimal as Indian Rupees without using float."""
    amount = money(value)
    negative = amount < 0
    digits = f"{abs(amount):.2f}".split(".")
    integer = digits[0]
    if len(integer) <= 3:
        grouped = integer
    else:
        last3 = integer[-3:]
        rest = integer[:-3]
        parts = []
        while rest:
            parts.append(rest[-2:])
            rest = rest[:-2]
        grouped = ",".join(reversed(parts)) + "," + last3
    return f"{'-' if negative else ''}₹{grouped}.{digits[1]}"
