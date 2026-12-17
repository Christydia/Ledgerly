"""KYC document upload, review and secure download."""

from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import get_current_active_user, require_permission
from app.core.errors import ApiError, ForbiddenError, NotFoundError
from app.models import Customer, CustomerDocument, User
from app.schemas.customer import DocumentOut, DocumentReviewRequest

router = APIRouter(prefix="/documents", tags=["Documents"])

DOCUMENT_TYPES = {
    "identity",
    "address",
    "income",
    "bank_statement",
    "photo",
    "employment",
    "loan_agreement",
    "other",
}


def _customer(db: Session, user: User, customer_id: str | None) -> Customer:
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own:
            raise NotFoundError("Customer profile not linked to this account")
        if customer_id and customer_id != own.id:
            raise ForbiddenError("You can only upload documents to your own profile")
        return own
    if not customer_id:
        raise ApiError(400, "customer_id is required for staff uploads")
    customer = db.get(Customer, customer_id)
    if not customer:
        raise NotFoundError("Customer not found")
    return customer


def _safe_path(stored: str) -> Path:
    root = settings.upload_path.resolve()
    path = (root / stored).resolve()
    if not str(path).startswith(str(root)):
        raise ForbiddenError("Invalid document path")
    return path


@router.get("", response_model=list[DocumentOut])
def list_documents(
    customer_id: str | None = Query(default=None),
    document_type: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=300),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("documents.read")),
):
    query = db.query(CustomerDocument)
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        query = query.filter(CustomerDocument.customer_id == own.id if own else CustomerDocument.id.is_(None))
    elif customer_id:
        query = query.filter(CustomerDocument.customer_id == customer_id)
    if document_type:
        query = query.filter(CustomerDocument.document_type == document_type)
    return query.order_by(CustomerDocument.created_at.desc()).limit(limit).all()


@router.post("", response_model=DocumentOut, status_code=201)
async def upload_document(
    file: UploadFile = File(...),
    document_type: str = Form(...),
    customer_id: str | None = Form(default=None),
    application_id: str | None = Form(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("documents.read")),
):
    if document_type not in DOCUMENT_TYPES:
        raise ApiError(400, f"document_type must be one of: {', '.join(sorted(DOCUMENT_TYPES))}")
    customer = _customer(db, user, customer_id)
    if user.role_name == "customer" and application_id:
        from app.models import LoanApplication

        application = db.get(LoanApplication, application_id)
        if not application or application.customer_id != customer.id:
            raise ForbiddenError("You can only link documents to your own applications")

    allowed = {mime.strip() for mime in settings.ALLOWED_DOCUMENT_TYPES.split(",")}
    if file.content_type not in allowed:
        raise ApiError(400, "Only PDF, PNG, JPEG and WEBP documents are allowed")
    content = await file.read()
    max_bytes = settings.MAX_UPLOAD_MB * 1024 * 1024
    if not content:
        raise ApiError(400, "The uploaded file is empty")
    if len(content) > max_bytes:
        raise ApiError(400, f"Document must be smaller than {settings.MAX_UPLOAD_MB} MB")

    digest = hashlib.sha256(content).hexdigest()
    duplicate = (
        db.query(CustomerDocument)
        .filter(CustomerDocument.sha256 == digest, CustomerDocument.customer_id == customer.id)
        .first()
    )
    directory = settings.upload_path / "documents"
    directory.mkdir(parents=True, exist_ok=True)
    extension = {
        "application/pdf": ".pdf",
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/webp": ".webp",
    }.get(file.content_type, ".bin")
    stored_name = f"{customer.id}_{secrets.token_hex(8)}{extension}"
    path = directory / stored_name
    path.write_bytes(content)

    document = CustomerDocument(
        customer_id=customer.id,
        application_id=application_id,
        document_type=document_type,
        document_name=(file.filename or "document").strip()[:200],
        storage_path=str(Path("documents") / stored_name),
        mime_type=file.content_type,
        file_size=len(content),
        sha256=digest,
        status="uploaded",
        uploaded_by=user.id,
    )
    if duplicate:
        document.status = "duplicate_flagged"
        document.rejection_reason = f"Possible duplicate of document {duplicate.id}; verify manually."
    db.add(document)
    db.flush()
    from app.services.audit import record_audit

    record_audit(
        db,
        action="document.uploaded",
        entity_type="document",
        entity_id=document.id,
        actor=user,
        after={"customer_id": customer.id, "sha256": digest, "duplicate": bool(duplicate)},
    )
    db.commit()
    db.refresh(document)
    return document


@router.get("/{document_id}/download")
def download_document(
    document_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("documents.read")),
):
    document = db.get(CustomerDocument, document_id)
    if not document:
        raise NotFoundError("Document not found")
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own or document.customer_id != own.id:
            raise ForbiddenError("You can only download your own documents")
    path = _safe_path(document.storage_path)
    if not path.exists():
        raise NotFoundError("Document file is missing")
    return FileResponse(path, filename=document.document_name, media_type=document.mime_type)


@router.post("/{document_id}/review", response_model=DocumentOut)
def review_document(
    document_id: str,
    payload: DocumentReviewRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_permission("documents.review")),
):
    document = db.get(CustomerDocument, document_id)
    if not document:
        raise NotFoundError("Document not found")
    if payload.status == "rejected" and not payload.rejection_reason:
        raise ApiError(400, "A rejection reason is required")
    document.status = payload.status
    document.rejection_reason = payload.rejection_reason if payload.status == "rejected" else None
    document.expiry_date = payload.expiry_date
    document.reviewed_by = user.id
    document.reviewed_at = datetime.now(timezone.utc)
    from app.services.audit import record_audit

    record_audit(
        db,
        action=f"document.{payload.status}",
        entity_type="document",
        entity_id=document.id,
        actor=user,
        after={"status": payload.status, "reason": payload.rejection_reason},
    )
    db.commit()
    db.refresh(document)
    return document


@router.delete("/{document_id}")
def delete_document(
    document_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    document = db.get(CustomerDocument, document_id)
    if not document:
        raise NotFoundError("Document not found")
    if user.role_name != "customer" and user.role_name not in {"super_admin", "bank_admin", "loan_officer", "loan_manager"}:
        raise ForbiddenError("Your role cannot delete documents")
    if user.role_name == "customer":
        own = db.query(Customer).filter(Customer.user_id == user.id).first()
        if not own or document.customer_id != own.id:
            raise ForbiddenError("You can only delete your own documents")
        if document.status in {"verified", "under_review"}:
            raise ForbiddenError("A verified document cannot be deleted; contact support")
    path = _safe_path(document.storage_path)
    db.delete(document)
    db.commit()
    if path.exists():
        path.unlink()
    return {"message": "Document deleted"}
