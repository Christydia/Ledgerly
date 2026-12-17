# Ledgerly — API Reference

Two API surfaces exist in this repository:

1. **Live Next.js API** under `app/api/**` — used by the web UI.
2. **Standalone FastAPI API** under `python/` — not called by the web UI.

All Next.js endpoints return JSON unless stated otherwise. `requireApiSession`
returns `401 {"error":"Authentication required."}` when no valid cookie exists,
and `403` when the role is insufficient. `/api/health` is public.

Role shorthand used below:

- **session** — any signed-in user (`admin`, `manager`, `loan_officer`, `auditor`, `customer`)
- **staff** — admin, manager, loan_officer, auditor
- **write** — admin, manager, loan_officer (auditors are read-only)
- **admin** — admin only

Remember: `roleAtLeast` means a higher role also satisfies a lower-role check.
For example, a manager satisfies a `loan_officer` requirement.

---

## 1. Authentication and profile

### `POST /api/auth/login`

Public.

Request:

```json
{ "email": "admin@ledgerly.app", "password": "Admin@123456" }
```

Behaviour:

- Validates email/password presence and length.
- Per-fingerprint throttle: 10 attempts / 5 minutes.
- Store-level lockout: 5 consecutive failures → 15-minute lock.
- Writes `auth.login` / `auth.login_failed` / `auth.login_blocked` audits.
- Raises `unusual_login` fraud alert when the device fingerprint changes.
- Sets `ledgerly_session` HttpOnly cookie (8 hours).

Success `200`:

```json
{
  "ok": true,
  "user": {
    "id": 1,
    "email": "admin@ledgerly.app",
    "name": "Administrator",
    "role": "admin",
    "borrowerId": null,
    "expiresAt": "2026-12-16T12:00:00.000Z"
  }
}
```

Errors: `400` bad body, `401` invalid credentials, `423` locked, `429` throttled.

### `POST /api/auth/register`

Public, customer-only.

Request:

```json
{
  "name": "New Customer",
  "email": "new@example.com",
  "phone": "+91...",
  "password": "A-strong-password-1",
  "confirmPassword": "A-strong-password-1"
}
```

- Password policy: >= 12 chars, upper, lower, digit, symbol.
- Creates a borrower + customer user atomically.
- Sets the session cookie and audits `auth.register`.
- Throttle: 6 registrations / 15 minutes / fingerprint.

Success `201` with `{ok:true,user}`. Errors: `400`, `409` (duplicate email),
`429`.

### `GET /api/auth/bootstrap`

Public. Returns:

```json
{
  "needsSetup": false,
  "demoEnabled": false,
  "demoAdminEnabled": false,
  "bootstrapAllowed": false
}
```

### `POST /api/auth/bootstrap`

Public but only when there are zero users. In production it also requires
`ALLOW_BOOTSTRAP=true`.

Request: `{ "displayName": "...", "email": "...", "password": "..." }`
(or `name` instead of `displayName`).

Success `200` with `{ok:true,user}` + session cookie.
Errors: `403` disabled, `409` users already exist, `400` validation.

### `HEAD /api/auth/bootstrap`

`204` if a valid session cookie exists, `401` otherwise. Used by the login page.

### `POST /api/auth/logout`

Public (session optional). Audits `auth.logout` when a session exists, clears
the cookie. Returns `{ok:true}`.

### `GET /api/auth/session`

Session required. Returns `{user:{...,roleLabel}}` or `401`.

### `POST /api/auth/password`

Session required.

Request:

```json
{ "currentPassword": "...", "newPassword": "...", "confirmPassword": "..." }
```

- Verifies the current password.
- Enforces the password policy and rejects reuse.
- Writes `auth.password_changed` or `auth.password_change_failed`.

Success `{ok:true}`. Errors: `400`, `500`.

### `GET /api/auth/users`

Admin only. Returns `{users: UserSummary[]}` (no password hashes).

### `GET /api/profile`

Session required. Query: `borrowerId` (staff only; customers are forced to their
own linked borrower).

