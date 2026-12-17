# Ledgerly — Complete Code Walkthrough

> Senior-engineer review of the **actual** code in this repository.
> Scope: every application page, component, library module, API route, data store,
> AI integration, payment gateway path, backup path, Python service, and Supabase schema.
>
> This document explains **what the code does and how it runs today**. It deliberately
> separates *implemented runtime behaviour* from *scaffolded / parallel / simulated code*.
> No existing feature was removed to produce this review.

---

## 0. The single most important finding first

There are **two backends** in this repository, and only one is wired to the UI.

| Layer | Location | Status |
| --- | --- | --- |
| **Primary web app** | `app/`, `components/`, `lib/` | **Running**. Next.js 16 App Router UI + Route Handlers + Server Actions. Data is a durable local JSON store. |
| **Standalone FastAPI service** | `python/` | **Complete and tested in isolation**, but the Next.js pages do **not** call it. `lib/backend.ts` exists but no page/route imports it. |
| **Second FastAPI scaffold** | `backend/` | Older/parallel Python service (SQLite + optional Supabase). Not used by the UI. |
| **Supabase/Postgres** | `supabase/` | Schema + sync scripts exist. The running Next.js app does **not** read/write Postgres at runtime; it syncs snapshots via CLI scripts. The Python service can use Postgres directly through `DATABASE_URL`. |

Consequences you must know before presenting the project:

1. **Frontend → FastAPI → Supabase is not the live path.** The live path is
   **Browser → Next.js route handler/server action → `lib/store.ts` → `data/ledgerly-store.json`**.
2. Supabase is used as (a) a deployable schema target and (b) an optional snapshot
   mirror (`npm run supabase:*`). It is not the request-time database of the web UI.
3. The Python FastAPI service is a **separate application** with its own cookie
   (`ledgerly_python_session`) and its own tests. It can be started on port 8000.
4. The UI is a real, working bank-loan workspace. The AI and Razorpay integrations
   have real code paths plus clearly-labelled fallbacks/demo modes.

This is the honest architecture to describe in a viva/demo. Everything below explains
both paths.

---

## 1. Repository map

```text
ledgerly-project/
├─ app/                         Next.js App Router: pages + API route handlers + server actions
│  ├─ layout.tsx                Root layout, Ledgerly metadata, theme + PWA registration
│  ├─ page.tsx                  "/" dashboard page (server component)
│  ├─ actions.ts                Server Actions: create loan, status, payment, alerts, team
│  ├─ globals.css               Tailwind v4 theme tokens and base styles
│  ├─ manifest.ts               PWA manifest (name "Ledgerly")
│  ├─ login/, register/         Auth screens
│  ├─ loans/, customers/, products/, disbursements/, payments/, documents/,
│  │  analytics/, compliance/, team/, settings/   Workspace pages
│  └─ api/                      Route handlers (auth, dashboard, loans, payments,
│                               documents, AI, backups, exports, fraud, health...)
├─ components/
│  ├─ dashboard/                Dashboard widgets, dialogs, tables, charts, assistant
│  ├─ layout/                   App shell, sidebar, page header, theme provider
│  ├─ workspaces/               Page-level client workspaces
│  ├─ ui/                       shadcn/Radix-style primitives
│  └─ pwa/                      Install button + service-worker registration
├─ lib/                         Domain logic, security, persistence, integrations
├─ data/                        Runtime JSON store, uploads, audit, fraud, backups
├─ python/                      Standalone FastAPI loan-lifecycle service (SQLAlchemy)
│  ├─ app/                      config, db, models, schemas, security, service, seed, routers
│  ├─ migrations/               Idempotent Postgres migration
│  └─ tests/                    Finance + API tests (SQLite)
├─ backend/                     Older FastAPI service + tests (not wired to UI)
├─ supabase/                    Postgres schema + migration (byte-identical)
├─ scripts/                     auth setup/reset, Supabase apply/check/sync CLI
├─ tests/                       Node test runner suites for lib/ and workflows
├─ desktop/                     Electron shell that runs the Next.js production server
├─ public/                      Icons, service worker, offline page
├─ proxy.ts                     Edge middleware: session gate, origin check, CSP headers
├─ next.config.mjs, tsconfig.json, package.json, .env.example, docker-compose.yml
└─ docs/                        This walkthrough and supporting documents
```

---

## 2. Runtime architecture (live path)

```text
Browser
  │  HTML/RSC + fetch('/api/...') + Server Actions
  ▼
Next.js 16 (App Router, Node runtime)
  ├─ proxy.ts (Edge middleware)
  │    ├─ verifies signed cookie on every matched request
  │    ├─ rejects cross-origin requests
  │    └─ sets CSP / HSTS / nosniff / frame-deny headers
  ├─ Server Components (app/*/page.tsx)
  │    ├─ requirePageSession() → redirect('/login') when unauthenticated
  │    └─ getDashboardData(scope) → role-scoped snapshot
  ├─ Client Components (components/**)
  │    ├─ useSWR('/api/dashboard') for live refresh
  │    └─ dialogs/forms call APIs or Server Actions
  ├─ Route Handlers (app/api/**/route.ts)
  │    ├─ requireApiSession(roles) → 401/403
  │    ├─ validate body → store method → audit → JSON/HTML/CSV/SSE
  │    └─ integrations: Gemini, Razorpay, backups
  └─ lib/store.ts (singleton LedgerStore)
       ├─ in-memory collections + id counters
       ├─ business rules (loans, payments, documents, fraud, notifications)
       ├─ atomic JSON persistence → data/ledgerly-store.json
       ├─ append-only audit/fraud logs → data/audit, data/fraud
       └─ uploads → data/uploads, backups → data/backups
```

The store is created once per Node process and cached on `globalThis`
(`lib/store.ts:2909-2930`) so hot reloads/tests do not create competing writers.

### Why a JSON store is used

- Zero external service to install for a branch/demo deployment.
- Atomic writes: temp file + `fsync` + rename (`lib/persistence.ts:44-98`).
- State versioning + normalisation + corruption quarantine (`lib/store.ts:615-931`).
- Portable backup/restore as a `.zip` (`lib/backup-archive.ts`).
- Optional mirror to Supabase via `scripts/supabase-sync.mjs`.

### What is *not* in the live path

- `lib/backend.ts` (`backendFetch`) — defined, unused.
- `python/` FastAPI app — standalone.
- `backend/` FastAPI app — standalone/legacy.
- Supabase client SDK — not imported by `app/` or `lib/store.ts`.
- Real email/SMS — notifications are in-app rows only.

---

## 3. Authentication and authorization, end to end

### 3.1 Password storage

`lib/password.ts`

| Function | Lines | Behaviour |
| --- | --- | --- |
| `normaliseStoredHash` | 22 | Accepts `scrypt$salt$key`; trims/normalises. |
| `hashPassword` | 28 | Node `scrypt` (N=16384, r=8, p=1, 32-byte key), random 16-byte salt, returns `scrypt$hexSalt$hexKey`. |
| `isSupportedHash` | 37 | Rejects malformed hashes, including dotenv-expanded `$` corruption. |
| `verifyPassword` | 44 | Constant-time `timingSafeEqual`, returns `false` on malformed input. |
| `passwordPolicyError` | 62 | Minimum 12 chars, upper, lower, digit, symbol. |

Passwords are never logged or stored in plaintext. `.env` stores only the hash
(generated by `npm run auth:setup`), with `$` escaped for dotenv.

### 3.2 Session token

`lib/auth.ts` (Edge-safe; only Web Crypto/TextEncoder)

1. `getSessionSecret()` reads `SESSION_SECRET`; requires >= 32 chars.
   In production, missing/short secret returns `null` → login cannot mint a session.
   In development, a fixed dev fallback is used so the app boots.
2. `createSessionToken(user)` builds:
   ```json
   {"id":1,"email":"...","name":"...","role":"admin","borrowerId":null,
    "iat":1700000000,"exp":1700028800,"jti":"..."}
   ```
   base64url-encodes the JSON, signs it with HMAC-SHA256, returns
   `v1.<payload>.<signature>`.
3. `verifySessionToken(token)`:
   - requires exactly 3 parts and prefix `v1`;
   - recomputes HMAC and compares in constant time;
   - decodes JSON, checks `exp > now`, validates id/email/name/role and
     `borrowerId` type;
   - returns the payload or `null`.
4. `sessionCookieOptions()` sets `httpOnly`, `sameSite=lax`, `path=/`,
   `secure` in production, 8-hour `maxAge`.
5. `SESSION_COOKIE = 'ledgerly_session'`.

### 3.3 Request gate

`proxy.ts`

- `openPaths`: `/login`, `/register`, `/api/health`, `/api/auth/login`,
  `/api/auth/register`, `/api/auth/logout`, `/api/auth/bootstrap`,
  `/api/auth/session`, `/api/payments/razorpay/webhook`.
- Public assets: `/icons/*`, `/manifest.webmanifest`, `/sw.js`, `/offline.html`.
- Cross-origin requests are rejected unless the `Origin` host matches the
  request host / `x-forwarded-host`.
