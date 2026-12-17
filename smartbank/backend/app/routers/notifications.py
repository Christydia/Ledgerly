"""In-app notification endpoints."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_active_user
from app.core.errors import ForbiddenError, NotFoundError
from app.models import Notification, User

router = APIRouter(prefix="/notifications", tags=["Notifications"])


@router.get("")
def list_notifications(
    unread_only: bool = Query(default=False),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    query = db.query(Notification).filter(Notification.user_id == user.id)
    if unread_only:
        query = query.filter(Notification.is_read.is_(False))
    items = query.order_by(Notification.created_at.desc()).limit(limit).all()
    return [
        {
            "id": item.id,
            "title": item.title,
            "message": item.message,
            "category": item.category,
            "is_read": item.is_read,
            "action_url": item.action_url,
            "created_at": item.created_at,
        }
        for item in items
    ]


@router.get("/unread-count")
def unread_count(db: Session = Depends(get_db), user: User = Depends(get_current_active_user)):
    count = (
        db.query(Notification)
        .filter(Notification.user_id == user.id, Notification.is_read.is_(False))
        .count()
    )
    return {"count": count}


@router.post("/{notification_id}/read")
def mark_read(
    notification_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    item = db.get(Notification, notification_id)
    if not item or item.user_id != user.id:
        raise NotFoundError("Notification not found")
    item.is_read = True
    item.read_at = datetime.now(timezone.utc)
    db.commit()
    return {"message": "Notification marked as read"}


@router.post("/read-all")
def mark_all_read(db: Session = Depends(get_db), user: User = Depends(get_current_active_user)):
    items = db.query(Notification).filter(Notification.user_id == user.id, Notification.is_read.is_(False)).all()
    for item in items:
        item.is_read = True
        item.read_at = datetime.now(timezone.utc)
    db.commit()
    return {"message": f"Marked {len(items)} notifications as read"}