Returns `{profile: BorrowerProfile}`. Errors: `404` no linked borrower/not found.

### `PATCH /api/profile`

Session required. Request may include `fullName`, `phone`, `monthlyIncome`
(and `borrowerId` for staff). Validates through `updateBorrowerProfile`,
audits `borrower.profile_updated`. Returns `{ok:true,profile}`.

---

## 2. Dashboard, notifications, fraud, eligibility, exports, health

### `GET /api/dashboard`

Session required. Returns the full role-scoped `DashboardData`:

- `loans[]`, `payments[]`, `documents[]`, `borrowers[]`
- `stats` (disbursed, outstanding, collected, default rate, counts)
- `statusCounts`, `collectionsByMonth`, `recentActivity`
- `system` (storage/backup status)
- `notifications`/`unread` where applicable
- `updatedAt`

Customers receive only their own borrower's loans/payments/documents.
`Cache-Control: no-store`.

### `GET /api/disbursements`

Session required. Customers see their own; staff see all.
Returns `{disbursements: DisbursementRow[]}`.

### `POST /api/disbursements`

Admin or manager only.

Request:

```json
{
  "loanId": 12,
  "referenceNumber": "TXN-2026-001",
  "disbursementDate": "2026-12-16",
  "disbursedAmount": 250000
}
```

- Loan must be approved/active.
- Generates a loan account number and repayment schedule.
- Stores an internal ledger record (no external transfer).
- Audits `loan.disburse`.

Success `201 {disbursement}`. Errors: `400`, `404`, `409` where applicable.

### `GET /api/notifications`

Session required. Scope is `borrowerId` for customers, `userId` for staff.
Returns `{notifications, unread}`.

### `PATCH /api/notifications`

Session required. Body: `{ "id": 12 }` or `{ "all": true }`.
Returns `{changed, notifications, unread}`. Scoped — a customer cannot mark
another customer's notification.

### `GET /api/fraud`

Staff only. Returns the fraud summary:

```json
{
  "alerts": [...],
  "counts": {...},
  "audit": [...]
}
```

`audit` is populated only for admins; other staff get an empty array.

### `POST /api/eligibility`

Session required.

Request:

```json
{
  "productId": "personal",
  "requestedAmount": 500000,
  "tenureMonths": 36,
  "monthlyIncome": 80000,
  "existingEmi": 5000,
  "employmentType": "salaried",
  "employmentMonths": 36,
  "documentsProvided": ["id_proof", "income_proof"],
  "interestRate": 10.5,
  "maxDti": 0.55
}
```

Returns `{result: EligibilityResult}`. Advisory only; no application is created.
Audits `eligibility.check`.

### `GET /api/export?type=loans|payments|documents`

Session required. Role-scoped CSV with UTF-8 BOM, formula-injection
neutralisation, `Content-Disposition: attachment`.
Audits `data.export`. Errors: `400` unsupported type.

### `GET /api/health`

Public. Returns:

```json
{
  "status": "ok",
  "version": "0.1.0",
  "uptimeSeconds": 123,
  "storage": {
    "mode": "json",
    "writable": true,
    "lastSavedAt": "...",
    "lastError": null,
    "stateBytes": 12345
  }
}
```

`503` when storage is not writable or the last write failed.
Never exposes filesystem paths or borrower data.

---

## 3. Loans, statements, documents

### `GET /api/loans/[loanId]/documents`

Session + loan access. Returns `{documents: DocumentRow[]}`.

### `POST /api/loans/[loanId]/documents`

Write role + loan access. `multipart/form-data` with `file` and `category`.

- Max 10 MB.
- Allowed: PDF, PNG, JPG/JPEG, WEBP, DOCX.
- SHA-256 duplicate detection across borrowers.
- Writes to `data/uploads`, stores metadata, audits `document.upload`.
- May raise `duplicate_kyc` + manual review.

Success `201 {document}`. Errors: `400`, `403`, `404`, `413`.

### `GET /api/loans/[loanId]/statement`

Session + loan access. Query `format=html` for a printable statement.

