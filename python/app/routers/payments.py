from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from ..config import Settings
from ..models import Payment, User
from ..schemas import PaymentCreate, PaymentOut
from ..security import SecurityDependencies
from ..service import LoanService


def make_router(deps: SecurityDependencies, settings: Settings) -> APIRouter:
    router = APIRouter(tags=["payments"])

    def get_service(request: Request, db: Session = Depends(deps.get_db)) -> LoanService:
        return LoanService(db, getattr(request.app.state, "settings", settings))

    @router.get("/api/loans/{loan_id}/payments", response_model=list[PaymentOut])
    def list_payments(
        loan_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> list[Payment]:
        return svc.payments_for_loan(loan_id, user)

    @router.post("/api/loans/{loan_id}/payments", status_code=status.HTTP_201_CREATED)
    def record_payment(
        loan_id: int,
        payload: PaymentCreate,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> dict:
        return svc.record_payment(loan_id, payload, user)

    @router.get("/api/payments/{payment_id}/receipt")
    def payment_receipt(
        payment_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> dict:
        return svc.receipt(payment_id, user)

    return router
