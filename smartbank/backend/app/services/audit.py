"""Append-only audit trail helpers."""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditLog


def record_audit(
    db: Session,
    *,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    actor=None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    ip_address: str | None = None,
    user_agent: str | None = None,
) -> AuditLog:
    entry = AuditLog(
        actor_id=getattr(actor, "id", None),
        actor_email=getattr(actor, "email", None),
        actor_role=getattr(actor, "role_name", None),
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        before_state=before,
        after_state=after,
        ip_address=ip_address,
        user_agent=user_agent,
    )
    db.add(entry)
    return entry


def snapshot(model) -> dict[str, Any]:
    """Return a JSON-safe snapshot of a SQLAlchemy row."""
    if model is None:
        return {}
    result: dict[str, Any] = {}
    for column in model.__table__.columns:
        value = getattr(model, column.name)
        if hasattr(value, "isoformat"):
            value = value.isoformat()
        result[column.name] = str(value) if hasattr(value, "__class__") and type(value).__module__ == "decimal" else value
    return result
