import * as assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'

const root = resolve(import.meta.dirname, '..')
const script = join(root, 'scripts', 'supabase-sync.mjs')
const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ledgerly-sync-'))
  dirs.push(dir)
  return dir
}

function run(command: string, directory: string, env: Record<string, string | undefined> = {}) {
  // Strip every Supabase variable so the tests prove the offline path works
  // with zero credentials, exactly like a fresh checkout.
  const clean: Record<string, string | undefined> = { ...process.env, LEDGERLY_DATA_DIR: directory }
  for (const key of Object.keys(clean)) {
    if (key.startsWith('SUPABASE_')) delete clean[key]
  }
  return spawnSync(process.execPath, [script, command], {
    // Run inside the temp dir so no .env file in the repo can inject credentials:
    // this proves the scripts behave with a truly empty environment.
    cwd: directory,
    env: { ...clean, ...env } as unknown as NodeJS.ProcessEnv,
    encoding: 'utf8',
  })
}

function validSnapshot() {
  return {
    version: 2,
    savedAt: '2026-12-11T00:00:00.000Z',
    borrowers: [{ id: 1 }],
    loans: [],
    payments: [],
    documents: [],
    users: [],
    auditLogs: [],
    fraudAlerts: [],
    paymentTransactions: [],
    paymentRefunds: [],
    paymentWebhookEvents: [],
    counters: { borrower: 1, loan: 0, payment: 0, document: 0, user: 0 },
  }
}

function writeStore(directory: string, value: unknown) {
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'ledgerly-store.json'), JSON.stringify(value))
}

test('verify validates a store offline and never needs Supabase credentials', () => {
  const directory = dataDir()
  writeStore(directory, validSnapshot())

  const result = run('verify', directory)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /valid and safe to mirror/)
  assert.match(result.stdout, /No network calls were made/)
  assert.doesNotMatch(result.stderr, /Missing environment variables/)
})

test('verify refuses a corrupt snapshot instead of pushing it', () => {
  const directory = dataDir()
  writeStore(directory, { version: 2, borrowers: [] })

  const result = run('verify', directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Refusing to use the local store/)
  assert.match(result.stderr, /loans/)
})

test('verify reports a missing store without touching anything', () => {
  const directory = dataDir()

  const result = run('verify', directory)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /No local store/)
})

test('remote commands fail fast and clearly when credentials are absent', () => {
  const directory = dataDir()
  writeStore(directory, validSnapshot())

  for (const command of ['status', 'push', 'pull']) {
    const result = run(command, directory)
    assert.equal(result.status, 1, `${command} should exit 1`)
    assert.match(result.stderr, /Missing environment variable/)
    assert.match(result.stderr, /SUPABASE_URL/)
  }
})

test('an unknown command is rejected before any work happens', () => {
  const result = run('deploy', dataDir())
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Unknown command/)
})
