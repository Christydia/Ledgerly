import * as assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

/**
 * Execute supabase/schema.sql against a real embedded PostgreSQL engine.
 * This catches SQL syntax/PLpgSQL errors and proves the RLS posture, which a
 * string-matching test cannot do.
 */

const schema = readFileSync(join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
const TABLES = [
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
  'ledgerly_state',
]

let db: PGlite

before(async () => {
  db = new PGlite()
  // Recreate the Supabase roles and the parts of the storage schema the
  // production schema expects. Everything else comes from supabase/schema.sql.
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;

    create schema storage;
    create table storage.buckets (
      id text primary key,
      name text not null,
      public boolean not null default false
    );
  `)
  await db.exec(schema)
})

after(async () => {
  await db?.close()
})

test('schema applies cleanly and enables RLS on every table', async () => {
  const { rows } = await db.query<{ relname: string; rls: boolean }>(`
    select c.relname, c.relrowsecurity as rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
  `)
  const byName = new Map(rows.map((row) => [row.relname, row.rls]))
  for (const table of TABLES) {
    assert.equal(byName.get(table), true, `${table} must have RLS enabled`)
  }

  const policies = await db.query<{ count: number }>(
    "select count(*)::int as count from pg_policies where schemaname = 'public'",
  )
  assert.equal(policies.rows[0].count, 0, 'RLS must be deny-by-default (no policies)')
})

test('browser roles are denied while service_role keeps full access', async () => {
  for (const table of TABLES) {
    const { rows } = await db.query<{
      anon: boolean
      authenticated: boolean
      service: boolean
    }>(
      `select
         has_table_privilege('anon', '${table}', 'SELECT') as anon,
         has_table_privilege('authenticated', '${table}', 'SELECT') as authenticated,
         has_table_privilege('service_role', '${table}', 'SELECT')
           and has_table_privilege('service_role', '${table}', 'INSERT')
           and has_table_privilege('service_role', '${table}', 'UPDATE')
           and has_table_privilege('service_role', '${table}', 'DELETE') as service`,
    )
    assert.deepEqual(rows[0], { anon: false, authenticated: false, service: true }, table)
  }

  // Enforce it, not just the catalog: anon cannot read an existing row.
  await db.exec(
    "insert into borrowers (full_name, email) values ('RLS Test', 'rls@example.com')",
  )
  await db.exec('set role anon')
  await assert.rejects(
    () => db.query('select * from borrowers'),
    /permission denied/i,
  )
  await db.exec('reset role')

  await db.exec('set role service_role')
  const { rows } = await db.query<{ n: number }>('select count(*)::int as n from borrowers')
  await db.exec('reset role')
  assert.equal(rows[0].n, 1)
})

test('the document bucket exists and is private', async () => {
  const { rows } = await db.query<{ id: string; public: boolean }>(
    "select id, public from storage.buckets where id = 'loan-documents'",
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].public, false)
})

test('constraints and updated_at triggers are active', async () => {
  await assert.rejects(
    () =>
      db.exec(
        "insert into users (display_name, email, password_hash, role) values ('Bad', 'bad@example.com', 'x', 'owner')",
      ),
    /users_role_check|check constraint/i,
  )

  await db.exec(
    "insert into users (display_name, email, password_hash, role) values ('Ops', 'ops@example.com', 'x', 'admin')",
  )
  const beforeUpdate = await db.query<{ updated_at: string }>(
    "select updated_at::text from users where email = 'ops@example.com'",
  )
  await db.exec("update users set display_name = 'Ops Two' where email = 'ops@example.com'")
  const afterUpdate = await db.query<{ updated_at: string }>(
    "select updated_at::text from users where email = 'ops@example.com'",
  )
  assert.ok(new Date(afterUpdate.rows[0].updated_at) >= new Date(beforeUpdate.rows[0].updated_at))

  await assert.rejects(
    () =>
      db.exec(
        "insert into payment_transactions (loan_id, borrower_id, amount, status) values (999, 999, 100, 'processing')",
      ),
    /payment_transactions_status_check|check constraint|foreign key/i,
  )
})

test('ledgerly_state is a single jsonb snapshot row', async () => {
  await db.exec(
    `insert into ledgerly_state (id, version, state)
     values (1, 2, '{"version":2,"borrowers":[],"loans":[]}'::jsonb)`,
  )
  const { rows } = await db.query<{ version: number; state: { version: number } }>(
    'select version, state from ledgerly_state where id = 1',
  )
  assert.equal(rows[0].version, 2)
  assert.equal(rows[0].state.version, 2)

  await assert.rejects(
    () => db.exec(`insert into ledgerly_state (id, version, state) values (2, 2, '{}'::jsonb)`),
    /ledgerly_state_id_check|check constraint/i,
  )
})
