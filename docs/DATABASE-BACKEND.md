# Ledgerly — Data Model and Backend Mapping

This document explains **where data lives**, **how it is read and written**, and
how the three storage representations line up:

1. the live JSON store (`data/ledgerly-store.json`),
2. the Supabase/Postgres schema (`supabase/schema.sql`),
3. the FastAPI ORM (`python/app/models.py`).

It also states clearly which one the web UI actually uses today.

---

## 1. Which backend is live?

| Path | Used by the web UI? | Storage | Notes |
| --- | --- | --- | --- |
| Next.js Route Handlers + Server Actions → `lib/store.ts` | **Yes** | `data/ledgerly-store.json` | The only request-time data path for the running app. |
| `python/` FastAPI | No | SQLite or Postgres/Supabase via SQLAlchemy | Standalone service on port 8000 with its own cookie. |
| `backend/` FastAPI | No | SQLite or Supabase REST | Legacy service used by `docker-compose.yml`. |
| Supabase snapshot sync (`scripts/supabase-*.mjs`) | No (CLI only) | `ledgerly_state` table | Mirror/park a JSON snapshot; not per-request CRUD. |

So when the UI shows a loan, that loan came from the JSON file, not from
Supabase. Everything below documents both representations so the mapping is
explicit.

---

## 2. Live JSON store

File: `data/ledgerly-store.json` (root configurable via `LEDGERLY_DATA_DIR`).

Top-level shape (`STATE_VERSION = 2`):

```json
{
  "version": 2,
  "savedAt": "2026-12-16T10:00:00.000Z",
  "borrowers": [],
  "loans": [],
  "payments": [],
  "documents": [],
  "users": [],
  "auditLogs": [],
  "fraudAlerts": [],
  "paymentTransactions": [],
  "paymentRefunds": [],
  "paymentWebhookEvents": [],
  "disbursements": [],
  "notifications": [],
  "nextIds": {
    "borrower": 1, "loan": 1, "payment": 1, "document": 1, "user": 1,
    "audit": 1, "alert": 1, "transaction": 1, "refund": 1,
    "webhook": 1, "disbursement": 1, "notification": 1
  }
}
```

### 2.1 Persistence guarantees

- Writes are atomic: temp file → `fsync` → rename (`lib/persistence.ts`).
- Before replacing, the previous file is copied to `.bak`.
- On boot, `loadState()` tries: main file → `.bak` → newest backup JSON.
- A corrupt file is renamed (quarantined), never overwritten silently.
- State newer than `STATE_VERSION` is refused instead of misread.
- Audit and fraud rows are also appended as monthly JSONL under
  `data/audit/` and `data/fraud/`.
- In-memory audit rows are capped (`MAX_AUDIT_ROWS = 500`); JSONL keeps history.

**Presentation demo dataset.** The normal first-run seed is small (4 borrowers,
5 loans, 5 payments, 3 users). For a full walkthrough,
`npm run demo:seed -- --force` replaces the store with 20 borrowers,
5 employees, 15 loans, 16 payments and 5 captured gateway transactions
(plus 1 failed attempt), after copying the current store to
`data/backups/pre-demo-reset-<timestamp>.json`. It is a deliberate CLI reset,
never an automatic production seed.

### 2.2 Collection fields

**`borrowers`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | int | PK |
| `fullName` | string | |
| `email` | string | unique, case-insensitive |
| `phone` | string | |
| `creditScore` | int | 300–900 |
| `monthlyIncome` | number | |
| `createdAt` | ISO string | |

**`loans`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | int | PK |
| `borrowerId` | int | FK → borrowers |
| `productId` | string? | `personal`, `home`, … |
| `principal` | number | 1,000–100,000,000 |
| `interestRate` | number | 0–100 (% p.a.) |
| `termMonths` | int | 1–360 |
| `purpose` | string | <= 500 chars |
| `status` | enum | `pending`, `active`, `paid`, `defaulted`, `rejected` |
| `startDate` | ISO? | set on approval |
| `createdAt` | ISO | |
| `manualReview` | bool | set by fraud rules |
| `riskFlags` | string[] | human-readable reasons |

**`payments`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | int | PK |
| `loanId` | int | FK → loans |
| `amount` | number | paise-rounded |
| `method` | enum | `upi`, `bank_transfer`, `card`, `cash`, `check`, `razorpay` |
| `note` | string | may contain `[rzp:pay_…]` or `[demo:order_…]` |
| `paidAt` | ISO | |

