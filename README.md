# Ledgerly — AI Loan Management

Ledgerly is a role-based loan management workspace built with Next.js 16 (App Router),
React 19 and Tailwind CSS v4. It combines loan servicing, a Gemini-powered assistant,
audit logging and silent fraud detection in one interface.

## Feature highlights

- **Signed sessions & RBAC** — HMAC-SHA256 session cookies, scrypt password hashes, and
  server-enforced roles (`admin`, `manager`, `loan_officer`, `auditor`, `customer`). Customers
  only ever receive their own loans, payments and documents. Managers can disburse; auditors
  are read-only and are blocked from every write endpoint.
- **Audited admin oversight** — every sign-in, loan decision, payment, document action and
  AI request is written to a durable, append-only monthly audit log visible to administrators.
- **Silent fraud alerts** — duplicate KYC documents, rapid application bursts, unusual
  sign-ins and repeated failed logins raise officer-only alerts and route loan accounts to
  manual review. Customers never see these signals.
- **Durable storage** — state is mirrored to disk on every mutation with atomic writes,
  hourly-safe daily/monthly backups, corrupt-file recovery and a health endpoint.
- **One-click backup & restore** — administrators download the whole ledger plus every
  uploaded document as one `.zip` (save it to a USB drive or a folder your own OneDrive /
  Google Drive app already syncs) and restore it later. A daily automatic snapshot lands in
  `data/backups/`, keeping the last 7 or 30 days.
- **Windows desktop build** — the same Next.js app wrapped in Electron, running its own
  loopback server with data under `%APPDATA%\Ledgerly`. Install it once and use Ledgerly on a
  branch PC without installing Node.js.
- **Secure AI assistant** — role is derived from the server session, never from the client.
  Prompt-injection attempts are blocked and audited; Aadhaar, PAN, card numbers, emails and
  credentials are redacted before any AI processing. Without `GEMINI_API_KEY` the assistant
  answers deterministically from live, role-scoped records.
- **Loan servicing** — applications, approvals/rejections, payments and receipts, document
  upload/download (PDF, PNG, JPG, WEBP, DOCX) with SHA-256 duplicate detection.
- **Customer self-service** — self-registration, profile and password management, an
  application tracker from submission to closure, per-loan amortization schedules and a
  printable/downloadable loan statement.
- **KYC verification** — staff can verify or reject each uploaded document with a reviewer
  note; decisions are audited and shown as status badges to both customers and staff.
- **Online repayments** — Razorpay Checkout for UPI, cards, netbanking and wallets, with RBI
  card tokenisation and saved cards handled inside Razorpay's PCI-compliant iframe. The
  server verifies the payment signature with Razorpay, re-checks the order, amount and loan
  ownership, records the repayment once (idempotent by gateway payment id) and stores only
  the payment reference. Without keys, non-production runs a clearly-labelled demo checkout.
  Live keys require production plus an explicit `RAZORPAY_ALLOW_LIVE=true`, so a test build
  cannot charge real money by accident.
- **Gateway reconciliation** — every order, capture, failure and refund is tracked as a
  transaction with status filters, webhook replay protection, admin-only refunds, printable/PDF
  receipts and success/failure/refund statistics.
- **Product-linked applications** — eight configurable products (personal, home, education,
  business, vehicle, gold, salary, property) supply rates, fees, amount and tenure limits.
  Applications store `productId`; invalid amounts, tenures or rates are rejected server-side.
- **Explainable eligibility** — an advisory `POST /api/eligibility` check reports affordability,
  debt-to-income, document gaps and the reason for each failed rule. It never approves or rejects
  a loan and does not invent credit-bureau data.
- **Disbursement register** — managers/admins record disbursements against approved loans. The app
  generates a loan account number, stores sanction terms and builds a repayment schedule. No real
  money is moved; this is an internal ledger record.
- **Persisted notifications** — real in-app notifications for submitted applications, status
  changes, payments, document reviews and disbursements, with unread counts and mark-as-read.
- **Grounded AI answers** — the assistant retrieves curated product and policy passages (with
  source ids) before answering. When no verified passage matches, it says so instead of guessing.

## Quick start

