from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import Settings
from ..models import AuditLog, User
from ..schemas import InsightsOut, NotificationOut
from ..security import SecurityDependencies
from ..service import LoanService


def make_router(deps: SecurityDependencies, settings: Settings) -> APIRouter:
    router = APIRouter(tags=["operations"])

    def get_service(request: Request, db: Session = Depends(deps.get_db)) -> LoanService:
        return LoanService(db, getattr(request.app.state, "settings", settings))

    @router.get("/api/dashboard")
    def dashboard(
        user: User = Depends(deps.current_user), svc: LoanService = Depends(get_service)
    ) -> dict:
        return svc.dashboard(user)

    @router.get("/api/analytics/insights", response_model=InsightsOut)
    def insights(
        user: User = Depends(deps.current_user), svc: LoanService = Depends(get_service)
    ) -> dict:
        return svc.insights(user)

    @router.get("/api/notifications", response_model=list[NotificationOut])
    def list_notifications(
        unread_only: bool = False,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ):
        return svc.list_notifications(user, unread_only)

    @router.patch("/api/notifications")
    def mark_read(
        notification_id: int | None = Query(default=None),
        all_read: bool = False,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> dict:
        changed = svc.mark_notifications_read(user, notification_id, all_read)
        return {
            "changed": changed,
            "notifications": [
                NotificationOut.model_validate(item).model_dump()
                for item in svc.list_notifications(user)
            ],
        }

    @router.get("/api/audit")
    def audit_log(
        limit: int = Query(default=100, ge=1, le=500),
        user: User = Depends(deps.require_roles("admin", "auditor")),
        db: Session = Depends(deps.get_db),
    ) -> list[dict]:
        rows = db.scalars(select(AuditLog).order_by(AuditLog.at.desc()).limit(limit)).all()
        return [
            {
                "id": row.id,
                "actor_email": row.actor_email,
                "actor_role": row.actor_role,
                "action": row.action,
                "target": row.target,
                "detail": row.detail,
                "at": row.at.isoformat(),
            }
            for row in rows
        ]

    return router