**`documents`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | int | PK |
| `loanId`, `borrowerId` | int | FKs |
| `fileName`, `storedName` | string | stored name is generated |
| `mimeType`, `sizeBytes` | string/int | <= 10 MB |
| `category` | enum | `id_proof`, `income_proof`, `bank_statement`, `contract`, `other` |
| `sha256` | string | duplicate detection |
| `verificationStatus` | enum | `pending`, `verified`, `rejected` |
| `reviewNote`, `reviewedBy`, `reviewedAt` | | review audit |
| `uploadedAt` | ISO | |

**`users`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | int | PK |
| `email` | string | unique |
| `name` | string | display name |
| `role` | enum | `admin`, `manager`, `loan_officer`, `auditor`, `customer` |
| `borrowerId` | int? | required for customers |
| `passwordHash` | string | `scrypt$salt$key`, never exposed |
| `failedAttempts` | int | lockout counter |
| `lockedUntil` | ISO? | |
| `lastLoginAt` | ISO? | |
| `lastFingerprint` | string? | device fingerprint |
| `createdAt` | ISO | |

**`paymentTransactions`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | int | PK |
| `loanId`, `borrowerId` | int | |
| `orderId` | string | `order_…` or `demo_order_…` |
| `gatewayPaymentId` | string? | `pay_…` |
| `paymentId` | int? | FK → payments once captured |
| `amount`, `currency` | number/string | INR |
| `status` | enum | `created`, `paid`, `failed`, `refunded` |
| `method` | string? | gateway method |
| `failureReason` | string? | |
| `refundId`, `refundedAmount` | string?/number | |
| `createdAt`, `updatedAt`, `paidAt` | ISO | |

> The API row adds `borrowerName` and **`borrowerEmail`** at read time in
> `toTransactionRow()`; those fields are **not** persisted on the transaction.
> This is why older records still display the payer correctly with no migration.

**`paymentRefunds`**

`id`, `paymentId`, `transactionId`, `amount`, `reason`, `gatewayRefundId`,
`status`, `actorEmail`, `createdAt`.

**`paymentWebhookEvents`**

`id`, `eventId` (unique), `eventType`, `payloadHash`, `receivedAt`.

**`disbursements`**

`id`, `loanId`, `borrowerId`, `accountNumber`, `referenceNumber`,
`disbursementDate`, `disbursedAmount`, `status`, `createdAt`, `createdBy`.
It is an **internal ledger record**; no money moves.

**`notifications`**

`id`, `userId?`, `borrowerId?`, `title`, `message`, `category`, `severity`,
`link?`, `readAt?`, `createdAt`. Scoped reads enforce ownership.

**`auditLogs` / `fraudAlerts`**

Audit: `id`, `actorId`, `actorEmail`, `actorRole`, `action`, `target`, `detail`,
`ipHash`, `at`.

Fraud: `id`, `type`, `severity`, `title`, `detail`, `borrowerId?`, `loanIds[]`,
`dedupeKey`, `acknowledgedBy?`, `acknowledgedAt?`, `createdAt`.

---

## 3. Supabase / Postgres schema

File: `supabase/schema.sql` (byte-identical to
`supabase/migrations/20261211000000_ledgerly_init.sql`).

### 3.1 Tables

| Table | Purpose | Key columns |
| --- | --- | --- |
| `borrowers` | Customer master | `id`, `full_name`, `email unique`, `phone`, `credit_score`, `monthly_income` |
| `users` | Accounts | `id`, `email unique`, `name`, `role`, `borrower_id`, `password_hash`, lock fields |
| `loans` | Loan records | `id`, `borrower_id`, `product_id`, `principal`, `interest_rate`, `term_months`, `status`, `start_date`, `manual_review`, `risk_flags text[]` |
| `payments` | Repayments | `id`, `loan_id`, `amount`, `method`, `note`, `paid_at`, `gateway_payment_id` |
| `documents` | KYC files | `id`, `loan_id`, `borrower_id`, `file_name`, `stored_name`, `mime_type`, `size_bytes`, `category`, `sha256`, verification fields |
| `audit_logs` | Audit trail | `id`, `actor_id`, `actor_email`, `actor_role`, `action`, `target`, `detail jsonb`, `ip_hash`, `at` |
| `fraud_alerts` | Fraud alerts | `id`, `type`, `severity`, `title`, `detail`, `borrower_id`, `loan_ids`, `dedupe_key`, ack fields |
| `payment_transactions` | Gateway orders | `id`, `loan_id`, `borrower_id`, `order_id`, `gateway_payment_id`, `payment_id`, `amount`, `currency`, `status`, method/failure/refund fields |
| `payment_refunds` | Refunds | `id`, `payment_id`, `transaction_id`, `amount`, `reason`, `gateway_refund_id`, `status`, `actor_email` |
| `payment_webhook_events` | Webhook dedupe | `id`, `event_id unique`, `event_type`, `payload_hash`, `received_at` |
| `ledgerly_state` | JSON snapshot | `id = 1`, `version`, `saved_at`, `state jsonb` |

