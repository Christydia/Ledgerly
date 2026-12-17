# Ledgerly Python — Loan Management Service

A standalone FastAPI service for the complete bank-loan lifecycle. It lives in
`python/` and does **not** modify the existing Next.js application. Both can
share the same Supabase/Postgres database; the Python service uses a separate
session cookie so their logins never overwrite each other.

## What it covers

- Borrowers, loan products, and loan applications.
- Approval workflow: approve, reject, default, reactivate.
- Disbursement recording with loan account numbers.
- Reducing-balance amortization schedules (EMI, principal/interest split).
- Payment intake, allocation to oldest open installments, receipts, payoff.
- Loan statements (JSON and printable HTML).
- KYC document upload, download, duplicate-hash flags, and review workflow.
- Notifications, audit logging, dashboard, and portfolio insights.
- Role-based access control (RBAC) with row scoping for customers.
- Risk assessment with explainable factors.
- Supabase/Postgres migration plus SQLite-backed tests.

## Layout

```text
python/
  app/
    config.py        # environment settings
    db.py            # SQLAlchemy engine/session helpers
    models.py        # ORM models shared with Supabase tables
    schemas.py       # Pydantic request/response contracts
    finance.py       # EMI, amortization, allocation, risk scoring
    security.py      # password hashing, signed cookies, RBAC dependencies
    service.py       # lifecycle business rules and authorization scoping
    seed.py          # idempotent product/admin/demo seed data
    routers/         # HTTP endpoints
    main.py          # app factory, transaction middleware, error mapping
  migrations/
    001_full_lifecycle.sql
  tests/
    test_finance.py
    test_api.py
  .env.example
  requirements.txt
  pytest.ini
  README.md
```

## Quick start (local SQLite)

Python 3.12+ is recommended.

```powershell
python -m pip install -r python/requirements.txt
cd python
uvicorn app.main:app --reload --port 8000
```

- API docs: <http://localhost:8000/docs>
- Health check: <http://localhost:8000/health>
- Local database: `python/data/ledgerly.db` (created automatically)
- Demo borrowers and eight loan products are seeded in development.

Create the first administrator either by calling `POST /api/auth/bootstrap`
with a strong password, or by setting `BOOTSTRAP_ADMIN_EMAIL` and
`BOOTSTRAP_ADMIN_PASSWORD` before starting the server.

```powershell
curl -X POST http://localhost:8000/api/auth/bootstrap `
  -H "Content-Type: application/json" `
  -d '{"email":"admin@example.com","password":"ChangeMe!12345","display_name":"Administrator"}'
```

Then sign in at `POST /api/auth/login`. The server sets an HTTP-only cookie
named `ledgerly_python_session`.

## Supabase / Postgres setup

1. Apply the existing canonical schema first:

   ```powershell
   psql "$env:DATABASE_URL" -f supabase/schema.sql
   ```

2. Apply the Python service migration:

   ```powershell
   psql "$env:DATABASE_URL" -f python/migrations/001_full_lifecycle.sql
   ```

   It is idempotent and only adds objects. It extends the `users.role` and
   `audit_logs.actor_role` checks with `manager` and `auditor`, adds
   `loan_products`, `repayment_installments`, `notifications`, lifecycle
   columns, indexes, triggers, and service-role grants. It never drops tables
   or rewrites existing data.

3. Copy `python/.env.example` to `python/.env` and set at minimum:

   ```dotenv
   DATABASE_URL=postgresql+psycopg://postgres.<project-ref>:<password>@<host>:5432/postgres
   SESSION_SECRET=<at least 32 random characters>
   APP_ENV=production
   INIT_DB=true
   ```

   `INIT_DB=true` is safe to re-run: it only performs idempotent seeding of
   products and the optional bootstrap admin. Set `INIT_DB=false` once your
   product catalogue is managed through the API.

4. Start the service:

   ```powershell
   cd python
   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```

Use Supabase's **session pooler** connection string for `DATABASE_URL`. The
service_role key is not needed by this service because it connects directly as
the Postgres owner; RLS still denies browser roles on the new tables.

## Roles

| Role | Can do |
| --- | --- |
| `admin` | Everything, including products, decisions, disbursement, audit log. |
| `manager` | Products, decisions, disbursement, reviews, portfolio insights. |
| `loan_officer` | Create borrowers/applications, collect payments, upload/review documents. |
| `auditor` | Read-only access, including audit log and statements. |
| `customer` | Register, view own profile/loans/payments/documents/notifications, apply using a product, pay own loans. |

Customers are scoped by `users.borrower_id`; staff see the whole portfolio.
Role checks are enforced in both routers and the service layer.

## Main endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Liveness and storage driver |
| `POST` | `/api/auth/bootstrap` | Create first admin (one time) |
| `POST` | `/api/auth/login`, `/logout` | Session management |
| `GET` | `/api/auth/me` | Current user |
| `POST` | `/api/auth/register` | Customer self-registration |
| `GET/POST` | `/api/borrowers` | List / create borrowers |
| `GET/PATCH` | `/api/borrowers/{id}` | Read / update borrower |
| `GET/POST` | `/api/products` | List / create loan products |
| `GET/POST` | `/api/loans` | List / apply |
| `GET` | `/api/loans/{id}` | Loan summary |
| `POST` | `/api/loans/{id}/decision` | Approve / reject / default / reactivate |
| `POST` | `/api/loans/{id}/disburse` | Record disbursement and account number |
| `GET` | `/api/loans/{id}/installments` | Amortization schedule |
| `GET` | `/api/loans/{id}/statement` | Full statement JSON |
| `GET` | `/api/loans/{id}/statement.html` | Printable statement |
| `GET` | `/api/loans/{id}/assessment` | Explainable risk score (staff) |
| `GET/POST` | `/api/loans/{id}/payments` | Payments for a loan |
| `GET` | `/api/payments/{id}/receipt` | Payment receipt |
| `GET/POST` | `/api/loans/{id}/documents` | List / upload documents |
| `GET/DELETE` | `/api/documents/{id}` | Download / delete document |
| `POST` | `/api/documents/{id}/review` | Verify / reject a document |
| `GET/PATCH` | `/api/notifications` | List / mark notifications read |
| `GET` | `/api/dashboard` | Role-scoped dashboard data |
| `GET` | `/api/analytics/insights` | Portfolio insights (staff) |
| `GET` | `/api/audit` | Audit trail (admin/auditor) |

## Lifecycle notes

1. An application starts as `pending` with no installments.
2. Approval generates the full reducing-balance schedule from the approval date.
3. Disbursement records an account number and timestamp; it does **not** move
   money externally.
4. Payments are allocated to the oldest unpaid installment first. A payment
   that clears the balance moves the loan to `paid`.
5. Duplicate document hashes across different borrowers set `manual_review`
   and add a `duplicate_kyc` risk flag.
6. Every state change writes an audit entry; borrower-facing changes also
   create notifications.

## Tests

```powershell
python -m pytest python/tests -q
```

The suite uses in-memory SQLite and covers finance math, RBAC, the full loan
lifecycle, payment validation/idempotency, documents, and notifications.

## Deliberate limitations

- No Razorpay/Stripe gateway integration: payments are recorded internally.
- No outbound email/SMS; notifications are in-app only.
- The login throttle is per-process. Put a shared rate limiter in front of
  multiple workers in production; authoritative lockout already lives in the
  `users` table.
- Documents are stored as `bytea` for this service. The Next.js app continues
  to use its private Supabase storage bucket.
- Schema changes are managed with the idempotent SQL migration, not Alembic.
