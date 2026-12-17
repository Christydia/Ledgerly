from __future__ import annotations

import os
import re
import sqlite3
import sys
import threading
import time
import uuid
from abc import ABC, abstractmethod
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, cast

from .config import Settings
from .finance import (
    ALLOWED_EXTENSIONS,
    ALLOWED_MIME_TYPES,
    DOCUMENT_CATEGORIES,
    LOAN_STATUSES,
    PAYMENT_METHODS,
    assess_loan_risk,
    generate_portfolio_insights,
    monthly_payment,
)


class StoreError(Exception):
    """Domain or validation error mapped to an HTTP status code."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z')


def _days_ago_iso(reference: datetime, days: int) -> str:
    return (reference - timedelta(days=days)).isoformat().replace('+00:00', 'Z')


def _parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace('Z', '+00:00'))


def _sanitize_filename(name: str) -> str:
    base = Path(name or 'document').name
    cleaned = re.sub(r'[^A-Za-z0-9._-]+', '_', base).strip('._')
    return cleaned or 'document'


def _month_shift(reference: datetime, delta_months: int) -> tuple[int, int]:
    total_months = reference.year * 12 + (reference.month - 1) + delta_months
    return total_months // 12, (total_months % 12) + 1


def _serialize_document(doc: dict[str, Any]) -> dict[str, Any]:
    return {
        'id': int(doc['id']),
        'loanId': int(doc['loan_id']),
        'borrowerId': int(doc['borrower_id']),
        'fileName': str(doc['file_name']),
        'mimeType': str(doc['mime_type']),
        'sizeBytes': int(doc['size_bytes']),
        'category': str(doc['category']),
        'uploadedAt': str(doc['uploaded_at']),
    }


class BaseStore(ABC):
    """Shared loan, payment, document, and analytics logic across storage backends."""

    mode: str = 'local'

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    @abstractmethod
    def _fetch_all(
        self,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
        """Return (borrowers, loans, payments, documents)."""

    @abstractmethod
    def _get_borrower(self, borrower_id: int) -> dict[str, Any] | None: ...

    @abstractmethod
    def _find_borrower_by_email(self, email: str) -> dict[str, Any] | None: ...

    @abstractmethod
    def _insert_borrower(self, payload: dict[str, Any]) -> dict[str, Any]: ...

    @abstractmethod
    def _get_loan(self, loan_id: int) -> dict[str, Any] | None: ...

    @abstractmethod
    def _insert_loan(self, payload: dict[str, Any]) -> dict[str, Any]: ...

    @abstractmethod
    def _update_loan(self, loan_id: int, fields: dict[str, Any]) -> dict[str, Any]: ...

    @abstractmethod
    def _list_loan_payments(self, loan_id: int) -> list[dict[str, Any]]: ...

    @abstractmethod
    def _get_payment(self, payment_id: int) -> dict[str, Any] | None: ...

    @abstractmethod
    def _insert_payment(self, payload: dict[str, Any]) -> dict[str, Any]: ...

    @abstractmethod
    def _list_loan_documents(self, loan_id: int) -> list[dict[str, Any]]: ...

    @abstractmethod
    def _get_document(self, doc_id: int) -> dict[str, Any] | None: ...

    @abstractmethod
    def _insert_document(self, payload: dict[str, Any]) -> dict[str, Any]: ...

    @abstractmethod
    def _delete_document_row(self, doc_id: int) -> None: ...

    @abstractmethod
    def _save_blob(self, stored_name: str, content: bytes, mime_type: str) -> None: ...

    @abstractmethod
    def _read_blob(self, stored_name: str) -> bytes: ...

    @abstractmethod
    def _delete_blob(self, stored_name: str) -> None: ...

    def get_dashboard_data(self) -> dict[str, Any]:
        started = time.perf_counter()
        borrower_rows, loan_rows, payment_rows, doc_rows = self._fetch_all()
        db_latency_ms = round((time.perf_counter() - started) * 1000)

        borrower_by_id = {int(row['id']): row for row in borrower_rows}

        paid_by_loan: dict[int, dict[str, float | int]] = {}
        for payment in payment_rows:
            loan_id = int(payment['loan_id'])
            entry = paid_by_loan.setdefault(loan_id, {'total': 0.0, 'count': 0})
            entry['total'] = float(entry['total']) + float(payment['amount'])
            entry['count'] = int(entry['count']) + 1

        docs_by_loan: dict[int, int] = {}
        for doc in doc_rows:
            loan_id = int(doc['loan_id'])
            docs_by_loan[loan_id] = docs_by_loan.get(loan_id, 0) + 1

        loan_list: list[dict[str, Any]] = []
        for loan in sorted(loan_rows, key=lambda row: str(row['created_at']), reverse=True):
            loan_id = int(loan['id'])
            borrower_id = int(loan['borrower_id'])
            borrower = borrower_by_id.get(borrower_id)
            principal = float(loan['principal'])
            rate = float(loan['interest_rate'])
            term_months = int(loan['term_months'])
            monthly = monthly_payment(principal, rate, term_months)
            total_due = monthly * term_months
            paid_entry = paid_by_loan.get(loan_id, {'total': 0.0, 'count': 0})
            total_paid = float(paid_entry['total'])
            status = str(loan['status'])
            outstanding = max(0.0, total_due - total_paid) if status in ('active', 'defaulted') else 0.0
            monthly_income = (
                float(borrower['monthly_income'])
                if borrower and borrower.get('monthly_income') is not None
                else None
            )

            loan_list.append(
                {
                    'id': loan_id,
                    'borrowerId': borrower_id,
                    'borrowerName': borrower['full_name'] if borrower else 'Unknown borrower',
                    'borrowerEmail': borrower['email'] if borrower else '',
                    'creditScore': borrower.get('credit_score') if borrower else None,
                    'monthlyIncome': monthly_income,
                    'principal': principal,
                    'interestRate': rate,
                    'termMonths': term_months,
                    'purpose': loan.get('purpose'),
                    'status': status,
                    'startDate': loan.get('start_date'),
                    'createdAt': str(loan['created_at']),
                    'monthlyPayment': monthly,
                    'totalDue': total_due,
                    'totalPaid': total_paid,
                    'outstanding': outstanding,
                    'paymentsCount': int(paid_entry['count']),
                    'documentsCount': docs_by_loan.get(loan_id, 0),
                }
            )

        loan_by_id = {loan['id']: loan for loan in loan_list}
        payment_list = [
            {
                'id': int(payment['id']),
                'loanId': int(payment['loan_id']),
                'borrowerName': loan_by_id.get(int(payment['loan_id']), {}).get('borrowerName', 'Unknown'),
                'amount': float(payment['amount']),
                'method': str(payment['method']),
                'note': payment.get('note'),
                'paidAt': str(payment['paid_at']),
            }
            for payment in sorted(payment_rows, key=lambda row: str(row['paid_at']), reverse=True)
        ]

        document_list = [
            _serialize_document(doc)
            for doc in sorted(doc_rows, key=lambda row: str(row['uploaded_at']), reverse=True)
        ]

        status_counts = {status: 0 for status in LOAN_STATUSES}
        for loan in loan_list:
            if loan['status'] in status_counts:
                status_counts[loan['status']] += 1

        disbursed = [loan for loan in loan_list if loan['status'] in ('active', 'paid', 'defaulted')]
        total_disbursed = sum(loan['principal'] for loan in disbursed)
        outstanding_total = sum(loan['outstanding'] for loan in loan_list)
        collected_total = sum(payment['amount'] for payment in payment_list)
        avg_rate = sum(loan['interestRate'] for loan in disbursed) / len(disbursed) if disbursed else 0.0
        default_rate = (status_counts['defaulted'] / len(disbursed)) * 100.0 if disbursed else 0.0

        now = datetime.now(timezone.utc)
        collections_by_month: list[dict[str, Any]] = []
        for offset in range(6):
            year, month = _month_shift(now, -(5 - offset))
            label = datetime(year, month, 1, tzinfo=timezone.utc).strftime('%b')
            month_sum = 0.0
            for payment in payment_rows:
                paid_dt = _parse_iso(str(payment['paid_at']))
                if paid_dt.year == year and paid_dt.month == month:
                    month_sum += float(payment['amount'])
            collections_by_month.append({'month': label, 'amount': round(month_sum, 2)})

        return {
            'loans': loan_list,
            'payments': payment_list,
            'documents': document_list,
            'borrowers': [
                {
                    'id': int(borrower['id']),
                    'fullName': str(borrower['full_name']),
                    'email': str(borrower['email']),
                    'creditScore': borrower.get('credit_score'),
                }
                for borrower in sorted(borrower_rows, key=lambda row: str(row['full_name']).lower())
            ],
            'stats': {
                'totalDisbursed': total_disbursed,
                'outstanding': outstanding_total,
                'collected': collected_total,
                'activeCount': status_counts['active'],
                'pendingCount': status_counts['pending'],
                'defaultRate': default_rate,
                'avgRate': avg_rate,
                'borrowerCount': len(borrower_rows),
            },
            'statusCounts': status_counts,
            'collectionsByMonth': collections_by_month,
            'system': {
                'dbLatencyMs': db_latency_ms,
                'nodeVersion': f'Python {sys.version.split()[0]}',
                'region': os.environ.get('VERCEL_REGION', self.mode),
                'storageMode': self.mode,
            },
            'updatedAt': _now_iso(),
        }

    def create_loan(self, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            principal = float(payload.get('principal', 0))
            interest_rate = float(payload.get('interestRate', 0))
            term_months = int(payload.get('termMonths', 0))
        except (TypeError, ValueError) as exc:
            raise StoreError('Principal, interest rate, and term must be valid numbers.') from exc

        purpose = (payload.get('purpose') or '').strip() or None
        if principal < 1000:
            raise StoreError('Loan amount must be at least ₹1,000.')
        if not (0 <= interest_rate <= 100):
            raise StoreError('Annual interest rate must be between 0% and 100%.')
        if not (1 <= term_months <= 360):
            raise StoreError('Term must be between 1 and 360 months.')

        borrower_id = self._resolve_or_create_borrower(payload)
        loan = self._insert_loan(
            {
                'borrower_id': borrower_id,
                'principal': round(principal, 2),
                'interest_rate': round(interest_rate, 3),
                'term_months': term_months,
                'purpose': purpose,
                'status': 'pending',
                'start_date': None,
                'created_at': _now_iso(),
            }
        )
        return {'id': int(loan['id']), 'status': loan['status']}

    def _resolve_or_create_borrower(self, payload: dict[str, Any]) -> int:
        borrower_id_raw = payload.get('borrowerId')
        if borrower_id_raw:
            borrower = self._get_borrower(int(borrower_id_raw))
            if not borrower:
                raise StoreError('Selected borrower was not found.', 404)
            return int(borrower['id'])

        new_borrower = payload.get('newBorrower')
        if not isinstance(new_borrower, dict):
            raise StoreError('Please select an existing borrower or provide new borrower details.')

        full_name = str(new_borrower.get('fullName') or '').strip()
        email = str(new_borrower.get('email') or '').strip().lower()
        if not full_name or not email:
            raise StoreError('Borrower full name and email are required.')

        existing = self._find_borrower_by_email(email)
        if existing:
            return int(existing['id'])

        credit_score_raw = new_borrower.get('creditScore')
        credit_score = int(credit_score_raw) if credit_score_raw not in (None, '') else None
        if credit_score is not None and not (300 <= credit_score <= 850):
            raise StoreError('Credit score must be between 300 and 850.')

        income_raw = new_borrower.get('monthlyIncome')
        monthly_income = float(income_raw) if income_raw not in (None, '') else None
        if monthly_income is not None and monthly_income < 0:
            raise StoreError('Monthly income cannot be negative.')

        created = self._insert_borrower(
            {
                'full_name': full_name,
                'email': email,
                'phone': (new_borrower.get('phone') or '').strip() or None,
                'credit_score': credit_score,
                'monthly_income': monthly_income,
                'created_at': _now_iso(),
            }
        )
        return int(created['id'])

    def update_loan_status(self, loan_id: int, action: str) -> dict[str, Any]:
        loan = self._get_loan(loan_id)
        if not loan:
            raise StoreError('Loan not found.', 404)

        current = str(loan['status'])
        if action == 'approve':
            if current != 'pending':
                raise StoreError('Only pending loans can be approved.')
            updates = {'status': 'active', 'start_date': loan.get('start_date') or _now_iso()}
        elif action == 'reject':
            if current != 'pending':
                raise StoreError('Only pending loans can be rejected.')
            updates = {'status': 'rejected'}
        elif action == 'default':
            if current != 'active':
                raise StoreError('Only active loans can be marked as defaulted.')
            updates = {'status': 'defaulted'}
        elif action == 'reactivate':
            if current != 'defaulted':
                raise StoreError('Only defaulted loans can be reactivated.')
            updates = {'status': 'active'}
        else:
            raise StoreError('Unsupported loan status action.')

        updated = self._update_loan(loan_id, updates)
        return {'id': int(updated['id']), 'status': updated['status']}

    def record_payment(
        self,
        loan_id: int,
        amount: float,
        method: str,
        note: str | None = None,
        gateway_payment_id: str | None = None,
    ) -> dict[str, Any]:
        loan = self._get_loan(loan_id)
        if not loan:
            raise StoreError('Loan not found.', 404)
        if loan['status'] not in ('active', 'defaulted'):
            raise StoreError('Payments can only be recorded for active or defaulted loans.')
        if method not in PAYMENT_METHODS:
            raise StoreError('Unsupported payment method.')
        if amount <= 0:
            raise StoreError('Payment amount must be greater than zero.')

        rounded_amount = round(float(amount), 2)
        clean_note = (note or '').strip() or None
        if gateway_payment_id:
            for existing in self._list_loan_payments(loan_id):
                if existing.get('gateway_payment_id') == gateway_payment_id:
                    raise StoreError('This gateway payment has already been recorded.', 409)

        prior_paid = sum(float(p['amount']) for p in self._list_loan_payments(loan_id))
        monthly = monthly_payment(float(loan['principal']), float(loan['interest_rate']), int(loan['term_months']))
        total_due = monthly * int(loan['term_months'])
        remaining_before = max(0.0, total_due - prior_paid)

        if remaining_before > 0 and rounded_amount > remaining_before + 1.0:
            raise StoreError(
                f'Payment exceeds remaining balance (₹{remaining_before:,.2f}). Use full remaining balance instead.'
            )

        payment = self._insert_payment(
            {
                'loan_id': loan_id,
                'amount': rounded_amount,
                'method': method,
                'note': clean_note,
                'paid_at': _now_iso(),
                'gateway_payment_id': gateway_payment_id,
            }
        )

        new_total_paid = prior_paid + rounded_amount
        paid_off = new_total_paid >= total_due - 0.01
        new_status = 'paid' if paid_off else str(loan['status'])
        if paid_off:
            self._update_loan(loan_id, {'status': 'paid'})

        return {
            'payment': {
                'id': int(payment['id']),
                'loanId': int(payment['loan_id']),
                'amount': float(payment['amount']),
                'method': str(payment['method']),
                'note': payment.get('note'),
                'paidAt': str(payment['paid_at']),
            },
            'loanStatus': new_status,
            'paidOff': paid_off,
            'remainingBalance': round(max(0.0, total_due - new_total_paid), 2),
        }

    def get_payment_receipt(self, payment_id: int) -> dict[str, Any]:
        payment = self._get_payment(payment_id)
        if not payment:
            raise StoreError('Payment not found.', 404)
        loan_id = int(payment['loan_id'])
        loan = self._get_loan(loan_id)
        if not loan:
            raise StoreError('Associated loan not found.', 404)

        borrower = self._get_borrower(int(loan['borrower_id']))
        total_paid = sum(float(item['amount']) for item in self._list_loan_payments(loan_id))
        monthly = monthly_payment(float(loan['principal']), float(loan['interest_rate']), int(loan['term_months']))
        total_due = monthly * int(loan['term_months'])

        return {
            'receiptNumber': f'RCP-{loan_id:04d}-{int(payment["id"]):05d}',
            'paymentId': int(payment['id']),
            'loanId': loan_id,
            'borrowerName': borrower['full_name'] if borrower else 'Unknown borrower',
            'borrowerEmail': borrower['email'] if borrower else '',
            'amount': float(payment['amount']),
            'method': str(payment['method']),
            'note': payment.get('note'),
            'paidAt': str(payment['paid_at']),
            'loanPrincipal': float(loan['principal']),
            'totalDue': round(total_due, 2),
            'totalPaid': round(total_paid, 2),
            'remainingBalance': round(max(0.0, total_due - total_paid), 2),
            'loanStatus': str(loan['status']),
        }

    def list_documents(self, loan_id: int) -> list[dict[str, Any]]:
        if not self._get_loan(loan_id):
            raise StoreError('Loan not found.', 404)
        docs = self._list_loan_documents(loan_id)
        return [
            _serialize_document(doc)
            for doc in sorted(docs, key=lambda row: str(row['uploaded_at']), reverse=True)
        ]

    def upload_document(
        self,
        *,
        loan_id: int,
        file_name: str,
        mime_type: str,
        content: bytes,
        category: str = 'other',
    ) -> dict[str, Any]:
        loan = self._get_loan(loan_id)
        if not loan:
            raise StoreError('Loan not found.', 404)
        if category not in DOCUMENT_CATEGORIES:
            raise StoreError('Invalid document category.')
        if not content:
            raise StoreError('Uploaded file is empty.')
        if len(content) > self.settings.max_upload_bytes:
            raise StoreError('File exceeds maximum allowed size of 10 MB.')

        safe_name = _sanitize_filename(file_name)
        if Path(safe_name).suffix.lower() not in ALLOWED_EXTENSIONS:
            raise StoreError('Unsupported file type. Allowed: PDF, PNG, JPG, WEBP, DOCX.')

        clean_mime = mime_type or 'application/octet-stream'
        if clean_mime not in ALLOWED_MIME_TYPES:
            raise StoreError('Unsupported MIME type.')

        stored_name = f'loan_{loan_id}/{uuid.uuid4().hex}_{safe_name}'
        self._save_blob(stored_name, content, clean_mime)

        row = self._insert_document(
            {
                'loan_id': loan_id,
                'borrower_id': int(loan['borrower_id']),
                'file_name': safe_name,
                'stored_name': stored_name,
                'mime_type': clean_mime,
                'size_bytes': len(content),
                'category': category,
                'uploaded_at': _now_iso(),
            }
        )
        return _serialize_document(row)

    def download_document(self, doc_id: int) -> tuple[dict[str, Any], bytes]:
        doc = self._get_document(doc_id)
        if not doc:
            raise StoreError('Document not found.', 404)
        content = self._read_blob(str(doc['stored_name']))
        return (
            {
                'id': int(doc['id']),
                'fileName': str(doc['file_name']),
                'mimeType': str(doc['mime_type']),
            },
            content,
        )

    def delete_document(self, doc_id: int) -> None:
        doc = self._get_document(doc_id)
        if not doc:
            raise StoreError('Document not found.', 404)
        self._delete_blob(str(doc['stored_name']))
        self._delete_document_row(doc_id)

    def assess_loan(self, loan_id: int) -> dict[str, Any]:
        loan = self._get_loan(loan_id)
        if not loan:
            raise StoreError('Loan not found.', 404)

        borrower = self._get_borrower(int(loan['borrower_id']))
        payments = self._list_loan_payments(loan_id)
        documents = self._list_loan_documents(loan_id)
        principal = float(loan['principal'])
        rate = float(loan['interest_rate'])
        term = int(loan['term_months'])
        total_due = monthly_payment(principal, rate, term) * term
        total_paid = sum(float(payment['amount']) for payment in payments)
        monthly_income = (
            float(borrower['monthly_income'])
            if borrower and borrower.get('monthly_income') is not None
            else None
        )

        return assess_loan_risk(
            principal=principal,
            interest_rate=rate,
            term_months=term,
            credit_score=borrower.get('credit_score') if borrower else None,
            monthly_income=monthly_income,
            payments_count=len(payments),
            total_paid=total_paid,
            total_due=total_due,
            status=str(loan['status']),
            documents_count=len(documents),
        )

    def portfolio_insights(self) -> dict[str, Any]:
        return generate_portfolio_insights(self.get_dashboard_data())


class LocalSQLiteStore(BaseStore):
    """Zero-config local SQLite + disk storage fallback."""

    mode = 'local'

    def __init__(self, settings: Settings) -> None:
        super().__init__(settings)
        settings.local_db_path.parent.mkdir(parents=True, exist_ok=True)
        settings.local_upload_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(settings.local_db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute('PRAGMA foreign_keys = ON;')
        self._init_schema()
        self._seed_if_empty()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS borrowers (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    full_name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    phone TEXT,
                    credit_score INTEGER,
                    monthly_income REAL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS loans (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    borrower_id INTEGER NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
                    principal REAL NOT NULL,
                    interest_rate REAL NOT NULL,
                    term_months INTEGER NOT NULL,
                    purpose TEXT,
                    status TEXT NOT NULL,
                    start_date TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS payments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
                    amount REAL NOT NULL,
                    method TEXT NOT NULL,
                    note TEXT,
                    paid_at TEXT NOT NULL,
                    gateway_payment_id TEXT UNIQUE
                );
                CREATE TABLE IF NOT EXISTS documents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
                    borrower_id INTEGER NOT NULL REFERENCES borrowers(id) ON DELETE CASCADE,
                    file_name TEXT NOT NULL,
                    stored_name TEXT NOT NULL UNIQUE,
                    mime_type TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    category TEXT NOT NULL,
                    uploaded_at TEXT NOT NULL
                );
                """
            )
            payment_columns = {
                row['name']
                for row in self._conn.execute('PRAGMA table_info(payments)').fetchall()
            }
            if 'gateway_payment_id' not in payment_columns:
                self._conn.execute(
                    'ALTER TABLE payments ADD COLUMN gateway_payment_id TEXT'
                )
            self._conn.execute(
                'CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_gateway_id '
                'ON payments(gateway_payment_id) '
                'WHERE gateway_payment_id IS NOT NULL'
            )
            self._conn.commit()

    def _seed_if_empty(self) -> None:
        with self._lock:
            existing_count = self._conn.execute('SELECT COUNT(*) FROM borrowers').fetchone()[0]
            if existing_count > 0:
                return

            now = datetime.now(timezone.utc)
            borrowers_seed = [
                ('Maya Lin', 'maya.lin@example.com', '+1-415-555-0142', 762, 8200.0, _days_ago_iso(now, 90)),
                ('Carlos Rivera', 'carlos.rivera@example.com', '+1-312-555-0188', 694, 5900.0, _days_ago_iso(now, 75)),
                ('Elena Rostova', 'elena.rostova@example.com', '+1-206-555-0119', 615, 4300.0, _days_ago_iso(now, 60)),
                ('Jordan Vance', 'jordan.vance@example.com', '+1-646-555-0174', 735, 9500.0, _days_ago_iso(now, 20)),
            ]
            self._conn.executemany(
                'INSERT INTO borrowers (full_name, email, phone, credit_score, monthly_income, created_at) VALUES (?, ?, ?, ?, ?, ?)',
                borrowers_seed,
            )

            loans_seed = [
                (1, 25000.0, 8.5, 24, 'Equipment expansion', 'active', _days_ago_iso(now, 85), _days_ago_iso(now, 88)),
                (2, 12000.0, 10.2, 18, 'Working capital', 'active', _days_ago_iso(now, 50), _days_ago_iso(now, 52)),
                (3, 8500.0, 14.5, 12, 'Inventory bridge', 'defaulted', _days_ago_iso(now, 45), _days_ago_iso(now, 47)),
                (4, 18000.0, 9.0, 36, 'Fleet upgrade', 'pending', None, _days_ago_iso(now, 3)),
                (1, 6000.0, 7.2, 6, 'POS hardware', 'paid', _days_ago_iso(now, 180), _days_ago_iso(now, 185)),
            ]
            self._conn.executemany(
                'INSERT INTO loans (borrower_id, principal, interest_rate, term_months, purpose, status, start_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                loans_seed,
            )

            payments_seed = [
                (1, 1136.39, 'bank_transfer', 'Installment #1', _days_ago_iso(now, 55)),
                (1, 1136.39, 'bank_transfer', 'Installment #2', _days_ago_iso(now, 25)),
                (2, 721.85, 'card', 'Auto-debit #1', _days_ago_iso(now, 18)),
                (3, 765.24, 'cash', 'Partial recovery', _days_ago_iso(now, 32)),
                (5, 6126.60, 'bank_transfer', 'Early full payoff', _days_ago_iso(now, 110)),
            ]
            self._conn.executemany(
                'INSERT INTO payments (loan_id, amount, method, note, paid_at) VALUES (?, ?, ?, ?, ?)',
                payments_seed,
            )
            self._conn.commit()

    def _rows(self, query: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(row) for row in self._conn.execute(query, params).fetchall()]

    def _one(self, query: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(query, params).fetchone()
            return dict(row) if row else None

    def _fetch_all(self):
        return (
            self._rows('SELECT * FROM borrowers'),
            self._rows('SELECT * FROM loans'),
            self._rows('SELECT * FROM payments'),
            self._rows('SELECT * FROM documents'),
        )

    def _get_borrower(self, borrower_id: int):
        return self._one('SELECT * FROM borrowers WHERE id = ?', (borrower_id,))

    def _find_borrower_by_email(self, email: str):
        return self._one('SELECT * FROM borrowers WHERE lower(email) = lower(?)', (email,))

    def _require_row(self, row: dict[str, Any] | None, label: str) -> dict[str, Any]:
        if row is None:
            raise StoreError(f'{label} record not found.', 500)
        return row

    def _insert_borrower(self, payload: dict[str, Any]):
        with self._lock:
            cur = self._conn.execute(
                'INSERT INTO borrowers (full_name, email, phone, credit_score, monthly_income, created_at) VALUES (?, ?, ?, ?, ?, ?)',
                (
                    payload['full_name'],
                    payload['email'],
                    payload['phone'],
                    payload['credit_score'],
                    payload['monthly_income'],
                    payload['created_at'],
                ),
            )
            self._conn.commit()
            row_id = int(cur.lastrowid or 0)
        return self._require_row(self._get_borrower(row_id), 'Borrower')

    def _get_loan(self, loan_id: int):
        return self._one('SELECT * FROM loans WHERE id = ?', (loan_id,))

    def _insert_loan(self, payload: dict[str, Any]):
        with self._lock:
            cur = self._conn.execute(
                'INSERT INTO loans (borrower_id, principal, interest_rate, term_months, purpose, status, start_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                (
                    payload['borrower_id'],
                    payload['principal'],
                    payload['interest_rate'],
                    payload['term_months'],
                    payload['purpose'],
                    payload['status'],
                    payload['start_date'],
                    payload['created_at'],
                ),
            )
            self._conn.commit()
            row_id = int(cur.lastrowid or 0)
        return self._require_row(self._get_loan(row_id), 'Loan')

    def _update_loan(self, loan_id: int, fields: dict[str, Any]):
        assignments = ', '.join(f'{col} = ?' for col in fields)
        values = list(fields.values()) + [loan_id]
        with self._lock:
            self._conn.execute(f'UPDATE loans SET {assignments} WHERE id = ?', values)
            self._conn.commit()
        return self._require_row(self._get_loan(loan_id), 'Loan')

    def _list_loan_payments(self, loan_id: int):
        return self._rows('SELECT * FROM payments WHERE loan_id = ?', (loan_id,))

    def _get_payment(self, payment_id: int):
        return self._one('SELECT * FROM payments WHERE id = ?', (payment_id,))

    def _insert_payment(self, payload: dict[str, Any]):
        with self._lock:
            cur = self._conn.execute(
                'INSERT INTO payments '
                '(loan_id, amount, method, note, paid_at, gateway_payment_id) '
                'VALUES (?, ?, ?, ?, ?, ?)',
                (
                    payload['loan_id'],
                    payload['amount'],
                    payload['method'],
                    payload['note'],
                    payload['paid_at'],
                    payload.get('gateway_payment_id'),
                ),
            )
            self._conn.commit()
            row_id = int(cur.lastrowid or 0)
        return self._require_row(self._get_payment(row_id), 'Payment')

    def _list_loan_documents(self, loan_id: int):
        return self._rows('SELECT * FROM documents WHERE loan_id = ?', (loan_id,))

    def _get_document(self, doc_id: int):
        return self._one('SELECT * FROM documents WHERE id = ?', (doc_id,))

    def _insert_document(self, payload: dict[str, Any]):
        with self._lock:
            cur = self._conn.execute(
                'INSERT INTO documents (loan_id, borrower_id, file_name, stored_name, mime_type, size_bytes, category, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                (
                    payload['loan_id'],
                    payload['borrower_id'],
                    payload['file_name'],
                    payload['stored_name'],
                    payload['mime_type'],
                    payload['size_bytes'],
                    payload['category'],
                    payload['uploaded_at'],
                ),
            )
            self._conn.commit()
            row_id = int(cur.lastrowid or 0)
        return self._require_row(self._get_document(row_id), 'Document')

    def _delete_document_row(self, doc_id: int) -> None:
        with self._lock:
            self._conn.execute('DELETE FROM documents WHERE id = ?', (doc_id,))
            self._conn.commit()

    def _resolve_blob_path(self, stored_name: str) -> Path:
        root = self.settings.local_upload_dir.resolve()
        target = (root / stored_name).resolve()
        if root not in target.parents and target != root:
            raise StoreError('Invalid document storage path.', 400)
        return target

    def _save_blob(self, stored_name: str, content: bytes, mime_type: str) -> None:
        target = self._resolve_blob_path(stored_name)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)

    def _read_blob(self, stored_name: str) -> bytes:
        target = self._resolve_blob_path(stored_name)
        if not target.is_file():
            raise StoreError('Stored document file is missing on disk.', 404)
        return target.read_bytes()

    def _delete_blob(self, stored_name: str) -> None:
        target = self._resolve_blob_path(stored_name)
        if target.is_file():
            target.unlink()