### 3.2 Constraints and indexes (selection)

- Numeric checks: `principal > 0`, `interest_rate between 0 and 100`,
  `term_months between 1 and 360`.
- `loans.status` check: `pending|active|paid|defaulted|rejected`.
- `payments` partial unique index on `gateway_payment_id` where not null.
- `payment_transactions.order_id` unique.
- `fraud_alerts.dedupe_key` unique (nullable).
- Foreign keys with `on delete cascade` for dependent rows.
- Indexes on `loans(borrower_id)`, `loans(status)`, `payments(loan_id)`,
  `payment_transactions(loan_id,status)`, `notifications` scope columns.

### 3.3 Row Level Security

RLS is **enabled** on all tables and there are **deny-all policies** for
`anon`/`authenticated`. That is intentional: the browser never talks to
Postgres directly. Access happens server-side:

- sync scripts use the Supabase **service-role** key,
- the Python service connects with the Postgres **owner** via `DATABASE_URL`.

### 3.4 Role vocabulary mismatch

Base schema `users.role` allows `admin | loan_officer | customer`.
The app also uses `manager` and `auditor`.
`python/migrations/001_full_lifecycle.sql` extends the check constraint to
include them. If you deploy only `supabase/schema.sql` and then try to insert a
manager/auditor, it fails. Apply the Python migration (or widen the check) if
you use those roles directly in Postgres.

---

## 4. FastAPI ORM (`python/app/models.py`)

| ORM model | Table | Differences vs JSON/Supabase |
| --- | --- | --- |
| `Borrower` | `borrowers` | Matches. |
| `User` | `users` | Adds `password_hash`, `is_active`, lock fields; role check includes manager/auditor via migration. |
| `LoanProduct` | `loan_products` | **New table** — products are DB rows here, static array in the Next app. |
| `Loan` | `loans` | Adds `account_number`, `disbursed_at`, `sanctioned_amount`, decision fields. |
| `RepaymentInstallment` | `repayment_installments` | **New table** — persisted amortization schedule. The Next app computes schedules on the fly. |
| `Payment` | `payments` | Matches, plus allocation to installments. |
| `Document` | `documents` | Stores bytes as `bytea`; the Next app stores files on disk. |
| `AuditLog` | `audit_logs` | Matches. |
| `Notification` | `notifications` | Matches. |

Because installments and products are persisted in the Python service, its
statement/receipt output is derived from DB rows; the Next app derives the same
figures from `principal`, `interestRate`, `termMonths` and recorded payments.

---

## 5. Field-level mapping (JSON ⇄ Supabase ⇄ ORM)

| Concept | JSON store | Supabase column | Python ORM attribute |
| --- | --- | --- | --- |
| Borrower name | `fullName` | `full_name` | `full_name` |
| Borrower email | `email` | `email` | `email` |
| Credit score | `creditScore` | `credit_score` | `credit_score` |
| Loan principal | `principal` | `principal` | `principal` |
| Loan rate | `interestRate` | `interest_rate` | `interest_rate` |
| Loan term | `termMonths` | `term_months` | `term_months` |
| Loan status | `status` | `status` | `status` |
| Start date | `startDate` | `start_date` | `start_date` |
| Manual review | `manualReview` | `manual_review` | `manual_review` |
| Risk flags | `riskFlags` | `risk_flags` | `risk_flags` |
| Payment method | `method` | `method` | `method` |
| Payment note | `note` | `note` | `note` |
| Paid at | `paidAt` | `paid_at` | `paid_at` |
| Gateway payment id | `gatewayPaymentId` | `gateway_payment_id` | `gateway_payment_id` |
| Document hash | `sha256` | `sha256` | `sha256` |
| Verification | `verificationStatus` | `verification_status` | `verification_status` |
| Audit action | `action` | `action` | `action` |
| Audit IP | `ipHash` | `ip_hash` | `ip_hash` |

Naming convention: camelCase in TypeScript, snake_case in SQL/Python. No
automatic mapper exists between the Next store and Postgres; the sync scripts
copy whole JSON documents into `ledgerly_state.state`.

---

## 6. Read/write flows

### 6.1 Live read (web UI)

```text
page.tsx (server)
  → requirePageSession()
  → getDashboardDataFor({role, borrowerId})
      → store joins borrowers/loans/payments/documents in memory
  → renders
client refresh
  → GET /api/dashboard
      → same store projection, JSON
```

