"""Shared Pydantic helpers."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict

Money = Decimal


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True, protect_namespaces=True)


class MessageResponse(BaseModel):
    message: str


class PaginatedResponse(BaseModel):
    items: list
    total: int
    page: int
    page_size: int


class AuditItem(ORMModel):
    id: str
    action: str
    entity_type: str
    entity_id: str | None = None
    actor_email: str | None = None
    actor_role: str | None = None
    created_at: datetime
