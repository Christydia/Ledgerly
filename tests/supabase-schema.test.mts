import * as assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const schemaPath = join(process.cwd(), 'supabase', 'schema.sql')
const migrationsDir = join(process.cwd(), 'supabase', 'migrations')
const schema = readFileSync(schemaPath, 'utf8')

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

test('the canonical schema and the CLI migration never drift', () => {
  const migrations = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql'))
  assert.equal(migrations.length, 1, 'expected exactly one baseline migration')
  const migration = readFileSync(join(migrationsDir, migrations[0]), 'utf8')
  assert.equal(
    migration.replace(/\r\n/g, '\n'),
    schema.replace(/\r\n/g, '\n'),
    'copy supabase/schema.sql over the migration file after edits',
  )
})

test('every Ledgerly table is created with RLS enabled', () => {
  for (const table of TABLES) {
    assert.match(
      schema,
      new RegExp(`create table if not exists ${table}\\b`),
      `${table} must be created by the schema`,
    )
  }
  assert.match(schema, /alter table %I enable row level security/)
  for (const table of TABLES) {
    assert.ok(
      schema.includes(`'${table}'`),
      `${table} must be listed in the RLS/grant loop`,
    )
  }
})

test('browser roles lose all access while service_role keeps full DML', () => {
  assert.match(schema, /revoke all on table %I from public, anon, authenticated/)
  assert.match(schema, /grant all on table %I to service_role/)
  assert.match(schema, /revoke all on sequence %I from public, anon, authenticated/)
  assert.doesNotMatch(schema, /create policy/i, 'Ledgerly uses deny-by-default RLS')
})

test('payment and document columns match the application records', () => {
  for (const column of [
    'gateway_payment_id',
    'verification_status',
    'review_note',
    'reviewed_by',
    'reviewed_at',
    'sha256',
    'manual_review',
    'risk_flags',
    'dedupe_key',
    'refunded_amount',
    'event_id',
  ]) {
    assert.ok(schema.includes(column), `schema must define ${column}`)
  }
  assert.match(schema, /check \(status in \('created', 'paid', 'failed', 'refunded'\)\)/)
  assert.match(
    schema,
    /check \(verification_status in \('pending', 'verified', 'rejected'\)\)/,
  )
})

test('the document bucket is created private', () => {
  assert.match(schema, /values \('loan-documents', 'loan-documents', false\)/)
  assert.match(schema, /on conflict \(id\) do update set public = false/)
})
