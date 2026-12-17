# Ledgerly — Software & Hardware Requirements

Planning baseline for the Ledgerly bank-loan management PWA. Figures marked
**measured** come from this repository; the rest are sizing estimates for a
small-to-mid lending branch and should be confirmed with a load test before
go-live.

---

## 1. Deployment profiles

| Profile | What it is | Typical use |
| --- | --- | --- |
| **A. Evaluation / demo** | One laptop or desktop running `npm run dev` or `npm start` | College project demo, internal review |
| **B. Branch server** | One small server or VM on the branch LAN, HTTPS, nightly `supabase:push` backup | 10–50 staff/customers per day |
| **C. Hosted production** | Managed Node host or VM + hosted Postgres (Supabase) + object storage | Multiple branches, public PWA installs |
| **D. Windows desktop** | Installer from `release\` on one Windows PC; the app runs its own loopback server | A single branch desk that must work offline |

Profiles A, B and D need **no database server**: Ledgerly persists to a JSON file in
`LEDGERLY_DATA_DIR` (measured: 5.5 KB for the seeded 4 borrowers / 5 loans / 5 payments).

---

## 2. Software requirements

### 2.1 End-user devices (customers & staff)

| Item | Minimum | Recommended |
| --- | --- | --- |
| Browser | Chrome/Edge 111+, Firefox 113+, Safari 16.4+ | Latest Chrome/Edge/Safari |
| OS | Windows 10, macOS 12, Android 10, iOS 16.4 | Windows 11, macOS 14+, Android 13+, iOS 17+ |
| JavaScript | Enabled (app is a React 19 SPA) | — |
| Cookies | First-party cookies + `localStorage` enabled (signed session) | — |
| Service worker | Supported for PWA install/offline shell | — |
| Camera | Optional — used by mobile upload to photograph KYC documents | Rear camera ≥ 8 MP |
| PDF viewing | Built-in browser PDF viewer for statements/receipts | — |
| Screen | 360 × 640 CSS px | 1366 × 768 or larger for staff desk work |

No browser plug-ins, Java, Flash, or ActiveX are required.

### 2.1a Windows desktop build (Profile D)

The Electron build in `desktop/` is self-contained: the Node.js runtime is bundled inside the
application, so the target PC only needs Windows.

| Item | Minimum | Recommended |
| --- | --- | --- |
| OS | Windows 10 x64 (1909+) | Windows 11 x64 |
| Disk (program) | 1.6 GB free (installed footprint ≈ 1.2 GB) | 3 GB free |
| Disk (data) | 1 GB for ledger, documents and backups | 20 GB SSD |
| RAM | 4 GB | 8 GB or more |
| Display | 1366 × 768 | 1920 × 1080 |
| Network | Optional; online repayments and the AI assistant need outbound HTTPS | Broadband |
| Installer | `Ledgerly-Setup-<version>.exe`, unsigned (SmartScreen prompt) | Code-signed build |

Data, configuration and logs live under `%APPDATA%\Ledgerly`. Back them up from
**Settings → Backup & restore** or by copying that folder. Building the installer needs Node.js
20.9+, ~4 GB free disk and the project's `node_modules`.

### 2.2 Server runtime (Profiles A–C)

| Component | Minimum | Recommended | Notes |
| --- | --- | --- | --- |
| Node.js | **20.9.0** (hard requirement of Next.js 16) | 22 LTS or 24 LTS | Node 26 is installed on the dev machine and works, but is not an LTS line — prefer LTS in production |
| npm | 10+ | 11+ | Ships with Node 20+ |
| Next.js | 16.4.6 (pinned) | — | React 19.3.1, TypeScript 5.7.3 |
| OS | Windows 10/11, macOS 12+, Ubuntu 22.04 LTS, Debian 12 | Ubuntu 24.04 LTS | Linux is cheapest to host |
| Process manager | `npm start` under a supervisor | systemd, PM2, or platform runner | Must be restarted on crash and on boot |
| Reverse proxy / TLS | Any | Caddy, Nginx, or platform edge | HTTPS is required for PWA install and Razorpay |
| Disk for `LEDGERLY_DATA_DIR` | 5 GB | 100 GB SSD | **Must be a persistent volume**, never an ephemeral container layer |
| Time sync (NTP) | Required | — | Session expiry, audit timestamps, webhook dedupe |

Ports: `3000` (Next.js) exposed only behind the proxy; `80/443` public; outbound
`443` to Razorpay, Gemini and Supabase. Nothing else needs to be inbound.

### 2.3 Development workstation

| Item | Requirement |
| --- | --- |
| Node.js | 20.9+ (22/24 LTS recommended) |
| npm | 10+ |
| Git | 2.40+ |
| Editor | VS Code (recommended), WebStorm, or similar with TypeScript support |
| Python | 3.11+ — only for the optional FastAPI scaffolding and `npm run test:backend` |
| Python packages | `fastapi`, `uvicorn[standard]`, `python-multipart`, `pydantic`, `supabase`, `pytest`, `httpx` (see `backend/requirements.txt`) |
| Browser | Chrome or Edge with DevTools (PWA/service-worker inspection) |

### 2.4 Optional tooling

| Tool | Needed for |
| --- | --- |
| Supabase CLI or `psql` 15+ | Applying `supabase/schema.sql` outside the Management API |
| Docker Desktop / Engine | Local Postgres or Supabase stack; **not** required to run Ledgerly |
| Supabase project (Postgres 15) | Off-box snapshot backup, and the planned relational runtime |
| Razorpay account | Online UPI/card/netbanking repayments (test keys are free) |
| Google AI Studio key | Gemini-powered assistant (falls back to deterministic answers without it) |
| OpenSSL | Generating `SESSION_SECRET` / `BACKEND_API_TOKEN` if not using `npm run auth:setup` |

`@electric-sql/pglite` is bundled as a dev dependency, so the schema/RLS tests run
against embedded PostgreSQL with **no Docker or local Postgres** installed.

### 2.5 Credentials / third-party services

| Variable group | Purpose | Required? |
| --- | --- | --- |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` | Seeded admin, signed sessions | Yes (production) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Online payments | Optional — demo checkout without keys |
| `RAZORPAY_ALLOW_LIVE=true` | Unlocks live keys in production | Only for real money |
| `GEMINI_API_KEY` | AI assistant | Optional |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Snapshot backup / schema | Optional today |
| `SUPABASE_ACCESS_TOKEN` | `supabase:apply` / deep `supabase:check` | Optional, keep off the server |
| `APP_ENV=production` | Disables demo accounts and demo checkout | Yes (production) |

