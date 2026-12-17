from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from ..config import Settings
from ..models import LoanProduct, User
from ..schemas import ProductCreate, ProductOut
from ..security import SecurityDependencies
from ..service import LoanService


def make_router(deps: SecurityDependencies, settings: Settings) -> APIRouter:
    router = APIRouter(prefix="/api/products", tags=["products"])

    def get_service(request: Request, db: Session = Depends(deps.get_db)) -> LoanService:
        return LoanService(db, getattr(request.app.state, "settings", settings))

    @router.get("", response_model=list[ProductOut])
    def list_products(
        include_inactive: bool = False,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> list[LoanProduct]:
        return svc.list_products(include_inactive)

    @router.post("", response_model=ProductOut, status_code=status.HTTP_201_CREATED)
    def create_product(
        payload: ProductCreate,
        user: User = Depends(deps.require_roles("admin", "manager")),
        svc: LoanService = Depends(get_service),
    ) -> LoanProduct:
        return svc.create_product(payload, user)

    return router
