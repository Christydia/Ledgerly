# Ledgerly — File Index

Every source file in the repository (excluding `node_modules`, `.next`, build
artifacts and binary uploads), with line count and purpose.

Line counts are approximate (`Measure-Object -Line`) and are useful for spotting
the heavy modules. The three large files are the data store, the AI route, and
the loan detail dialog.

> Legend: **runtime** = executed by the running Next.js app. **parallel** = code
> that exists and is tested but is not called by the UI. **tooling** = scripts,
> config, tests.

---

## Root

| File | Purpose | Role |
| --- | --- | --- |
| `package.json` | Dependencies, all npm scripts (`dev`, `build`, `start`, `test:*`, `supabase:*`, `desktop:*`, `auth:*`, `demo:seed`). | runtime |
| `package-lock.json` / `bun.lock` | Lockfiles (npm and bun). | tooling |
| `next.config.mjs` | Next config: security headers, server actions body limit, typed routes, package externalisation. | runtime |
| `proxy.ts` | Edge middleware: session gate, origin/CSRF check, CSP/HSTS headers, public paths. | runtime |
| `tsconfig.json` | TS strict config + `@/*` path alias. | tooling |
| `postcss.config.mjs` | Tailwind v4 PostCSS plugin. | tooling |
| `components.json` | shadcn/ui generator config. | tooling |
| `instrumentation.ts` | Next instrumentation hook (startup logging/validation). | runtime |
| `metadata.json` | Small project metadata. | tooling |
| `next-env.d.ts` | Next ambient types (generated). | tooling |
| `.env` / `.env.example` | Runtime secrets (session, admin hash, Gemini, Razorpay, Supabase) and documented template. | config |
| `.gitignore`, `.dockerignore` | Ignore rules. | tooling |
| `Dockerfile.frontend.dev`, `Dockerfile.backend.dev` | Dev images for compose. | tooling |
| `docker-compose.yml` | `frontend` + legacy `backend` services with volume mounts. | tooling |
| `README.md` | Project overview, setup, architecture, scripts. | docs |
| `AGENTS.md` | Agent/harness notes (Next docs pointer). | docs |
| `agent.env` | Agent-side environment values. | config |
| `_inventory.py`, `_tmp_seed.txt` | Local scratch/inventory helpers (not part of the app). | scratch |
| `.next-start.log` | Log from a local `next start` run. | scratch |
| `tsconfig.tsbuildinfo` | Incremental TS build cache. | build |

---

## `app/` — Next.js App Router (runtime)

### Shell and global

| File | Lines | Purpose |
| --- | --- | --- |
| `app/layout.tsx` | 49 | Root layout: `Ledgerly` metadata, viewport, theme bootstrap script, toaster, service-worker registration. |
| `app/page.tsx` | 14 | `/` server component: `requirePageSession()` → `getDashboardData()` → `<AppShell><Dashboard/>`. |
| `app/globals.css` | 186 | Tailwind v4 import, design tokens (light/dark), base styles, chart/scrollbar utilities. |
| `app/manifest.ts` | 57 | PWA manifest, name `Ledgerly`, icons, theme colours. |
| `app/actions.ts` | 191 | Server Actions: `createLoan`, `updateLoanStatus`, `recordPayment`, `acknowledgeAlert`, `createTeamMember`. |

### Auth screens

| File | Lines | Purpose |
| --- | --- | --- |
| `app/login/page.tsx` | 295 | Login + first-run bootstrap screen, demo credential chips, lock/throttle messaging. |
| `app/register/page.tsx` | 200 | Customer self-registration with live password policy. |

### Workspace pages (all server components that guard then render a client workspace)

