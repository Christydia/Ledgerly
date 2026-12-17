from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import finance
from .config import Settings
from .models import (
    AuditLog,
    Borrower,
    Document,
    Loan,
    LoanProduct,
    Notification,
    Payment,
    RepaymentInstallment,
    User,
    utcnow,
)
from .schemas import (
    BorrowerCreate,
    BorrowerUpdate,
    DecisionRequest,
    DisburseRequest,
    DocumentReviewRequest,
    LoanCreate,
    LoanOut,
    PaymentCreate,
    ProductCreate,
    StatementOut,
)
from .security import DECISION_ROLES, STAFF_ROLES, WRITE_ROLES, hash_password


class ServiceError(Exception):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _round(value: float | int | None) -> float:
    return round(float(value or 0), 2)


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


class LoanService:
    def __init__(self, db: Session, settings: Settings) -> None:
        self.db = db
        self.settings = settings

    # ------------------------------------------------------------------
    # Shared helpers
    # ------------------------------------------------------------------
    def audit(
        self,
        actor: User | None,
        action: str,
        target: str,
        detail: str = "",
        ip_hash: str = "",
    ) -> None:
        self.db.add(
            AuditLog(
                actor_id=actor.id if actor else None,
                actor_email=actor.email if actor else "system",
                actor_role=actor.role if actor else "system",
                action=action,
                target=target,
                detail=detail,
                ip_hash=ip_hash,
            )
        )

    def notify(
        self,
        *,
        title: str,
        body: str,
        link: str | None = None,
        borrower_id: int | None = None,
        user_ids: Iterable[int] = (),
    ) -> None:
        targets = {int(value) for value in user_ids if value is not None}
        if borrower_id is not None:
            targets.update(
                row[0]
                for row in self.db.execute(
                    select(User.id).where(User.borrower_id == borrower_id, User.active.is_(True))
                )
            )
        for user_id in targets:
            self.db.add(
                Notification(
                    user_id=user_id,
                    borrower_id=borrower_id,
                    title=title,
                    body=body,
                    link=link,
                )
            )

    def _staff_notification_ids(self) -> list[int]:
        return list(
            self.db.scalars(
                select(User.id).where(User.role.in_(("admin", "manager", "loan_officer")))
            )
        )

    def _scoped_loan_stmt(self, actor: User):
        stmt = select(Loan)
        if actor.role == "customer":
            if actor.borrower_id is None:
                stmt = stmt.where(Loan.id == -1)
            else:
                stmt = stmt.where(Loan.borrower_id == actor.borrower_id)
        return stmt

    def get_loan(self, loan_id: int, actor: User) -> Loan:
        loan = self.db.scalar(self._scoped_loan_stmt(actor).where(Loan.id == loan_id))
        if not loan:
            raise ServiceError("Loan not found.", 404)
        return loan

    def get_borrower(self, borrower_id: int, actor: User) -> Borrower:
        borrower = self.db.get(Borrower, borrower_id)
        if not borrower:
            raise ServiceError("Borrower not found.", 404)
        if actor.role == "customer" and borrower.id != actor.borrower_id:
            raise ServiceError("You cannot access this borrower.", 403)
        return borrower

    def _installment_rows(self, loan_id: int) -> list[dict[str, Any]]:
        rows = self.db.scalars(
            select(RepaymentInstallment)
            .where(RepaymentInstallment.loan_id == loan_id)
            .order_by(RepaymentInstallment.installment_no)
        ).all()
        return [
            {
                "id": row.id,
                "installment_no": row.installment_no,
                "due_date": row.due_date,
                "principal_component": _round(row.principal_component),
                "interest_component": _round(row.interest_component),
                "total_due": _round(row.total_due),
                "amount_paid": _round(row.amount_paid),
                "status": row.status,
                "paid_at": row.paid_at,
            }
            for row in rows
        ]

    def _payment_rows(self, loan_id: int) -> list[dict[str, Any]]:
        rows = self.db.scalars(
            select(Payment).where(Payment.loan_id == loan_id).order_by(Payment.paid_at)
        ).all()
        return [
            {
                "id": row.id,
                "loan_id": row.loan_id,
                "amount": _round(row.amount),
                "method": row.method,
                "note": row.note,
                "gateway_payment_id": row.gateway_payment_id,
                "paid_at": row.paid_at,
            }
            for row in rows
        ]

    def serialize_loan(self, loan: Loan) -> LoanOut:
        borrower = self.db.get(Borrower, loan.borrower_id)
        product = self.db.get(LoanProduct, loan.product_code) if loan.product_code else None
        installments = self._installment_rows(loan.id)
        payments = self._payment_rows(loan.id)
        total_due = (
            _round(sum(float(row["total_due"]) for row in installments))
            if installments
            else _round(finance.monthly_payment(loan.principal, loan.interest_rate, loan.term_months) * loan.term_months)
        )
        total_paid = _round(sum(float(row["amount"]) for row in payments))
        outstanding = _round(finance.outstanding_balance(installments)) if installments else max(0.0, total_due - total_paid)
        if loan.status in {"paid", "rejected"}:
            outstanding = 0.0
        docs_count = self.db.scalar(
            select(func.count()).select_from(Document).where(Document.loan_id == loan.id)
        ) or 0
        return LoanOut(
            id=loan.id,
            borrower_id=loan.borrower_id,
            borrower_name=borrower.full_name if borrower else "Unknown borrower",
            borrower_email=borrower.email if borrower else "",
            product_code=loan.product_code,
            product_name=product.name if product else None,
            principal=_round(loan.principal),
            interest_rate=_round(loan.interest_rate),
            term_months=int(loan.term_months),
            purpose=loan.purpose,
            status=loan.status,
            start_date=loan.start_date,
            disbursed_at=loan.disbursed_at,
            loan_account_number=loan.loan_account_number,
            monthly_payment=finance.monthly_payment(loan.principal, loan.interest_rate, loan.term_months),
            total_due=total_due,
            total_paid=total_paid,
            outstanding=outstanding,
            next_due_date=finance.next_due_date(installments),
            installments_paid=sum(1 for row in installments if row["status"] == "paid"),
            documents_count=int(docs_count),
            manual_review=bool(loan.manual_review),
            created_at=loan.created_at,
        )

    # ------------------------------------------------------------------
    # Borrowers and products
    # ------------------------------------------------------------------
    def list_borrowers(self, actor: User) -> list[Borrower]:
        stmt = select(Borrower).order_by(Borrower.full_name)
        if actor.role == "customer":
            stmt = stmt.where(Borrower.id == actor.borrower_id)
        return list(self.db.scalars(stmt))

    def create_borrower(self, payload: BorrowerCreate, actor: User) -> Borrower:
        if actor.role not in WRITE_ROLES:
            raise ServiceError("Your role cannot create borrower records.", 403)
        email = str(payload.email).strip().lower()
        if self.db.scalar(select(Borrower).where(func.lower(Borrower.email) == email)):
            raise ServiceError("A borrower with this email already exists.", 409)
        borrower = Borrower(
            full_name=payload.full_name.strip(),
            email=email,
            phone=payload.phone,
            credit_score=payload.credit_score,
            monthly_income=payload.monthly_income,
            address=payload.address,
        )
        self.db.add(borrower)
        self.db.flush()
        self.audit(actor, "borrower.create", f"borrower:{borrower.id}", borrower.email)
        return borrower

    def update_borrower(self, borrower_id: int, payload: BorrowerUpdate, actor: User) -> Borrower:
        borrower = self.get_borrower(borrower_id, actor)
        if actor.role == "customer":
            raise ServiceError("Customers cannot edit borrower records.", 403)
        for field, value in payload.model_dump(exclude_unset=True).items():
            setattr(borrower, field, value)
        self.audit(actor, "borrower.update", f"borrower:{borrower.id}")
        return borrower

    def list_products(self, include_inactive: bool = False) -> list[LoanProduct]:
        stmt = select(LoanProduct).order_by(LoanProduct.code)
        if not include_inactive:
            stmt = stmt.where(LoanProduct.active.is_(True))
        return list(self.db.scalars(stmt))

    def create_product(self, payload: ProductCreate, actor: User) -> LoanProduct:
        if actor.role not in ("admin", "manager"):
            raise ServiceError("Only administrators and managers can manage products.", 403)
        if self.db.get(LoanProduct, payload.code):
            raise ServiceError("A product with this code already exists.", 409)
        product = LoanProduct(**payload.model_dump())
        self.db.add(product)
        self.audit(actor, "product.create", f"product:{product.code}")
        return product

    # ------------------------------------------------------------------
    # Loan lifecycle
    # ------------------------------------------------------------------
    def _resolve_borrower_for_application(self, payload: LoanCreate, actor: User) -> int:
        if actor.role == "customer":
            if actor.borrower_id is None:
                raise ServiceError("Your account is not linked to a borrower profile.", 403)
            return actor.borrower_id
        if payload.borrower_id is not None:
            borrower = self.db.get(Borrower, payload.borrower_id)
            if not borrower:
                raise ServiceError("Selected borrower was not found.", 404)
            return borrower.id
        if payload.new_borrower is None:
            raise ServiceError("Select a borrower or provide new borrower details.", 400)
        details = payload.new_borrower
        email = str(details.email).strip().lower()
        existing = self.db.scalar(select(Borrower).where(func.lower(Borrower.email) == email))
        if existing:
            return existing.id
        borrower = Borrower(
            full_name=details.full_name.strip(),
            email=email,
            phone=details.phone,
            credit_score=details.credit_score,
            monthly_income=details.monthly_income,
        )
        self.db.add(borrower)
        self.db.flush()
        return borrower.id

    def create_loan(self, payload: LoanCreate, actor: User) -> Loan:
        borrower_id = self._resolve_borrower_for_application(payload, actor)
        product = self.db.get(LoanProduct, payload.product_code) if payload.product_code else None
        if payload.product_code and not product:
            raise ServiceError("Unknown loan product.", 400)
        if product and not product.active:
            raise ServiceError("This loan product is not available.", 400)

        principal = _round(payload.principal)
        term = int(payload.term_months)
        if principal <= 0 or term <= 0:
            raise ServiceError("Principal and term must be positive.", 400)
        if product:
            if not (product.min_amount <= principal <= product.max_amount):
                raise ServiceError(
                    f"Amount must be between ₹{product.min_amount:,.0f} and ₹{product.max_amount:,.0f}."
                )
            if not (product.min_term_months <= term <= product.max_term_months):
                raise ServiceError(
                    f"Term must be between {product.min_term_months} and {product.max_term_months} months."
                )
        if actor.role == "customer" and product is None:
            raise ServiceError("Select a loan product when applying as a customer.", 400)
        rate = product.interest_rate if product else payload.interest_rate
        if rate is None:
            raise ServiceError("An interest rate is required when no product is selected.", 400)

        recent = self.db.scalar(
            select(func.count())
            .select_from(Loan)
            .where(
                Loan.borrower_id == borrower_id,
                Loan.created_at >= utcnow() - timedelta(hours=24),
            )
        )
        borrower = self.db.get(Borrower, borrower_id)
        manual_review = bool(recent and recent >= 3) or bool(
            borrower and borrower.credit_score is not None and borrower.credit_score < 580
        )
        flags: list[str] = []
        if recent and recent >= 3:
            flags.append("rapid_application_burst")
        if borrower and borrower.credit_score is not None and borrower.credit_score < 580:
            flags.append("low_credit_score")

        loan = Loan(
            borrower_id=borrower_id,
            product_code=product.code if product else None,
            principal=principal,
            interest_rate=_round(rate),
            term_months=term,
            purpose=(payload.purpose or "").strip() or None,
            status="pending",
            manual_review=manual_review,
            risk_flags=flags,
        )
        self.db.add(loan)
        self.db.flush()

        self.audit(actor, "loan.application", f"loan:{loan.id}", f"₹{principal:,.2f} over {term} months")
        self.notify(
            title="New loan application",
            body=f"Application #{loan.id} from {borrower.full_name if borrower else 'a borrower'} awaits review.",
            link="/loans",
            user_ids=self._staff_notification_ids(),
        )
        self.notify(
            title="Application submitted",
            body=f"Your application #{loan.id} has been received and is awaiting review.",
            link="/loans",
            borrower_id=borrower_id,
        )
        return loan

    def decide_loan(self, loan_id: int, payload: DecisionRequest, actor: User) -> Loan:
        if actor.role not in DECISION_ROLES:
            raise ServiceError("Only administrators and managers can decide applications.", 403)
        loan = self.get_loan(loan_id, actor)
        action = payload.action
        reason = (payload.reason or "").strip()

        if action == "approve":
            if loan.status != "pending":
                raise ServiceError("Only pending applications can be approved.")
            loan.status = "active"
            loan.start_date = loan.start_date or utcnow()
            loan.approved_by = actor.email
            loan.approved_at = utcnow()
            for row in finance.amortization_schedule(
                loan.principal, loan.interest_rate, loan.term_months, loan.start_date
            ):
                self.db.add(RepaymentInstallment(loan_id=loan.id, **row))
            detail = "Application approved; repayment schedule generated."
        elif action == "reject":
            if loan.status != "pending":
                raise ServiceError("Only pending applications can be rejected.")
            if not reason:
                raise ServiceError("A rejection reason is required.")
            loan.status = "rejected"
            loan.rejected_reason = reason
            detail = f"Application rejected: {reason}"
        elif action == "default":
            if loan.status != "active":
                raise ServiceError("Only active loans can be marked as defaulted.")
            loan.status = "defaulted"
            detail = "Loan marked as defaulted."
        else:
            if loan.status != "defaulted":
                raise ServiceError("Only defaulted loans can be reactivated.")
            loan.status = "active"
            detail = "Loan reactivated."

        self.audit(actor, f"loan.{action}", f"loan:{loan.id}", detail)
        self.notify(
            title=f"Loan {action}",
            body=detail,
            link="/loans",
            borrower_id=loan.borrower_id,
        )
        return loan

    def disburse_loan(self, loan_id: int, payload: DisburseRequest, actor: User) -> Loan:
        if actor.role not in DECISION_ROLES:
            raise ServiceError("Only administrators and managers can record disbursements.", 403)
        loan = self.get_loan(loan_id, actor)
        if loan.status != "active":
            raise ServiceError("Only active loans can be disbursed.")
        if loan.loan_account_number:
            raise ServiceError("This loan has already been disbursed.", 409)
        amount = _round(payload.disbursed_amount) if payload.disbursed_amount else _round(loan.principal)
        if amount <= 0 or amount > _round(loan.principal):
            raise ServiceError("Disbursed amount must be between zero and the sanctioned principal.")
        loan.loan_account_number = f"LDB-{utcnow().year}-{loan.id:06d}"
        loan.disbursed_at = payload.disbursement_date or utcnow()
        note = (payload.reference_number or "").strip()
        self.audit(
            actor,
            "loan.disburse",
            f"loan:{loan.id}",
            f"₹{amount:,.2f} recorded under {loan.loan_account_number}. No external transfer was made.{(' Ref: ' + note) if note else ''}",
        )
        self.notify(
            title="Loan disbursed",
            body=f"₹{amount:,.2f} has been recorded under account {loan.loan_account_number}.",
            link="/loans",
            borrower_id=loan.borrower_id,
        )
        return loan

    def list_loans(self, actor: User) -> list[Loan]:
        return list(
            self.db.scalars(
                self._scoped_loan_stmt(actor).order_by(Loan.created_at.desc())
            )
        )

    def installments(self, loan_id: int, actor: User) -> list[dict[str, Any]]:
        self.get_loan(loan_id, actor)
        return self._installment_rows(loan_id)

    def record_payment(self, loan_id: int, payload: PaymentCreate, actor: User) -> dict[str, Any]:
        loan = self.get_loan(loan_id, actor)
        if loan.status not in {"active", "defaulted"}:
            raise ServiceError("Payments can only be recorded for active or defaulted loans.")
        amount = _round(payload.amount)
        if amount <= 0:
            raise ServiceError("Payment amount must be greater than zero.")
        if payload.gateway_payment_id:
            existing = self.db.scalar(
                select(Payment).where(Payment.gateway_payment_id == payload.gateway_payment_id)
            )
            if existing:
                raise ServiceError("This gateway payment has already been recorded.", 409)

        installments = self._installment_rows(loan_id)
        balance = (
            _round(finance.outstanding_balance(installments))
            if installments
            else _round(
                finance.monthly_payment(loan.principal, loan.interest_rate, loan.term_months)
                * loan.term_months
            )
            - sum(_round(row["amount"]) for row in self._payment_rows(loan_id))
        )
        if amount > balance + 0.01:
            raise ServiceError(f"Payment exceeds the remaining balance of ₹{balance:,.2f}.")

        payment = Payment(
            loan_id=loan.id,
            amount=amount,
            method=payload.method,
            note=(payload.note or "").strip() or None,
            gateway_payment_id=payload.gateway_payment_id,
            received_by=actor.email,
        )
        self.db.add(payment)
        self.db.flush()

        leftover, changed = finance.allocate_payment(amount, installments)
        for item in changed:
            row = self.db.get(RepaymentInstallment, item["id"])
            if row:
                row.amount_paid = item["amount_paid"]
                row.status = item["status"]
                row.paid_at = item["paid_at"]

        final_balance = _round(leftover) if not installments else _round(
            finance.outstanding_balance(installments)
        )
        if not installments:
            final_balance = max(0.0, _round(balance - amount))
        paid_off = final_balance <= 0.01
        if paid_off:
            loan.status = "paid"

        self.audit(
            actor,
            "payment.record",
            f"payment:{payment.id}",
            f"₹{amount:,.2f} via {payment.method} against loan #{loan.id}.",
        )
        self.notify(
            title="Payment received",
            body=f"₹{amount:,.2f} was recorded against loan #{loan.id}.",
            link="/payments",
            borrower_id=loan.borrower_id,
        )
        return {
            "payment_id": payment.id,
            "loan_id": loan.id,
            "amount": amount,
            "loan_status": loan.status,
            "paid_off": paid_off,
            "remaining_balance": final_balance,
        }

    def payments_for_loan(self, loan_id: int, actor: User) -> list[Payment]:
        self.get_loan(loan_id, actor)
        return list(
            self.db.scalars(
                select(Payment).where(Payment.loan_id == loan_id).order_by(Payment.paid_at.desc())
            )
        )

    def receipt(self, payment_id: int, actor: User) -> dict[str, Any]:
        payment = self.db.get(Payment, payment_id)
        if not payment:
            raise ServiceError("Payment not found.", 404)
        loan = self.get_loan(payment.loan_id, actor)
        borrower = self.db.get(Borrower, loan.borrower_id)
        serialized = self.serialize_loan(loan)
        return {
            "receipt_number": f"RCP-{loan.id:04d}-{payment.id:05d}",
            "payment_id": payment.id,
            "loan_id": loan.id,
            "borrower_name": borrower.full_name if borrower else "Unknown borrower",
            "borrower_email": borrower.email if borrower else "",
            "amount": _round(payment.amount),
            "method": payment.method,
            "note": payment.note,
            "paid_at": _iso(payment.paid_at),
            "loan_status": loan.status,
            "total_paid": serialized.total_paid,
            "total_due": serialized.total_due,
            "remaining_balance": serialized.outstanding,
        }

    def statement(self, loan_id: int, actor: User) -> StatementOut:
        from .schemas import BorrowerOut, InstallmentOut, PaymentOut

        loan = self.get_loan(loan_id, actor)
        borrower = self.db.get(Borrower, loan.borrower_id)
        if not borrower:
            raise ServiceError("Borrower not found.", 404)
        summary = self.serialize_loan(loan)
        installments = [
            InstallmentOut(
                id=row["id"],
                installment_no=row["installment_no"],
                due_date=row["due_date"],
                principal_component=row["principal_component"],
                interest_component=row["interest_component"],
                total_due=row["total_due"],
                amount_paid=row["amount_paid"],
                status=row["status"],
                paid_at=row["paid_at"],
            )
            for row in self._installment_rows(loan.id)
        ]
        payments = [
            PaymentOut(
                id=row["id"],
                loan_id=row["loan_id"],
                amount=row["amount"],
                method=row["method"],
                note=row["note"],
                gateway_payment_id=row["gateway_payment_id"],
                paid_at=row["paid_at"],
            )
            for row in self._payment_rows(loan.id)
        ]
        return StatementOut(
            generated_at=utcnow(),
            loan=summary,
            borrower=BorrowerOut.model_validate(borrower),
            installments=installments,
            payments=payments,
            totals={
                "principal": summary.principal,
                "interest": _round(sum(row.interest_component for row in installments)),
                "total_due": summary.total_due,
                "total_paid": summary.total_paid,
                "outstanding": summary.outstanding,
            },
        )

    def assessment(self, loan_id: int, actor: User) -> dict[str, Any]:
        if actor.role not in STAFF_ROLES:
            raise ServiceError("Risk assessments are available to staff only.", 403)
        loan = self.get_loan(loan_id, actor)
        borrower = self.db.get(Borrower, loan.borrower_id)
        installments = self._installment_rows(loan.id)
        total_due = (
            _round(sum(row["total_due"] for row in installments))
            if installments
            else _round(finance.monthly_payment(loan.principal, loan.interest_rate, loan.term_months) * loan.term_months)
        )
        total_paid = _round(sum(row["amount"] for row in self._payment_rows(loan.id)))
        docs = self.db.scalar(
            select(func.count()).select_from(Document).where(Document.loan_id == loan.id)
        ) or 0
        result = finance.assess_risk(
            principal=_round(loan.principal),
            interest_rate=_round(loan.interest_rate),
            term_months=loan.term_months,
            credit_score=borrower.credit_score if borrower else None,
            monthly_income=borrower.monthly_income if borrower else None,
            payments_count=len(self._payment_rows(loan.id)),
            total_paid=total_paid,
            total_due=total_due,
            status=loan.status,
            documents_count=int(docs),
        )
        self.audit(actor, "loan.assess", f"loan:{loan.id}", f"Risk score {result['score']}.")
        return result

    # ------------------------------------------------------------------
    # Documents
    # ------------------------------------------------------------------
    def list_documents(self, loan_id: int, actor: User) -> list[Document]:
        self.get_loan(loan_id, actor)
        return list(
            self.db.scalars(
                select(Document)
                .where(Document.loan_id == loan_id)
                .order_by(Document.uploaded_at.desc())
            )
        )

    def upload_document(
        self,
        loan_id: int,
        actor: User,
        *,
        file_name: str,
        mime_type: str,
        content: bytes,
        category: str = "other",
    ) -> Document:
        if actor.role == "auditor":
            raise ServiceError("Your role has read-only access.", 403)
        loan = self.get_loan(loan_id, actor)
        if category not in finance.DOCUMENT_CATEGORIES:
            raise ServiceError("Invalid document category.")
        if not content:
            raise ServiceError("Uploaded file is empty.")
        if len(content) > self.settings.max_upload_bytes:
            raise ServiceError("File exceeds the 10 MB limit.", 413)
        safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(file_name or "document").name).strip("._")
        safe_name = safe_name or "document"
        if Path(safe_name).suffix.lower() not in {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".docx"}:
            raise ServiceError("Allowed file types: PDF, PNG, JPG, WEBP, DOCX.")
        if mime_type not in {
            "application/pdf",
            "image/png",
            "image/jpeg",
            "image/jpg",
            "image/webp",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/octet-stream",
        }:
            raise ServiceError("Unsupported MIME type.")

        digest = hashlib.sha256(content).hexdigest()
        duplicate = self.db.scalar(
            select(Document)
            .where(
                Document.sha256 == digest,
                Document.borrower_id != loan.borrower_id,
            )
            .limit(1)
        )
        if duplicate:
            loan.manual_review = True
            if "duplicate_kyc" not in (loan.risk_flags or []):
                loan.risk_flags = [*loan.risk_flags, "duplicate_kyc"]

        document = Document(
            loan_id=loan.id,
            borrower_id=loan.borrower_id,
            file_name=safe_name,
            stored_name=f"loan_{loan.id}/{hashlib.sha256(f'{digest}{utcnow().isoformat()}'.encode()).hexdigest()[:24]}_{safe_name}",
            mime_type=mime_type,
            size_bytes=len(content),
            category=category,
            sha256=digest,
            content=content,
        )
        self.db.add(document)
        self.db.flush()
        self.audit(actor, "document.upload", f"document:{document.id}", safe_name)
        return document

    def get_document(self, doc_id: int, actor: User) -> Document:
        document = self.db.get(Document, doc_id)
        if not document:
            raise ServiceError("Document not found.", 404)
        loan = self.get_loan(document.loan_id, actor)
        if actor.role == "customer" and document.borrower_id != actor.borrower_id:
            raise ServiceError("You cannot access this document.", 403)
        if loan.borrower_id != document.borrower_id:
            raise ServiceError("Document does not belong to this loan.", 409)
        return document

    def delete_document(self, doc_id: int, actor: User) -> None:
        if actor.role == "auditor":
            raise ServiceError("Your role has read-only access.", 403)
        document = self.get_document(doc_id, actor)
        self.audit(actor, "document.delete", f"document:{doc_id}", document.file_name)
        self.db.delete(document)

    def review_document(
        self, doc_id: int, payload: DocumentReviewRequest, actor: User
    ) -> Document:
        if actor.role not in STAFF_ROLES or actor.role == "auditor":
            raise ServiceError("Only staff reviewers can verify documents.", 403)
        document = self.get_document(doc_id, actor)
        document.verification_status = payload.decision
        document.review_note = (payload.note or "").strip() or None
        document.reviewed_by = actor.email
        document.reviewed_at = utcnow()
        self.audit(
            actor,
            "document.review",
            f"document:{doc_id}",
            f"Marked {payload.decision}: {document.review_note or 'no note'}",
        )
        self.notify(
            title=f"Document {payload.decision}",
            body=f"{document.file_name} was {payload.decision}.",
            link="/documents",
            borrower_id=document.borrower_id,
        )
        return document

    # ------------------------------------------------------------------
    # Notifications, dashboard and analytics
    # ------------------------------------------------------------------
    def list_notifications(self, actor: User, unread_only: bool = False) -> list[Notification]:
        stmt = select(Notification)
        if actor.role == "customer":
            stmt = stmt.where(Notification.user_id == actor.id)
        else:
            stmt = stmt.where(Notification.user_id == actor.id)
        if unread_only:
            stmt = stmt.where(Notification.is_read.is_(False))
        return list(
            self.db.scalars(stmt.order_by(Notification.created_at.desc()).limit(100))
        )

    def mark_notifications_read(self, actor: User, notification_id: int | None, all_read: bool) -> int:
        stmt = select(Notification).where(Notification.user_id == actor.id)
        if notification_id is not None:
            stmt = stmt.where(Notification.id == notification_id)
        elif all_read:
            stmt = stmt.where(Notification.is_read.is_(False))
        else:
            raise ServiceError("Provide a notification id or set all_read=true.")
        changed = 0
        for item in self.db.scalars(stmt):
            if not item.is_read:
                item.is_read = True
                changed += 1
        if changed:
            self.audit(actor, "notification.read", "notifications", f"Marked {changed} notification(s) read.")
        return changed

    def dashboard(self, actor: User) -> dict[str, Any]:
        loans = [self.serialize_loan(loan) for loan in self.list_loans(actor)]
        loan_ids = [loan.id for loan in loans]
        payments: list[dict[str, Any]] = []
        if loan_ids:
            rows = self.db.scalars(
                select(Payment).where(Payment.loan_id.in_(loan_ids)).order_by(Payment.paid_at.desc())
            ).all()
            payments = [
                {
                    "id": row.id,
                    "loan_id": row.loan_id,
                    "amount": _round(row.amount),
                    "method": row.method,
                    "note": row.note,
                    "paid_at": _iso(row.paid_at),
                }
                for row in rows
            ]
        status_counts = {status: 0 for status in finance.LOAN_STATUSES}
        for loan in loans:
            if loan.status in status_counts:
                status_counts[loan.status] += 1
        disbursed = [loan for loan in loans if loan.status in ("active", "paid", "defaulted")]
        collections: list[dict[str, Any]] = []
        now = utcnow()
        for offset in range(6):
            total = now.year * 12 + now.month - 1 - (5 - offset)
            year, month = divmod(total, 12)
            month_sum = sum(
                row["amount"]
                for row in payments
                if row["paid_at"]
                and datetime.fromisoformat(row["paid_at"].replace("Z", "+00:00")).year == year
                and datetime.fromisoformat(row["paid_at"].replace("Z", "+00:00")).month == month + 1
            )
            collections.append(
                {
                    "month": datetime(year, month + 1, 1).strftime("%b"),
                    "amount": _round(month_sum),
                }
            )
        return {
            "stats": {
                "total_disbursed": _round(sum(loan.principal for loan in disbursed)),
                "outstanding": _round(sum(loan.outstanding for loan in loans)),
                "collected": _round(sum(row["amount"] for row in payments)),
                "active_count": status_counts["active"],
                "pending_count": status_counts["pending"],
                "default_rate": round(
                    (status_counts["defaulted"] / len(disbursed) * 100) if disbursed else 0, 2
                ),
                "avg_rate": round(
                    (sum(loan.interest_rate for loan in disbursed) / len(disbursed)) if disbursed else 0,
                    2,
                ),
                "borrower_count": len({loan.borrower_id for loan in loans}) if actor.role == "customer" else (
                    self.db.scalar(select(func.count()).select_from(Borrower)) or 0
                ),
            },
            "status_counts": status_counts,
            "loans": loans,
            "recent_payments": payments[:20],
            "collections_by_month": collections,
        }

    def insights(self, actor: User) -> dict[str, Any]:
        if actor.role not in STAFF_ROLES:
            raise ServiceError("Portfolio insights are available to staff only.", 403)
        dashboard = self.dashboard(actor)
        loans = dashboard["loans"]
        stats = dashboard["stats"]
        defaulted = [loan for loan in loans if loan.status == "defaulted"]
        missing_docs = [
            loan for loan in loans
            if loan.status in ("pending", "active") and loan.documents_count == 0
        ]
        largest = max(loans, key=lambda loan: loan.principal) if loans else None
        insights = [
            f"₹{stats['collected']:,.2f} collected against ₹{stats['total_disbursed']:,.0f} disbursed.",
            f"{stats['pending_count']} application(s) await review and {stats['active_count']} loan(s) are active.",
        ]
        if largest:
            insights.append(
                f"Largest exposure is loan #{largest.id} ({largest.borrower_name}) at ₹{largest.principal:,.0f}."
            )
        alerts = [
            f"Loan #{loan.id} ({loan.borrower_name}) is defaulted with ₹{loan.outstanding:,.2f} outstanding."
            for loan in defaulted
        ]
        if missing_docs:
            alerts.append(f"{len(missing_docs)} active/pending loan(s) have no verification documents.")
        self.audit(actor, "analytics.insights", "portfolio", "Generated portfolio insights.")
        return {
            "headline": f"₹{stats['outstanding']:,.0f} outstanding across {stats['active_count']} active loans.",
            "insights": insights,
            "alerts": alerts,
        }
