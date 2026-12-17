"""In-app notification creation plus optional email delivery hook."""

from __future__ import annotations

import logging
import smtplib
from email.message import EmailMessage

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import Notification, Role, User

logger = logging.getLogger("smartbank.notifications")


def notify_user(
    db: Session,
    user_id: str | None,
    *,
    title: str,
    message: str,
    category: str = "general",
    entity_type: str | None = None,
    entity_id: str | None = None,
    action_url: str | None = None,
    send_email: bool = False,
) -> Notification | None:
    if not user_id:
        return None
    notification = Notification(
        user_id=user_id,
        title=title,
        message=message,
        category=category,
        entity_type=entity_type,
        entity_id=entity_id,
        action_url=action_url,
    )
    db.add(notification)
    if send_email:
        user = db.get(User, user_id)
        if user:
            send_email_message(user.email, title, message)
    return notification


def notify_roles(
    db: Session,
    role_names: list[str],
    **kwargs,
) -> list[Notification]:
    users = db.query(User).join(Role).filter(Role.name.in_(role_names), User.is_active.is_(True)).all()
    return [notification for user in users if (notification := notify_user(db, user.id, **kwargs))]


def send_email_message(to: str, subject: str, body: str) -> bool:
    """Send email only when SMTP is configured; never fail a business action on email."""
    if not settings.SMTP_HOST or not settings.SMTP_USERNAME:
        logger.info("Email delivery disabled; queued in-app notification only for %s", to)
        return False
    try:
        message = EmailMessage()
        message["From"] = settings.SMTP_FROM
        message["To"] = to
        message["Subject"] = subject
        message.set_content(body)
        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as client:
            client.starttls()
            client.login(settings.SMTP_USERNAME, settings.SMTP_PASSWORD)
            client.send_message(message)
        return True
    except Exception as exc:  # noqa: BLE001 - email must not break core workflows
        logger.warning("Email send failed for %s: %s", to, exc)
        return False