| File | Lines | Page | Notes |
| --- | --- | --- | --- |
| `app/loans/page.tsx` | 47 | `/loans` | Loan book / my loans; passes role + `?apply=` product hint. |
| `app/customers/page.tsx` | 44 | `/customers` | Borrower directory. |
| `app/products/page.tsx` | 186 | `/products` | Catalogue + EMI calculator (mostly static). |
| `app/disbursements/page.tsx` | 31 | `/disbursements` | Disbursement register. |
| `app/payments/page.tsx` | 40 | `/payments` | Repayment ledger + gateway ledger. |
| `app/documents/page.tsx` | 38 | `/documents` | KYC/document vault. |
| `app/analytics/page.tsx` | 262 | `/analytics` | Portfolio analytics (computes via `lib/analytics.ts`). |
| `app/compliance/page.tsx` | 168 | `/compliance` | Fraud alerts + audit tail. |
| `app/team/page.tsx` | 131 | `/team` | Admin account management. |
| `app/settings/page.tsx` | 39 | `/settings` | Profile, password, theme, exports, backups. |

### API route handlers

| File | Lines | Method(s) | Purpose |
| --- | --- | --- | --- |
| `app/api/health/route.ts` | 34 | GET | Public liveness + storage status. |
| `app/api/dashboard/route.ts` | 15 | GET | Role-scoped dashboard payload (SWR refresh). |
| `app/api/auth/login/route.ts` | 95 | POST | Credential login, throttle, lockout, cookie. |
| `app/api/auth/logout/route.ts` | 22 | POST | Audit + clear cookie. |
| `app/api/auth/register/route.ts` | 107 | POST | Customer registration. |
| `app/api/auth/bootstrap/route.ts` | 81 | GET/POST/HEAD | First-run state, one-time admin creation, session probe. |
| `app/api/auth/session/route.ts` | 16 | GET | Public session + role label. |
| `app/api/auth/password/route.ts` | 43 | POST | Change own password. |
| `app/api/auth/users/route.ts` | 9 | GET | Admin user list. |
| `app/api/profile/route.ts` | 64 | GET/PATCH | Borrower profile read/update. |
| `app/api/notifications/route.ts` | 62 | GET/PATCH | Scoped notifications, mark read. |
| `app/api/disbursements/route.ts` | 55 | GET/POST | Disbursement register. |
| `app/api/fraud/route.ts` | 17 | GET | Fraud summary (staff). |
| `app/api/eligibility/route.ts` | 74 | POST | Advisory eligibility check. |
| `app/api/export/route.ts` | 84 | GET | CSV export (loans/payments/documents). |
| `app/api/loans/[loanId]/documents/route.ts` | 80 | GET/POST | List/upload documents (multipart). |
| `app/api/loans/[loanId]/statement/route.ts` | 176 | GET | JSON or printable HTML statement. |
| `app/api/documents/[docId]/route.ts` | 82 | GET/DELETE | Download / delete document. |
| `app/api/documents/[docId]/review/route.ts` | 70 | POST | Verify/reject document. |
| `app/api/payments/transactions/route.ts` | 37 | GET | Gateway transaction feed (payer name/email). |
| `app/api/payments/[paymentId]/receipt/route.ts` | 121 | GET | JSON/HTML payment receipt. |
| `app/api/payments/[paymentId]/refund/route.ts` | 122 | POST | Admin Razorpay refund. |
| `app/api/payments/razorpay/config/route.ts` | 33 | GET | Mode/capabilities. |
| `app/api/payments/razorpay/order/route.ts` | 141 | POST | Create order (or demo order). |
| `app/api/payments/razorpay/verify/route.ts` | 217 | POST | Verify signature + capture payment. |
| `app/api/payments/razorpay/webhook/route.ts` | 224 | POST | HMAC webhook reconciliation. |
| `app/api/ai/chat/route.ts` | 731 | POST (SSE) | Grounded assistant, injection/PII guards, fallback. |
| `app/api/ai/assess/route.ts` | 32 | POST | Loan risk assessment. |
| `app/api/ai/insights/route.ts` | 24 | POST | Portfolio insights. |
| `app/api/backups/route.ts` | 59 | GET/PATCH | Backup list + retention. |
| `app/api/backups/run/route.ts` | 28 | POST | Manual backup. |
| `app/api/backups/download/route.ts` | 39 | GET | Stream ZIP. |
| `app/api/backups/restore/route.ts` | 61 | POST | Restore from ZIP. |

---

## `components/` — UI (runtime, mostly client components)

### Dashboard widgets

