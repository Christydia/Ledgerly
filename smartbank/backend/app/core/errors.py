"""Consistent API error handling."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError

logger = logging.getLogger("smartbank")


class ApiError(Exception):
    def __init__(self, status_code: int, message: str, details: Any | None = None, code: str | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.details = details
        self.code = code or "api_error"


class NotFoundError(ApiError):
    def __init__(self, message: str = "Resource not found"):
        super().__init__(404, message, code="not_found")


class ForbiddenError(ApiError):
    def __init__(self, message: str = "You do not have permission to perform this action"):
        super().__init__(403, message, code="forbidden")


class UnauthorizedError(ApiError):
    def __init__(self, message: str = "Authentication required"):
        super().__init__(401, message, code="unauthorized")


class ConflictError(ApiError):
    def __init__(self, message: str = "Resource conflicts with existing data"):
        super().__init__(409, message, code="conflict")


class BusinessRuleError(ApiError):
    def __init__(self, message: str, details: Any | None = None):
        super().__init__(422, message, details, code="business_rule")


async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
    body: dict[str, Any] = {"error": {"code": exc.code, "message": exc.message}}
    if exc.details is not None:
        body["error"]["details"] = exc.details
    return JSONResponse(status_code=exc.status_code, content=body)


async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = []
    for item in exc.errors():
        location = [str(part) for part in item.get("loc", [])]
        if location and location[0] in {"body", "query", "path", "header"}:
            location = location[1:]
        errors.append({"field": ".".join(location), "message": item.get("msg", "Invalid value")})
    return JSONResponse(
        status_code=422,
        content={"error": {"code": "validation_error", "message": "Invalid input", "details": errors}},
    )


async def integrity_error_handler(_: Request, exc: IntegrityError) -> JSONResponse:
    logger.warning("Database integrity error: %s", exc)
    return JSONResponse(
        status_code=409,
        content={
            "error": {
                "code": "conflict",
                "message": "The request conflicts with existing data (duplicate or invalid reference)",
            }
        },
    )


async def unexpected_error_handler(_: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled API error", exc_info=exc)
    return JSONResponse(
        status_code=500,
        content={"error": {"code": "internal_error", "message": "An unexpected error occurred"}},
    )