Cost: O(loans + payments + documents) per request, in memory. No SQL, no
network.

### 6.2 Live write (web UI)

```text
dialog form
  → Server Action (app/actions.ts) or POST /api/...
      → require session + role
      → store.<method>(...)
          → validate
          → mutate in-memory arrays
          → audit(...)
          → persist()  [atomic JSON write]
      → revalidatePath('/') / JSON response
```

### 6.3 Gateway write

```text
POST /api/payments/razorpay/order
  → validates loan/amount
  → createPaymentTransaction(status=created)
POST /api/payments/razorpay/verify (or webhook)
  → verify HMAC + fetch order/payment
  → recordPayment() (idempotent marker in note)
  → markPaymentTransactionPaid(paymentId, gatewayPaymentId)
  → persist + audit
```

Idempotency lives in the payment `note` (`[rzp:pay_…]`, `[demo:order_…]`),
so a replayed webhook or double-click cannot credit the loan twice.

### 6.4 Snapshot sync (CLI, not runtime)

```text
npm run supabase:push
  → read local JSON state
  → validate shape/version/collections
  → canonical JSON + SHA-256 hash
  → upsert into ledgerly_state (id=1, version, saved_at, state)
npm run supabase:pull
  → download ledgerly_state.state
  → validate
  → write local JSON atomically
  → reload store
```

There is **no daemon** and no two-way merge; it is a manual snapshot
mirror. Concurrent local edits and remote pulls are last-write-wins.

### 6.5 Python service flow

```text
uvicorn app.main:app
  → lifespan: create tables (SQLite) / SELECT 1 (Postgres), seed products/admin
request
  → transaction_middleware opens DB session on request.state
  → current_user decodes ledgerly_python_session cookie
  → route → LoanService(db, settings)
      → role/ownership checks
      → mutate ORM objects
      → audit row
  → middleware commits (<400) or rolls back
```

---

## 7. Consistency rules

| Rule | Where enforced |
| --- | --- |
| Loan amount/rate/term bounds | `store.createLoan`, product catalogue, Python `LoanService` |
| Overpayment prevention | `store.recordPayment` (0.01 tolerance) |
| Status transitions | `store.updateLoanStatus` + `app/actions.ts` role rules |
| Manual-review approval | Admin only (`app/actions.ts`) |
| Customer data isolation | `getDashboardDataFor`, `requireApiSession`, service scoping |
| Gateway idempotency | Payment note markers + `markPaymentTransactionPaid` |
| Webhook replay safety | `paymentWebhookEvents.eventId` unique |
| Duplicate KYC | SHA-256 across borrowers → alert + manual review |
| Audit completeness | `store.audit` on every mutation route |

---

## 8. Known limitations of the data layer

1. **Single writer.** Two Node processes sharing one data directory will race.
   Run one instance or move to Postgres.
2. **Full-state JSON write.** Every mutation rewrites the whole file; fine for
   demo scale, not for millions of rows.
3. **No transactions across collections.** Atomicity is at the file level, not
   per business operation; a crash between audit and persist can leave an audit
   entry without its business row (or vice versa).
4. **Snapshot sync is manual** and last-write-wins.
5. **Two Python services, two schemas.** Do not run both against the same
   Postgres database without reconciling `alembic`-less migrations.
6. **Role check mismatch** in base `supabase/schema.sql` (no manager/auditor).
7. **Transaction payer fields are derived**, not stored; if a borrower is
   renamed, historical transaction rows show the new name/email (acceptable,
   but worth knowing for audits).
8. **Documents** live on local disk in the Next app; they are not in Postgres
   and not in the JSON state (only metadata is). Backups include the uploads
   folder, which is why restore replaces it atomically.

---

## 9. Migration path (if you want the real FastAPI + Supabase runtime)

1. Apply `supabase/schema.sql` and `python/migrations/001_full_lifecycle.sql`.
2. Set `DATABASE_URL` for the Python service.
3. Replace direct `getStore()` calls with `backendFetch('/api/...')` in
   `lib/data.ts` (the intended seam).
4. Bridge auth: either validate the Next session in FastAPI (shared secret) or
   move login entirely to FastAPI and have Next proxy it. Do not run two
   independent cookies in production.
5. Move document bytes to object storage (Supabase Storage/S3) instead of local
   disk.
6. Import existing JSON state once via a one-off script (borrowers → loans →
   payments → documents metadata).
7. Delete or archive the unused `backend/` service to avoid ambiguity.

Until those steps are done, describe the live architecture as
**Next.js + JSON store**, with FastAPI/Supabase as the prepared, tested,
parallel backend.

---

*End of data/backend mapping.*