| File | Lines | Purpose |
| --- | --- | --- |
| `components/dashboard/dashboard.tsx` | 250 | Overview composition, SWR data, dialogs, refresh. |
| `components/dashboard/stat-cards.tsx` | 50 | KPI cards. |
| `components/dashboard/portfolio-charts.tsx` | 73 | Collections + status charts. |
| `components/dashboard/activity-feed.tsx` | 38 | Recent payments feed. |
| `components/dashboard/ai-insights.tsx` | 79 | Portfolio insight card (`/api/ai/insights`). |
| `components/dashboard/fraud-panel.tsx` | 160 | Alert feed + acknowledge. |
| `components/dashboard/team-panel.tsx` | 208 | User list + create member. |
| `components/dashboard/loans-table.tsx` | 143 | Loan table with filters. |
| `components/dashboard/loan-detail-dialog.tsx` | 797 | Loan summary, schedule, payments, documents, statement, pay, assess. |
| `components/dashboard/new-loan-dialog.tsx` | 305 | Application form (product-aware). |
| `components/dashboard/application-tracker.tsx` | 159 | Customer application stages. |
| `components/dashboard/borrower-profile-dialog.tsx` | 161 | Borrower profile + edit. |
| `components/dashboard/disbursements-panel.tsx` | 159 | Disbursement list + form. |
| `components/dashboard/emi-calculator.tsx` | 298 | Product EMI calculator. |
| `components/dashboard/notification-bell.tsx` | 108 | Polling bell + mark read. |
| `components/dashboard/loan-assistant-chat.tsx` | 531 | SSE chat UI, markdown-lite rendering, sources. |
| `components/dashboard/online-payment-dialog.tsx` | 354 | Razorpay checkout / demo flow. |
| `components/dashboard/razorpay-checkout.ts` | 58 | Script loader + checkout invocation. |
| `components/dashboard/payment-transactions-panel.tsx` | 420 | Gateway ledger: stats, filters, **Paid by** name/email, **Receipt** links, refund. |
| `components/dashboard/payment-gateway-ledger.tsx` | 199 | Older gateway widget — **not imported** (legacy). |
| `components/dashboard/status-badge.tsx` | 24 | Status pill. |
| `components/dashboard/sidebar.tsx` | 82 | Role-aware nav. |
| `components/dashboard/cloud-stack.tsx` | 36 | Stack badges (informational). |

### Layout / PWA / UI primitives

| File | Lines | Purpose |
| --- | --- | --- |
| `components/layout/app-shell.tsx` | 328 | Responsive shell, sidebar, mobile nav, user menu, bell. |
| `components/layout/page-header.tsx` | 40 | Eyebrow/title/description/actions. |
| `components/layout/theme-provider.tsx` | 107 | Theme class + persistence. |
| `components/pwa/install-app-button.tsx` | 66 | PWA install prompt. |
| `components/pwa/service-worker-registration.tsx` | 27 | Registers `public/sw.js`. |
| `components/ui/badge.tsx` | 48 | Badge primitive. |
| `components/ui/button.tsx` | 54 | Button + variants. |
| `components/ui/card.tsx` | 94 | Card family. |
| `components/ui/dialog.tsx` | 147 | Radix dialog wrapper. |
| `components/ui/input.tsx` | 17 | Input. |
| `components/ui/label.tsx` | 16 | Label. |
| `components/ui/progress.tsx` | 75 | Progress bar. |
| `components/ui/select.tsx` | 188 | Radix select. |
| `components/ui/sonner.tsx` | 45 | Toaster. |
| `components/ui/table.tsx` | 105 | Table primitives. |
| `components/ui/textarea.tsx` | 15 | Textarea. |

### Workspaces (page-level client components)

| File | Lines | Purpose |
| --- | --- | --- |
| `components/workspaces/loans-workspace.tsx` | 281 | Loan book, filters, dialogs, apply. |
| `components/workspaces/customers-workspace.tsx` | 336 | Borrower directory + profile dialog. |
| `components/workspaces/payments-workspace.tsx` | 406 | Repayment table, receipt dialog (**Paid by**), gateway panel. |
| `components/workspaces/documents-workspace.tsx` | 475 | Upload, list, filter, review. |
| `components/workspaces/settings-panel.tsx` | 223 | Profile/password/theme/export. |
| `components/workspaces/account-forms.tsx` | 200 | Reusable profile/password forms. |
| `components/workspaces/backup-panel.tsx` | 341 | Backup create/list/download/restore/retention. |

