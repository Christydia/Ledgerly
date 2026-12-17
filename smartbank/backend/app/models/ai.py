"""AI assistant conversations and messages."""

from __future__ import annotations

from typing import TYPE_CHECKING

from sqlalchemy import JSON, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import UUIDModel

if TYPE_CHECKING:
    from .user import User


class AiConversation(UUIDModel):
    __tablename__ = "ai_conversations"
    __table_args__ = (Index("ix_ai_conversations_user", "user_id", "updated_at"),)

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    title: Mapped[str] = mapped_column(String(150), default="New conversation", nullable=False)
    context_type: Mapped[str | None] = mapped_column(String(40))
    context_id: Mapped[str | None] = mapped_column(String(36))

    user: Mapped["User"] = relationship()
    messages: Mapped[list["AiMessage"]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan", order_by="AiMessage.created_at"
    )


class AiMessage(UUIDModel):
    __tablename__ = "ai_messages"

    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("ai_conversations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False)  # user | assistant
    content: Mapped[str] = mapped_column(Text, nullable=False)
    sources: Mapped[list | None] = mapped_column(JSON)
    suggested_questions: Mapped[list | None] = mapped_column(JSON)

    conversation: Mapped[AiConversation] = relationship(back_populates="messages")
