-- Ledgerly PostgreSQL schema for Supabase.
--
-- This file is idempotent: it can be run on a fresh project or re-run on an
-- existing Ledgerly database. Apply it with either:
--   * Supabase Dashboard -> SQL Editor -> paste this file -> Run
--   * npm run supabase:apply        (uses SUPABASE_ACCESS_TOKEN + project ref)
--   * psql "$DATABASE_URL" -f supabase/schema.sql
--
-- Keep this file and supabase/migrations/20261211000000_ledgerly_init.sql
-- byte-identical; tests/supabase-schema.test.mts fails if they drift.
--
-- Ledgerly authenticates with its own signed cookies, not Supabase Auth. All
-- data access happens in Next.js route handlers with the service-role key, so
-- browser roles (anon/authenticated) are denied at both the grant and RLS
-- layers. Never ship the service-role key to the browser.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists borrowers (
  id bigserial primary key,
  full_name text not null,
  email text not null unique,
  phone text,
  credit_score integer check (credit_score between 300 and 900),
  monthly_income numeric(12, 2) check (monthly_income >= 0),
  created_at timestamptz not null default now()
);

create table if not exists users (
  id bigserial primary key,
  display_name text not null,
  email text not null unique,
  password_hash text not null,
  role text not null check (role in ('admin', 'loan_officer', 'customer')),
  active boolean not null default true,
  borrower_id bigint references borrowers(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz,
  last_login_fingerprint text,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz
);

-- Upgrade older Ledgerly users tables in place (pre-customer-accounts).
alter table users add column if not exists borrower_id bigint references borrowers(id) on delete set null;
alter table users add column if not exists last_login_at timestamptz;
alter table users add column if not exists last_login_fingerprint text;
alter table users add column if not exists failed_attempts integer not null default 0;
alter table users add column if not exists locked_until timestamptz;
alter table users add column if not exists updated_at timestamptz not null default now();

create table if not exists loans (
  id bigserial primary key,
  borrower_id bigint not null references borrowers(id) on delete cascade,
  principal numeric(12, 2) not null check (principal > 0),
  interest_rate numeric(6, 3) not null check (interest_rate >= 0),
  term_months integer not null check (term_months > 0),
  purpose text,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'paid', 'defaulted', 'rejected')),
  start_date timestamptz,
  manual_review boolean not null default false,
  risk_flags text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table loans add column if not exists manual_review boolean not null default false;
alter table loans add column if not exists risk_flags text[] not null default '{}';

create table if not exists payments (
  id bigserial primary key,
  loan_id bigint not null references loans(id) on delete cascade,
  amount numeric(12, 2) not null check (amount > 0),
  method text not null
    check (method in ('upi', 'bank_transfer', 'card', 'cash', 'check', 'razorpay')),
  note text,
  gateway_payment_id text,
  paid_at timestamptz not null default now()
);

-- Upgrade an existing Ledgerly payments table in place.
alter table payments add column if not exists gateway_payment_id text;
alter table payments drop constraint if exists payments_method_check;
alter table payments add constraint payments_method_check
  check (method in ('upi', 'bank_transfer', 'card', 'cash', 'check', 'razorpay'));

create unique index if not exists payments_gateway_payment_id_key
  on payments(gateway_payment_id)
  where gateway_payment_id is not null;

create table if not exists documents (
  id bigserial primary key,
  loan_id bigint not null references loans(id) on delete cascade,
  borrower_id bigint not null references borrowers(id) on delete cascade,
  file_name text not null,
  stored_name text not null unique,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  category text not null default 'other'
    check (category in ('id_proof', 'income_proof', 'bank_statement', 'contract', 'other')),
  sha256 text,
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'rejected')),
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  uploaded_at timestamptz not null default now()
);

-- Upgrade an existing Ledgerly documents table in place.
alter table documents add column if not exists sha256 text;
alter table documents add column if not exists verification_status text not null default 'pending';
alter table documents add column if not exists review_note text;
alter table documents add column if not exists reviewed_by text;
alter table documents add column if not exists reviewed_at timestamptz;
alter table documents drop constraint if exists documents_verification_status_check;
alter table documents add constraint documents_verification_status_check
  check (verification_status in ('pending', 'verified', 'rejected'));

create table if not exists audit_logs (
  id bigserial primary key,
  actor_id bigint,
  actor_email text not null,
  actor_role text not null
    check (actor_role in ('admin', 'loan_officer', 'customer', 'system', 'anonymous')),
  action text not null,
  target text not null,
  detail text not null default '',
  ip_hash text not null default '',
  at timestamptz not null default now()
);

create table if not exists fraud_alerts (
  id bigserial primary key,
  type text not null
    check (type in ('duplicate_kyc', 'rapid_requests', 'unusual_login', 'prompt_injection', 'pii_attempt', 'repeated_failures')),
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  title text not null,
  detail text not null default '',
  borrower_id bigint references borrowers(id) on delete set null,
  loan_ids bigint[] not null default '{}',
  status text not null default 'open' check (status in ('open', 'reviewing', 'cleared')),
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  acknowledged_by text,
  acknowledged_at timestamptz
);