---

## `lib/` — domain logic (runtime unless noted)

| File | Lines | Purpose | Key exports |
| --- | --- | --- | --- |
| `lib/store.ts` | 2704 | **Central data + business logic.** Ledger store, persistence, auth, loans, payments, gateway, documents, fraud, notifications, risk, insights. | `getStore`, `LedgerStore`, `StoreError`, `reloadStore` |
| `lib/types.ts` | 260 | Shared TypeScript contracts (`Role`, `LoanRow`, `PaymentRow`, `PaymentTransactionRow` incl. `borrowerEmail`, `DashboardData`, `AuditRow`, …). | all types |
| `lib/auth.ts` | 227 | Edge-safe session token (HMAC), role ranks, RBAC helpers. | `createSessionToken`, `verifySessionToken`, `roleAtLeast`, `canAccessLoan`, `canModifyLoanData`, `isStaffRole`, `roleLabel` |
| `lib/session.ts` | 77 | Cookie verification, API guards, request fingerprint. | `getSession`, `requireApiSession`, `requestFingerprint`, `publicSession` |
| `lib/guards.ts` | 19 | Page guards. | `requirePageSession`, `requirePageStaff`, `requirePageAdmin` |
| `lib/password.ts` | 63 | scrypt hash/verify + policy. | `hashPassword`, `verifyPassword`, `passwordPolicyError` |
| `lib/persistence.ts` | 256 | Atomic JSON file IO, data dir resolution, sizes. | `readJsonFile`, `writeJsonFile`, `getDataDir`, `fileSize` |
| `lib/backup-archive.ts` | 420 | ZIP backup/restore, manifest, scheduler, retention. | `createBackupArchive`, `restoreBackupArchive`, `listBackupArchives`, `startBackupScheduler` |
| `lib/finance.ts` | 73 | EMI + formatting. | `monthlyPayment`, `formatCurrency`, `formatDate`, `PAYMENT_METHOD_LABELS` |
| `lib/amortization.ts` | 114 | Schedule builder with payment allocation. | `buildAmortizationSchedule`, `summarizeSchedule` |
| `lib/loan-products.ts` | 337 | 9 products + EMI/affordability/credit bands. | `LOAN_PRODUCTS`, `getLoanProduct`, `emiBreakdown`, `estimateAffordability`, `amortizationSchedule`, `creditScoreBand` |
| `lib/eligibility.ts` | 184 | Advisory eligibility scoring. | `evaluateEligibility` |
| `lib/analytics.ts` | 246 | Portfolio metrics from rows. | `portfolioMetrics`, `portfolioHealth`, `borrowerProfiles`, `purposeBreakdown`, `collectionMomentum`, `collectionEfficiency` |
| `lib/loan-filter.ts` | 52 | Loan table search/filter. | `filterLoans` |
| `lib/csv.ts` | 28 | CSV escaping + injection neutralisation. | `csvCell`, `toCsv`, `sanitizeFilename` |
| `lib/razorpay.ts` | 249 | Mode detection, HMAC, REST client. | `getRazorpayStatus`, `createRazorpayOrder`, `verifyRazorpayPaymentSignature`, `createRazorpayRefund` |
| `lib/gemini.ts` | 68 | Client/model/error formatting. | `getGeminiClient`, `isGeminiConfigured`, `formatGeminiError` |
| `lib/knowledge.ts` | 103 | Curated passages + keyword retrieval. | `retrieveKnowledge`, `KNOWLEDGE_BASE` |
| `lib/security.ts` | 225 | PII redaction, injection detection, Verhoeff/Luhn. | `redactPII`, `detectConversationInjection`, `neutraliseInjection`, `verhoeffValid`, `luhnValid` |
| `lib/runtime.ts` | 15 | Environment helpers. | `isProductionRuntime` |
| `lib/redirect.ts` | 26 | Safe internal redirect validation. | `safeNextPath` |
| `lib/theme.ts` | 5 | Theme names/type. | `Theme` |
| `lib/data.ts` | 9 | Dashboard data accessor helper. | `getDashboardData` |
| `lib/utils.ts` | 5 | `cn()` class merge. | `cn` |
| `lib/backend.ts` | 25 | **Unused** FastAPI client stub (`BACKEND_URL`). | `getBackendUrl`, `backendFetch` |

