-- Ledgerly Python — full loan lifecycle schema.
--
-- Apply once to a Supabase/Postgres project:
--   psql "$DATABASE_URL" -f python/migrations/001_full_lifecycle.sql
--
-- Idempotent: safe to re-run. The Next.js app keeps its own canonical schema
-- in supabase/schema.sql; this migration only adds objects the Python service
-- needs, and never removes or rewrites existing data.

-- Roles used by the Python service (existing Next.js roles remain valid).
alter table users drop constraint if exists users_role_check;
alter table users add constraint users_role_check
  check (role in ('admin', 'manager', 'loan_officer', 'auditor', 'customer'));

-- Audit entries use the actor's live role, including the two new staff roles.
alter table audit_logs drop constraint if exists audit_logs_actor_role_check;
alter table audit_logs add constraint audit_logs_actor_role_check
  check (actor_role in ('admin', 'manager', 'loan_officer', 'auditor', 'customer', 'system', 'anonymous'));

create table if not exists loan_products (
  code text primary key,
  name text not null,
  description text,
  min_amount numeric(14, 2) not null check (min_amount > 0),
  max_amount numeric(14, 2) not null check (max_amount >= min_amount),
  min_term_months integer not null check (min_term_months > 0),
  max_term_months integer not null check (max_term_months >= min_term_months),
  interest_rate numeric(6, 3) not null check (interest_rate >= 0 and interest_rate <= 100),
  processing_fee_pct numeric(6, 3) not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table borrowers add column if not exists address text;

alter table loans add column if not exists product_code text references loan_products(code);
alter table loans add column if not exists approved_by text;
alter table loans add column if not exists approved_at timestamptz;
alter table loans add column if not exists rejected_reason text;
alter table loans add column if not exists loan_account_number text unique;
alter table loans add column if not exists disbursed_at timestamptz;
alter table loans add column if not exists updated_at timestamptz not null default now();

alter table payments add column if not exists received_by text;

alter table documents add column if not exists content bytea;

create table if not exists repayment_installments (
  id bigserial primary key,
  loan_id bigint not null references loans(id) on delete cascade,
  installment_no integer not null,
  due_date timestamptz not null,
  principal_component numeric(14, 2) not null,
  interest_component numeric(14, 2) not null,
  total_due numeric(14, 2) not null,
  amount_paid numeric(14, 2) not null default 0,
  status text not null default 'upcoming'
    check (status in ('upcoming', 'partially_paid', 'paid', 'overdue')),
  paid_at timestamptz,
  unique (loan_id, installment_no)
);

create table if not exists notifications (
  id bigserial primary key,
  user_id bigint references users(id) on delete set null,
  borrower_id bigint references borrowers(id) on delete set null,
  title text not null,
  body text not null,
  link text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_loan_products_active on loan_products(active);
create index if not exists idx_installments_loan on repayment_installments(loan_id);
create index if not exists idx_installments_status on repayment_installments(status);
create index if not exists idx_notifications_user on notifications(user_id, is_read);
create index if not exists idx_notifications_borrower on notifications(borrower_id, is_read);
create index if not exists idx_loans_product on loans(product_code) where product_code is not null;
create index if not exists idx_documents_sha256 on documents(sha256) where sha256 is not null;
create index if not exists idx_audit_logs_action on audit_logs(action);

-- Keep updated_at fresh for loans touched by the Python service.
create or replace function ledgerly_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists loans_set_updated_at on loans;
create trigger loans_set_updated_at
  before update on loans
  for each row execute function ledgerly_touch_updated_at();

alter table loan_products enable row level security;
alter table repayment_installments enable row level security;
alter table notifications enable row level security;
revoke all on loan_products, repayment_installments, notifications from public, anon, authenticated;
grant all on loan_products, repayment_installments, notifications to service_role;

do $$
declare
  sequence_name text;
begin
  foreach sequence_name in array array[
    'repayment_installments_id_seq',
    'notifications_id_seq'
  ] loop
    begin
      execute format('revoke all on sequence %I from public, anon, authenticated', sequence_name);
      execute format('grant usage, select, update on sequence %I to service_role', sequence_name);
    exception
      when undefined_table then null;
    end;
  end loop;
end;
$$;
