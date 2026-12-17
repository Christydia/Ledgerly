from __future__ import annotations

from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import Settings
from .models import Borrower, LoanProduct, User
from .security import hash_password

DEFAULT_PRODUCTS = (
    ("personal", "Personal loan", 50000, 1500000, 12, 60, 10.5, 1.0),
    ("home", "Home loan", 500000, 10000000, 60, 240, 8.4, 0.5),
    ("education", "Education loan", 50000, 2500000, 12, 84, 9.25, 0.5),
    ("business", "Business loan", 100000, 5000000, 12, 72, 11.75, 1.5),
    ("vehicle", "Vehicle loan", 100000, 3000000, 12, 72, 9.9, 1.0),
    ("gold", "Gold loan", 25000, 1000000, 6, 36, 7.5, 0.25),
    ("salary", "Salary loan", 25000, 500000, 6, 36, 11.25, 1.0),
    ("property", "Property loan", 500000, 8000000, 60, 180, 9.1, 0.75),
)


def seed_products(db: Session) -> int:
    created = 0
    for code, name, minimum, maximum, min_term, max_term, rate, fee in DEFAULT_PRODUCTS:
        if db.get(LoanProduct, code):
            continue
        db.add(
            LoanProduct(
                code=code,
                name=name,
                description=f"{name} with transparent reducing-balance pricing.",
                min_amount=Decimal(str(minimum)),
                max_amount=Decimal(str(maximum)),
                min_term_months=min_term,
                max_term_months=max_term,
                interest_rate=Decimal(str(rate)),
                processing_fee_pct=Decimal(str(fee)),
            )
        )
        created += 1
    if created:
        db.flush()
    return created


def seed_admin(db: Session, settings: Settings) -> User | None:
    email = settings.bootstrap_admin_email.strip().lower()
    password = settings.bootstrap_admin_password
    if not email or not password:
        return None
    existing = db.scalar(select(User).where(User.email == email))
    if existing:
        return existing
    admin = User(
        email=email,
        display_name="Administrator",
        password_hash=hash_password(password),
        role="admin",
        active=True,
    )
    db.add(admin)
    db.flush()
    return admin


def seed_demo_borrowers(db: Session) -> None:
    """Only used with INIT_DB on a local SQLite database; never in production."""
    if db.scalar(select(Borrower.id).limit(1)):
        return
    db.add_all(
        [
            Borrower(full_name="Maya Lin", email="maya.lin@example.com", credit_score=762, monthly_income=82000),
            Borrower(full_name="Carlos Rivera", email="carlos.rivera@example.com", credit_score=694, monthly_income=59000),
            Borrower(full_name="Elena Rostova", email="elena.rostova@example.com", credit_score=615, monthly_income=43000),
        ]
    )
    db.flush()