create table if not exists payment_transactions (
  id bigserial primary key,
  loan_id bigint not null references loans(id) on delete cascade,
  borrower_id bigint not null references borrowers(id) on delete cascade,
  order_id text,
  gateway_payment_id text,
  payment_id bigint references payments(id) on delete set null,
  amount numeric(12, 2) not null check (amount > 0),
  currency text not null default 'INR' check (char_length(currency) = 3),
  status text not null default 'created'
    check (status in ('created', 'paid', 'failed', 'refunded')),
  method text,
  failure_reason text,
  refund_id text,
  refunded_amount numeric(12, 2) not null default 0
    check (refunded_amount >= 0 and refunded_amount <= amount),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);

create unique index if not exists payment_transactions_order_id_key
  on payment_transactions(order_id)
  where order_id is not null;
create unique index if not exists payment_transactions_gateway_payment_id_key
  on payment_transactions(gateway_payment_id)
  where gateway_payment_id is not null;

create table if not exists payment_refunds (
  id bigserial primary key,
  payment_id bigint not null references payments(id) on delete cascade,
  transaction_id bigint references payment_transactions(id) on delete set null,
  amount numeric(12, 2) not null check (amount > 0),
  reason text,
  gateway_refund_id text not null unique,
  status text not null default 'processed',
  actor_email text not null,
  created_at timestamptz not null default now()
);

create table if not exists payment_webhook_events (
  id bigserial primary key,
  event_id text not null unique,
  event text not null,
  received_at timestamptz not null default now()
);

-- Off-box snapshot of the file store, used by `npm run supabase:push/pull`.
-- The application keeps writing LEDGERLY_DATA_DIR; this table gives durable
-- disaster recovery without changing runtime behaviour. `state` is the same
-- versioned JSON document as data/ledgerly-store.json.
create table if not exists ledgerly_state (
  id integer primary key check (id = 1),
  version integer not null check (version >= 1),
  saved_at timestamptz not null default now(),
  state jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index if not exists idx_users_borrower on users(borrower_id) where borrower_id is not null;
create index if not exists idx_loans_borrower on loans(borrower_id);
create index if not exists idx_loans_status on loans(status);
create index if not exists idx_payments_loan on payments(loan_id);
create index if not exists idx_payments_paid_at on payments(paid_at);
create index if not exists idx_documents_loan on documents(loan_id);
create index if not exists idx_documents_borrower on documents(borrower_id);
create index if not exists idx_documents_verification on documents(verification_status);
create index if not exists idx_audit_logs_at on audit_logs(at desc);
create index if not exists idx_audit_logs_actor on audit_logs(actor_email);
create index if not exists idx_fraud_alerts_status on fraud_alerts(status);
create index if not exists idx_payment_transactions_loan on payment_transactions(loan_id);
create index if not exists idx_payment_transactions_status on payment_transactions(status);
create index if not exists idx_payment_refunds_payment on payment_refunds(payment_id);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------

create or replace function ledgerly_set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists users_set_updated_at on users;
create trigger users_set_updated_at
  before update on users
  for each row execute function ledgerly_set_updated_at();

drop trigger if exists payment_transactions_set_updated_at on payment_transactions;
create trigger payment_transactions_set_updated_at
  before update on payment_transactions
  for each row execute function ledgerly_set_updated_at();

drop trigger if exists ledgerly_state_set_updated_at on ledgerly_state;
create trigger ledgerly_state_set_updated_at
  before update on ledgerly_state
  for each row execute function ledgerly_set_updated_at();

-- ---------------------------------------------------------------------------
-- Access control
--
-- Ledgerly has no Supabase Auth users: the Next.js server is the only client.
-- RLS is enabled with zero policies, and anon/authenticated lose every table
-- and sequence grant. service_role bypasses RLS and keeps full access.
-- ---------------------------------------------------------------------------

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'users',
    'borrowers',
    'loans',
    'payments',
    'documents',
    'audit_logs',
    'fraud_alerts',
    'payment_transactions',
    'payment_refunds',
    'payment_webhook_events',
    'ledgerly_state'
  ] loop
    execute format('alter table %I enable row level security', table_name);
    execute format('revoke all on table %I from public, anon, authenticated', table_name);
    execute format('grant all on table %I to service_role', table_name);
  end loop;
end;
$$;

do $$
declare
  sequence_name text;
begin
  foreach sequence_name in array array[
    'borrowers_id_seq',
    'users_id_seq',
    'loans_id_seq',
    'payments_id_seq',
    'documents_id_seq',
    'audit_logs_id_seq',
    'fraud_alerts_id_seq',
    'payment_transactions_id_seq',
    'payment_refunds_id_seq',
    'payment_webhook_events_id_seq'
  ] loop
    begin
      execute format(
        'revoke all on sequence %I from public, anon, authenticated',
        sequence_name
      );
      execute format('grant usage, select, update on sequence %I to service_role', sequence_name);
    exception
      when undefined_table then null;
    end;
  end loop;
end;
$$;

-- Private document bucket. Files are streamed by Next.js route handlers using
-- the service-role key; the bucket never serves public URLs.
insert into storage.buckets (id, name, public)
values ('loan-documents', 'loan-documents', false)
on conflict (id) do update set public = false;
