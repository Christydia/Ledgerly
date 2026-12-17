"""SmartBank FastAPI application entry point."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.core.database import SessionLocal, init_db, session_scope
from app.core.errors import (
    ApiError,
    api_error_handler,
    integrity_error_handler,
    unexpected_error_handler,
    validation_error_handler,
)
from app.routers import admin, ai, auth, calculators, customers, documents, loans, notifications, payments, reports
from app.services.bootstrap import bootstrap_database

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("smartbank")


@asynccontextmanager
async def lifespan(_: FastAPI):
    logger.info("Starting %s in %s mode", settings.APP_NAME, settings.ENVIRONMENT)
    init_db()
    with session_scope() as db:
        bootstrap_database(db)
    yield
    logger.info("SmartBank API stopped")


app = FastAPI(
    title="SmartBank API",
    version="1.0.0",
    description="Secure REST API for the SmartBank AI-powered loan management system.",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_exception_handler(ApiError, api_error_handler)
app.add_exception_handler(422, validation_error_handler)
app.add_exception_handler(Exception, unexpected_error_handler)

# IntegrityError is registered by class separately in FastAPI's exception middleware.
from sqlalchemy.exc import IntegrityError  # noqa: E402

app.add_exception_handler(IntegrityError, integrity_error_handler)

app.include_router(auth.router, prefix=settings.API_PREFIX)
app.include_router(customers.router, prefix=settings.API_PREFIX)
app.include_router(calculators.router, prefix=settings.API_PREFIX)
app.include_router(loans.router, prefix=settings.API_PREFIX)
app.include_router(payments.router, prefix=settings.API_PREFIX)
app.include_router(ai.router, prefix=settings.API_PREFIX)
app.include_router(reports.router, prefix=settings.API_PREFIX)
app.include_router(documents.router, prefix=settings.API_PREFIX)
app.include_router(notifications.router, prefix=settings.API_PREFIX)
app.include_router(admin.router, prefix=settings.API_PREFIX)


@app.get("/health", tags=["System"])
def health():
    return {"status": "ok", "app": settings.APP_NAME, "environment": settings.ENVIRONMENT}


@app.get("/", tags=["System"])
def root():
    return {
        "name": "SmartBank API",
        "docs": "/docs",
        "version": "1.0.0",
        "note": "Advisory calculations never constitute loan approval.",
    }


@app.middleware("http")
async def request_context(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith(settings.API_PREFIX):
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
    return response
