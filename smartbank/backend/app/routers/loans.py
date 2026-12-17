"""Loan products, applications, approvals, disbursements and accounts."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_active_user, require_permission
from app.core.errors import ForbiddenError
from app.core.roles import APPROVAL_ROLES, OFFICER_ROLES
from app.models import LoanAccount, LoanApplication, LoanType, Payment, User
from app.schemas.loan import (
    AccountOut,
    ApplicationCreate,
    ApplicationDetailOut,
    ApplicationOut,
    ApplicationUpdate,
    ApprovalCreate,
    ApprovalOut,
    DisbursementCreate,
    EmiScheduleOut,
    LoanTypeOut,
    NoteCreate,
    NoteOut,
)
from app.services import finance, loan_service

router = APIRouter(tags=["Loans"])


@router.get("/loan-products", response_model=list[LoanTypeOut])
def list_products(db: Session = Depends(get_db), _: User = Depends(get_current_active_user)):
    return db.query(LoanType).filter(LoanType.is_active.is_(True)).order_by(LoanType.name).all()


@router.get("/applications", response_model=list[ApplicationOut])
def list_applications(
    status: str | None = Query(default=None),
    customer_id: str | None = Query(default=None),
    search: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    items, _ = loan_service.list_applications(
        db, user, status=status, customer_id=customer_id, search=search, page=page, page_size=page_size
    )
    result = []
    for item in items:
        out = ApplicationOut.model_validate(item)
        out.customer_name = item.customer.full_name if item.customer else None
        out.loan_type_name = item.loan_type.name if item.loan_type else None
        result.append(out)
    return result


@router.post("/applications", response_model=ApplicationDetailOut, status_code=201)
def create_application(
    payload: ApplicationCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("applications.write")),
):
    application = loan_service.create_application(db, user, payload)
    return _detail(db, user, application)


@router.get("/applications/{application_id}", response_model=ApplicationDetailOut)
def get_application(
    application_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("applications.read")),
):
    application = loan_service._application_scoped(db, user, application_id)
    return _detail(db, user, application)


def _detail(db: Session, user: User, application: LoanApplication) -> ApplicationDetailOut:
    out = ApplicationDetailOut.model_validate(application)
    out.customer_name = application.customer.full_name if application.customer else None
    out.loan_type_name = application.loan_type.name if application.loan_type else None
    out.notes = []
    for note in application.notes:
        item = NoteOut.model_validate(note)
        author = db.get(User, note.author_id) if note.author_id else None
        item.author_name = author.full_name if author else None
        out.notes.append(item)
    out.approvals = [ApprovalOut.model_validate(item) for item in application.approvals]
    if application.account:
        out.account = AccountOut.model_validate(application.account)
    return out


@router.patch("/applications/{application_id}", response_model=ApplicationDetailOut)
def update_application(
    application_id: str,
    payload: ApplicationUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("applications.write")),
):
    application = loan_service._application_scoped(db, user, application_id)
    if application.status not in {"draft", "docs_required"}:
        raise ForbiddenError("Only draft or document-pending applications can be edited")
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(application, key, value)
    db.commit()
    db.refresh(application)
    return _detail(db, user, application)


@router.post("/applications/{application_id}/notes", response_model=NoteOut, status_code=201)
def add_note(
    application_id: str,
    payload: NoteCreate,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    note = loan_service.add_note(db, user, application_id, payload.note)
    out = NoteOut.model_validate(note)
    out.author_name = user.full_name
    return out


@router.post("/applications/{application_id}/decision", response_model=ApprovalOut)
def decide(
    application_id: str,
    payload: ApprovalCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("applications.review")),
):
    return ApprovalOut.model_validate(loan_service.decide_application(db, user, application_id, payload))


@router.post("/applications/{application_id}/disburse", response_model=AccountOut, status_code=201)
def disburse(
    application_id: str,
    payload: DisbursementCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("disbursements.write")),
):
    return AccountOut.model_validate(loan_service.disburse_application(db, user, application_id, payload))


@router.get("/accounts", response_model=list[AccountOut])
def accounts(
    status: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    from app.models import Customer

    query = db.query(LoanAccount)
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        query = query.filter(LoanAccount.customer_id == own.id if own else LoanAccount.id.is_(None))
    if status:
        query = query.filter(LoanAccount.status == status)
    return query.order_by(LoanAccount.created_at.desc()).limit(limit).all()


@router.get("/accounts/{account_id}", response_model=AccountOut)
def get_account(
    account_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    account = loan_service._account_scoped(db, user, account_id)
    return AccountOut.model_validate(account)


@router.get("/accounts/{account_id}/schedule", response_model=list[EmiScheduleOut])
def schedule(
    account_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    return [EmiScheduleOut.model_validate(row) for row in loan_service.schedule_for_account(db, user, account_id)]


@router.get("/accounts/{account_id}/statement")
def statement(
    account_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    account = loan_service._account_scoped(db, user, account_id)
    rows = loan_service.schedule_for_account(db, user, account_id)
    payments = (
        db.query(Payment)
        .filter(Payment.loan_account_id == account.id)
        .order_by(Payment.paid_at.desc())
        .all()
    )
    return {
        "account": AccountOut.model_validate(account),
        "schedule": [EmiScheduleOut.model_validate(row) for row in rows],
        "payments": [
            {
                "receipt_no": payment.receipt_no,
                "amount": str(payment.amount),
                "principal": str(payment.principal_component),
                "interest": str(payment.interest_component),
                "paid_at": payment.paid_at.isoformat() if payment.paid_at else None,
                "gateway": payment.gateway,
            }
            for payment in payments
        ],
        "summary": {
            "principal": str(account.principal),
            "total_interest": finance.money(sum((finance.D(row.interest_component) for row in rows), finance.D(0))),
            "outstanding": str(account.outstanding_principal),
        },
    }
