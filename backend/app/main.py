from __future__ import annotations

from typing import Literal

import hmac

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from .config import Settings
from .store import BaseStore, StoreError, build_store


class NewBorrowerPayload(BaseModel):
    fullName: str
    email: str
    phone: str | None = None
    creditScore: int | float | str | None = None
    monthlyIncome: int | float | str | None = None


class CreateLoanPayload(BaseModel):
    borrowerId: int | str | None = None
    newBorrower: NewBorrowerPayload | None = None
    principal: float | str
    interestRate: float | str
    termMonths: int | str
    purpose: str | None = None


class UpdateLoanStatusPayload(BaseModel):
    action: Literal['approve', 'reject', 'default', 'reactivate']


class RecordPaymentPayload(BaseModel):
    amount: float = Field(gt=0)
    method: Literal['upi', 'bank_transfer', 'card', 'cash', 'check', 'razorpay']
    note: str | None = None
    gatewayPaymentId: str | None = None


class AssessPayload(BaseModel):
    loanId: int


def create_app(settings: Settings | None = None) -> FastAPI:
    """Create and configure the Ledgerly FastAPI application."""
    cfg = settings or Settings.from_env()
    store: BaseStore = build_store(cfg)

    app = FastAPI(title='Ledgerly API', version='1.0.0', docs_url=None, redoc_url=None, openapi_url=None)
    app.state.store = store

    def require_service_token(authorization: str | None = Header(default=None)) -> None:
        # Authentication is required in every environment. A development
        # bypass makes any local service an unauthenticated loan API.
        expected = cfg.backend_api_token.encode()
        scheme, separator, raw_token = (authorization or '').partition(' ')
        supplied = raw_token.encode() if separator and scheme.lower() == 'bearer' else b''
        if len(expected) < 32 or not hmac.compare_digest(expected, supplied):
            raise HTTPException(status_code=401, detail='Unauthorized')

    @app.exception_handler(StoreError)
    async def handle_store_error(_request: Request, exc: StoreError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={'error': exc.message})

    @app.get('/health')
    def health() -> dict[str, str]:
        return {'status': 'ok'}

    @app.get('/api/dashboard', dependencies=[Depends(require_service_token)])
    def get_dashboard() -> dict:
        return store.get_dashboard_data()

    @app.post('/api/loans', status_code=201, dependencies=[Depends(require_service_token)])
    def create_loan(payload: CreateLoanPayload) -> dict:
        return store.create_loan(payload.model_dump())

    @app.patch('/api/loans/{loan_id}/status', dependencies=[Depends(require_service_token)])
    def update_loan_status(loan_id: int, payload: UpdateLoanStatusPayload) -> dict:
        return store.update_loan_status(loan_id, payload.action)

    @app.post('/api/loans/{loan_id}/payments', status_code=201, dependencies=[Depends(require_service_token)])
    def record_payment(loan_id: int, payload: RecordPaymentPayload) -> dict:
        return store.record_payment(
            loan_id,
            payload.amount,
            payload.method,
            payload.note,
            payload.gatewayPaymentId,
        )

    @app.get('/api/payments/{payment_id}/receipt', dependencies=[Depends(require_service_token)])
    def get_payment_receipt(payment_id: int) -> dict:
        return store.get_payment_receipt(payment_id)

    @app.get('/api/loans/{loan_id}/documents', dependencies=[Depends(require_service_token)])
    def list_documents(loan_id: int) -> dict:
        return {'documents': store.list_documents(loan_id)}

    @app.post('/api/loans/{loan_id}/documents', status_code=201, dependencies=[Depends(require_service_token)])
    async def upload_document(
        loan_id: int,
        file: UploadFile = File(...),
        category: str = Form('other'),
    ) -> dict:
        max_bytes = cfg.max_upload_bytes
        content = await file.read(max_bytes + 1)
        if len(content) > max_bytes:
            raise HTTPException(status_code=413, detail='File exceeds maximum allowed size of 10 MB.')
        document = store.upload_document(
            loan_id=loan_id,
            file_name=file.filename or 'document.pdf',
            mime_type=file.content_type or 'application/octet-stream',
            content=content,
            category=category,
        )
        return {'document': document}

    @app.get('/api/documents/{doc_id}', dependencies=[Depends(require_service_token)])
    def download_document(doc_id: int) -> Response:
        meta, content = store.download_document(doc_id)
        headers = {'Content-Disposition': f'inline; filename="{meta["fileName"]}"'}
        return Response(content=content, media_type=meta['mimeType'], headers=headers)

    @app.delete('/api/documents/{doc_id}', dependencies=[Depends(require_service_token)])
    def delete_document(doc_id: int) -> dict:
        store.delete_document(doc_id)
        return {'ok': True}

    @app.post('/api/ai/assess', dependencies=[Depends(require_service_token)])
    def assess_loan(payload: AssessPayload) -> dict:
        return store.assess_loan(payload.loanId)

    @app.post('/api/ai/insights', dependencies=[Depends(require_service_token)])
    def portfolio_insights() -> dict:
        return store.portfolio_insights()

    return app


app = create_app()
