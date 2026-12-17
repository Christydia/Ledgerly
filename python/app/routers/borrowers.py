from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from ..config import Settings
from ..models import Borrower, User
from ..schemas import BorrowerCreate, BorrowerOut, BorrowerUpdate
from ..security import SecurityDependencies, WRITE_ROLES
from ..service import LoanService


def make_router(deps: SecurityDependencies, settings: Settings) -> APIRouter:
    router = APIRouter(prefix="/api/borrowers", tags=["borrowers"])

    def get_service(request: Request, db: Session = Depends(deps.get_db)) -> LoanService:
        return LoanService(db, getattr(request.app.state, "settings", settings))

    @router.get("", response_model=list[BorrowerOut])
    def list_borrowers(
        user: User = Depends(deps.current_user), svc: LoanService = Depends(get_service)
    ) -> list[Borrower]:
        return svc.list_borrowers(user)

    @router.post("", response_model=BorrowerOut, status_code=status.HTTP_201_CREATED)
    def create_borrower(
        payload: BorrowerCreate,
        user: User = Depends(deps.require_roles(*WRITE_ROLES)),
        svc: LoanService = Depends(get_service),
    ) -> Borrower:
        return svc.create_borrower(payload, user)

    @router.get("/{borrower_id}", response_model=BorrowerOut)
    def get_borrower(
        borrower_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> Borrower:
        return svc.get_borrower(borrower_id, user)

    @router.patch("/{borrower_id}", response_model=BorrowerOut)
    def update_borrower(
        borrower_id: int,
        payload: BorrowerUpdate,
        user: User = Depends(deps.require_roles("admin", "manager", "loan_officer")),
        svc: LoanService = Depends(get_service),
    ) -> Borrower:
        return svc.update_borrower(borrower_id, payload, user)

    return router
