"""Financial calculation tests with known values."""

from datetime import date
from decimal import Decimal

from app.services.finance import (
    affordable_emi,
    amortization_schedule,
    calculate_emi,
    debt_to_income,
    dollars_to_inr,
    eligible_principal,
    foreclosure_quote,
    late_fee,
    outstanding_balance,
    prepayment_quote,
    total_repayment,
)


def test_emi_matches_reducing_balance_formula():
    # 5,00,000 at 10% for 60 months -> 10,623.52 (rounded to paisa).
    assert calculate_emi(500000, 10, 60) == Decimal("10623.52")


def test_zero_interest_loan_divides_principal_evenly():
    assert calculate_emi(120000, 0, 12) == Decimal("10000.00")


def test_total_repayment_and_interest():
    result = total_repayment(500000, 10, 60)
    assert result["monthly_emi"] == Decimal("10623.52")
    assert result["total_repayment"] > Decimal("637000")
    assert result["total_interest"] > Decimal("137000")


def test_amortization_schedule_closes_loan_and_dates_are_monthly():
    rows = amortization_schedule(120000, 12, 12, start_date=date(2026, 1, 15))
    assert len(rows) == 12
    assert rows[0]["due_date"] == date(2026, 1, 15)
    assert rows[1]["due_date"] == date(2026, 2, 15)
    assert rows[-1]["closing_principal"] == Decimal("0.00")
    assert sum(row["principal_component"] for row in rows) == Decimal("120000.00")


def test_outstanding_balance_declines_to_zero():
    assert outstanding_balance(500000, 10, 60, 0) == Decimal("500000.00")
    balance = outstanding_balance(500000, 10, 60, 12)
    assert Decimal("0") < balance < Decimal("500000")
    assert outstanding_balance(500000, 10, 60, 60) == Decimal("0.00")


def test_debt_to_income_and_affordability():
    dti = debt_to_income(100000, 20000, 25000)
    assert dti == Decimal("0.4500")
    assert affordable_emi(100000, 20000, 0.45) == Decimal("25000.00")
    assert eligible_principal(100000, 20000, 12, 60, 0.45) > 0


def test_late_fee_respects_cap():
    assert late_fee(10000, 0) == Decimal("0.00")
    assert late_fee(10000, 1) == Decimal("100.00")
    assert late_fee(10000, 30) == Decimal("825.00")  # flat ₹100 + 29 days × ₹25
    assert late_fee(10000, 100) == Decimal("1000.00")  # 10% cap of EMI


def test_prepayment_and_foreclosure_quotes():
    quote = prepayment_quote(400000, 10, 100000)
    assert quote["remaining_principal"] == Decimal("300000.00")
    closure = foreclosure_quote(300000, 10, interest_adjustment_days=30)
    assert closure["accrued_interest"] == Decimal("2465.75")
    assert closure["total_foreclosure_amount"] == Decimal("302465.75")


def test_inr_formatting_uses_indian_grouping():
    assert dollars_to_inr(500000) == "₹5,00,000.00"
    assert dollars_to_inr(1234567.5) == "₹12,34,567.50"
