import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canonicalJson,
  stateHash,
  summarise,
  toRemoteRow,
  validateState,
} from '../scripts/supabase-sync-lib.mjs'

function snapshot(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    version: 2,
    savedAt: '2026-12-11T00:00:00.000Z',
    borrowers: [],
    loans: [],
    payments: [],
    documents: [],
    users: [],
    auditLogs: [],
    fraudAlerts: [],
    paymentTransactions: [],
    paymentRefunds: [],
    paymentWebhookEvents: [],
    counters: { borrower: 0, loan: 0, payment: 0, document: 0, user: 0 },
    ...overrides,
  }
}

test('canonical JSON and hashes are stable regardless of key order', () => {
  const a = { b: 2, a: { d: 4, c: 3 } }
  const b = { a: { c: 3, d: 4 }, b: 2 }
  assert.equal(canonicalJson(a), canonicalJson(b))
  assert.equal(stateHash(a), stateHash(b))
  assert.notEqual(stateHash(a), stateHash({ ...a, b: 3 }))
})

test('validateState accepts current and legacy-compatible snapshots', () => {
  assert.deepEqual(validateState(snapshot()), { ok: true })

  const legacy = snapshot({ version: 1 })
  delete legacy.paymentTransactions
  assert.deepEqual(validateState(legacy), { ok: true })
})

test('validateState rejects corrupt, incomplete and newer snapshots', () => {
  assert.equal(validateState(null).ok, false)
  assert.equal(validateState([]).ok, false)
  assert.equal(validateState(snapshot({ version: 99 })).ok, false)

  const missing = snapshot()
  delete missing.loans
  const missingResult = validateState(missing)
  assert.equal(missingResult.ok, false)
  assert.match(String(missingResult.error), /loans/)

  assert.equal(validateState(snapshot({ paymentTransactions: 'nope' })).ok, false)
})

test('remote rows use the singleton key and the snapshot summary counts records', () => {
  const state = snapshot({
    borrowers: [{ id: 1 }, { id: 2 }],
    loans: [{ id: 1 }],
    paymentTransactions: [{ id: 1 }, { id: 2 }, { id: 3 }],
  })
  const row = toRemoteRow(state)
  assert.equal(row.id, 1)
  assert.equal(row.version, 2)
  assert.equal(row.saved_at, state.savedAt)
  assert.equal(row.state, state)

  assert.deepEqual(summarise(state), {
    savedAt: state.savedAt,
    borrowers: 2,
    loans: 1,
    payments: 0,
    documents: 0,
    users: 0,
    paymentTransactions: 3,
  })
})
