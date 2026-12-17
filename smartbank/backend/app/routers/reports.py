"""Dashboard, analytics and export endpoints."""

from __future__ import annotations

import csv
import io
from datetime import datetime

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_active_user
from app.models import User
from app.services import report_service

router = APIRouter(tags=["Reports"])

CSV_HEADERS = {
    "Content-Disposition": 'attachment; filename="smartbank-report.csv"',
    "Content-Type": "text/csv; charset=utf-8",
}


@router.get("/dashboard")
def dashboard(db: Session = Depends(get_db), user: User = Depends(get_current_active_user)):
    return report_service.dashboard(db, user)


@router.get("/reports/analytics")
def analytics(
    months: int = Query(default=6, ge=1, le=24),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    return report_service.analytics(db, user, months)


@router.get("/reports/export")
def export_report(
    kind: str = Query(default="loans", pattern="^(loans|payments|applications)$"),
    format: str = Query(default="csv", pattern="^(csv|xlsx)$"),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_active_user),
):
    if user.role_name == "customer":
        from app.core.errors import ForbiddenError

        raise ForbiddenError("Exports are available to bank staff only")
    headers, rows = report_service.export_rows(db, kind)
    if format == "csv":
        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(headers)
        writer.writerows(rows)
        return Response(content=output.getvalue(), headers=CSV_HEADERS)

    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = kind.title()
    sheet.append(headers)
    for row in rows:
        sheet.append(["" if value is None else str(value) for value in row])
    stream = io.BytesIO()
    workbook.save(stream)
    return Response(
        content=stream.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="smartbank-{kind}.xlsx"'},
    )