---

## `python/` — standalone FastAPI service (parallel)

| File | Lines | Responsibility |
| --- | --- | --- |
| `python/app/main.py` | 97 | App factory, lifespan (tables/seed or `select 1`), transaction middleware, error handlers, health. |
| `python/app/config.py` | 60 | `.env` loader + `Settings` (DB URL, secret, env, init flags, TTL, upload cap). |
| `python/app/db.py` | 29 | SQLAlchemy engine/session factory (SQLite vs Postgres), `get_db`. |
| `python/app/models.py` | 165 | ORM: Borrower, User, LoanProduct, Loan, RepaymentInstallment, Payment, Document, AuditLog, Notification. |
| `python/app/schemas.py` | 213 | Pydantic request/response models. |
| `python/app/security.py` | 165 | scrypt hashing, policy, HMAC cookie `TokenManager`, role dependencies, throttle. |
| `python/app/finance.py` | 185 | EMI, amortization, outstanding, allocation, risk, due dates. |
| `python/app/service.py` | 843 | `LoanService` — all business rules + authorization scoping. |
| `python/app/seed.py` | 69 | 8 products, bootstrap admin, 3 demo borrowers. |
| `python/app/routers/auth.py` | 144 | Bootstrap/login/logout/me/register. |
| `python/app/routers/borrowers.py` | 40 | Borrower CRUD (scoped). |
| `python/app/routers/products.py` | 27 | Product list/create. |
| `python/app/routers/loans.py` | 115 | Loans, decision, disburse, installments, statement, assessment. |
| `python/app/routers/payments.py` | 35 | Payments + receipt. |
| `python/app/routers/documents.py` | 67 | Upload/download/delete/review. |
| `python/app/routers/misc.py` | 65 | Dashboard, insights, notifications, audit, health. |
| `python/migrations/001_full_lifecycle.sql` | 105 | Idempotent Postgres extension (roles, products, installments, notifications, indexes, triggers, grants). |
| `python/tests/test_api.py` | 305 | API lifecycle/RBAC tests (SQLite). |
| `python/tests/test_finance.py` | 46 | Finance math tests. |
| `python/requirements.txt`, `python/pytest.ini`, `python/.env.example`, `python/README.md` | — | Deps, test config, env template, service docs. |

---

## `backend/` — legacy FastAPI service (parallel, not wired)

| File | Lines | Responsibility |
| --- | --- | --- |
| `backend/app/main.py` | 109 | Smaller FastAPI app (auth, loans, payments, documents). |
| `backend/app/store.py` | 803 | SQLite/Supabase-REST data layer. |
| `backend/app/finance.py` | 147 | Finance helpers. |
| `backend/app/config.py` | 51 | Settings. |
| `backend/tests/test_api.py` | 145 | Legacy tests (run by `npm run test:backend`). |
| `backend/requirements.txt`, `backend/data/ledgerly.db` | — | Deps and local SQLite file. |

---

## `supabase/` — schema and migrations

| File | Lines | Purpose |
| --- | --- | --- |
| `supabase/schema.sql` | 296 | Full schema: tables, constraints, indexes, RLS enable/deny, `ledgerly_state` snapshot table. |
| `supabase/migrations/20261211000000_ledgerly_init.sql` | 296 | Identical migration copy. |

---

## `scripts/` — tooling

