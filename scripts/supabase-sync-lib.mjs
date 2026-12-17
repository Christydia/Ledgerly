/**
 * Pure helpers for the Supabase snapshot sync, kept separate from the CLI so
 * they can be unit tested without network access.
 */
import { createHash } from 'node:crypto'

/** Collections the store refuses to boot without. */
export const CORE_COLLECTIONS = [
  'borrowers',
  'loans',
  'payments',
  'documents',
  'users',
  'auditLogs',
  'fraudAlerts',
]

/** Optional collections added in state version 2. */
export const V2_COLLECTIONS = [
  'paymentTransactions',
  'paymentRefunds',
  'paymentWebhookEvents',
  'disbursements',
  'notifications',
]

/** Must match STATE_VERSION in lib/store.ts. */
export const STATE_VERSION = 2

/** Deterministic JSON: object keys sorted recursively, arrays keep their order. */
export function canonicalJson(value) {
  return JSON.stringify(sortValue(value))
}

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortValue(value[key])]),
    )
  }
  return value
}

export function stateHash(state) {
  return createHash('sha256').update(canonicalJson(state)).digest('hex')
}

/**
 * Validate a snapshot before it is pushed or written back to disk.
 * Returns { ok: true } or { ok: false, error } instead of throwing so the CLI
 * can print a helpful message.
 */
export function validateState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Snapshot is not a JSON object.' }
  }
  if (!Number.isInteger(raw.version) || raw.version < 1) {
    return { ok: false, error: 'Snapshot has no valid version number.' }
  }
  if (raw.version > STATE_VERSION) {
    return {
      ok: false,
      error: `Snapshot version ${raw.version} is newer than this app supports (${STATE_VERSION}).`,
    }
  }
  for (const key of CORE_COLLECTIONS) {
    if (!Array.isArray(raw[key])) {
      return { ok: false, error: `Snapshot is missing the "${key}" collection.` }
    }
  }
  for (const key of V2_COLLECTIONS) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) {
      return { ok: false, error: `Snapshot collection "${key}" must be an array.` }
    }
  }
  return { ok: true }
}

export function toRemoteRow(state) {
  return {
    id: 1,
    version: state.version,
    saved_at: state.savedAt || new Date().toISOString(),
    state,
  }
}

export function summarise(state) {
  return {
    savedAt: state.savedAt || null,
    borrowers: state.borrowers?.length ?? 0,
    loans: state.loans?.length ?? 0,
    payments: state.payments?.length ?? 0,
    documents: state.documents?.length ?? 0,
    users: state.users?.length ?? 0,
    paymentTransactions: state.paymentTransactions?.length ?? 0,
  }
}
