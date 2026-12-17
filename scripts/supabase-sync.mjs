/**
 * Mirror the file store to/from Supabase without changing runtime behaviour.
 *
 * Usage (the app itself keeps using LEDGERLY_DATA_DIR):
 *   npm run supabase:verify   offline: validate the local snapshot, no network
 *   npm run supabase:push     upload data/ledgerly-store.json to ledgerly_state
 *   npm run supabase:pull     restore ledgerly_state over the local file (backs up first)
 *   npm run supabase:status   compare local and remote snapshots
 *
 * `verify` needs no credentials and never writes anything, so it is safe to run
 * while the app is up. `push`/`pull`/`status` require SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY. The app must be stopped for `pull`; stop it for
 * `push` too if you want a byte-for-byte consistent snapshot. Pass `--force` to
 * override the concurrent-write guard on `pull`.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fail, loadEnv, normalizeBaseUrl, requireEnv } from './supabase-env.mjs'
import { stateHash, summarise, toRemoteRow, validateState } from './supabase-sync-lib.mjs'

loadEnv()

const args = process.argv.slice(2)
const force = args.includes('--force')
const command = (args.find((arg) => !arg.startsWith('--')) || 'status').toLowerCase()
if (!['push', 'pull', 'status', 'verify'].includes(command)) {
  fail(`Unknown command "${command}". Use verify, status, push or pull.`)
}

// `verify` is deliberately offline: it validates the local snapshot and the
// JSONB round-trip without a project, so it can never touch the running app.
const needsRemote = command !== 'verify'
const remoteEnv = needsRemote ? requireEnv(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) : null
const SUPABASE_SERVICE_ROLE_KEY = remoteEnv?.SUPABASE_SERVICE_ROLE_KEY ?? ''
const baseUrl = needsRemote ? normalizeBaseUrl() : '(offline)'
const dataDir = (process.env.LEDGERLY_DATA_DIR || '').trim()
  ? resolve(process.env.LEDGERLY_DATA_DIR.trim())
  : resolve(process.cwd(), 'data')
const stateFile = join(dataDir, 'ledgerly-store.json')
const backupDir = join(dataDir, 'backups', 'manual')

function storeMtimeMs() {
  try {
    return statSync(stateFile).mtimeMs
  } catch {
    return null
  }
}

function readLocal() {
  if (!existsSync(stateFile)) {
    fail(
      `No local store at ${stateFile}.\n` +
        'Start the app once (or unset LEDGERLY_DATA_DIR) so it creates the seeded store.',
    )
  }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(stateFile, 'utf8'))
  } catch (error) {
    fail(`Could not parse ${stateFile}: ${error.message}`)
  }
  const validation = validateState(parsed)
  if (!validation.ok) fail(`Refusing to use the local store: ${validation.error}`)
  return parsed
}

function writeLocal(state) {
  mkdirSync(dataDir, { recursive: true })
  if (existsSync(stateFile)) {
    mkdirSync(backupDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backup = join(backupDir, `ledgerly-${stamp}.json`)
    copyFileSync(stateFile, backup)
    console.log(`Backed up the current store to ${backup}`)
  }
  const temp = `${stateFile}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, stateFile)
  console.log(`Wrote ${stateFile}`)
}

async function remoteFetch(path, init = {}) {
  const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      Accept: 'application/json',
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(20_000),
  })
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  return { response, body, text }
}

function explainMissingTable() {
  return (
    'The ledgerly_state table does not exist yet.\n' +
    'Run "npm run supabase:apply" (or paste supabase/schema.sql in the SQL editor).'
  )
}

async function push() {
  const state = readLocal()
  const mtimeBefore = storeMtimeMs()
  const row = toRemoteRow(state)
  const { response, text } = await remoteFetch(
    'ledgerly_state?on_conflict=id',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(row),
    },
  )

  if (!response.ok) {
    if (response.status === 404 || /ledgerly_state|schema cache/i.test(text)) {
      fail(explainMissingTable())
    }
    fail(`Supabase rejected the snapshot (HTTP ${response.status}): ${text.slice(0, 300)}`)
  }

  console.log('Pushed snapshot to Supabase ledgerly_state:')
  console.log(`  savedAt ${row.saved_at}`)
  console.log(`  sha256  ${stateHash(state).slice(0, 16)}…`)
  console.table(summarise(state))
  if (storeMtimeMs() !== mtimeBefore) {
    console.error(
      '\nWarning: the local store changed while pushing. Run "npm run supabase:push" again for the newest snapshot.',
    )
  }
}

async function pull() {
  const mtimeBefore = storeMtimeMs()
  const { response, body, text } = await remoteFetch(
    'ledgerly_state?id=eq.1&select=version,saved_at,state',
  )

  if (!response.ok) {
    if (response.status === 404 || /ledgerly_state|schema cache/i.test(text)) {
      fail(explainMissingTable())
    }
    fail(`Supabase rejected the read (HTTP ${response.status}): ${text.slice(0, 300)}`)
  }
  const row = Array.isArray(body) ? body[0] : null
  if (!row) {
    fail('No snapshot in Supabase yet. Run "npm run supabase:push" first.')
  }

  const state = row.state
  const validation = validateState(state)
  if (!validation.ok) fail(`Refusing to restore the remote snapshot: ${validation.error}`)

  console.log('Pulled snapshot from Supabase ledgerly_state:')
  console.table(summarise(state))
  console.log('Stop the app before continuing: a running process would overwrite this file.')
  if (storeMtimeMs() !== mtimeBefore && !force) {
    fail(
      'The local store changed while pulling, so the app is probably still running.\n' +
        'Stop the dev server and run "npm run supabase:pull" again, or pass --force to overwrite.',
    )
  }
  writeLocal(state)
}

/**
 * Offline pre-flight: proves the local store validates and survives the same
 * JSON serialisation Supabase applies to the jsonb column. Writes nothing.
 */
