"""Seed roles, permissions, products and optional development users."""

from __future__ import annotations

import logging
import os

from sqlalchemy.orm import Session

from app.core import roles as role_defs
from app.core.config import settings
from app.core.security import encrypt_sensitive, hash_password
from app.models import Customer, LoanType, Permission, Role, RolePermission, SystemSetting, User

logger = logging.getLogger("smartbank.bootstrap")

LOAN_PRODUCTS = [
    {"code": "personal", "name": "Personal Loan", "rate": 12.5, "min": 50000, "max": 1500000, "min_t": 6, "max_t": 60},
    {"code": "home", "name": "Home Loan", "rate": 8.5, "min": 500000, "max": 10000000, "min_t": 12, "max_t": 360},
    {"code": "education", "name": "Education Loan", "rate": 9.5, "min": 50000, "max": 2000000, "min_t": 12, "max_t": 84},
    {"code": "business", "name": "Business Loan", "rate": 14.0, "min": 100000, "max": 5000000, "min_t": 6, "max_t": 72},
    {"code": "vehicle", "name": "Vehicle Loan", "rate": 10.25, "min": 100000, "max": 3000000, "min_t": 12, "max_t": 84},
    {"code": "gold", "name": "Gold Loan", "rate": 7.5, "min": 20000, "max": 1000000, "min_t": 3, "max_t": 36},
    {"code": "agricultural", "name": "Agricultural Loan", "rate": 7.0, "min": 50000, "max": 2000000, "min_t": 6, "max_t": 60},
    {"code": "medical", "name": "Medical Loan", "rate": 11.0, "min": 25000, "max": 1000000, "min_t": 3, "max_t": 60},
]

DEFAULT_SETTINGS = {
    "loan_policy": {
        "target_dti": settings.TARGET_DTI_RATIO,
        "min_credit_score": settings.MIN_CREDIT_SCORE,
        "require_manual_review": True,
        "notes": "Advisory calculator results never constitute approval.",
    },
    "late_fee_policy": {
        "flat": settings.LATE_FEE_FLAT,
        "per_day": settings.LATE_FEE_PER_DAY,
        "max_percent_of_emi": settings.LATE_FEE_MAX_PERCENT_OF_EMI,
    },
    "prepayment_policy": {
        "discount_rate": settings.PREPAYMENT_DISCOUNT_RATE,
        "foreclosure_fee": settings.FORECLOSURE_FEE,
    },
}


def seed_reference_data(db: Session) -> None:
    for role_name in role_defs.ALL_ROLES:
        if not db.query(Role).filter(Role.name == role_name).first():
            db.add(
                Role(
                    name=role_name,
                    description=role_defs.ROLE_DESCRIPTIONS[role_name],
                    is_system=True,
                )
            )
    db.flush()

    for code, description in role_defs.PERMISSIONS.items():
        if not db.query(Permission).filter(Permission.code == code).first():
            db.add(Permission(code=code, description=description))
    db.flush()

    existing_pairs = {
        (pair.role_id, pair.permission_id) for pair in db.query(RolePermission).all()
    }
    for role_name, codes in role_defs.ROLE_PERMISSIONS.items():
        role = db.query(Role).filter(Role.name == role_name).first()
        for code in codes:
            permission = db.query(Permission).filter(Permission.code == code).first()
            if role and permission and (role.id, permission.id) not in existing_pairs:
                db.add(RolePermission(role_id=role.id, permission_id=permission.id))

    for product in LOAN_PRODUCTS:
        if not db.query(LoanType).filter(LoanType.code == product["code"]).first():
            db.add(
                LoanType(
                    code=product["code"],
                    name=product["name"],
                    description=f"{product['name']} product configuration",
                    interest_rate=product["rate"],
                    min_amount=product["min"],
                    max_amount=product["max"],
                    min_tenure_months=product["min_t"],
                    max_tenure_months=product["max_t"],
                    processing_fee_rate=0,
                    is_active=True,
                )
            )

    for key, value in DEFAULT_SETTINGS.items():
        if not db.query(SystemSetting).filter(SystemSetting.key == key).first():
            db.add(SystemSetting(key=key, value=value, description=key.replace("_", " ").title()))

    db.commit()
    logger.info("Reference data seeded")


