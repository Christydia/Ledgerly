"""Import all ORM models so SQLAlchemy metadata is complete."""

from .ai import AiConversation, AiMessage
from .base import Base, TimestampMixin, UUIDModel, new_id, utcnow
from .customer import Customer, CustomerDocument
from .loan import (
    ApplicationNote,
    EmiSchedule,
    LoanAccount,
    LoanApproval,
    LoanApplication,
    LoanDisbursement,
    LoanType,
)
from .notification import AuditLog, Notification
from .payment import Payment, Refund, Transaction
from .system import SystemSetting
from .user import EmailToken, LoginHistory, Permission, RefreshToken, Role, RolePermission, User

__all__ = [
    "AiConversation",
    "AiMessage",
    "ApplicationNote",
    "AuditLog",
    "Base",
    "Customer",
    "CustomerDocument",
    "EmailToken",
    "EmiSchedule",
    "LoanAccount",
    "LoanApproval",
    "LoanApplication",
    "LoanDisbursement",
    "LoanType",
    "LoginHistory",
    "Notification",
    "Payment",
    "Permission",
    "Refund",
    "RefreshToken",
    "Role",
    "RolePermission",
    "SystemSetting",
    "TimestampMixin",
    "Transaction",
    "UUIDModel",
    "User",
    "new_id",
    "utcnow",
]