JSON response:

```json
{
  "loan": LoanRow,
  "payments": PaymentRow[],
  "schedule": AmortizationRow[],
  "summary": { "totalEmi": ..., "paid": ..., "remaining": ..., ... }
}
```

Audits `loan.statement.view`.

### `GET /api/documents/[docId]`

Session + ownership. Streams the file with its MIME type; logs
`document.download`. Errors: `400`, `403`, `404`, `500`.

### `DELETE /api/documents/[docId]`

Write role + ownership. Deletes the file + metadata; audits the action.
Returns `{ok:true}`.

### `POST /api/documents/[docId]/review`

Staff (admin/loan_officer; manager by rank). Body:

```json
{ "status": "verified|rejected|pending", "note": "..." }
```

- Rejection requires a note.
- Notifies the borrower on rejection.
- Audits `document.<status>`.

Returns `{ok:true, document}`. Errors: `400`, `403`, `404`, `500`.

---

## 4. Payments and Razorpay

### `GET /api/payments/transactions`

Session required. Query filters:

- `status=created|paid|failed|refunded`
- `method=...`
- `loanId=<int>`
- `from`, `to` (ISO dates)
- `q` (order id / gateway payment id / borrower / loan)

Response:

```json
{
  "transactions": [{
    "id": 1,
    "loanId": 3,
    "borrowerId": 1,
    "borrowerName": "Maya Lin",
    "borrowerEmail": "maya.lin@example.com",
    "orderId": "order_...",
    "gatewayPaymentId": "pay_...",
    "paymentId": 9,
    "amount": 1136.39,
    "currency": "INR",
    "status": "paid",
    "method": "upi",
    "failureReason": null,
    "refundId": null,
    "refundedAmount": 0,
    "createdAt": "...",
    "updatedAt": "...",
    "paidAt": "..."
  }],
  "refunds": [...],
  "stats": {
    "created": 0, "paid": 1, "failed": 0, "refunded": 0,
    "successfulAmount": 1136.39, "failedAmount": 0,
    "refundedAmount": 0, "todayAmount": 0, "monthAmount": 1136.39
  }
}
```

Customers only see their own transactions.

### `GET /api/payments/[paymentId]/receipt`

Session + loan access.

- Without `format=html` → JSON `PaymentReceipt`.
- `?format=html` → printable HTML receipt with Ledgerly branding.
- Includes **borrower name and email** (the "Paid by" identity), loan, method,
  amount, total repaid, remaining balance, loan principal/status, note/reference.
- Audits `payment.receipt.view`.

### `POST /api/payments/[paymentId]/refund`

Admin only.

Request: `{ "amount": 500, "reason": "Customer request" }`

- Only Razorpay payments with a `[rzp:pay_...]` note can be refunded.
- Amount must be > 0 and <= the original repayment.
- Calls Razorpay, verifies the returned refund, marks the transaction refunded,
  writes a refund row, audits `payment.refund.created`.

Success `{ok:true,refund:{id,amount,status}}`.
Errors: `400`, `404`, `502`, `503`.

### `GET /api/payments/razorpay/config`

Session required. Returns mode/capabilities:

```json
{
  "configured": false,
  "testMode": false,
  "demoMode": true,
  "liveMode": false,
  "blocked": false,
  "reason": null,
  "provider": "razorpay",
  "currency": "INR",
  "methods": ["upi","card","netbanking","wallet"]
}
```

### `POST /api/payments/razorpay/order`

Session + write role.

Request: `{ "loanId": 3, "amount": 1136.39 }`

- Loan must exist, be accessible, active/defaulted, with sufficient outstanding.
- Amount min INR 1, max outstanding.
- Missing keys in non-production → `{demo:true,orderId:"demo_order_...",...}`.
- Live/test keys → real order + `{keyId,orderId,amount,currency,borrowerName,borrowerEmail,loanId}`.
- Persists a `created` transaction; audits `payment.razorpay.order` or
  `payment.demo.order`.
- Errors: `400`, `403`, `404`, `502`, `503`.

