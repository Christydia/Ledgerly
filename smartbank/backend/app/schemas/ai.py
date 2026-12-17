"""AI assistant schemas."""

from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from .common import ORMModel


class ConversationOut(ORMModel):
    id: str
    title: str
    context_type: str | None = None
    context_id: str | None = None
    created_at: datetime
    updated_at: datetime


class MessageOut(ORMModel):
    id: str
    role: str
    content: str
    sources: list | None = None
    suggested_questions: list | None = None
    created_at: datetime


class ConversationDetailOut(ConversationOut):
    messages: list[MessageOut] = []


class ChatRequest(BaseModel):
    conversation_id: str | None = None
    message: str = Field(min_length=1, max_length=4000)
    context_type: str | None = Field(default=None, max_length=40)
    context_id: str | None = Field(default=None, max_length=36)


class ChatOut(BaseModel):
    conversation_id: str
    message: MessageOut
    escalated: bool = False
    disclaimer: str = (
        "SmartBank AI provides general guidance only. It cannot approve loans, "
        "guarantee eligibility, make credit decisions or move money."
    )
