"""SmartBank AI assistant endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_active_user
from app.models import AiConversation, User
from app.schemas.ai import ChatOut, ChatRequest, ConversationDetailOut, ConversationOut, MessageOut
from app.services import ai_service

router = APIRouter(prefix="/ai", tags=["SmartBank AI"])


@router.post("/chat", response_model=ChatOut)
def chat(
    payload: ChatRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    conversation, message, escalated = ai_service.chat(db, user, payload)
    return ChatOut(
        conversation_id=conversation.id,
        message=MessageOut.model_validate(message),
        escalated=escalated,
    )


@router.get("/conversations", response_model=list[ConversationOut])
def conversations(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    return (
        db.query(AiConversation)
        .filter(AiConversation.user_id == user.id)
        .order_by(AiConversation.updated_at.desc())
        .limit(50)
        .all()
    )


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailOut)
def conversation_detail(
    conversation_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    item = db.get(AiConversation, conversation_id)
    if not item or item.user_id != user.id:
        from app.core.errors import NotFoundError

        raise NotFoundError("Conversation not found")
    return ConversationDetailOut.model_validate(item)