| File | Lines | Purpose |
| --- | --- | --- |
| `scripts/setup-auth.mjs` | 68 | Generate `SESSION_SECRET`/`BACKEND_API_TOKEN`, hash admin password, write `.env`. |
| `scripts/reset-password.mjs` | 87 | Reset an existing user's password hash in the store. |
| `scripts/seed-demo.mts` | ~520 | Opt-in demo reset: backs up the store, then writes 20 customers, 5 employees, 15 applications, 16 repayments and 5 captured gateway transactions. |
| `scripts/supabase-apply.mjs` | 58 | Apply schema via Management API. |
| `scripts/supabase-check.mjs` | 186 | Verify tables/columns/RLS. |
| `scripts/supabase-sync.mjs` | 232 | `push|pull|status|verify` snapshot sync CLI. |
| `scripts/supabase-sync-lib.mjs` | 92 | Pure sync helpers (collections, validation, canonical hash). |
| `scripts/supabase-env.mjs` | 65 | Env resolution for the scripts. |

---

## `tests/` — Node test runner suites

| File | Lines | Covers |
| --- | --- | --- |
| `tests/amortization.test.mts` | 82 | Schedule + allocation. |
| `tests/analytics.test.mts` | 128 | Portfolio metrics/health. |
| `tests/auth.test.mts` | 86 | Token sign/verify/tamper, roles. |
| `tests/backup-archive.test.mts` | 155 | ZIP create/restore round trip. |
| `tests/csv.test.mts` | 41 | Escaping + injection. |
| `tests/eligibility.test.mts` | 73 | Eligibility factors. |
| `tests/finance.test.mts` | 28 | EMI/formatting. |
| `tests/gemini.test.mts` | 41 | Config/error mapping. |
| `tests/knowledge.test.mts` | 28 | Retrieval ranking. |
| `tests/loan-products.test.mts` | 71 | Products/EMI/affordability. |
| `tests/loans-search.test.mts` | 57 | Loan filtering. |
| `tests/password.test.mts` | 35 | Hash/verify/policy. |
| `tests/persistence.test.mts` | 71 | Atomic IO. |
| `tests/razorpay.test.mts` | 173 | Signatures, modes, REST errors. |
| `tests/redirect.test.mts` | 28 | Safe redirects. |
| `tests/runtime.test.mts` | 28 | Env detection. |
| `tests/security.test.mts` | 66 | PII/injection/Luhn/Verhoeff. |
| `tests/store-workflows.test.mts` | 230 | Loan/payment/document/notification flows. |
| `tests/supabase-schema.test.mts` | 78 | Schema text parity. |
| `tests/supabase-schema-exec.test.mts` | 143 | Schema execution checks. |
| `tests/supabase-sync.test.mts` | 72 | Sync validation/hash. |
| `tests/supabase-sync-cli.test.mts` | 91 | CLI behaviour. |

---

## `desktop/` — Electron shell

| File | Lines | Purpose |
| --- | --- | --- |
| `desktop/main.cjs` | 546 | Runs Next production server on loopback, sets `LEDGERLY_DATA_DIR`, window/menu/tray, first-run setup. |
| `desktop/preload.cjs` | 14 | Narrow contextBridge API. |
| `desktop/setup.html` | 51 | First-admin setup UI. |
| `desktop/setup.js` | 61 | Setup form → IPC → writes config/hash. |
| `desktop/setup.css` | 152 | Setup styling. |

---

## `public/` — static assets

| File | Purpose |
| --- | --- |
| `public/sw.js` | Service worker: caches only offline page/icons; network-only for pages/API. |
| `public/offline.html` | Offline fallback page. |
| `public/icon.svg` | App icon. |
| `public/apple-icon.png`, `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | PWA/app icons. |
| `public/manifest.webmanifest` | Generated from `app/manifest.ts` at build time. |

---

## `data/` — runtime state (created at runtime, not source)

| Path | Purpose |
| --- | --- |
| `data/ledgerly-store.json` | Primary durable JSON state (all collections + counters + version). |
| `data/ledgerly-store.json.bak` | Previous good snapshot. |
| `data/uploads/` | Uploaded KYC documents (stored by generated name). |
| `data/backups/` | `.zip` backup archives. |
| `data/audit/YYYY-MM.jsonl` | Append-only audit history. |
| `data/fraud/YYYY-MM.jsonl` | Append-only fraud-alert history. |

---

*End of file index.*
