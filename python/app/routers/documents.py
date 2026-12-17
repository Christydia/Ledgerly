from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, Request, Response, status, UploadFile
from sqlalchemy.orm import Session

from ..config import Settings
from ..models import Document, User
from ..schemas import DocumentOut, DocumentReviewRequest
from ..security import SecurityDependencies, STAFF_ROLES
from ..service import LoanService


def make_router(deps: SecurityDependencies, settings: Settings) -> APIRouter:
    router = APIRouter(tags=["documents"])

    def get_service(request: Request, db: Session = Depends(deps.get_db)) -> LoanService:
        return LoanService(db, getattr(request.app.state, "settings", settings))

    @router.get("/api/loans/{loan_id}/documents", response_model=list[DocumentOut])
    def list_documents(
        loan_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> list[Document]:
        return svc.list_documents(loan_id, user)

    @router.post("/api/loans/{loan_id}/documents", response_model=DocumentOut, status_code=status.HTTP_201_CREATED)
    async def upload_document(
        loan_id: int,
        file: UploadFile = File(...),
        category: str = Form("other"),
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> Document:
        content = await file.read(settings.max_upload_bytes + 1)
        return svc.upload_document(
            loan_id,
            user,
            file_name=file.filename or "document.pdf",
            mime_type=file.content_type or "application/octet-stream",
            content=content,
            category=category,
        )

    @router.get("/api/documents/{doc_id}")
    def download_document(
        doc_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> Response:
        document = svc.get_document(doc_id, user)
        if not document.content:
            return Response(status_code=404)
        return Response(
            content=document.content,
            media_type=document.mime_type,
            headers={"Content-Disposition": f'inline; filename="{document.file_name}"'},
        )

    @router.delete("/api/documents/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
    def delete_document(
        doc_id: int,
        user: User = Depends(deps.current_user),
        svc: LoanService = Depends(get_service),
    ) -> Response:
        svc.delete_document(doc_id, user)
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @router.post("/api/documents/{doc_id}/review", response_model=DocumentOut)
    def review_document(
        doc_id: int,
        payload: DocumentReviewRequest,
        user: User = Depends(deps.require_roles(*STAFF_ROLES)),
        svc: LoanService = Depends(get_service),
    ) -> Document:
        return svc.review_document(doc_id, payload, user)

    return router