class SupabaseStore(BaseStore):
    """Supabase Postgres + Supabase Storage implementation."""

    mode = 'supabase'

    def __init__(self, settings: Settings) -> None:
        super().__init__(settings)
        from supabase import create_client

        self.client = create_client(settings.supabase_url, settings.supabase_key)
        self.bucket = settings.supabase_bucket

    def _table_rows(self, data: Any) -> list[dict[str, Any]]:
        return cast(list[dict[str, Any]], data or [])

    def _fetch_all(self):
        borrower_rows = self._table_rows(self.client.table('borrowers').select('*').execute().data)
        loan_rows = self._table_rows(self.client.table('loans').select('*').execute().data)
        payment_rows = self._table_rows(self.client.table('payments').select('*').execute().data)
        doc_rows = self._table_rows(self.client.table('documents').select('*').execute().data)
        return borrower_rows, loan_rows, payment_rows, doc_rows

    def _get_borrower(self, borrower_id: int):
        rows = self._table_rows(self.client.table('borrowers').select('*').eq('id', borrower_id).limit(1).execute().data)
        return rows[0] if rows else None

    def _find_borrower_by_email(self, email: str):
        rows = self._table_rows(self.client.table('borrowers').select('*').ilike('email', email).limit(1).execute().data)
        return rows[0] if rows else None

    def _insert_borrower(self, payload: dict[str, Any]):
        return self._table_rows(self.client.table('borrowers').insert(payload).select('*').execute().data)[0]

    def _get_loan(self, loan_id: int):
        rows = self._table_rows(self.client.table('loans').select('*').eq('id', loan_id).limit(1).execute().data)
        return rows[0] if rows else None

    def _insert_loan(self, payload: dict[str, Any]):
        return self._table_rows(self.client.table('loans').insert(payload).select('*').execute().data)[0]

    def _update_loan(self, loan_id: int, fields: dict[str, Any]):
        return self._table_rows(
            self.client.table('loans').update(fields).eq('id', loan_id).select('*').execute().data
        )[0]

    def _list_loan_payments(self, loan_id: int):
        return self._table_rows(self.client.table('payments').select('*').eq('loan_id', loan_id).execute().data)

    def _get_payment(self, payment_id: int):
        rows = self._table_rows(self.client.table('payments').select('*').eq('id', payment_id).limit(1).execute().data)
        return rows[0] if rows else None

    def _insert_payment(self, payload: dict[str, Any]):
        return self._table_rows(self.client.table('payments').insert(payload).select('*').execute().data)[0]

    def _list_loan_documents(self, loan_id: int):
        return self._table_rows(self.client.table('documents').select('*').eq('loan_id', loan_id).execute().data)

    def _get_document(self, doc_id: int):
        rows = self._table_rows(self.client.table('documents').select('*').eq('id', doc_id).limit(1).execute().data)
        return rows[0] if rows else None

    def _insert_document(self, payload: dict[str, Any]):
        return self._table_rows(self.client.table('documents').insert(payload).select('*').execute().data)[0]

    def _delete_document_row(self, doc_id: int) -> None:
        self.client.table('documents').delete().eq('id', doc_id).execute()

    def _save_blob(self, stored_name: str, content: bytes, mime_type: str) -> None:
        self.client.storage.from_(self.bucket).upload(
            path=stored_name,
            file=content,
            file_options={'content-type': mime_type},
        )

    def _read_blob(self, stored_name: str) -> bytes:
        return self.client.storage.from_(self.bucket).download(stored_name)

    def _delete_blob(self, stored_name: str) -> None:
        self.client.storage.from_(self.bucket).remove([stored_name])


def build_store(settings: Settings) -> BaseStore:
    if settings.storage_mode == 'supabase':
        return SupabaseStore(settings)
    return LocalSQLiteStore(settings)
