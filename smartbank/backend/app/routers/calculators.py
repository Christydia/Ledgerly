"""Advisory loan calculators. Results never constitute approval."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.core.deps import get_current_active_user
from app.models import User
from app.schemas.loan import CalculationOut, CalculationRequest, EligibilityOut, EligibilityRequest
from app.services import finance

router = APIRouter(prefix="/calculators", tags=["Calculators"])


class ScheduleRequest(CalculationRequest):
    start_date: date | None = None


class PrepaymentRequestIn(BaseModel):
    outstanding_principal: Decimal = Field(gt=0)
    annual_rate: Decimal = Field(ge=0, le=100)
    prepayment_amount: Decimal = Field(gt=0)
    discount_rate: float | None = Field(default=None, ge=0, le=1)


class ForeclosureRequestIn(BaseModel):
    outstanding_principal: Decimal = Field(gt=0)
    annual_rate: Decimal = Field(ge=0, le=100)
    interest_adjustment_days: int = Field(default=0, ge=0, le=365)
    fee: Decimal | None = Field(default=None, ge=0)


class DtiRequest(BaseModel):
    monthly_income: Decimal = Field(ge=0)
    existing_emi: Decimal = Field(default=Decimal("0"), ge=0)
    proposed_emi: Decimal = Field(ge=0)
    target_dti: float | None = Field(default=None, ge=0.05, le=0.9)


@router.post("/emi", response_model=CalculationOut)
def emi_calculator(payload: CalculationRequest, _: User = Depends(get_current_active_user)):
    result = finance.total_repayment(payload.principal, payload.annual_rate, payload.tenure_months)
    return CalculationOut(
        monthly_emi=result["monthly_emi"],
        total_interest=result["total_interest"],
        total_repayment=result["total_repayment"],
        principal=payload.principal,
        annual_rate=payload.annual_rate,
        tenure_months=payload.tenure_months,
    )


@router.post("/emi/schedule", response_model=CalculationOut)
def emi_schedule(payload: ScheduleRequest, _: User = Depends(get_current_active_user)):
    rows = finance.amortization_schedule(
        payload.principal, payload.annual_rate, payload.tenure_months, start_date=payload.start_date
    )
    total = sum((row["emi_amount"] for row in rows), Decimal("0"))
    interest = sum((row["interest_component"] for row in rows), Decimal("0"))
    return CalculationOut(
        monthly_emi=finance.calculate_emi(payload.principal, payload.annual_rate, payload.tenure_months),
        total_interest=finance.money(interest),
        total_repayment=finance.money(total),
        principal=payload.principal,
        annual_rate=payload.annual_rate,
        tenure_months=payload.tenure_months,
        schedule=[
            {
                **row,
                "opening_principal": str(row["opening_principal"]),
                "principal_component": str(row["principal_component"]),
                "interest_component": str(row["interest_component"]),
                "emi_amount": str(row["emi_amount"]),
                "closing_principal": str(row["closing_principal"]),
                "due_date": row["due_date"].isoformat(),
            }
            for row in rows
        ],
    )


@router.post("/eligibility", response_model=EligibilityOut)
def eligibility_calculator(payload: EligibilityRequest, _: User = Depends(get_current_active_user)):
    emi = finance.calculate_emi(payload.requested_amount, payload.annual_rate, payload.tenure_months)
    dti = finance.debt_to_income(payload.monthly_income, payload.existing_emi, emi)
    capacity = finance.affordable_emi(payload.monthly_income, payload.existing_emi, payload.target_dti)
    eligible = finance.eligible_principal(
        payload.monthly_income, payload.existing_emi, payload.annual_rate, payload.tenure_months, payload.target_dti
    )
    shortfall = max(finance.D(payload.requested_amount) - eligible, Decimal("0"))
    reasons: list[str] = []
    if dti is None:
        reasons.append("Monthly income must be greater than zero to estimate affordability.")
    elif dti > Decimal(str(payload.target_dti or 0.45)):
        reasons.append("Estimated DTI is above the selected target threshold.")
    if payload.credit_score is not None and payload.credit_score < 600:
        reasons.append("Illustrative credit-score review threshold is 600.")
    if shortfall > 0:
        reasons.append("Requested amount exceeds the illustrative affordability estimate.")
    if not reasons:
        reasons.append("No illustrative affordability concerns; manual review is still required.")
    return EligibilityOut(
        monthly_emi=emi,
        debt_to_income=dti,
        affordable_emi=capacity,
        eligible_amount=eligible,
        requested_amount=payload.requested_amount,
        shortfall=shortfall,
        max_tenure_months=payload.tenure_months,
        reasons=reasons,
    )


@router.post("/prepayment")
def prepayment_calculator(payload: PrepaymentRequestIn, _: User = Depends(get_current_active_user)):
    quote = finance.prepayment_quote(
        payload.outstanding_principal, payload.annual_rate, payload.prepayment_amount, payload.discount_rate
    )
    return {key: str(value) for key, value in quote.items()} | {
        "note": "Illustrative quote. Final amounts require authorized confirmation."
    }


@router.post("/foreclosure")
def foreclosure_calculator(payload: ForeclosureRequestIn, _: User = Depends(get_current_active_user)):
    quote = finance.foreclosure_quote(
        payload.outstanding_principal,
        payload.annual_rate,
        fee=payload.fee,
        interest_adjustment_days=payload.interest_adjustment_days,
    )
    return {key: str(value) for key, value in quote.items()} | {
        "note": "Illustrative quote. Final settlement requires authorized confirmation."
    }


@router.post("/dti")
def dti_calculator(payload: DtiRequest, _: User = Depends(get_current_active_user)):
    ratio = finance.debt_to_income(payload.monthly_income, payload.existing_emi, payload.proposed_emi)
    capacity = finance.affordable_emi(payload.monthly_income, payload.existing_emi, payload.target_dti)
    return {
        "debt_to_income": str(ratio) if ratio is not None else None,
        "affordable_emi": str(capacity),
        "headroom": str(max(capacity - payload.proposed_emi, Decimal("0"))),
        "note": "Illustrative debt-to-income estimate only.",
    }