### `POST /api/payments/razorpay/verify`

Session + write role.

Demo body:

```json
{ "demo": true, "demoOrderId": "demo_order_<32hex>", "loanId": 3, "amount": 1136.39 }
```

Live body:

```json
{
  "razorpay_order_id": "order_...",
  "razorpay_payment_id": "pay_...",
  "razorpay_signature": "..."
}
```

Live checks:

1. HMAC signature with `RAZORPAY_KEY_SECRET`.
2. Fetch order + payment from Razorpay.
3. Order `paid`, payment `captured`, INR, amounts match, notes have loan/borrower.
4. Loan belongs to the borrower.
5. Idempotent by `[rzp:pay_...]`.

Success: `{ok:true,paymentId,paidOff}` or `{ok:true,duplicate:true}`.
Errors: `400`, `403`, `404`, `502`.

### `POST /api/payments/razorpay/webhook`

Public at the proxy but HMAC-verified with `RAZORPAY_WEBHOOK_SECRET`.

- Reads the raw body before JSON parsing.
- Rejects missing/invalid `x-razorpay-signature`.
- Deduplicates `event.id`.
- Handles `payment.captured`, `order.paid`, `payment.failed`, refund events.
- Credits the ledger at most once; updates transaction state.
- Returns `200` quickly for replays.

---

## 5. AI

### `POST /api/ai/chat`

Session required. Server-Sent Events response (`text/event-stream`).

Request:

```json
{
  "messages": [
    { "role": "user", "text": "What is my loan status?" }
  ],
  "customerBorrowerId": null
}
```

- Max 24 turns, 6,000 chars per message, 60,000 chars total.
- 30 requests/minute/user.
- Server role authoritative; customer scope forced.
- Injection detection across all turns; PII redaction on all turns.
- Gemini streaming when configured; deterministic live-data fallback otherwise.

SSE events:

```text
data: {"text":"..."}
data: {"sources":[{"id":"...","title":"...","source":"..."}]}
data: {"notice":"Gemini unavailable, showing live-data answer."}
data: [DONE]
```

Errors: `400` invalid/injection, `401`, `413` conversation too long,
`429` throttled.

### `POST /api/ai/assess`

Staff (admin/loan_officer; manager by rank). Body `{ "loanId": 3 }`.
Returns the explainable `RiskAssessment`:

```json
{
  "riskScore": 42,
  "riskLevel": "moderate",
  "summary": "...",
  "factors": [{"label":"...","impact":"positive"}],
  "recommendation": "approve with standard terms",
  "suggestedRate": 12.22
}
```

Audits `ai.assess`.

### `POST /api/ai/insights`

Staff (admin/loan_officer; manager by rank). Returns:

```json
{ "headline": "...", "insights": ["..."], "alerts": ["..."] }
```

Audits `ai.insights`.

---

## 6. Backups (admin only, Node runtime)

### `GET /api/backups`

Returns:

```json
{
  "folder": "...",
  "dataDir": "...",
  "retentionDays": 30,
  "retentionOptions": [7, 30],
  "totalBackups": 3,
  "backups": [{"name":"...","kind":"manual","bytes":123,"createdAt":"..."}],
  "latest": {...},
  "storeBytes": 12345
}
```

### `PATCH /api/backups`

Body `{ "retentionDays": 7 | 30 }`. Saves the setting and audits
`backup.retention`.

### `POST /api/backups/run`

Creates a manual ZIP backup in `data/backups`, audits `backup.create`.
Returns `{ok:true,backup,folder}`.

### `GET /api/backups/download`

Creates and streams a fresh ZIP (`Content-Type: application/zip`). Audits
`backup.download`.

### `POST /api/backups/restore`

`multipart/form-data` with `file` (`.zip`, max 512 MB).

- Validates manifest/format/version and path safety.
- Archives the current store/uploads first.
- Replaces files, reloads the store, audits `backup.restore`.

Returns `{ok:true,restored:{uploadFiles,storeBytes},snapshot}`.

---

## 7. Error shapes

Most JSON errors use:

