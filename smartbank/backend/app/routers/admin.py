"""User, role, audit and system settings administration."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core import roles as role_defs
from app.core.database import get_db
from app.core.deps import get_current_active_user, require_permission
from app.core.errors import ConflictError, ForbiddenError, NotFoundError
from app.core.security import hash_password
from app.models import AuditLog, Permission, Role, RolePermission, SystemSetting, User
from app.schemas.auth import UserCreateRequest, UserOut
from app.schemas.common import AuditItem
from app.services.audit import record_audit, snapshot

router = APIRouter(prefix="/admin", tags=["Administration"])


@router.get("/users", response_model=list[UserOut])
def list_users(
    search: str | None = Query(default=None),
    role: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_active_user),
):
    query = db.query(User).join(Role)
    if search:
        query = query.filter(User.full_name.ilike(f"%{search}%") | User.email.ilike(f"%{search}%"))
    if role:
        query = query.filter(Role.name == role)
    return query.order_by(User.created_at.desc()).limit(limit).all()


@router.post("/users", response_model=UserOut, status_code=201)
def create_user(
    payload: UserCreateRequest,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("users.write")),
):
    email = str(payload.email).lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise ConflictError("An account with this email already exists")
    role = db.query(Role).filter(Role.name == payload.role).first()
    if not role:
        raise NotFoundError("Role not found")
    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        phone=payload.phone,
        role_id=role.id,
        is_active=payload.is_active,
        is_verified=True,
    )
    db.add(user)
    db.flush()
    record_audit(db, action="user.created", entity_type="user", entity_id=user.id, actor=actor, after=snapshot(user))
    db.commit()
    db.refresh(user)
    return user


@router.patch("/users/{user_id}", response_model=UserOut)
def update_user(
    user_id: str,
    payload: dict,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("users.write")),
):
    user = db.get(User, user_id)
    if not user:
        raise NotFoundError("User not found")
    before = snapshot(user)
    if "role" in payload:
        role = db.query(Role).filter(Role.name == payload.pop("role")).first()
        if not role:
            raise NotFoundError("Role not found")
        user.role_id = role.id
    if "is_active" in payload:
        if user.id == actor.id and not payload["is_active"]:
            raise ForbiddenError("You cannot deactivate your own account")
        user.is_active = bool(payload["is_active"])
    for key in ("full_name", "phone"):
        if key in payload:
            setattr(user, key, payload[key])
    if "password" in payload:
        user.password_hash = hash_password(payload["password"])
        user.password_changed_at = datetime.now(timezone.utc)
    record_audit(db, action="user.updated", entity_type="user", entity_id=user.id, actor=actor, before=before, after=snapshot(user))
    db.commit()
    db.refresh(user)
    return user


@router.get("/roles")
def list_roles(db: Session = Depends(get_db), _: User = Depends(get_current_active_user)):
    roles = db.query(Role).order_by(Role.name).all()
    return [
        {
            "id": role.id,
            "name": role.name,
            "description": role.description,
            "is_system": role.is_system,
            "permissions": sorted(
                permission.code
                for permission in db.query(Permission)
                .join(RolePermission, RolePermission.permission_id == Permission.id)
                .filter(RolePermission.role_id == role.id)
                .all()
            ),
        }
        for role in roles
    ]


@router.get("/audit-logs", response_model=list[AuditItem])
def audit_logs(
    action: str | None = Query(default=None),
    entity_type: str | None = Query(default=None),
    actor_id: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("audit.read")),
):
    query = db.query(AuditLog)
    if action:
        query = query.filter(AuditLog.action.ilike(f"%{action}%"))
    if entity_type:
        query = query.filter(AuditLog.entity_type == entity_type)
    if actor_id:
        query = query.filter(AuditLog.actor_id == actor_id)
    return query.order_by(AuditLog.created_at.desc()).limit(limit).all()


@router.get("/settings")
def get_settings(db: Session = Depends(get_db), _: User = Depends(get_current_active_user)):
    return {item.key: item.value for item in db.query(SystemSetting).all()}


@router.put("/settings")
def update_settings(
    payload: dict,
    db: Session = Depends(get_db),
    actor: User = Depends(require_permission("settings.write")),
):
    for key, value in payload.items():
        item = db.query(SystemSetting).filter(SystemSetting.key == key).first()
        if item:
            item.value = value
            item.updated_by = actor.id
        else:
            db.add(SystemSetting(key=key, value=value, updated_by=actor.id))
    record_audit(db, action="settings.updated", entity_type="system_setting", actor=actor, after=payload)
    db.commit()
    return {"message": "Settings updated", "settings": {item.key: item.value for item in db.query(SystemSetting).all()}}
