"""Customer master data endpoints."""

from __future__ import annotations

from sqlalchemy import func, or_
from sqlalchemy.orm import Session
from fastapi import APIRouter, Depends, Query

from app.core.deps import get_current_active_user
from app.core.errors import ConflictError, ForbiddenError, NotFoundError, UnauthorizedError
from app.core.security import decrypt_sensitive, encrypt_sensitive, mask_identifier
from app.core.roles import OFFICER_ROLES
from app.models import Customer, LoanAccount, LoanApplication, User
from app.schemas.customer import CustomerCreate, CustomerDetailOut, CustomerOut, CustomerUpdate
from app.services.audit import record_audit, snapshot
from app.core.database import get_db

router = APIRouter(prefix="/customers", tags=["Customers"])


def _can_write(user: User) -> bool:
    return user.role_name in OFFICER_ROLES


def _get_customer(db: Session, user: User, customer_id: str) -> Customer:
    customer = db.get(Customer, customer_id)
    if not customer:
        raise NotFoundError("Customer not found")
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own or own.id != customer.id:
            raise ForbiddenError("You can only access your own profile")
    return customer


@router.get("", response_model=list[CustomerOut])
def list_customers(
    search: str | None = Query(default=None),
    kyc_status: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    query = db.query(Customer)
    if user.role_name == "customer":
        query = query.filter(Customer.user_id == user.id)
    if search:
        pattern = f"%{search.strip()}%"
        query = query.filter(
            or_(Customer.full_name.ilike(pattern), Customer.email.ilike(pattern), Customer.phone.ilike(pattern), Customer.customer_code.ilike(pattern))
        )
    if kyc_status:
        query = query.filter(Customer.kyc_status == kyc_status)
    if is_active is not None:
        query = query.filter(Customer.is_active.is_(is_active))
    return query.order_by(Customer.created_at.desc()).limit(limit).all()


@router.post("", response_model=CustomerOut, status_code=201)
def create_customer(
    payload: CustomerCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    if not _can_write(user):
        raise ForbiddenError("Your role cannot create customers")
    email = str(payload.email).lower().strip()
    if db.query(Customer).filter(Customer.email == email).first():
        raise ConflictError("A customer with this email already exists")
    count = db.scalar(func.count(Customer.id)) or 0
    code = f"SB-CUST-{count + 1:04d}"
    while db.query(Customer).filter(Customer.customer_code == code).first():
        count += 1
        code = f"SB-CUST-{count + 1:04d}"

    customer = Customer(
        customer_code=code,
        full_name=payload.full_name,
        email=email,
        phone=payload.phone,
        date_of_birth=payload.date_of_birth,
        gender=payload.gender,
        aadhaar_number=encrypt_sensitive(payload.aadhaar_number),
        pan_number=encrypt_sensitive(payload.pan_number),
        address_line1=payload.address_line1,
        address_line2=payload.address_line2,
        city=payload.city,
        state=payload.state,
        pincode=payload.pincode,
        employment_type=payload.employment_type,
        employer_name=payload.employer_name,
        employment_duration_months=payload.employment_duration_months,
        monthly_income=payload.monthly_income,
        annual_income=payload.annual_income,
        existing_emi=payload.existing_emi,
        existing_loans=payload.existing_loans,
        credit_score=payload.credit_score,
        credit_history_notes=payload.credit_history_notes,
        kyc_status=payload.kyc_status,
        user_id=payload.linked_user_id,
        created_by=user.id,
    )
    db.add(customer)
    db.flush()
    record_audit(db, action="customer.created", entity_type="customer", entity_id=customer.id, actor=user, after=snapshot(customer))
    db.commit()
    db.refresh(customer)
    return customer


@router.get("/me", response_model=CustomerDetailOut)
def my_profile(db: Session = Depends(get_db), user: User = Depends(get_current_active_user)):
    customer = db.query(Customer).filter(Customer.user_id == user.id).first()
    if not customer:
        raise NotFoundError("Customer profile not linked to this account")
    return _detail(db, customer)


@router.get("/{customer_id}", response_model=CustomerDetailOut)
def get_customer(customer_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_active_user)):
    return _detail(db, _get_customer(db, user, customer_id))


def _detail(db: Session, customer: Customer) -> CustomerDetailOut:
    base = CustomerDetailOut.model_validate(customer)
    base.aadhaar_masked = mask_identifier(customer.aadhaar_number)
    base.pan_masked = mask_identifier(customer.pan_number)
    base.application_count = db.query(func.count(LoanApplication.id)).filter(
        LoanApplication.customer_id == customer.id
    ).scalar() or 0
    base.account_count = db.query(func.count(LoanAccount.id)).filter(
        LoanAccount.customer_id == customer.id
    ).scalar() or 0
    return base


@router.patch("/{customer_id}", response_model=CustomerOut)
def update_customer(
    customer_id: str,
    payload: CustomerUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    customer = _get_customer(db, user, customer_id)
    if user.role_name == "customer" and not _can_write(user):
        allowed = {"full_name", "phone", "address_line1", "address_line2", "city", "state", "pincode"}
        supplied = payload.model_dump(exclude_unset=True)
        if set(supplied) - allowed:
            raise ForbiddenError("Customers may only update contact and address details")
    elif not _can_write(user):
        raise ForbiddenError("Your role cannot edit customers")

    before = snapshot(customer)
    data = payload.model_dump(exclude_unset=True)
    if "email" in data and data["email"]:
        email = str(data["email"]).lower().strip()
        conflict = db.query(Customer).filter(Customer.email == email, Customer.id != customer.id).first()
        if conflict:
            raise ConflictError("A customer with this email already exists")
        data["email"] = email
    for key in ("aadhaar_number", "pan_number"):
        if key in data:
            data[key] = encrypt_sensitive(data[key])
    if "kyc_status" in data and user.role_name == "customer":
        raise ForbiddenError("Customers cannot change KYC status")
    for key, value in data.items():
        setattr(customer, key, value)
    record_audit(db, action="customer.updated", entity_type="customer", entity_id=customer.id, actor=user, before=before, after=snapshot(customer))
    db.commit()
    db.refresh(customer)
    return customer


@router.delete("/{customer_id}")
def deactivate_customer(
    customer_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    if user.role_name not in {"super_admin", "bank_admin"}:
        raise ForbiddenError("Only administrators can deactivate customers")
    customer = db.get(Customer, customer_id)
    if not customer:
        raise NotFoundError("Customer not found")
    before = snapshot(customer)
    customer.is_active = False
    record_audit(db, action="customer.deactivated", entity_type="customer", entity_id=customer.id, actor=user, before=before, after=snapshot(customer))
    db.commit()
    return {"message": "Customer deactivated"}