- Already-authenticated users hitting `/login` or `/register` are redirected to `/`.
- Unauthenticated API calls → `401 JSON`; page calls → redirect to `/login?next=...`.
- Adds security headers: CSP (Razorpay checkout allowed), HSTS in production,
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`, `Cache-Control: no-store`
  for `/api/*`.

### 3.4 Page and API guards

`lib/session.ts`

| Function | Behaviour |
| --- | --- |
| `getSession()` | Reads the cookie via `next/headers` and verifies it. |
| `requireApiSession(allowedRoles?)` | Returns `{session}` or a ready `401/403 NextResponse`. Role matching uses exact match **or** `roleAtLeast`. |
| `requestIp()` | Trusts `x-forwarded-for` only when `TRUST_PROXY=1`; otherwise `"local"`. |
| `requestAgent()` | Truncated user-agent (200 chars). |
| `requestFingerprint()` | FNV-1a hash of IP+UA → `fp_xxxxxxxx`, used in audit/fraud instead of raw IP. |
| `publicSession()` | Returns safe user fields + `expiresAt`; never the token. |

`lib/guards.ts`

- `requirePageSession(minimumRole?)` → redirect `/login` or `/`.
- `requirePageStaff()` → minimum `loan_officer`.
- `requirePageAdmin()` → minimum `admin`.

Role rank (`roleAtLeast`): `customer(1) < auditor(2) < loan_officer(3) < manager(4) < admin(5)`.
`canModifyLoanData(role)` is `role !== 'auditor'`.
`canAccessLoan(session, loan)` allows all staff, or a customer whose
`borrowerId` equals the loan's `borrowerId`.

### 3.5 Login flow (exact)

`app/api/auth/login/route.ts`

1. Parse JSON; require email + password (length caps: 254 / 1024).
2. Per-client in-process throttle: 10 attempts per 5 minutes per fingerprint.
3. `store.authenticate({email,password,fingerprint,ipHash})`:
   - unknown email: runs a dummy scrypt verify to equalise timing, writes
     `auth.login_failed`, returns `invalid`;
   - locked account: only reveals lock state if the password is correct;
   - wrong password: increments `failedAttempts`; at 5 → lock 15 minutes +
     `repeated_failures` fraud alert;
   - success: resets counters, records `lastLoginAt/fingerprint`, writes
     `auth.login`, raises `unusual_login` alert when the fingerprint changed.
4. On success: clears throttle, writes `auth.session` audit row, mints the
   signed cookie, returns `{ok:true,user}`.
5. On failure: `401` invalid, or `423` locked.

### 3.6 Registration / bootstrap / logout / password

- `POST /api/auth/register` — customer-only self-registration.
  Validates name/email/phone/password policy, throttles 6 per 15 min,
  `store.registerCustomer` creates borrower + customer user atomically,
  hashes password, sets session cookie, audits `auth.register`.
- `GET /api/auth/bootstrap` — reports `needsSetup`, `demoEnabled`,
  `demoAdminEnabled`, `bootstrapAllowed`.
- `POST /api/auth/bootstrap` — only when zero users; blocked in production
  unless `ALLOW_BOOTSTRAP=true`; creates the first admin and signs in.
- `HEAD /api/auth/bootstrap` — `204` if a valid session exists, else `401`.
- `POST /api/auth/logout` — audits `auth.logout`, clears cookie with `maxAge:0`.
- `POST /api/auth/password` — requires session, verifies current password,
  enforces policy, rejects reuse, writes `auth.password_changed`.
- `GET /api/auth/users` — admin-only list of user summaries.
- `GET /api/auth/session` — returns the public session + role label.

### 3.7 First-run identity (`lib/store.ts:527-613`)

- If `ADMIN_EMAIL` + valid `ADMIN_PASSWORD_HASH` are set, that admin is created
  once. A malformed hash is logged and ignored (never silently broken).
- In non-production only, demo accounts are added if absent:
  `admin@ledgerly.app / Admin@123456` (skipped when a real admin exists),
  `officer@ledgerly.app / Officer@123456`,
  `maya.lin@example.com / Customer@123456` (borrower 1).
- Production never seeds shared demo credentials.

---

## 4. The data store (`lib/store.ts`, 2,700+ lines)

### 4.1 In-memory collections and counters

Private arrays (`lib/store.ts:338-349`):

`borrowers`, `loans`, `payments`, `documents`, `users`, `auditLogs`,
`fraudAlerts`, `paymentTransactions`, `paymentRefunds`,
`paymentWebhookEvents`, `disbursements`, `notifications`.

Matching `next*Id` counters (`350-362`). Paths (`364-370`):

- `data/ledgerly-store.json`
- `data/backups/`
- `data/uploads/`
- `data/audit/`
- `data/fraud/`

### 4.2 Record shapes (internal)

| Interface | Fields (abridged) |
| --- | --- |
| `BorrowerRecord` | id, fullName, email, phone, creditScore, monthlyIncome, createdAt |
| `LoanRecord` | id, borrowerId, productId?, principal, interestRate, termMonths, purpose, status, startDate, createdAt, manualReview, riskFlags |
| `PaymentRecord` | id, loanId, amount, method, note, paidAt |
| `DocumentRecord` | id, loanId, borrowerId, fileName, storedName, mimeType, sizeBytes, category, uploadedAt, sha256, verificationStatus, reviewNote, reviewedBy, reviewedAt |
| `PaymentTransactionRecord` | id, loanId, borrowerId, orderId, gatewayPaymentId, paymentId, amount, currency, status, method, failureReason, refundId, refundedAmount, createdAt, updatedAt, paidAt |
| `PaymentRefundRecord` | id, paymentId, transactionId, amount, reason, gatewayRefundId, status, actorEmail, createdAt |
| `AuditRecord` | id, actorId, actorEmail, actorRole, action, target, detail, ipHash, at |
| `FraudAlertRecord` | id, type, severity, title, detail, borrowerId, loanIds, dedupeKey, acknowledgedBy/At, createdAt |
| `NotificationRecord` | id, userId?, borrowerId?, title, message, category, severity, link, readAt, createdAt |

### 4.3 Persistence lifecycle

| Method | Lines | What it does |
| --- | --- | --- |
| `constructor` | 373 | `loadState()`; on failure `seed()` + `ensureIdentity()`; starts backup scheduler; ensures directories. |
| `seed` | 381 | 4 demo borrowers, 5 loans (active/active/defaulted/pending/paid), 5 payments. |
| `ensureIdentity` | 527 | Admin from env + non-production demo users. |
| `loadState` | 615 | Tries main state file, `.bak`, then backup JSONs. |
| `normaliseState` | 641 | Validates shape, migrates older versions, clamps numbers, fills defaults. |
| `hydrate` | 833 | Replaces arrays/counters from a normalised state. |
| `snapshot` | 860 | Serialises versioned state + `savedAt`. |
| `persist` | 894 | Atomic write; records `lastSavedAt` / `lastPersistenceError`. |
| `pruneLogs` | 914 | Retains monthly audit/fraud logs per `LEDGERLY_LOG_RETENTION_MONTHS` (default 120). |
| `quarantine` | 921 | Renames a corrupt store file so it is never overwritten silently. |
| `appendAuditHistory` | 931 | Appends JSONL to `data/audit/YYYY-MM.jsonl`. |
| `appendAlertHistory` | 940 | Appends JSONL to `data/fraud/YYYY-MM.jsonl`. |
| `documentPath` | 949 | Resolves an upload path and rejects traversal outside `uploads/`. |
| `getStorageStatus` | 958 | Writable flag, mode (`json`/`memory`), state bytes, last save/error. |

`STATE_VERSION = 2` (`270`). State from a newer version is refused rather than
guessed.

### 4.4 User and identity methods

| Method | Lines | Contract |
| --- | --- | --- |
| `hasUsers` | 977 | Any user exists? |
| `emailExists` | 981 | Case-insensitive check. |
| `getBorrowerOptions` | 986 | Lightweight `{id,fullName,email,creditScore}` list. |
| `getBorrowerProfile` | 992 | Full borrower profile or null. |
| `updateBorrowerProfile` | 997 | Validates name/phone/income; audits `borrower.profile_updated`. |
| `registerCustomer` | 1046 | Creates borrower + customer in one operation; validates uniqueness. |
| `toUserSummary` | 1102 | Strips password hash and lock internals. |
| `listUsers` | 1115 | All user summaries (admin). |
| `getUserById` | 1121 | Summary or null. |
| `createUser` | 1126 | Staff/customer creation; customer requires a real `borrowerId`; rejects duplicate email/invalid role. |
| `bootstrapAdmin` | 1176 | Only when no users; creates admin. |
| `authenticate` | 1198 | Throttling/lockout/unusual-login logic described above. |
| `changePassword` | 1307 | Verifies current password, writes new hash, resets counters. |
| `audit` | 1343 | Creates audit row, appends JSONL, caps memory at `MAX_AUDIT_ROWS=500`, persists. |
| `listAudit` | 1371 | Newest `limit` rows. |
| `redactForLog` | 1378 | PII/secret redaction before audit storage. |

### 4.5 Fraud / compliance

| Method | Lines | Contract |
| --- | --- | --- |
| `createAlert` | 1386 | Deduplicates by `dedupeKey`; severity/type validated; appends history. |
| `flagManualReview` | 1427 | Sets `manualReview` + adds a risk flag. |
| `listFraudAlerts` | 1436 | Newest alerts. |
| `acknowledgeAlert` | 1442 | Records acknowledger/time; audit elsewhere. |
| `getFraudSummary` | 1452 | Alerts + derived counts + audit tail. |

Alert types include `duplicate_kyc`, `rapid_requests`, `unusual_login`,
`repeated_failures`, `prompt_injection`, `pii_attempt` (see `lib/types.ts:202`).

### 4.6 Dashboard projection

`getDashboardData()` (`1465`) builds the read model used by every page:

- joins borrower → loan and payments → loan;
- computes `monthlyPayment`, `totalDue`, `totalPaid`, `outstanding`,
  `paymentsCount`, `documentsCount`;
- status counts, portfolio stats, collections by month, recent activity,
  system/storage status, fraud summary (staff only via caller scoping);
- `getDashboardDataFor({role,borrowerId})` (`1633`) filters to the customer's
  own borrower when `role === 'customer'`.

`getLoanById` (`1712`) returns one projected loan row.

### 4.7 Notifications

| Method | Lines | Contract |
| --- | --- | --- |
| `addNotification` | 1720 | Persists a scoped notification. |
| `notifyLoanBorrower` | 1754 | Resolves the loan's borrower and notifies them. |
| `createNotification` | 1769 | Public wrapper. |
| `listNotifications` | 1776 | Scoped by `userId` or `borrowerId`, newest first, capped. |
| `unreadNotificationCount` | 1793 | Count for the scope. |
| `markNotificationRead` | 1797 | Only if the row belongs to the scope. |
| `markAllNotificationsRead` | 1806 | Bulk update for the scope. |

### 4.8 Loans

`createLoan(payload)` (`1888`)

1. Resolve product (if supplied); reject unknown products.
2. Validate principal (>= 1,000, <= 100,000,000), rate (0–100), term (1–360).
3. Enforce product amount/tenure/rate bounds.
4. Validate purpose length (<= 500).
5. Resolve existing borrower by id, or create one from `newBorrower`
   (`resolveOrCreateBorrower`, `2008`), including email uniqueness and credit
   score 300–900.
6. Create a `pending` loan; no start date until approval.
7. Fraud rule: 3+ applications by the same borrower within 10 minutes →
   `flagManualReview` on all of them + `rapid_requests` high alert.
8. Notify the borrower ("Application submitted"), persist, return id/status.

`updateLoanStatus(loanId, action)` (`2079`)

Allowed transitions:

| Action | From | To |
| --- | --- | --- |
| `approve` | pending | active (sets `startDate`) |
| `reject` | pending | rejected |
| `default` | active | defaulted |
| `reactivate` | defaulted | active |

Every transition notifies the borrower and persists. The server action adds a
second rule: a `manualReview` loan can only be approved by an admin.

### 4.9 Payments (manual ledger)

`recordPayment(loanId, amount, method, note)` (`2147`)

- Loan must be `active` or `defaulted`.
- Method must be one of `upi`, `bank_transfer`, `card`, `cash`, `check`, `razorpay`.
- Amount > 0, rounded to paise; note <= 500 chars.
- Recomputes `totalDue = EMI × term` and `remainingBefore`.
- Rejects overpayment above the remaining balance (+0.01 tolerance).
- Appends a payment row.
- If fully repaid (`>= totalDue - 0.01`), loan becomes `paid`.
- Notifies the borrower; persists; returns payment, status, remaining balance.

`listLoanPayments(loanId)` (`2129`) returns payments joined with borrower name.
`hasPaymentReference(marker)` (`2238`) and
`findPaymentIdByGatewayReference(gatewayPaymentId)` (`2243`) provide
idempotency for gateway callbacks by searching the payment note for
`[rzp:<paymentId>]` / `[demo:<orderId>]`.

### 4.10 Gateway transactions, refunds, webhooks

| Method | Lines | Contract |
| --- | --- | --- |
| `toTransactionRow` | 2253 | Joins borrower name **and email** into the API row. |
| `createPaymentTransaction` | 2263 | Creates a `created` order row; validates loan/amount. |
| `findPaymentTransaction` | 2296 | Lookup by order id or gateway payment id. |
| `markPaymentTransactionPaid` | 2308 | Idempotently marks paid, links `paymentId`, prevents double credit. |
| `markPaymentTransactionFailed` | 2364 | Stores failure reason/status. |
| `markPaymentTransactionRefunded` | 2384 | Stores refund id/amount/status. |
| `recordPaymentWebhookEvent` | 2406 | Deduplicates webhook event ids. |
| `addPaymentRefund` | 2423 | Persists a refund row. |
| `listPaymentRefunds` | 2448 | Scoped refund list. |
| `listPaymentTransactions` | 2465 | Filters by status/method/loan/date/search; customers see only their own. |
| `paymentTransactionStats` | 2509 | Counts + successful/failed/refunded + today/month totals. |

`getPaymentReceipt(paymentId)` (`2540`) builds the receipt object with borrower
name/email, loan principal, total due, total paid, remaining balance, loan
status, and a receipt number.

### 4.11 Documents

| Method | Lines | Contract |
| --- | --- | --- |
| `listDocuments` | 2575 | Documents for a loan. |
| `getDocumentById` | 2586 | One document. |
| `reviewDocument` | 2596 | verify/reject with note; rejection requires a reason; notifies borrower. |
| `uploadDocument` | 2630 | Validates loan ownership, extension + MIME, 10 MB cap, sanitises filename, SHA-256, duplicate-KYC detection, writes file, persists row. |
| `downloadDocument` | 2718 | Returns metadata + bytes; enforces path containment. |
| `deleteDocument` | 2742 | Removes row + file. |

Allowed extensions: `.pdf`, `.png`, `.jpg`, `.jpeg`, `.webp`, `.docx`.
A duplicate SHA-256 across **different borrowers** raises a `duplicate_kyc`
alert and flags the loan for manual review.

### 4.12 Risk assessment and portfolio insights

`assessLoan(loanId)` (`2756`)

- Starts at score 48.
- Credit score bands: >=740 −18, >=670 −8, >=600 +8, else +22; missing +10.
- Payment-to-income: <=20% −12, <=35% neutral, >35% +18; unknown +6.
- Documents: >=2 −6; 0 +6.
- Defaulted +28; otherwise repayment progress −4 or −10.
- Clamps 5–95; maps to low/moderate/elevated/high and a recommendation;
  suggests a rate `5.5 + score×0.16`, clamped 4.5–29.9.
- Returns top 5 explainable factors.

`portfolioInsights()` (`2865`) builds a headline, insights, and alerts from the
live dashboard projection (used by `/api/ai/insights`).

### 4.13 Singleton access

```ts
export function getStore(): LedgerStore
export function __resetStoreForTests(): void
export function reloadStore(): void
```

`getStore` caches on `globalThis.__ledgerlyStore`; tests can reset/reload.

---

## 5. Financial and domain libraries

### 5.1 `lib/finance.ts`

- `LOAN_STATUSES` / `LoanStatus` — `pending | active | paid | defaulted | rejected`.
- `DOCUMENT_CATEGORIES` + labels — `id_proof | income_proof | bank_statement | contract | other`.
- `PAYMENT_METHOD_LABELS` — UPI, bank transfer, card, cash, cheque, Razorpay.
- `monthlyPayment(principal, annualRatePct, months)` — reducing-balance EMI:
  `P × r × (1+r)^n / ((1+r)^n − 1)`, zero-rate fallback `P/n`.
- `formatCurrency` — `whole`, `precise` (2 dp), `compact` (`en-IN`).
- `formatBytes`, `formatDate`, `formatRelative`.

### 5.2 `lib/amortization.ts`

- `buildAmortizationSchedule({principal, annualRate, months, startDate, payments})`
  → rows `{installmentNo, dueDate, emi, principal, interest, balance, paidAmount, status}`.
- Allocates recorded payments oldest-first; statuses `paid`, `partially_paid`,
  `due`, `upcoming`.
- `summarizeSchedule(rows)` → totals, paid/remaining, next due.

### 5.3 `lib/loan-products.ts` (9 products)

`LoanProduct` fields: `id`, `name`, `tagline`, `description`, `rateMin`,
`rateMax`, `amountMin`, `amountMax`, `tenureMin`, `tenureMax`,
`processingFeePct`, `collateral`, `turnaround`, `bestFor`, `highlights`.

Products: personal, home, business, gold, vehicle, education, salary, property,
**emergency** (added in this pass).

Helpers:

- `getLoanProduct(id)` — lookup or null.
- `emiBreakdown(principal, annualRate, months)` — EMI, total payable, total interest, processing fee.
- `estimateAffordability({...})` — max EMI from income/obligations, FOIR/DTI, suggested amount.
- `amortizationSchedule(...)` — product-level schedule generator.
- `creditScoreBand(score)` — band label/colour/description.

> Note: `lib/loan-products.ts` and `lib/amortization.ts` both expose schedule
> helpers. The store/statement uses `loan-products.amortizationSchedule`; the
> UI statement view uses `amortization.buildAmortizationSchedule` with recorded
> payments. They are consistent in formula but not the same function.

### 5.4 `lib/eligibility.ts`

`evaluateEligibility(input)`:

- Input: productId, requestedAmount, tenureMonths, monthlyIncome, existingEmi,
  employmentType, employmentMonths, documentsProvided, optional interestRate,
  optional maxDti.
- Checks product existence, amount/tenure bounds, income, EMI affordability
  (DTI), employment stability, document completeness, credit-ish signals.
- Returns `passed`, `estimatedEmi`, `maxAffordableEmi`, `dtiRatio`,
  `factors[]` (each with label/status/detail), `missingDocuments`, `summary`.
- **Advisory only** — creates no application and makes no credit decision.

### 5.5 `lib/analytics.ts`

Pure functions over `LoanRow[]`/`PaymentRow[]`:

- `collectionEfficiency` — collected / due.
- `portfolioMetrics` — disbursed, outstanding, collected, default rate, average
  ticket/rate/term, active/pending counts.
- `portfolioHealth` — a 0–100 health score + label + drivers.
- `borrowerProfiles` — per-borrower exposure, repayment ratio, on-time signal.
- `purposeBreakdown` — portfolio split by purpose.
- `collectionMomentum` — recent vs prior collection trend.
- `formatPercent`.

### 5.6 `lib/loan-filter.ts`

`filterLoans(loans, query, filter)` supports status filters and free text over
id, borrower name/email, purpose, amount, rate. Used by the loan table.

### 5.7 `lib/csv.ts`

`csvCell` escapes quotes/commas/newlines and neutralises spreadsheet formula
injection (`=`, `+`, `-`, `@`), `toCsv(columns, rows)` adds a UTF-8 BOM at the
route level, `sanitizeFilename` strips unsafe characters.

---

## 6. API route catalogue (live Next.js backend)

> Full request/response tables are in [`API-REFERENCE.md`](./API-REFERENCE.md).
> This section is the behavioural map.

### 6.1 Auth/profile

| Route | Methods | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/auth/login` | POST | public | Credential login, throttle, cookie |
| `/api/auth/register` | POST | public | Customer self-registration |
| `/api/auth/bootstrap` | GET/POST/HEAD | public/one-time | First-run state + admin creation |
| `/api/auth/logout` | POST | public (session optional) | Audit + clear cookie |
| `/api/auth/session` | GET | session | Public session + role label |
| `/api/auth/password` | POST | session | Change own password |
| `/api/auth/users` | GET | admin | List users |

### 6.2 Core data

| Route | Methods | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/dashboard` | GET | session | Role-scoped dashboard payload |
| `/api/disbursements` | GET/POST | session / admin+manager | Register + list disbursements |
| `/api/notifications` | GET/PATCH | session | Scoped list / mark read |
| `/api/profile` | GET/PATCH | session | Borrower profile read/update |
| `/api/fraud` | GET | staff | Alerts + summary; audit only for admin |
| `/api/eligibility` | POST | session | Advisory eligibility check |
| `/api/export` | GET | session | CSV loans/payments/documents |
| `/api/health` | GET | public | Liveness + storage status |

### 6.3 Loans and documents

| Route | Methods | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/loans/[loanId]/documents` | GET/POST | session + loan access | List/upload documents |
| `/api/loans/[loanId]/statement` | GET | session + loan access | JSON or printable statement |
| `/api/documents/[docId]` | GET/DELETE | session + ownership | Download/delete |
| `/api/documents/[docId]/review` | POST | staff (not auditor) | Verify/reject |

### 6.4 Payments and gateway

| Route | Methods | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/payments/transactions` | GET | session | Gateway ledger, scoped |
| `/api/payments/[paymentId]/receipt` | GET | session + loan access | JSON or HTML receipt |
| `/api/payments/[paymentId]/refund` | POST | admin | Razorpay refund + ledger update |
| `/api/payments/razorpay/config` | GET | session | Mode/capabilities |
| `/api/payments/razorpay/order` | POST | session + write role | Create order or demo order |
| `/api/payments/razorpay/verify` | POST | session + write role | Verify signature/order/payment |
| `/api/payments/razorpay/webhook` | POST | HMAC | Server-to-server reconciliation |

### 6.5 AI / ops

| Route | Methods | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/ai/chat` | POST | session | Streaming grounded assistant |
| `/api/ai/assess` | POST | session | Loan risk assessment |
| `/api/ai/insights` | POST | session | Portfolio insights |
| `/api/backups` | GET/PATCH | admin | List backups / retention |
| `/api/backups/run` | POST | admin | Create manual backup |
| `/api/backups/download` | GET | admin | Download `.zip` |
| `/api/backups/restore` | POST | admin | Restore from `.zip` |

---

## 7. Server Actions (`app/actions.ts`)

Server Actions are the write path used by the dashboard dialogs (they avoid
building a public JSON API for every form).

| Action | Lines | Role rule | Store call | Audit action |
| --- | --- | --- | --- | --- |
| `createLoan` | 15 | any signed-in except auditor; customers forced to their own `borrowerId` | `createLoan` | `loan.create` |
| `updateLoanStatus` | 63 | admin/manager/loan_officer; manual-review approve requires admin | `getLoanById` + `updateLoanStatus` | `loan.<action>` |
| `recordPayment` | 104 | admin/manager/loan_officer | `recordPayment` | `payment.record` |
| `acknowledgeAlert` | 143 | admin/manager/loan_officer | `acknowledgeAlert` | `fraud.acknowledge` |
| `createTeamMember` | 169 | admin | `createUser` + password policy | `user.create` |

All return `ActionResult` (`{ok:true,...}` or `{ok:false,error}`), call
`revalidatePath('/')`, and never trust a client-supplied role.

---

## 8. Page-by-page guide

### 8.1 `/` — Overview dashboard

Files: `app/page.tsx`, `components/dashboard/dashboard.tsx`,
plus widgets (`stat-cards`, `portfolio-charts`, `activity-feed`, `ai-insights`,
`fraud-panel`, `team-panel`, `loans-table`, dialogs, `notification-bell`).

Server component:

1. `requirePageSession()`.
2. `getDashboardData({role,borrowerId})`.
3. Renders `AppShell` + `Dashboard` with initial data.

Client dashboard:

- KPIs: disbursed, outstanding, collected, pending/active/default counts.
- Collections chart and status breakdown.
- Loan table with search/filter; opens `LoanDetailDialog`.
- New application dialog (`NewLoanDialog`) → `createLoan` action.
- AI insights card (`AIInsights`) → `/api/ai/insights`.
- Activity feed from recent payments.
- Fraud panel (staff) → `/api/fraud`.
- Team panel (admin) → `/api/auth/users` + create team member action.
- Notification bell → `/api/notifications`.
- Assistant chat → `/api/ai/chat` (SSE).

### 8.2 `/loans` — Loan book / My loans

Files: `app/loans/page.tsx`, `components/workspaces/loans-workspace.tsx`,
`components/dashboard/loans-table.tsx`, `loan-detail-dialog.tsx`,
`new-loan-dialog.tsx`, `application-tracker.tsx`.

- Staff: whole book with search/status filters, approve/reject/default/reactivate.
- Customer: only their loans plus an application tracker.
- Loan detail dialog: summary, schedule, payments, documents, statement,
  "pay online", AI assessment.
- New application: product-aware form; server action enforces scope.

### 8.3 `/customers` — Borrowers

Files: `app/customers/page.tsx`, `components/workspaces/customers-workspace.tsx`,
`borrower-profile-dialog.tsx`.

- Staff: borrower list with exposure, credit, income, loan counts; open profile
  dialog; edit own/selected profile via `/api/profile`.
- Customer: own profile card + linked loans.

### 8.4 `/products` — Product catalogue

Files: `app/products/page.tsx`, `components/dashboard/emi-calculator.tsx`,
`lib/loan-products.ts`.

- Nine products with rate/amount/tenure/fee/collateral/turnaround.
- EMI calculator (principal, rate, tenure) with breakdown.
- Product cards link to "Apply" (`/loans?apply=<product>`).
- Server-side product constraints are enforced in `createLoan`, not just UI.

### 8.5 `/disbursements` — Disbursement register

Files: `app/disbursements/page.tsx`,
`components/dashboard/disbursements-panel.tsx`.

- Lists disbursement records (`/api/disbursements`).
- Admin/manager can record a disbursement for an approved/active loan:
  reference number, date, amount, generated loan account number.
- **Internal ledger record only** — no external bank transfer.

### 8.6 `/payments` — Repayment ledger + gateway

Files: `app/payments/page.tsx`,
`components/workspaces/payments-workspace.tsx`,
`components/dashboard/payment-transactions-panel.tsx`,
`online-payment-dialog.tsx`, `razorpay-checkout.ts`,
`payment-gateway-ledger.tsx` (unused legacy widget).

- KPI strip: collected, this month, UPI share, average ticket.
- Searchable/filterable repayment table with **borrower names**, method, amount,
  note, and **Receipt** button.
- Receipt dialog: receipt number, **Paid by** name + email, loan, method,
  amount, total repaid, remaining, note, print/save-PDF links.
- Gateway transaction panel:
  - stats: successful/pending/failed/refunded;
  - filters + search (order/payment/loan);
  - **Paid by** column always shows `borrowerName` + `borrowerEmail`;
  - per paid transaction: **Receipt** link (`/api/payments/<paymentId>/receipt?format=html`);
  - admin: **Refund** dialog;
  - failed: retry payment.
- Online payment dialog: chooses loan/amount, calls order endpoint, loads
  Razorpay Checkout (or demo checkout), verifies server-side, refreshes data.

### 8.7 `/documents` — KYC/document vault

Files: `app/documents/page.tsx`,
`components/workspaces/documents-workspace.tsx`.

- Lists documents grouped/filterable, with category and verification badge.
- Upload: file picker + category; POST multipart to
  `/api/loans/[loanId]/documents`; server validates type/size/hash.
- Download via `/api/documents/[docId]`; delete where permitted.
- Staff verify/reject with a mandatory reason on rejection; customer notified.

### 8.8 `/analytics` — Portfolio analytics

Files: `app/analytics/page.tsx`, `lib/analytics.ts`.

- Portfolio metrics, health score, borrower profiles, purpose breakdown,
  collection momentum, charts. Data comes from the same role-scoped dashboard
  snapshot; no separate analytics table.

### 8.9 `/compliance` — Fraud/audit workspace

Files: `app/compliance/page.tsx`, `components/dashboard/fraud-panel.tsx`.

- Alert feed (duplicate KYC, rapid requests, unusual login, repeated failures,
  prompt injection, PII attempts), severity, linked loans/borrowers.
- Acknowledge alerts (staff).
- Admin sees audit trail tail; other staff see alerts only.
- Manual-review flags are visible here and enforced on approval.

### 8.10 `/team` — Account administration

Files: `app/team/page.tsx`, `components/dashboard/team-panel.tsx`,
`components/workspaces/account-forms.tsx`.

- Admin-only page (server guard + API).
- Lists users, roles, linked borrower.
- Creates staff/customer accounts via `createTeamMember` action.
- Shows role descriptions and demo/account guidance.

### 8.11 `/settings` — Profile, security, data, backups

Files: `app/settings/page.tsx`,
`components/workspaces/settings-panel.tsx`, `account-forms.tsx`,
`backup-panel.tsx`.

- Profile form (name/phone/income) → `/api/profile`.
- Password form → `/api/auth/password`.
- Theme picker (`lib/theme.ts`).
- CSV exports → `/api/export`.
- System/storage health.
- Admin backup panel: run backup, list archives, download `.zip`, restore with
  confirmation, retention settings.

### 8.12 `/login` and `/register`

Files: `app/login/page.tsx`, `app/register/page.tsx`.

Login:

- Fetches `/api/auth/bootstrap` to decide setup vs login.
- First-run setup form (when allowed) posts to `/api/auth/bootstrap`.
- Login form posts to `/api/auth/login`, then routes to `next` or `/`.
- Demo credential chips appear only when `demoEnabled`/`demoAdminEnabled`.
- Handles 401 (invalid), 423 (locked), 429 (throttled) with clear messages.

Register:

- Customer-only form: name, email, phone, password, confirm.
- Client-side policy hints; server enforces the same policy.
- On success, session cookie is set and the customer lands on `/`.

### 8.13 Shared layout

- `app/layout.tsx` — metadata (`Ledgerly`), viewport, theme init script,
  service worker registration, toaster.
- `components/layout/app-shell.tsx` — responsive shell, sidebar, mobile nav,
  user menu, notification bell, pending count.
- `components/layout/page-header.tsx` — eyebrow/title/description/meta/actions.
- `components/layout/theme-provider.tsx` — theme class on `<html>`.
- `components/dashboard/sidebar.tsx` — role-aware navigation.
- `components/pwa/*` — install prompt and service worker registration.

---

## 9. AI integration

### 9.1 Configuration (`lib/gemini.ts`)

- `GEMINI_API_KEY` (quoted values tolerated), `GEMINI_MODEL` default
  `gemini-flash-latest`.
- `getGeminiClient()` throws a clear error if unconfigured.
- `formatGeminiError()` maps common failures to safe user messages/status.
- The API key is stripped from error text before logging.

### 9.2 Chat route (`app/api/ai/chat/route.ts`)

Pipeline:

1. Session required; per-user throttle 30 requests/minute.
2. Body: `messages[]` (max 24 turns), optional `customerBorrowerId`.
3. **Server role is authoritative**; client role is ignored.
4. Validates turn shape, last turn must be `user`, total <= 60k chars.
5. Prompt-injection scan across **all** turns
   (`detectConversationInjection`); blocked attempts are audited + alerted.
6. PII redaction (`redactPII`) on every turn; redaction events audited +
   low-severity alerts.
7. Builds role-scoped data:
   - customer → only their borrower/loans/payments/documents;
   - staff → portfolio, with officer/manager/admin variants.
8. If Gemini is not configured → deterministic `localAssistantReply()` streamed
   as SSE from live data. This is a **real fallback**, not an error.
9. If configured → `ai.chats.create({model, history, config:{systemInstruction}})`
   and `sendMessageStream`; output is redacted chunk-by-chunk; a `sources`
   event carries retrieved knowledge ids; errors fall back to the deterministic
   reply with a `notice`.
10. Writes `ai.chat` / `ai.error` / `ai.injection_blocked` / `ai.pii_redacted`
    audit rows.

### 9.3 Grounding (`lib/knowledge.ts`)

- Static curated passages for products and policies, each with id/title/source.
- `retrieveKnowledge(query, limit)` scores keyword overlap and returns the top
  passages.
- The assistant is instructed to use only provided data/knowledge; when no
  passage matches, it must say so rather than invent policy.

### 9.4 Security helpers (`lib/security.ts`)

- `redactPII` detects/redacts Aadhaar (Verhoeff), PAN, card numbers (Luhn),
  emails, phone numbers, and secret-like tokens; returns counts.
- `detectPromptInjection` / `detectConversationInjection` match override,
  exfiltration, role-play, and system-prompt patterns; returns reasons/verdict.
- `neutraliseInjection` strips/neutralises dangerous instruction fragments.
- `verhoeffValid`, `luhnValid` are exported for tests.

### 9.5 Other AI endpoints

- `POST /api/ai/assess` — session required; parses `{loanId}`, checks loan
  access, returns `store.assessLoan(loanId)`.
- `POST /api/ai/insights` — session required; returns `store.portfolioInsights()`.
- Both are advisory; they do not mutate loan status.

---

## 10. Payments and Razorpay

### 10.1 Modes (`lib/razorpay.ts`)

`getRazorpayStatus()` returns one of:

| Mode | Condition | Behaviour |
| --- | --- | --- |
| `demo` | no keys, non-production | Labelled demo checkout, no real money |
| `disabled` | no keys, production | Online payments disabled |
| `test` | `rzp_test_*` keys | Real Razorpay test checkout |
| `live` | `rzp_live_*` + `RAZORPAY_ALLOW_LIVE=true` + production | Real money |
| `blocked` | live keys without the explicit allow flag / outside production | Refused |

Helpers:

- `getRazorpayCredentials()` — validates key id/secret presence and mode.
- `verifyRazorpayPaymentSignature(orderId,paymentId,signature,secret)` —
  HMAC-SHA256 of `orderId|paymentId`.
- `verifyRazorpayWebhookSignature(rawBody,signature,secret)`.
- `createRazorpayOrder`, `fetchRazorpayOrder`, `fetchRazorpayPayment`,
  `createRazorpayRefund` — REST calls with Basic auth and typed errors.

### 10.2 Order (`POST /api/payments/razorpay/order`)

1. Session + write role (auditor blocked).
2. Validate `loanId`/`amount`; loan must exist, be accessible, be
   active/defaulted, and have enough outstanding.
3. Re-validate amount server-side in paise (min 100, <= outstanding).
4. If credentials are missing in non-production → create a `demo_order_<uuid>`
   transaction and return `{demo:true,...}`.
5. Otherwise create a real order with notes `{loanId,borrowerId}`, verify the
   returned amount/currency, persist a `created` transaction, audit, return
   key id/order id/amount/name/email.
6. Typed errors map to 503/502 with safe messages.

### 10.3 Verify (`POST /api/payments/razorpay/verify`)

**Demo branch** (only non-production, `demo:true`):

- Validate `demo_order_<32 hex>`, loan access, status, amount bounds.
- Idempotency marker `[demo:<orderId>]`.
- `recordPayment(...,'razorpay', note)` then `markPaymentTransactionPaid`.
- Audit `payment.demo.verified`.

**Live branch**:

1. Validate `order_...`, `pay_...`, signature strings.
2. Verify HMAC signature with the key secret.
3. Fetch order + payment from Razorpay in parallel.
4. Enforce: ids match, INR, order `paid`, payment `captured`, amounts match,
   notes contain numeric `loanId`/`borrowerId`.
5. Load the loan; borrower must match.
6. Idempotency: if `[rzp:<paymentId>]` already in a payment note, mark the
   transaction paid and return `duplicate:true`.
7. Otherwise `recordPayment` then `markPaymentTransactionPaid` with the
   gateway payment id, method, amount, payment id.
8. Audit `payment.razorpay.verified`.

### 10.4 Webhook (`POST /api/payments/razorpay/webhook`)

- Public path at the proxy, but the route verifies the HMAC signature over the
  raw body with `RAZORPAY_WEBHOOK_SECRET`.
- Parses event id/type/payload.
- Deduplicates event ids (`recordPaymentWebhookEvent`).
- Handles `payment.captured` / `order.paid` → verify payment, link/credit once.
- Handles `payment.failed` → mark transaction failed with reason.
- Handles refund events → update refund/transaction state.
- Always returns quickly; replay-safe.

### 10.5 Refund (`POST /api/payments/[paymentId]/refund`)

- Admin only.
- Loads the payment/receipt, resolves the gateway payment id from the note,
  validates amount <= captured amount, calls Razorpay refund, records a refund
  row, updates the transaction to `refunded`, audits.

### 10.6 Gateway ledger UI (payer names + receipts)

The gateway transaction row now carries `borrowerEmail`
(`lib/types.ts`, `lib/store.ts:toTransactionRow`). The panel
(`components/dashboard/payment-transactions-panel.tsx`) shows a **Paid by**
column for staff and customers with the borrower's name and email, and a
**Receipt** link for every paid transaction with a linked `paymentId`.
The receipt dialog in `payments-workspace.tsx` labels the field **Paid by** and
shows the payer's email under the name. The HTML receipt route already included
name + email and remains the printable source of truth.

---

## 11. Documents, backups, exports, notifications

### 11.1 Document upload path

`POST /api/loans/[loanId]/documents` (multipart):

1. Session + loan access.
2. Parse `FormData`: `file`, `category`.
3. Enforce extension/MIME/size (10 MB), sanitise filename.
4. `store.uploadDocument` computes SHA-256, checks duplicate across borrowers,
   writes bytes under `data/uploads/<storedName>`, persists metadata, may raise
   `duplicate_kyc` + manual review.
5. Audit `document.upload`; return the row.

Download: `GET /api/documents/[docId]` checks ownership, logs
`document.download`, streams bytes with `Content-Disposition`.
Review: staff `POST /api/documents/[docId]/review` sets
`verified|rejected|pending`, requires a reason on rejection, notifies the
borrower, audits.

### 11.2 Backup archive (`lib/backup-archive.ts`)

- `BACKUP_FOLDER = 'backups'`, `BACKUP_FORMAT = 'ledgerly-backup'`,
  version 1.
- `createBackupArchive({kind})` writes a ZIP containing:
  `manifest.json` (format/version/createdAt/kind/counts), the store JSON, and
  all uploaded documents.
- `listBackupArchives()` reads metadata (name, kind, bytes, createdAt).
- `pruneAutoBackups(retentionDays)` removes old automatic archives
  (7 or 30 days).
- `runAutoBackup` / `runManualBackup` create archives and prune.
- `restoreBackupArchive(buffer)`:
  validates manifest/format/version, rejects path traversal, archives the
  current store/uploads first, replaces them, reloads the store.
- `startBackupScheduler(6h)` runs in-process; `BACKUP_FOLDER`/settings are
  stored in a small settings file.
- `backupFolderLabel()` returns a human-readable path.

Safety: restore is admin-only, requires a `.zip`, and keeps an undo archive.

### 11.3 Exports (`GET /api/export`)

- `type=loans|payments|documents`.
- Uses the role-scoped dashboard data, so customers only export their own rows.
- CSV formula-injection neutralisation + UTF-8 BOM.
- Audits `data.export`.
- Filename `ledgerly-<type>-<date>.csv`, `no-store`, `nosniff`.

### 11.4 Notifications

Created for: application submitted, status change, payment recorded/closed,
document rejected, disbursement. Stored with user/borrower scope, category,
severity, optional link; read state per scope. The bell polls
`/api/notifications`; PATCH marks one/all read (scoped).

---

## 12. Fraud and compliance rules

| Signal | Trigger | Effect |
| --- | --- | --- |
| `duplicate_kyc` | same SHA-256 uploaded by a different borrower | high alert + manual review on the loan |
| `rapid_requests` | >= 3 applications by one borrower within 10 min | high alert + manual review on all recent loans |
| `unusual_login` | successful login from a new fingerprint | high alert |
| `repeated_failures` | 5 consecutive failed passwords | medium alert + 15-min lock |
| `prompt_injection` | assistant message overrides rules | high alert + request blocked |
| `pii_attempt` | assistant message contains Aadhaar/PAN/card/email/etc. | low alert + redaction |

Manual-review loans cannot be approved by a non-admin (`app/actions.ts`).
Auditors are read-only for loan writes. Customers never receive fraud data
(`/api/fraud` is staff-only).

---

## 13. Python FastAPI service (`python/`)

### 13.1 Purpose and status

A standalone, tested loan-lifecycle API. It can run on SQLite locally or on
Supabase/Postgres via `DATABASE_URL`. It uses its own cookie
(`ledgerly_python_session`) so it can run beside the Next.js app.

**It is not called by the Next.js UI.** `lib/backend.ts` and the
`BACKEND_URL` env in `docker-compose.yml` are prepared for that integration,
but no page/route currently invokes them.

### 13.2 Files

| File | Responsibility |
| --- | --- |
| `python/app/config.py` | Minimal `.env` loader; `Settings` (database_url, session_secret, environment, init_db, bootstrap admin, TTL, upload cap); production requires secret + DB URL. |
| `python/app/db.py` | SQLAlchemy engine/session factory; SQLite vs Postgres pools; `get_db` dependency. |
| `python/app/models.py` | ORM models: `Borrower`, `User`, `LoanProduct`, `Loan`, `RepaymentInstallment`, `Payment`, `Document`, `AuditLog`, `Notification`. |
| `python/app/schemas.py` | Pydantic request/response contracts (auth, borrowers, products, loans, decisions, disbursement, payments, documents, notifications, statements, risk assessment). |
| `python/app/security.py` | scrypt hashing/verify, password policy, HMAC cookie `TokenManager`, `Security` dependencies (`current_user`, `require_roles`), login throttle, fingerprint, UTC helper. |
| `python/app/finance.py` | EMI, amortization, outstanding balance, payment allocation oldest-first, risk assessment, next due date, business-day helper. |
| `python/app/service.py` | `LoanService`: all business rules and authorization scoping (loans, decisions, disbursement, payments, receipts, statements, documents, notifications, dashboard, insights, audit). |
| `python/app/seed.py` | 8 product seeds, optional bootstrap admin, dev demo borrowers (3). |
| `python/app/main.py` | App factory, lifespan (create tables/seed for SQLite; `select 1` for Postgres), transaction middleware (commit on <400, rollback otherwise), error handlers, health/root, router registration. |
| `python/app/routers/*.py` | Auth, borrowers, products, loans, payments, documents, misc. |
| `python/migrations/001_full_lifecycle.sql` | Idempotent Postgres extension (roles, products, installments, notifications, lifecycle columns, indexes, triggers, grants). |
| `python/tests/*.py` | Finance + API tests on in-memory SQLite. |

### 13.3 Request flow (FastAPI)

1. `main.create_app()` builds engine/session factory/security and registers routers.
2. `transaction_middleware` wraps each request; the DB session is stored on
   `request.state.db`.
3. `deps.current_user` decodes the signed cookie, loads an active user.
4. `deps.require_roles(...)` enforces route-level roles.
5. Service methods re-check ownership/role and raise `ServiceError(status)`.
6. Middleware commits on success, rolls back on error.
7. Audit rows are written by service methods for every state change.

### 13.4 Supabase connection

- `DATABASE_URL` is a SQLAlchemy URL, e.g.
  `postgresql+psycopg://postgres.<ref>:<password>@<host>:5432/postgres`.
- `db.create_db_engine` uses `pool_pre_ping` and a small pool for Postgres.
- The service connects as the Postgres owner; Supabase RLS still denies
  browser roles. The service-role key is not needed for direct Postgres.
- Apply `supabase/schema.sql` first, then `python/migrations/001_full_lifecycle.sql`.
- `INIT_DB=true` seeds products/admin idempotently; SQLite also creates tables.

### 13.5 API surface (Python)

See [`API-REFERENCE.md`](./API-REFERENCE.md) for the full table. Main groups:
auth, borrowers, products, loans (decision/disburse/installments/statement/
assessment), payments/receipts, documents, notifications, dashboard, insights,
audit.

### 13.6 Deliberate limitations (from the service README)

- No Razorpay/Stripe; payments are internal records.
- No outbound email/SMS.
- Login throttle is per process; authoritative lockout is in the `users` table.
- Documents stored as `bytea`; the Next app uses its own uploads folder.
- Schema changes via idempotent SQL, not Alembic.
- Only 8 products and 3 demo borrowers; no 20-customer/15-application demo seed.

---

## 14. Supabase schema and sync tooling

### 14.1 Tables (`supabase/schema.sql`)

`borrowers`, `users`, `loans`, `payments`, `documents`, `audit_logs`,
`fraud_alerts`, `payment_transactions`, `payment_refunds`,
`payment_webhook_events`, `ledgerly_state`.

Key points:

- `users.role` initially allows only `admin`, `loan_officer`, `customer`;
  `python/migrations/001_full_lifecycle.sql` extends it with `manager`,
  `auditor`.
- `loans` includes `manual_review`, `risk_flags text[]`.
- `payments` includes `gateway_payment_id` plus a partial unique index.
- `documents` includes `sha256`, verification fields.
- `ledgerly_state` holds a full JSON snapshot (`id=1`, version, saved_at, state).
- RLS is enabled; browser roles are denied; all access is server-side with the
  service-role key (sync scripts) or direct Postgres (Python).

### 14.2 Sync scripts

- `scripts/supabase-apply.mjs` — applies `supabase/schema.sql` via the Supabase
  Management API (`SUPABASE_ACCESS_TOKEN` + project ref).
- `scripts/supabase-check.mjs` — verifies tables/columns/RLS.
- `scripts/supabase-sync.mjs push|pull|status|verify` — mirrors the local JSON
  snapshot to/from `ledgerly_state`, with canonical hashing and validation.
- `scripts/supabase-sync-lib.mjs` — pure helpers (`CORE_COLLECTIONS`,
  `V2_COLLECTIONS`, `validateState`, `stateHash`, `toRemoteRow`, `summarise`).
- `scripts/supabase-env.mjs` — env resolution for the scripts.

This is **snapshot sync**, not per-request ORM access. There is no live
bidirectional sync daemon.

---

## 15. Configuration, scripts, desktop, PWA

### 15.1 Environment (`.env.example`)

| Variable | Effect |
| --- | --- |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH` | Seed the production admin (`scrypt$...`, `$` escaped in `.env`). |
| `SESSION_SECRET` | HMAC key, >= 32 chars; required in production. |
| `BACKEND_API_TOKEN` | Internal token for the Python backend (currently unused by UI). |
| `TRUST_PROXY` | Trust forwarded IP headers only behind a controlled proxy. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Live assistant or deterministic fallback. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Test/live checkout; demo when absent in dev. |
| `RAZORPAY_WEBHOOK_SECRET` | Webhook HMAC verification. |
| `RAZORPAY_ALLOW_LIVE` | Explicit gate for live keys. |
| `SUPABASE_*` | Schema apply/check/sync tooling. |
| `APP_ENV` | `development`/`production`; production disables demo/bootstrap. |
| `ALLOW_BOOTSTRAP` | Allow first-run admin creation in production. |
| `LEDGERLY_DATA_DIR` | Durable data root (default `./data`). |
| `LEDGERLY_LOG_RETENTION_MONTHS` | Audit/fraud log retention (default 120). |

### 15.2 npm scripts (`package.json`)

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `next dev -p 3000 -H 0.0.0.0` | Development server |
| `build` / `start` | `next build` / `next start` | Production build/serve |
| `typecheck` / `lint` | `tsc --noEmit` | Type check |
| `test` / `test:frontend` | `node --test tests/*.test.mts` | 17 Node test suites |
| `test:backend` | `python -m pytest backend/tests` | Legacy backend tests |
| `auth:setup` | `node scripts/setup-auth.mjs` | Generate secrets + admin hash |
| `auth:reset` | `node scripts/reset-password.mjs` | Reset an account password |
| `supabase:apply/check/push/pull/status/verify` | sync scripts | Schema/snapshot operations |
| `desktop` / `desktop:pack` / `desktop:build` | Electron | Desktop app |

### 15.3 Auth scripts

- `scripts/setup-auth.mjs` — generates `SESSION_SECRET` and
  `BACKEND_API_TOKEN`, optionally hashes an admin password (escaped `$`),
  writes `.env` without clobbering unrelated keys.
- `scripts/reset-password.mjs` — updates an existing user's hash in the store.

### 15.4 Desktop (`desktop/`)

`main.cjs` runs the production Next.js server on a loopback port inside
Electron, points `LEDGERLY_DATA_DIR` at `%APPDATA%/Ledgerly/data`, and opens a
window. `setup.html/js` collect the first admin email/password and write only a
scrypt hash + secrets to `desktop-config.json`. `preload.cjs` exposes a narrow
bridge. Uninstall leaves data intact.

### 15.5 PWA

`app/manifest.ts` (name `Ledgerly`), `public/sw.js` caches only the offline
page/icons; pages and `/api/*` stay network-only so borrower data never
persists in the browser cache.

---

## 16. End-to-end execution flows

### 16.1 Admin login

1. `GET /login` renders the client screen.
2. Screen fetches `/api/auth/bootstrap` → `needsSetup:false`, demo flags.
3. Submit → `POST /api/auth/login`.
4. Throttle → `store.authenticate` → scrypt verify → audit + optional alert.
5. `createSessionToken` → `Set-Cookie: ledgerly_session=...`.
6. Client routes to `/`; server component verifies the cookie and renders the
   dashboard with role-scoped data.

### 16.2 Customer applies for a loan

1. Customer opens `/loans` (or `?apply=<product>`), fills `NewLoanDialog`.
2. Submit → `createLoan` server action.
3. Session → customer forced to own `borrowerId`; auditor blocked.
4. `store.createLoan` validates product/amount/rate/term, creates `pending` loan,
   checks rapid-application fraud, notifies the borrower, persists.
5. `revalidatePath('/')`; UI refreshes; loan appears in "My loans" and in the
   staff pending queue.

### 16.3 Officer reviews and approves

1. Officer opens `/loans`, filters `pending`, opens the loan detail.
2. Reviews credit/income, documents, AI risk assessment (advisory).
3. Approve → `updateLoanStatus(id,'approve')`.
4. Server action checks role and manual-review rule; store moves `pending` →
   `active`, sets `startDate`, notifies borrower, persists, audits.
5. Loan now accepts payments; statements/schedules become meaningful.

### 16.4 Disbursement

1. Admin/manager opens `/disbursements`, selects an approved/active loan.
2. Enters reference/date/amount → `POST /api/disbursements`.
3. Store creates a disbursement row with a generated loan account number,
   sanction terms and schedule; audits `loan.disburse`.
4. No external transfer occurs; it is an internal ledger record.

### 16.5 Manual repayment

1. Staff opens `/payments` or a loan detail.
2. Records amount/method/note → `recordPayment` action.
3. Store validates active/defaulted, method, amount, remaining balance.
4. Appends payment; closes loan if fully repaid; notifies borrower; persists.
5. Receipt button fetches `/api/payments/<id>/receipt`; print/PDF uses the HTML
   variant.

### 16.6 Online repayment (Razorpay)

1. Customer opens "Pay online" on an active loan.
2. Dialog → `POST /api/payments/razorpay/order`.
3. Server validates ownership/status/amount; creates a real order or a demo
   order; persists a `created` transaction.
4. Browser opens Razorpay Checkout (or demo confirmation).
5. On success → `POST /api/payments/razorpay/verify`.
6. Server verifies signature + order/payment via Razorpay, re-checks amount/
   loan/borrower, records the payment once (idempotent marker), marks the
   transaction paid, audits.
7. Gateway ledger refreshes: **Paid by** name/email, status, amount, and a
   **Receipt** link.

### 16.7 Document upload + review

1. Customer/staff opens `/documents`, chooses a loan, file, category.
2. `POST /api/loans/<id>/documents` (multipart).
3. Server validates access/type/size, computes SHA-256, detects duplicates,
   writes the file, persists metadata, audits, notifies on duplicate flags.
4. Staff reviews → `/api/documents/<id>/review`; verify or reject with reason.
5. Customer sees the status badge + notification; every action is audited.

### 16.8 AI assistant

1. User opens the assistant and sends a message.
2. `POST /api/ai/chat` (SSE).
3. Session role is authoritative; throttle; injection scan; PII redaction.
4. Role-scoped live data + retrieved knowledge build the system instruction.
5. Gemini streams a redacted answer, or the deterministic live-data fallback
   streams instead.
6. Audit + alerts for blocked injection/PII; never a loan decision.

### 16.9 Backup and restore

1. Admin opens `/settings` → Backup panel.
2. Run backup → `POST /api/backups/run` → ZIP in `data/backups`.
3. Download → `GET /api/backups/download?name=...`.
4. Restore → upload ZIP → `POST /api/backups/restore`; current state is
   archived first, then replaced; store reloads.
5. Scheduler also creates automatic backups every 6 hours and prunes to the
   configured retention (7/30 days).

---

## 17. Errors, incomplete implementations, and simulated functionality

This is the audit you asked for. Items are grouped by severity.

### 17.1 Architectural gaps (important)

1. **Frontend does not call FastAPI.** `lib/backend.ts` is unused; no page or
   route imports it. The UI uses Next.js route handlers/server actions.
2. **Next.js does not use Supabase at request time.** No Supabase SDK/client in
   `app/` or `lib/store.ts`. Supabase is schema + snapshot sync only.
3. **Two Python services.** `python/` (newer, complete) and `backend/` (older,
   separate tests/schema). This is confusing and can mislead a reviewer.
4. **Role mismatch in schema.** Base `supabase/schema.sql` allows
   `admin|loan_officer|customer`; the app supports `manager|auditor` too. The
   Python migration extends the check, but a plain Next-only Supabase deploy
   would reject those roles.
5. **Docker compose is asymmetric.** It starts a `backend` service and passes
   `BACKEND_URL`, but the frontend never uses it for data. The compose backend
   is the older `backend/` service, not `python/`.

### 17.2 Simulated or demo-only behaviour

1. **Razorpay demo mode** — when no keys exist in non-production, orders are
   `demo_order_*` and verification is simulated locally. Clearly labelled, but
   no money moves. Live/test keys are required for real gateway behaviour.
   **Operational consequence:** `next start` sets `NODE_ENV=production`, so a
   production build with no keys reports `disabled`, not `demo` — online
   payments are unavailable until test/live keys are configured. To demo the
   gateway without keys, run `npm run dev` (development) or set Razorpay test
   keys. This was verified in this workspace: demo order → verify → transaction
   → receipt works under `next dev`, while the production server correctly
   refuses the demo order.
2. **Disbursements** — internal ledger only; no bank transfer/UPI payout.
3. **Notifications** — in-app rows only; no email/SMS/push.
4. **AI fallback** — without `GEMINI_API_KEY`, answers are deterministic
   templates over live data, not generative AI. This is intentional and safe,
   but should be described honestly.
5. **Fraud detection** — heuristic rules, not a bureau/ML model.
6. **Risk assessment** — explainable heuristic score, not a credit bureau score.
7. **Demo seed data** — the default first-run seed is 4 borrowers, 5 loans,
   5 payments and 3 users. For presentations, `npm run demo:seed -- --force`
   (server stopped) backs up the current store and loads the full demo dataset:
   **20 customers, 5 employees, 15 applications, 16 repayments, 5 captured
   gateway transactions with receipts**, using 9 products. The script is
   `scripts/seed-demo.mts`; it never runs automatically.
8. **Python seed** — 8 products, 3 borrowers, no demo loans/applications.

### 17.3 Correctness / robustness observations

1. **Two amortization implementations** (`lib/amortization.ts` vs
   `lib/loan-products.ts`). They agree on EMI math but differ in inputs/status
   enrichment; keep them in sync.
2. **`totalDue` is EMI × term**, so the final installment can differ by a few
   paise. Overpayment tolerance is 0.01; very small rounding mismatches are
   possible on exotic rates/terms.
3. **In-process throttles** (login, registration, AI) reset on restart and are
   per-instance. The authoritative account lockout is persisted; IP throttles
   are not. Use a shared limiter for multi-instance production.
4. **`requestIp` defaults to `"local"`** unless `TRUST_PROXY=1`; fingerprints
   are therefore coarse by default (intentional anti-spoofing).
5. **JSON store is single-writer.** Multiple Node instances pointed at the same
   `LEDGERLY_DATA_DIR` would race. Use one instance or migrate to Postgres.
6. **JSON store size** grows with the full ledger; fine for a branch/demo, not
   for millions of rows.
7. **Document duplicate detection** relies on SHA-256 and only flags across
   different borrowers; same-borrower re-uploads are allowed.
8. **Backup scheduler** runs in-process; if the process is down, no automatic
   backup runs. External scheduling is advisable in production.
9. **`PaymentTransactionRow` now includes `borrowerEmail`.** Older persisted
   transaction records do not store the email, but `toTransactionRow` derives
   it from the borrower at read time, so no migration is needed.
10. **Unused components** — `payment-gateway-ledger.tsx` is not imported; the
    active gateway UI is `payment-transactions-panel.tsx`. Keep or remove
    deliberately.
11. **`components/dashboard/loan-assistant-chat.tsx`** is a large client
    component; it trusts only SSE shape, and the server remains authoritative.
12. **`python/` and `backend/` both define auth/cookies**; ensure only one is
    exposed in a deployment to avoid confusion.

### 17.4 Security review notes (positive)

- Signed HttpOnly cookies, scrypt hashes, constant-time comparisons.
- Server-side RBAC on pages, actions, and every route; client role ignored.
- CSRF posture: same-site cookie + origin check in `proxy.ts`; Server Actions
  rely on Next.js origin protections.
- CSP allows only self + Razorpay; frame deny; nosniff; HSTS in production.
- PII redaction and prompt-injection blocking are real and audited.
- Upload path containment, extension/MIME/size checks, SHA-256 duplicate
  detection.
- Audit trail is append-only JSONL plus capped in-memory rows.
- Secrets are server-only; no service-role key in the browser.
- CSV export neutralises formula injection.

### 17.5 Security review notes (watch items)

- In-memory throttles are not distributed.
- `x-forwarded-for` trust is opt-in; ensure the proxy overwrites it.
- Demo accounts are disabled in production, but ensure `APP_ENV`/
  `NODE_ENV=production` is actually set.
- Live Razorpay requires an explicit flag; keep it false unless intentional.
- Restore accepts a ZIP; manifest/path validation is present, but treat admin
  accounts as fully trusted.
- The JSON store contains all borrower data; protect `data/` with OS
  permissions and backups.

---

## 18. Tests and verification

### 18.1 Node suites (`tests/*.test.mts`, 17 files)

`amortization`, `analytics`, `auth`, `backup-archive`, `csv`, `eligibility`,
`finance`, `gemini`, `knowledge`, `loan-products`, `loans-search`, `password`,
`persistence`, `razorpay`, `redirect`, `runtime`, `security`,
`store-workflows`, `supabase-schema`, `supabase-schema-exec`,
`supabase-sync`, `supabase-sync-cli`.

They cover math, auth/session tamper cases, password policy, RBAC helpers,
loan filters, store workflows, backup zip round-trips, CSV escaping, Razorpay
signatures/modes, PII redaction/injection detection, schema parity, and sync
validation.

Run: `npm run test:frontend` (Node test runner).

### 18.2 Python suites

- `python/tests/test_finance.py` — EMI, amortization, allocation, risk.
- `python/tests/test_api.py` — auth, RBAC, lifecycle, payments, documents,
  notifications, statements.
- `backend/tests/test_api.py` — legacy service tests.

Run: `python -m pytest python/tests -q` and
`npm run test:backend` (legacy).

### 18.3 Verified in this workspace

- `npm run typecheck` — pass.
- `npm run build` — pass.
- `npm run test:frontend` — 94 passed / 0 failed.
- `npm run test:backend` — 5 passed.
- `GET /login` — 200.
- `GET /api/health` — `status:"ok"`, writable local storage.
- `POST /api/auth/login` — 200 for the provisioned admin.
- Gateway transactions API returns payer name/email; receipt JSON/HTML include
  payer name/email.
- End-to-end gateway smoke test (`next dev`, isolated data dir):
  demo order → demo verify → `/api/payments/transactions` returned
  `borrowerName: "Elena Rostova"` + `borrowerEmail: "elena.rostova@example.com"`
  for the paid row → receipt JSON and printable HTML both contained the payer
  name and email.

---

## 19. How to run the project

### 19.1 Live Next.js app (current deployment)

```powershell
npm install
npm run auth:setup -- admin@ledgerly.app "Admin@123456"
npm run build
npm run start -- -p 3000 -H 127.0.0.1
```

Open `http://127.0.0.1:3000/login`.

Admin: `admin@ledgerly.app` / `Admin@123456` (only the hash is stored).
Demo officer/customer accounts exist only outside production.

> **Online-payment demo tip:** with no Razorpay keys, use `npm run dev` for the
> self-contained demo checkout. A production `next start` correctly disables
> online payments (`mode: "disabled"`) because `NODE_ENV=production`; use
> Razorpay **test** keys (`rzp_test_...`) if you need checkout in the production
> build.

### 19.2 Presentation dataset (optional reset)

Stop the server, then:

```powershell
npm run demo:seed -- --force
npm run start -- -p 3000 -H 127.0.0.1
```

The script backs up the existing store to
`data/backups/pre-demo-reset-<timestamp>.json`, then writes:

- 20 customers/borrowers
- 5 employees: admin, manager, 2 loan officers, auditor
- 15 applications across all statuses and 9 products
- 16 repayments
- 5 captured gateway transactions (payer name/email + receipt links)
- 1 failed gateway transaction for the retry state
- notifications and an audit entry

Demo logins: `admin@ledgerly.app / Admin@123456`,
`manager@ledgerly.app / Manager@123456`,
`officer@ledgerly.app / Officer@123456`,
`officer2@ledgerly.app / Officer2@123456`,
`auditor@ledgerly.app / Auditor@123456`,
`maya.lin@example.com / Customer@123456` (customer, borrower 1).

### 19.3 Python FastAPI service (optional, standalone)

```powershell
python -m pip install -r python/requirements.txt
cd python
uvicorn app.main:app --reload --port 8000
```

Docs at `http://127.0.0.1:8000/docs`, health at `/health`.
For Supabase: set `DATABASE_URL`, apply the two SQL files, then start with
`APP_ENV=production`.

### 19.4 Supabase tooling (optional)

```powershell
npm run supabase:apply
npm run supabase:check
npm run supabase:push   # local JSON -> ledgerly_state
npm run supabase:pull   # ledgerly_state -> local JSON
npm run supabase:verify
```

### 19.5 Desktop/PWA

- `npm run desktop` — build + Electron window.
- `npm run desktop:build` — NSIS installer.
- PWA install from Chrome/Edge via the sidebar or browser install icon.

---

## 20. File-by-file index

See [`FILE-INDEX.md`](./FILE-INDEX.md) for every file in `app/`, `components/`,
`lib/`, `python/`, `backend/`, `scripts/`, `supabase/`, `tests/`, `desktop/`,
plus config files, with line counts and key exports. See
[`API-REFERENCE.md`](./API-REFERENCE.md) for every endpoint and
[`DATABASE-BACKEND.md`](./DATABASE-BACKEND.md) for the data model and the
FastAPI/Supabase mapping.

---

## 21. Honest summary for a presentation

**What is genuinely working end to end:**

- Role-based login/session, customer registration, password change.
- Loan application → review → approve/reject → active/defaulted/paid lifecycle.
- Manual repayments, receipts, statements, schedules, disbursements.
- Document upload/download/review with duplicate detection.
- Notifications, audit trail, fraud alerts, manual review.
- Admin team management, CSV exports, backup/restore.
- Gemini assistant with grounding, PII redaction, injection blocking, and a
  deterministic live-data fallback.
- Razorpay test/live checkout with server verification, webhook reconciliation,
  idempotency, refunds, and a transaction ledger that now shows **payer names
  and receipt links**.
- Local production deployment and passing type/build/tests.

**What is scaffolded or parallel, not live:**

- Next.js → FastAPI → Supabase request path.
- Hosted Supabase runtime database for the web UI.
- Real bank disbursement, email/SMS, credit-bureau data.
- The exact 20/5/8/15 demo dataset from the master prompt.

**Recommended next steps (in order):**

1. Decide the single runtime you want to present: Next.js + JSON store
   (current, fully working) **or** Next.js + FastAPI + Supabase (requires
   wiring). Do not claim both are live.
2. The presentation demo dataset is now available through
   `npm run demo:seed -- --force` (20 customers, 5 employees, 15 applications,
   9 products, 16 repayments, 5 gateway receipts). Keep it as an explicit
   reset, never an automatic production seed.
3. If migrating, wire `lib/backend.ts` into the data layer, port auth/session
   bridging, and move the store to Postgres/Supabase; then remove or archive
   the duplicate service.
4. Add shared rate limiting and a real job runner for backups if deploying
   beyond a single instance.
5. Keep the payer-name/receipt improvement; it is already implemented and
   verified.

---

*End of walkthrough.*