**Prerequisites:** Node.js 20.9+ (22/24 LTS recommended) and npm 10+. Full
software/hardware sizing — browsers, server specs, storage and network — is in
[docs/SOFTWARE-HARDWARE-REQUIREMENTS.md](docs/SOFTWARE-HARDWARE-REQUIREMENTS.md).
No database, Docker or Python installation is needed to run the app.

```powershell
npm install

# Generate SESSION_SECRET / BACKEND_API_TOKEN and provision the first administrator.
npm run auth:setup -- admin@example.com "A-strong-password-1"

npm run dev
```

Open http://localhost:3000 and sign in. Production (`APP_ENV=production` or `NODE_ENV=production`,
which `next start` sets) disables demo accounts and first-run bootstrap; set `ADMIN_EMAIL` and
`ADMIN_PASSWORD_HASH` instead (the setup script writes both).

### Development demo accounts

Seeded only outside production, and never when `ADMIN_EMAIL`/`ADMIN_PASSWORD_HASH` is configured:

| Role | Email | Password |
| --- | --- | --- |
| Administrator | `admin@ledgerly.app` | `Admin@123456` |
| Loan officer | `officer@ledgerly.app` | `Officer@123456` |
| Customer | `maya.lin@example.com` | `Customer@123456` |

The demo administrator is skipped as soon as a real administrator is configured, so a shared
password never exists alongside production credentials.

## Install as a desktop app

### Windows desktop build (Electron)

`desktop/` contains a thin Electron shell that starts the normal production server on a
loopback-only port and opens it in a native window. No business logic is duplicated, so the
web app and the desktop app run identical code.

```powershell
npm run desktop        # production build, then run in Electron
npm run desktop:pack   # unpacked app in release\win-unpacked
npm run desktop:build  # NSIS installer in release\
```

The first launch asks for the administrator email and password (at least 12 characters with
upper case, lower case, a number and a symbol). Only a salted scrypt hash is written to
`%APPDATA%\Ledgerly\desktop-config.json`; the password itself is never stored. Provider keys
are optional — put `GEMINI_API_KEY` and/or `RAZORPAY_*` in `%APPDATA%\Ledgerly\desktop.env`
to enable the assistant and test/live payments.

| Path | Contents |
| --- | --- |
| `%APPDATA%\Ledgerly\desktop-config.json` | Session secret, admin hash and backend token |
| `%APPDATA%\Ledgerly\desktop.env` | Optional Gemini / Razorpay credentials |
| `%APPDATA%\Ledgerly\data\` | Ledger store, uploaded documents, audit logs and backups |
| `%APPDATA%\Ledgerly\logs\desktop.log` | Server output, useful when a launch fails |

The **File** menu opens the data folder and logs, and can reset local data back to the seeded
sample ledger. Uninstalling removes the program but leaves `%APPDATA%\Ledgerly` untouched, so
take a backup first if you want to keep the data. The installer is not code-signed, so Windows
SmartScreen may ask for confirmation on first run (`More info` → `Run anyway`).

**Blocked network?** `npm install` downloads the Electron runtime from GitHub. If that is
blocked, set `$env:ELECTRON_MIRROR='https://cdn.npmmirror.com/binaries/electron/'` (or another
mirror) before installing. For installer packaging, set
`$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://cdn.npmmirror.com/binaries/electron-builder-binaries/'`.

### Install as a PWA (browser)

Ledgerly also ships as an installable PWA. Open http://localhost:3000 (or your HTTPS deployment)
in Chrome or Edge, sign in, then either:

- click **Install desktop app** in the sidebar, or
- use the install icon in the address bar / **Menu → Apps → Install this site as an app**.

Ledgerly then opens in its own window with a taskbar/dock icon, no browser chrome and a
standalone display mode. The manifest, 192/512 icons and service worker are served from
`app/manifest.ts` and `public/sw.js`.

The service worker only caches the offline notice and install icons. Pages, dashboard data,
receipts and every `/api/*` response stay online-only, so borrower data is never written to the
browser cache and never survives sign-out. If the connection drops, the app shows a neutral
offline screen instead of stale records.

## Environment

See `.env.example` for the full list. The essentials:

| Variable | Purpose |
| --- | --- |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH` | Seeded administrator. Hash format `scrypt$salt$key`. |
| `SESSION_SECRET` | HMAC signing key, at least 32 characters. Required in production. |
| `TRUST_PROXY` | Set to `1` only behind a trusted reverse proxy that overwrites `x-forwarded-for`. Forwarded IP headers are ignored by default so throttling and fraud fingerprints cannot be spoofed. |
| `GEMINI_API_KEY` | Enables live Gemini responses (optional). |
| `GEMINI_MODEL` | Defaults to `gemini-flash-latest`. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Enables live Razorpay online repayments (optional). Use `rzp_test_…` keys for test mode. Without them, non-production uses a labelled demo checkout and production disables online pay unless `RAZORPAY_DEMO_CHECKOUT=true`. |
| `RAZORPAY_DEMO_CHECKOUT` | Set `true` to allow the labelled no-money demo checkout in a production build (useful for a local presentation). `false` disables it everywhere; default outside production is on. |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook secret for `/api/payments/razorpay/webhook`, which reconciles payments if the browser closes before verification (optional, recommended in production). |
| `RAZORPAY_ALLOW_LIVE` | Must be exactly `true` **and** the app must run in production before `rzp_live_…` keys are accepted. Default is false, so a test/demo build can never move real money. |
| `APP_ENV` | `development` (demo helpers) or `production` (locked down). `NODE_ENV=production` is also treated as production. |
| `ALLOW_BOOTSTRAP` | Set `true` only to allow first-run admin creation in production. |
| `LEDGERLY_DATA_DIR` | Durable data root. Defaults to `./data`. Use a mounted volume in production. |
| `LEDGERLY_LOG_RETENTION_MONTHS` | Audit/fraud log retention. Defaults to `120` (ten years). |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Hosted Postgres project used by `npm run supabase:apply`/`:check`. Server-side only. |
| `SUPABASE_ANON_KEY` | Lets `supabase:check` prove browser roles cannot read any table. |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF` | Management API token/ref for applying SQL and auditing RLS without a local Docker stack. |

**Hash escaping:** Next.js expands `$name` in `.env` files, which strips the `scrypt$salt$key`
segments if they are unescaped and leaves an unusable hash. Always write `$` as `\$` in
`ADMIN_PASSWORD_HASH` (`npm run auth:setup` does this automatically); the app accepts both
the escaped and plain forms once loaded.

## Architecture

- `app/` — pages, route handlers and server actions.
  - `app/login` — sign-in and first-run administrator setup.
  - `app/api/auth/*` — bootstrap, login, logout, session and user administration.
  - `app/api/dashboard` — role-scoped dashboard payload.
  - `app/api/ai/chat` — streaming assistant with injection blocking and PII redaction.
  - `app/api/fraud` — officer/admin fraud feed (audit trail is admin-only).
  - `app/api/loans/[loanId]/documents`, `app/api/documents/[docId]` — ownership-checked files.
  - `app/api/documents/[docId]/review` — staff document verification with audit trail.
  - `app/api/loans/[loanId]/statement` — JSON and printable HTML loan statement.
  - `app/api/payments/razorpay/*` — order, verification, webhook and config handlers.
  - `app/api/payments/transactions`, `app/api/payments/[paymentId]/refund` — gateway ledger and admin refunds.
  - `app/api/backups`, `app/api/backups/{download,run,restore}` — admin backup status, zip download, local save and restore.
  - `app/api/auth/register`, `app/api/profile`, `app/api/auth/password` — customer self-service.
- `lib/amortization.ts` — pure reducing-balance schedule builder shared by UI and statement.
- `lib/auth.ts` — edge-safe session tokens, roles and access predicates.
- `lib/password.ts` — scrypt hashing and password policy.
- `lib/security.ts` — Aadhaar/Luhn validation, PII redaction, injection detection.
- `lib/persistence.ts` — atomic writes, daily/monthly backups, monthly log rotation.
- `lib/backup-archive.ts` — zip creation, validation, retention, staging and pre-restore snapshots.
- `lib/store.ts` — seeded data store with disk mirroring, audit log and fraud engine.
- `instrumentation.ts` — starts the daily backup scheduler with the server.
- `components/workspaces/backup-panel.tsx` — the admin Backup & restore card.
- `desktop/` — Electron shell and first-run administrator setup for the Windows build.
- `proxy.ts` — request gate: verifies sessions, enforces same-origin requests and sets
  security headers (`nosniff`, `DENY` framing, HSTS in production, `no-store` APIs).