```json
{ "error": "Human-readable message." }
```

The Python service uses:

```json
{ "detail": "Human-readable message." }
```

Common status codes:

| Code | Meaning |
| --- | --- |
| 400 | Validation / bad request |
| 401 | Not signed in |
| 403 | Role or ownership denied |
| 404 | Record not found |
| 409 | Duplicate/conflict |
| 413 | Payload too large |
| 422 | FastAPI/Pydantic validation |
| 423 | Account locked |
| 429 | Throttled |
| 500 | Unexpected server error |
| 502 | Upstream (Razorpay/Gemini) failure |
| 503 | Integration unavailable/blocked |

---

## 8. FastAPI service endpoints (`python/`, standalone)

Base URL: `http://127.0.0.1:8000`. Cookie: `ledgerly_python_session`.
Docs: `/docs`. These are **not** called by the Next.js UI today.

### Auth

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| GET | `/api/auth/bootstrap` | public | `{needs_setup: bool}` |
| POST | `/api/auth/bootstrap` | public, one-time | Create first admin |
| POST | `/api/auth/login` | public | Login, set cookie |
| POST | `/api/auth/logout` | public | Clear cookie |
| GET | `/api/auth/me` | session | Current user |
| POST | `/api/auth/register` | public | Customer registration |

### Borrowers

| Method | Path | Roles |
| --- | --- | --- |
| GET | `/api/borrowers` | staff (customers scoped in service) |
| POST | `/api/borrowers` | write |
| GET | `/api/borrowers/{id}` | scoped |
| PATCH | `/api/borrowers/{id}` | write/scoped |

### Products

| Method | Path | Roles |
| --- | --- | --- |
| GET | `/api/products?include_inactive=` | session |
| POST | `/api/products` | admin/manager |

### Loans

| Method | Path | Roles | Purpose |
| --- | --- | --- | --- |
| GET | `/api/loans` | session (scoped) | List |
| POST | `/api/loans` | session/customer self | Apply |
| GET | `/api/loans/{id}` | scoped | Summary |
| POST | `/api/loans/{id}/decision` | admin/manager | approve/reject/default/reactivate |
| POST | `/api/loans/{id}/disburse` | admin/manager | Record disbursement + account no. |
| GET | `/api/loans/{id}/installments` | scoped | Schedule |
| GET | `/api/loans/{id}/statement` | scoped | JSON statement |
| GET | `/api/loans/{id}/statement.html` | scoped | Printable statement |
| GET | `/api/loans/{id}/assessment` | staff | Explainable risk |

### Payments

| Method | Path | Roles |
| --- | --- | --- |
| GET | `/api/loans/{id}/payments` | scoped |
| POST | `/api/loans/{id}/payments` | write/customer own |
| GET | `/api/payments/{id}/receipt` | scoped |

### Documents

| Method | Path | Roles |
| --- | --- | --- |
| GET | `/api/loans/{id}/documents` | scoped |
| POST | `/api/loans/{id}/documents` | write/customer own |
| GET | `/api/documents/{id}` | scoped |
| DELETE | `/api/documents/{id}` | write |
| POST | `/api/documents/{id}/review` | write |

### Dashboard / misc

| Method | Path | Roles |
| --- | --- | --- |
| GET | `/api/dashboard` | session (scoped) |
| GET | `/api/analytics/insights` | staff |
| GET | `/api/notifications` | session |
| PATCH | `/api/notifications` | session |
| GET | `/api/audit` | admin/auditor |
| GET | `/health` | public |
| GET | `/` | public |

---

## 9. Legacy `backend/` service

`backend/app/main.py` exposes a smaller FastAPI app (`/api/auth/*`,
`/api/loans`, `/api/payments`, `/api/documents`, etc.) backed by
`backend/app/store.py` and SQLite or Supabase REST. It is tested by
`backend/tests/test_api.py` and started by `docker-compose.yml` as the
`backend` service. The Next.js UI does not consume it. Treat it as legacy /
experimental unless you intentionally switch architectures.

---

*End of API reference.*
