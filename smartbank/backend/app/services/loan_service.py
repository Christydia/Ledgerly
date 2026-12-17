"""Loan lifecycle service: applications, decisions, disbursement and schedules."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.errors import BusinessRuleError, ConflictError, ForbiddenError, NotFoundError
from app.core.roles import APPROVAL_ROLES
from app.models import (
    ApplicationNote,
    AuditLog,
    Customer,
    EmiSchedule,
    LoanAccount,
    LoanApproval,
    LoanApplication,
    LoanDisbursement,
    LoanType,
    Notification,
    User,
)
from app.schemas.loan import ApplicationCreate, ApprovalCreate, DisbursementCreate
from app.services import finance
from app.services.audit import record_audit, snapshot
from app.services.notification import notify_user

ACTIVE_APPLICATION_STATUSES = {"draft", "submitted", "under_review", "docs_required", "approved"}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def next_number(db: Session, model, column, prefix: str) -> str:
    count = db.scalar(select(func.count()).select_from(model)) or 0
    candidate = f"{prefix}-{count + 1:06d}"
    while db.scalar(select(model).where(column == candidate)):
        count += 1
        candidate = f"{prefix}-{count + 1:06d}"
    return candidate


def _customer_scoped(db: Session, user: User, customer_id: str) -> Customer:
    customer = db.get(Customer, customer_id)
    if not customer or not customer.is_active:
        raise NotFoundError("Customer not found")
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own or own.id != customer_id:
            raise ForbiddenError("You can only access your own loan applications")
    return customer


def _application_scoped(db: Session, user: User, application_id: str) -> LoanApplication:
    application = db.get(LoanApplication, application_id)
    if not application:
        raise NotFoundError("Loan application not found")
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own or application.customer_id != own.id:
            raise ForbiddenError("You can only access your own loan applications")
    return application


def build_eligibility_snapshot(payload: ApplicationCreate, loan_type: LoanType) -> dict[str, Any]:
    monthly_income = finance.D(payload.monthly_income or 0)
    existing_emi = finance.D(payload.existing_emi)
    rate = loan_type.interest_rate
    tenure = payload.tenure_months
    emi = finance.calculate_emi(payload.requested_amount, rate, tenure)
    dti = finance.debt_to_income(monthly_income, existing_emi, emi)
    affordable = finance.affordable_emi(monthly_income, existing_emi)
    eligible = finance.eligible_principal(monthly_income, existing_emi, rate, tenure)
    shortfall = max(finance.D(payload.requested_amount) - eligible, Decimal("0"))
    reasons: list[str] = []
    if dti is None:
        reasons.append("Monthly income is required for a debt-to-income estimate.")
    elif dti > Decimal("0.45"):
        reasons.append("Estimated debt-to-income ratio is above the illustrative 45% threshold.")
    if payload.credit_score is not None and payload.credit_score < 600:
        reasons.append("Credit score is below the illustrative 600-point review threshold.")
    if shortfall > 0:
        reasons.append("Requested amount exceeds the illustrative affordability estimate.")
    if not reasons:
        reasons.append("No illustrative affordability concerns detected; manual review is still required.")
    return {
        "monthly_emi": str(emi),
        "debt_to_income": str(dti) if dti is not None else None,
        "affordable_emi": str(affordable),
        "eligible_amount": str(eligible),
        "shortfall": str(shortfall),
        "reasons": reasons,
        "advisory_only": True,
        "generated_at": utcnow().isoformat(),
    }


def create_application(db: Session, user: User, payload: ApplicationCreate) -> LoanApplication:
    customer = _customer_scoped(db, user, payload.customer_id)
    loan_type = db.get(LoanType, payload.loan_type_id)
    if not loan_type or not loan_type.is_active:
        raise NotFoundError("Loan product not found or inactive")
    try:
        finance.validate_loan_terms(
            payload.requested_amount,
            loan_type.interest_rate,
            payload.tenure_months,
            min_amount=loan_type.min_amount,
            max_amount=loan_type.max_amount,
            min_tenure=loan_type.min_tenure_months,
            max_tenure=loan_type.max_tenure_months,
        )
    except ValueError as exc:
        raise BusinessRuleError(str(exc)) from exc

    if payload.monthly_income is None and customer.monthly_income is not None:
        pass  # snapshot below uses customer fallback via copied payload semantics
    snapshot_payload = payload.model_copy(deep=True)
    if snapshot_payload.monthly_income is None:
        snapshot_payload.monthly_income = customer.monthly_income
    if snapshot_payload.existing_emi == 0 and customer.existing_emi:
        snapshot_payload.existing_emi = customer.existing_emi
    if snapshot_payload.credit_score is None:
        snapshot_payload.credit_score = customer.credit_score
    if snapshot_payload.employment_type is None:
        snapshot_payload.employment_type = customer.employment_type

    application = LoanApplication(
        application_no=next_number(db, LoanApplication, LoanApplication.application_no, "SB-APP"),
        customer_id=customer.id,
        loan_type_id=loan_type.id,
        requested_amount=payload.requested_amount,
        tenure_months=payload.tenure_months,
        interest_rate=loan_type.interest_rate,
        purpose=payload.purpose,
        employment_type=snapshot_payload.employment_type,
        monthly_income=snapshot_payload.monthly_income,
        existing_emi=snapshot_payload.existing_emi,
        credit_score=snapshot_payload.credit_score,
        status="submitted" if payload.submit else "draft",
        submitted_at=utcnow() if payload.submit else None,
        eligibility_snapshot=build_eligibility_snapshot(snapshot_payload, loan_type),
        created_by=user.id,
    )
    db.add(application)
    db.flush()
    record_audit(
        db,
        action="application.created",
        entity_type="loan_application",
        entity_id=application.id,
        actor=user,
        after=snapshot(application),
    )
    notify_user(
        db,
        customer.user_id,
        title="Application submitted" if payload.submit else "Draft application saved",
        message=f"Application {application.application_no} was created for {loan_type.name}.",
        category="application",
        entity_type="loan_application",
        entity_id=application.id,
        action_url=f"/applications/{application.id}",
    )
    db.commit()
    db.refresh(application)
    return application


def add_note(db: Session, user: User, application_id: str, note: str) -> ApplicationNote:
    application = _application_scoped(db, user, application_id)
    if user.role_name == "customer" and application.status != "submitted":
        raise ForbiddenError("You cannot add notes to this application")
    entry = ApplicationNote(application_id=application.id, author_id=user.id, note=note)
    db.add(entry)
    db.flush()
    record_audit(
        db,
        action="application.note_added",
        entity_type="loan_application",
        entity_id=application.id,
        actor=user,
        after={"note": note},
    )
    db.commit()
    db.refresh(entry)
    return entry


def decide_application(db: Session, user: User, application_id: str, payload: ApprovalCreate) -> LoanApproval:
    if user.role_name not in APPROVAL_ROLES:
        raise ForbiddenError("Only managers and administrators can decide applications")
    application = _application_scoped(db, user, application_id)
    if application.status in {"rejected", "disbursed", "closed"}:
        raise ConflictError(f"Application is already {application.status}")
    if payload.decision == "approve":
        if payload.approved_amount is None:
            raise BusinessRuleError("Approved amount is required")
        if payload.approved_amount > finance.D(application.requested_amount):
            raise BusinessRuleError("Approved amount cannot exceed the requested amount")
        if payload.approved_rate is not None and payload.approved_rate < 0:
            raise BusinessRuleError("Approved rate cannot be negative")
        if payload.approved_tenure_months is not None and payload.approved_tenure_months < 1:
            raise BusinessRuleError("Approved tenure must be at least one month")

    before = snapshot(application)
    decision = LoanApproval(
        application_id=application.id,
        decision=payload.decision,
        level="manager" if user.role_name == "loan_manager" else "admin",
        recommendation=payload.recommendation,
        reason=payload.reason,
        kyc_verified=payload.kyc_verified,
        documents_verified=payload.documents_verified,
        credit_assessment=payload.credit_assessment,
        approved_amount=payload.approved_amount,
        approved_rate=payload.approved_rate,
        approved_tenure_months=payload.approved_tenure_months,
        decided_by=user.id,
        decided_at=utcnow(),
    )
    db.add(decision)

    if payload.decision == "approve":
        application.status = "approved"
        application.rejection_reason = None
    elif payload.decision == "reject":
        if not payload.reason or len(payload.reason.strip()) < 10:
            raise BusinessRuleError("A rejection reason of at least 10 characters is required")
        application.status = "rejected"
        application.rejection_reason = payload.reason.strip()
    else:
        application.status = "docs_required"
    application.decided_at = utcnow()

    record_audit(
        db,
        action=f"application.{payload.decision}",
        entity_type="loan_application",
        entity_id=application.id,
        actor=user,
        before=before,
        after=snapshot(application),
    )
    customer = db.get(Customer, application.customer_id)
    notify_user(
        db,
        customer.user_id if customer else None,
        title=f"Application {payload.decision.replace('_', ' ').title()}",
        message=f"Application {application.application_no} is now {application.status.replace('_', ' ')}.",
        category="application",
        entity_type="loan_application",
        entity_id=application.id,
        action_url=f"/applications/{application.id}",
        send_email=True,
    )
    db.commit()
    db.refresh(decision)
    return decision


def disburse_application(db: Session, user: User, application_id: str, payload: DisbursementCreate) -> LoanAccount:
    if user.role_name not in APPROVAL_ROLES:
        raise ForbiddenError("Only managers and administrators can confirm disbursements")
    application = _application_scoped(db, user, application_id)
    if application.status != "approved":
        raise BusinessRuleError("Only approved applications can be disbursed")
    if application.account:
        raise ConflictError("This application has already been disbursed")
    approved = (
        db.query(LoanApproval)
        .filter(LoanApproval.application_id == application.id, LoanApproval.decision == "approve")
        .order_by(LoanApproval.decided_at.desc())
        .first()
    )
    principal = approved.approved_amount if approved and approved.approved_amount else application.requested_amount
    rate = approved.approved_rate if approved and approved.approved_rate is not None else application.interest_rate
    tenure = (
        approved.approved_tenure_months
        if approved and approved.approved_tenure_months
        else application.tenure_months
    )
    if finance.D(payload.amount) != finance.money(principal):
        raise BusinessRuleError("Disbursement amount must exactly match the approved amount")

    disbursed_at = payload.disbursed_at or utcnow()
    if disbursed_at.tzinfo is None:
        disbursed_at = disbursed_at.replace(tzinfo=timezone.utc)
    emi = finance.calculate_emi(principal, rate, tenure)
    account = LoanAccount(
        account_no=next_number(db, LoanAccount, LoanAccount.account_no, "SB-LOAN"),
        application_id=application.id,
        customer_id=application.customer_id,
        principal=principal,
        interest_rate=rate,
        tenure_months=tenure,
        emi=emi,
        outstanding_principal=principal,
        status="active",
        disbursed_at=disbursed_at,
    )
    db.add(account)
    db.flush()

    db.add(
        LoanDisbursement(
            loan_account_id=account.id,
            amount=payload.amount,
            reference_no=payload.reference_no.strip(),
            mode=payload.mode,
            status="confirmed",
            disbursed_at=disbursed_at,
            confirmed_by=user.id,
            note=payload.note,
        )
    )
    for row in finance.amortization_schedule(principal, rate, tenure, start_date=disbursed_at.date(), emi=emi):
        db.add(
            EmiSchedule(
                loan_account_id=account.id,
                installment_no=row["installment_no"],
                due_date=row["due_date"],
                opening_principal=row["opening_principal"],
                principal_component=row["principal_component"],
                interest_component=row["interest_component"],
                emi_amount=row["emi_amount"],
            )
        )

    application.status = "disbursed"
    application.decided_at = utcnow()
    record_audit(
        db,
        action="application.disbursed",
        entity_type="loan_account",
        entity_id=account.id,
        actor=user,
        after={"application_id": application.id, "amount": str(payload.amount)},
    )
    customer = db.get(Customer, application.customer_id)
    notify_user(
        db,
        customer.user_id if customer else None,
        title="Loan disbursed",
        message=f"Loan {account.account_no} has been disbursed. Your EMI schedule is now available.",
        category="loan",
        entity_type="loan_account",
        entity_id=account.id,
        action_url=f"/loans/{account.id}",
        send_email=True,
    )
    db.commit()
    db.refresh(account)
    return account


def list_applications(
    db: Session,
    user: User,
    *,
    status: str | None = None,
    customer_id: str | None = None,
    search: str | None = None,
    page: int = 1,
    page_size: int = 20,
):
    query = db.query(LoanApplication).join(Customer, LoanApplication.customer_id == Customer.id)
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own:
            return [], 0
        query = query.filter(LoanApplication.customer_id == own.id)
    if status:
        query = query.filter(LoanApplication.status == status)
    if customer_id and user.role_name != "customer":
        query = query.filter(LoanApplication.customer_id == customer_id)
    if search:
        pattern = f"%{search.strip()}%"
        query = query.filter(
            or_(
                LoanApplication.application_no.ilike(pattern),
                Customer.full_name.ilike(pattern),
                Customer.email.ilike(pattern),
            )
        )
    total = query.count()
    items = (
        query.order_by(LoanApplication.created_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return items, total


def schedule_for_account(db: Session, user: User, account_id: str) -> list[EmiSchedule]:
    account = db.get(LoanAccount, account_id)
    if not account:
        raise NotFoundError("Loan account not found")
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own or account.customer_id != own.id:
            raise ForbiddenError("You can only view your own EMI schedule")
    today = utcnow().date()
    rows = (
        db.query(EmiSchedule)
        .filter(EmiSchedule.loan_account_id == account_id)
        .order_by(EmiSchedule.installment_no)
        .all()
    )
    for row in rows:
        row.days_overdue = max((today - row.due_date).days, 0) if row.status != "paid" else 0
    return rows