## Durable storage & operations

State is written to `LEDGERLY_DATA_DIR` (default `./data`) on every mutation using an atomic
temp-file + rename, so a crash or power loss cannot leave a half-written state file.

```
data/
  ledgerly-store.json        # authoritative state (read at boot)
  ledgerly-store.json.bak    # previous good snapshot
  uploads/loan_<id>/…        # uploaded documents
  audit/audit-YYYY-MM.jsonl  # append-only audit history (retained 10 years)
  fraud/fraud-YYYY-MM.jsonl  # append-only fraud history
  backups/
    daily/ledgerly-YYYY-MM-DD.json
    monthly/ledgerly-YYYY-MM.json   # retained 120 months
    manual/…                        # password-reset safety copies
    ledgerly-auto-YYYY-MM-DDT…zip   # once a day, kept 7 or 30 days
    ledgerly-manual-…zip            # "Save backup on this PC"
    ledgerly-pre-restore-…zip       # safety copy taken before a restore
  backup-settings.json       # automatic-backup retention (7 or 30 days)
  corrupt/                   # unreadable files quarantined for inspection
```

- **Boot recovery:** if the primary state file is unreadable it is quarantined and the app
  restores the newest readable `.bak` or backup automatically.
- **Backups:** the first write of each day and each month creates a snapshot. Copy
  `data/backups/` off-box (object storage or another disk) for disaster recovery.
- **Health check:** `GET /api/health` returns `200` when storage is writable and the last
  write succeeded, or `503` when it is degraded. Raw filesystem errors stay in the server
  logs so absolute paths are never exposed. Point your uptime monitor or container
  orchestrator at it.
- **Password recovery / unlock:** with the app stopped:

  ```powershell
  npm run auth:reset -- --list
  npm run auth:reset -- user@example.com "New-Strong-Pass-1"
  ```

  A timestamped copy is written to `data/backups/manual/` before the change.

### One-click backup & restore (admin)

Administrators get a **Backup & restore** card in **Settings**. It works directly on the files
the app already uses (the ledger is `ledgerly-store.json`, the JSON equivalent of a `ledgerly.db`
file), so the web deployment and the Windows build behave identically.

- **Download backup** builds `ledgerly-manual-<timestamp>.zip` and asks where to save it. Choose
  a USB drive, or a folder that your own (free) OneDrive / Google Drive desktop app already
  syncs — Ledgerly never needs cloud credentials.
- **Save backup on this PC** writes the same archive into `LEDGERLY_DATA_DIR/backups/`.
- **Restore from file** replaces the ledger and uploads from a chosen `.zip`. The current data
  is archived first as `ledgerly-pre-restore-…zip`, so a wrong file can be rolled back.
- **Keep automatic backups for** switches retention between 7 and 30 days.

A backup zip contains `manifest.json` (format, timestamp, SHA-256 and counts),
`ledgerly-store.json` (the whole ledger) and `uploads/` (every KYC file). Archives are validated
before anything is replaced: size (512 MB), entry count, absolute or `..` paths, unexpected
files, required collections and store version (newer stores are refused). Uploads are staged and
the store is swapped in only after it validates, then the in-memory store is reloaded so the
next request sees the restored data.

The daily automatic backup is started by `instrumentation.ts` (15 seconds after boot, then every
six hours) and writes at most one archive per calendar day, whether or not anyone opens Settings.

### Running for the long term

