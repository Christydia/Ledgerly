from __future__ import annotations

from datetime import datetime, timezone

from app.finance import (
    allocate_payment,
    amortization_schedule,
    monthly_payment,
    outstanding_balance,
)


def test_zero_interest_schedule_closes_exactly() -> None:
    rows = amortization_schedule(12000, 0, 12, datetime(2026, 1, 15, tzinfo=timezone.utc))
    assert len(rows) == 12
    assert all(row["principal_component"] == 1000 for row in rows)
    assert sum(row["principal_component"] for row in rows) == 12000
    assert sum(row["total_due"] for row in rows) == 12000
    assert outstanding_balance(rows) == 12000  # nothing has been paid yet


def test_reducing_balance_schedule_closes_and_adds_interest() -> None:
    rows = amortization_schedule(100000, 12, 12, datetime(2026, 1, 1, tzinfo=timezone.utc))
    assert len(rows) == 12
    assert rows[0]["interest_component"] == 1000
    assert rows[0]["principal_component"] < rows[-1]["principal_component"]
    assert round(rows[-1]["principal_component"] + rows[-1]["interest_component"], 2) == rows[-1]["total_due"]
    assert sum(row["principal_component"] for row in rows) == 100000
    assert sum(row["total_due"] for row in rows) > 100000


def test_monthly_payment_matches_amortized_formula() -> None:
    assert monthly_payment(12000, 0, 12) == 1000
    assert monthly_payment(100000, 12, 12) == 8884.88


def test_payment_allocation_uses_oldest_installment_first() -> None:
    rows = amortization_schedule(12000, 0, 12)
    remaining, changed = allocate_payment(2500, rows)
    assert remaining == 0
    assert len(changed) == 3
    assert rows[0]["status"] == "paid"
    assert rows[1]["status"] == "paid"
    assert rows[2]["status"] == "partially_paid"
    assert rows[3]["status"] == "upcoming"
    assert outstanding_balance(rows) == 9500


def test_partial_payment_then_full_payment_closes_loan() -> None:
    rows = amortization_schedule(12000, 0, 12)
    allocate_payment(500, rows)
    allocate_payment(11500, rows)
    assert outstanding_balance(rows) == 0
    assert all(row["status"] == "paid" for row in rows)


def test_leap_day_due_dates_are_valid() -> None:
    rows = amortization_schedule(12000, 0, 12, datetime(2024, 1, 31, tzinfo=timezone.utc))
    assert rows[0]["due_date"].month == 2
    assert rows[0]["due_date"].day == 29