---

## 3. Hardware requirements

### 3.1 Developer workstation

| Component | Minimum | Recommended |
| --- | --- | --- |
| CPU | 4 cores / 8 threads | 6–8 cores (Apple silicon M-series, Ryzen 5/7, i5/i7 12th gen+) |
| RAM | 8 GB | 16 GB |
| Free disk | 10 GB | 25 GB SSD (measured: `node_modules` ≈ 0.53 GB, plus `.next` build cache and PGlite test data) |
| Display | 1366 × 768 | 1920 × 1080 |
| Network | 5 Mbps broadband | 25 Mbps |
| GPU | Not required | Not required — Gemini and Razorpay are cloud APIs |
| Other | Webcam optional, USB-A/C for phone testing | Second monitor useful |

### 3.2 Client devices

| Device | Minimum | Notes |
| --- | --- | --- |
| Smartphone / tablet | 2 GB RAM, Android 10 / iOS 16.4, 50 MB free storage | PWA install + camera document capture |
| Desktop / laptop | 4 GB RAM, any 64-bit CPU, 1366 × 768 | Staff workspaces |
| Network | 2 Mbps per active user | First load streams a React bundle; afterwards the service worker caches the shell |

### 3.3 Server sizing (Profile B / C)

| Load | vCPU | RAM | Disk | Suitable for |
| --- | --- | --- | --- | --- |
| Demo / single user | 1 | 2 GB | 10 GB | Project evaluation, one presenter |
| Small branch | 2 | 4 GB | 50 GB SSD | Up to ~50 staff/customer users per day, ~20 concurrent |
| Growing branch | 4 | 8 GB | 100 GB SSD | Up to ~200 users per day, ~60–80 concurrent |
| Multi-branch | 4–8 + managed Postgres | 8–16 GB | 250 GB SSD + object storage | 500+ users, use Supabase/Postgres and move documents to the private bucket |

Justification: the app is a single Next.js Node process. A cold production build
is served from `.next`; steady-state RSS is roughly 200–400 MB. The real growth
drivers are uploaded KYC documents (hard cap **10 MB per file**, 3–6 files per
loan) and audit history, not CPU.

### 3.4 Storage planning

| Data | Size | Example |
| --- | --- | --- |
| Ledger state (`ledgerly-store.json`) | ~1.5 KB per borrower + ~1 KB per loan/payment, measured 5.5 KB for the seed | 1,000 loans ≈ 2–5 MB |
| Uploaded documents | ≤ 10 MB each, 3–6 per loan | 1,000 loans × 4 files × 1 MB ≈ 4 GB |
| Backups (`data/backups`) | 1–2× the store, not the documents | Negligible |
| Logs / audit | A few KB per action, retained 120 months by default | 100k actions ≈ 50–100 MB |

**Rule of thumb:** disk ≈ 3 × (total document size) + 5 GB headroom. Keep the
data directory on a volume that is snapshotted daily; the JSON store is the
system of record today.

### 3.5 Network & infrastructure

| Item | Requirement |
| --- | --- |
| Public HTTPS certificate | Required (Let's Encrypt is fine) |
| Stable public hostname | Required for Razorpay webhook and PWA install |
| Outbound HTTPS 443 | Razorpay, Gemini, Supabase |
| Inbound | 443 only (plus 3000 on localhost behind the proxy) |
| Firewall | Deny all other inbound; no direct database port exposure |
| Backup target | Off-box copy of `LEDGERLY_DATA_DIR` or `npm run supabase:push` |
| UPS (branch server) | Recommended — avoids torn writes during power loss |

---

## 4. Minimum vs recommended at a glance

| | Minimum viable | Recommended |
| --- | --- | --- |
| Dev machine | 4 cores, 8 GB RAM, 10 GB disk, Node 20.9 | 8 cores, 16 GB RAM, 25 GB SSD, Node 22/24 LTS |
| Client | Chrome 111 / Safari 16.4, 2 GB RAM | Latest browser, 4 GB RAM |
| Server | 1 vCPU, 2 GB RAM, 10 GB disk | 2–4 vCPU, 4–8 GB RAM, 50–100 GB SSD |
| OS | Windows 10 / macOS 12 / Ubuntu 22.04 | Ubuntu 24.04 LTS |
| Database | None (JSON file store) | Supabase Postgres for durability/scale |
| Payments | Demo checkout (no keys) | Razorpay test → live with webhook |
| GPU | Not required | Not required |

---

## 5. Assumptions

1. Users have a stable internet connection; the PWA caches the app shell but
   financial records always come from the server.
2. One Node process serves all branches in Profiles A/B. Horizontal scaling
   requires switching from the JSON file store to Postgres, because two
   processes cannot safely share one JSON file.
3. Figures for concurrency and daily users are planning estimates, not the
   result of a load test. Run one before committing to Profile C.
4. Razorpay and Gemini are external SaaS dependencies; their own browser,
   network and account requirements apply on top of this document.
