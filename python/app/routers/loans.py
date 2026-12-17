from __future__ import annotations

import html

from fastapi import APIRouter, Depends, Query, Request, status
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from ..config import Settings
from ..models import Loan, User
from ..schemas import (
    DecisionRequest,
    DisburseRequest,
    InstallmentOut,
    LoanCreate,
    LoanOut,
    RiskAssessmentOut,
    StatementOut,
)
from ..security import DECISION_ROLES, STAFF_ROLES, SecurityDependencies, WRITE_ROLES
from ..service import LoanService


def make_router(deps: SecurityDependencies, settings: Settings) -> APIRouter:
    router = APIRouter(prefix="/api/loans", tags=["loans"])

    def get_service(request: Request, db: Session = Depends(deps.get_db)) -> LoanService:
        return LoanService(db, getattr(request.app.state, "settings", settings))

    @router.get("", response_model=list[LoanOut])
    def list_loans(
        user: User = Depends(deps.current_user), svc: LoanService = Depends(get_service)
    ) -> list[LoanOut]:
        return [svc.serialize_loan(loan) for loan in svc.list_loans(user)]

    @router.post("", response_model=LoanOut, status_code=status.HTTP_201_CREATED)
    def create_loan(
        payload: LoanCreate,
        user: User = Depends(deps.require_roles(*WRITE_ROLES, "customer")),
        svc: LoanService = Depends(get_service),
    ) -> LoanOut:
        return svc.serialize_loan(svc.create_loan(payload, user))

    @router.get("/{loan_id}", response_model=LoanOut)
    def get_loan(
        loan_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> LoanOut:
        return svc.serialize_loan(svc.get_loan(loan_id, user))

    @router.post("/{loan_id}/decision", response_model=LoanOut)
    def decide_loan(
        loan_id: int,
        payload: DecisionRequest,
        user: User = Depends(deps.require_roles(*DECISION_ROLES)),
        svc: LoanService = Depends(get_service),
    ) -> LoanOut:
        return svc.serialize_loan(svc.decide_loan(loan_id, payload, user))

    @router.post("/{loan_id}/disburse", response_model=LoanOut)
    def disburse_loan(
        loan_id: int,
        payload: DisburseRequest,
        user: User = Depends(deps.require_roles(*DECISION_ROLES)),
        svc: LoanService = Depends(get_service),
    ) -> LoanOut:
        return svc.serialize_loan(svc.disburse_loan(loan_id, payload, user))

    @router.get("/{loan_id}/installments", response_model=list[InstallmentOut])
    def list_installments(
        loan_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> list[InstallmentOut]:
        return [InstallmentOut(**row) for row in svc.installments(loan_id, user)]

    @router.get("/{loan_id}/statement", response_model=StatementOut)
    def statement(
        loan_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> StatementOut:
        return svc.statement(loan_id, user)

    @router.get("/{loan_id}/statement.html", response_class=HTMLResponse)
    def printable_statement(
        loan_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> str:
        statement = svc.statement(loan_id, user)
        loan = statement.loan
        rows = "".join(
            "<tr><td>{no}</td><td>{due}</td><td>{principal}</td><td>{interest}</td>"
            "<td>{total}</td><td>{paid}</td><td>{status}</td></tr>".format(
                no=row.installment_no,
                due=row.due_date.date().isoformat(),
                principal=f"{row.principal_component:,.2f}",
                interest=f"{row.interest_component:,.2f}",
                total=f"{row.total_due:,.2f}",
                paid=f"{row.amount_paid:,.2f}",
                status=html.escape(row.status),
            )
            for row in statement.installments
        )
        return f"""<!doctype html><html lang="en"><meta charset="utf-8">
<title>Loan statement #{loan.id}</title>
<style>body{{font-family:system-ui,sans-serif;margin:2rem;color:#111}}
table{{border-collapse:collapse;width:100%;margin-top:1rem}}th,td{{border:1px solid #ccc;padding:.45rem;text-align:right}}
th:first-child,td:first-child,th:last-child,td:last-child{{text-align:left}}
h1{{margin-bottom:.25rem}}section{{margin-top:1.5rem}}</style>
<h1>Loan statement #{loan.id}</h1>
<p>{html.escape(loan.borrower_name)} · {html.escape(loan.borrower_email)}</p>
<section><strong>Status:</strong> {html.escape(loan.status)} ·
<strong>Principal:</strong> ₹{loan.principal:,.2f} ·
<strong>Rate:</strong> {loan.interest_rate}% ·
<strong>Term:</strong> {loan.term_months} months ·
<strong>Outstanding:</strong> ₹{loan.outstanding:,.2f}</section>
<table><thead><tr><th>#</th><th>Due</th><th>Principal</th><th>Interest</th><th>Total</th><th>Paid</th><th>Status</th></tr></thead>
<tbody>{rows}</tbody></table></html>"""

    @router.get("/{loan_id}/assessment", response_model=RiskAssessmentOut)
    def assess_loan(
        loan_id: int,
        user: User = Depends(deps.require_roles(*STAFF_ROLES)),
        svc: LoanService = Depends(get_service),
    ) -> dict:
        return svc.assessment(loan_id, user)

    return router