function verify() {
  const state = readLocal()
  const row = toRemoteRow(state)
  const roundTrip = JSON.parse(JSON.stringify(row.state))
  const validation = validateState(roundTrip)
  if (!validation.ok) {
    fail(`The snapshot would not survive a JSONB round-trip: ${validation.error}`)
  }

  console.log('Local store is valid and safe to mirror:')
  console.log(`  file    ${stateFile}`)
  console.log(`  savedAt ${state.savedAt}`)
  console.log(`  sha256  ${stateHash(state).slice(0, 16)}…`)
  console.table(summarise(state))
  console.log('No network calls were made and nothing was written.')
}

async function status() {
  const local = existsSync(stateFile) ? readLocal() : null
  const { response, body, text } = await remoteFetch(
    'ledgerly_state?id=eq.1&select=version,saved_at,state',
  )

  if (!response.ok) {
    if (response.status === 404 || /ledgerly_state|schema cache/i.test(text)) {
      fail(explainMissingTable())
    }
    fail(`Supabase rejected the read (HTTP ${response.status}): ${text.slice(0, 300)}`)
  }

  const row = Array.isArray(body) ? body[0] : null
  const remote = row?.state ?? null
  const localHash = local ? stateHash(local) : null
  const remoteHash = remote ? stateHash(remote) : null

  console.log('Ledgerly snapshot status')
  console.log(`  local   ${local ? `${localHash.slice(0, 16)}…  ${local.savedAt}` : 'missing'}`)
  console.log(
    `  remote  ${remote ? `${remoteHash.slice(0, 16)}…  ${remote.savedAt}` : 'missing'}`,
  )

  if (!local && !remote) {
    fail('No local or remote snapshot exists yet.')
  }
  if (local && remote && localHash === remoteHash) {
    console.log('  result  in sync')
    return
  }
  if (local && !remote) {
    fail('Remote snapshot is missing. Run "npm run supabase:push".')
  }
  if (!local && remote) {
    fail('Local store is missing. Run "npm run supabase:pull" to restore it.')
  }
  fail('Local and remote snapshots differ. Push or pull to reconcile them.')
}

console.log(
  `Ledgerly · Supabase snapshot sync (${command})\n${
    needsRemote ? `Project: ${baseUrl}` : 'Offline validation · no Supabase calls'
  }\n`,
)

if (command === 'verify') verify()
else if (command === 'push') await push()
else if (command === 'pull') await pull()
else await status()