DEMO_USERS = [
    ("super.admin@smartbank.demo", "Super@123456", "Asha Rao", role_defs.SUPER_ADMIN),
    ("admin@smartbank.demo", "Admin@123456", "Rohan Mehta", role_defs.BANK_ADMIN),
    ("manager@smartbank.demo", "Manager@123456", "Neha Shah", role_defs.LOAN_MANAGER),
    ("officer@smartbank.demo", "Officer@123456", "Vikram Singh", role_defs.LOAN_OFFICER),
    ("accountant@smartbank.demo", "Accountant@123456", "Meera Iyer", role_defs.ACCOUNTANT),
    ("customer@smartbank.demo", "Customer@123456", "Ananya Sharma", role_defs.CUSTOMER),
]

DEMO_CUSTOMERS = [
    {
        "email": "customer@smartbank.demo",
        "full_name": "Ananya Sharma",
        "phone": "9876543210",
        "monthly_income": 125000,
        "annual_income": 1500000,
        "employment_type": "salaried",
        "credit_score": 742,
        "city": "Mumbai",
        "state": "Maharashtra",
        "pincode": "400001",
    },
    {
        "email": "rahul.demo@example.com",
        "full_name": "Rahul Verma",
        "phone": "9876543211",
        "monthly_income": 85000,
        "annual_income": 1020000,
        "employment_type": "salaried",
        "credit_score": 705,
        "city": "Bengaluru",
        "state": "Karnataka",
        "pincode": "560001",
    },
    {
        "email": "priya.demo@example.com",
        "full_name": "Priya Nair",
        "phone": "9876543212",
        "monthly_income": 210000,
        "annual_income": 2520000,
        "employment_type": "business",
        "credit_score": 780,
        "city": "Chennai",
        "state": "Tamil Nadu",
        "pincode": "600001",
    },
]


def seed_demo_data(db: Session) -> None:
    """Seed clearly-labelled demo accounts outside production only."""
    if settings.is_production or os.getenv("SMARTBANK_SKIP_DEMO") == "1":
        return
    for email, password, name, role_name in DEMO_USERS:
        if db.query(User).filter(User.email == email).first():
            continue
        role = db.query(Role).filter(Role.name == role_name).first()
        if not role:
            continue
        user = User(
            email=email,
            password_hash=hash_password(password),
            full_name=name,
            phone="9999999999",
            role_id=role.id,
            is_active=True,
            is_verified=True,
        )
        db.add(user)
        db.flush()

        if role_name == role_defs.CUSTOMER:
            existing = db.query(Customer).filter(Customer.email == email).first()
            if not existing:
                db.add(
                    Customer(
                        customer_code="SB-CUST-0001",
                        user_id=user.id,
                        full_name=name,
                        email=email,
                        phone=user.phone,
                        monthly_income=125000,
                        annual_income=1500000,
                        employment_type="salaried",
                        credit_score=742,
                        city="Mumbai",
                        state="Maharashtra",
                        pincode="400001",
                        kyc_status="verified",
                        is_active=True,
                        created_by=user.id,
                    )
                )
    db.flush()

    counter = 2
    for item in DEMO_CUSTOMERS[1:]:
        if db.query(Customer).filter(Customer.email == item["email"]).first():
            continue
        db.add(
            Customer(
                customer_code=f"SB-CUST-{counter:04d}",
                full_name=item["full_name"],
                email=item["email"],
                phone=item["phone"],
                monthly_income=item["monthly_income"],
                annual_income=item["annual_income"],
                employment_type=item["employment_type"],
                credit_score=item["credit_score"],
                city=item["city"],
                state=item["state"],
                pincode=item["pincode"],
                kyc_status="verified",
                is_active=True,
                aadhaar_number=encrypt_sensitive("123456789012"),
                pan_number=encrypt_sensitive("ABCDE1234F"),
            )
        )
        counter += 1
    db.commit()
    logger.info("Demo data seeded")


def bootstrap_database(db: Session) -> None:
    seed_reference_data(db)
    seed_demo_data(db)