1. Set `LEDGERLY_DATA_DIR` to a **persistent** volume (not the container's ephemeral layer).
   `docker-compose.yml` mounts the `frontend_data` volume at `/data` for this.
2. Schedule an off-box copy of `data/backups/` and `data/audit/` (e.g. nightly).
3. Monitor `GET /api/health`; alert on `503`.
4. Keep `SESSION_SECRET` stable across deploys — rotating it signs everyone out.
5. Set `APP_ENV=production` (or run `next start`, which sets `NODE_ENV=production`) and
   `ALLOW_BOOTSTRAP=false` once the admin exists.
6. Back up `data/` before upgrading; the state file carries a `version` field and refuses to
   load data written by a newer build.

> **Single-writer note:** the file store assumes one app process owns the data directory. Run
> a single instance (or one writer at a time) against a given `LEDGERLY_DATA_DIR`. To scale to
> multiple instances, replace `lib/store.ts` with a Postgres-backed implementation; the HTTP
> and UI layers do not change.

### Hosted Postgres (Supabase)

`supabase/schema.sql` (kept byte-identical to `supabase/migrations/20261211000000_ledgerly_init.sql`)
provisions the full relational model, including gateway transactions, refunds, webhook events,
document verification, audit logs and fraud alerts. It is idempotent, so it upgrades an older
Ledgerly database in place.

Access is deny-by-default: row level security is enabled with **no policies**, and
`public`/`anon`/`authenticated` lose every table and sequence grant. Only `service_role`
(used by the Next.js route handlers) can read or write. The `loan-documents` bucket is private.
Browser roles must never receive the service-role key.

```powershell
# 1. Add SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ACCESS_TOKEN and
#    (recommended) SUPABASE_ANON_KEY to .env.local.
# 2. Create/upgrade every table, index, trigger, grant and the private bucket.
npm run supabase:apply
# 3. Prove service_role works, anon is denied, RLS is on, policies are absent
#    and the bucket is private. Exits non-zero on any failure.
npm run supabase:check
```

`schema.sql` can also be pasted into the Supabase SQL Editor, or applied with
`psql "$DATABASE_URL" -f supabase/schema.sql`. The application still reads and writes
`LEDGERLY_DATA_DIR`; switching `lib/store.ts` to these tables is the remaining step and should
be done against a real project so the integration tests can run.

#### Snapshot backup (works today, zero runtime change)

`ledgerly_state` is a single-row JSONB mirror of `data/ledgerly-store.json`. It gives you
off-box durability and disaster recovery without touching the running app:

```powershell
npm run supabase:verify   # offline: validate the local store, no network, no writes
npm run supabase:status   # compare local and remote snapshots (non-zero exit on drift)
npm run supabase:push     # upload the current local snapshot
npm run supabase:pull     # restore the remote snapshot (backs up the local file first)
```

`supabase:verify` needs no credentials and is safe to run while the app is live — it only
re-reads the store and confirms it survives the same JSON round-trip Supabase applies.

Stop the app before `pull` (and before `push` if you want a perfectly consistent snapshot).
`pull` refuses to overwrite a store that changed during the operation, so a running dev
server cannot be trampled by accident; pass `--force` only if you mean it.
The table is protected by the same deny-all RLS policy as every other table. Scheduled
`supabase:push` plus off-box `data/backups/` copies cover a lost disk; the normalized tables
remain the target for the eventual runtime switch.

## Testing & quality

```powershell
npm test                  # Next.js/unit tests: auth, password, persistence, backup/restore, PII/injection, finance, Gemini, search
npm run test:backend      # FastAPI/Supabase adapter tests (python -m pytest backend/tests)
npm run typecheck         # tsc --noEmit
npm run build             # production build
npm run test:all          # typecheck + frontend tests + backend tests + production build
```

## Security notes

- Session cookies are `httpOnly`, `SameSite=Lax`, `Secure` in production, 8-hour TTL.
- Login attempts are throttled in-process; accounts lock for 15 minutes after five failures.
  Unknown emails still pay the scrypt cost, and lock status is only revealed with the correct
  password, so accounts cannot be enumerated by timing or status codes.
- Proxy-level origin checks reject cross-site state-changing requests and a CSP restricts
  scripts, frames and network calls to the application origin.
- Assistant requests are throttled per account, limited in length, and every conversation
  turn is scanned for prompt injection (not just the latest message).
- Uploaded files are restricted by extension and MIME type, capped at 10 MB, and hashed to
  detect reused KYC documents across borrowers.
- Backup restore is admin-only. Uploads are capped at 512 MB, reject absolute or `..` paths and
  unexpected files, refuse stores written by a newer Ledgerly version, and snapshot the current
  data before replacing anything.
- Never share passwords, OTPs, Aadhaar or PAN in chat; Ledgerly redacts sensitive values
  before AI processing.
