/**
 * Reset a persisted account password (or unlock an account).
 *
 * Usage:
 *   npm run auth:reset -- user@example.com "New-Strong-Pass-1"
 *   npm run auth:reset -- --list
 *
 * The store must exist at data/ledgerly-store.json (or $LEDGERLY_DATA_DIR).
 * Stop the app first: a running process keeps state in memory and will
 * overwrite this file on its next write. A timestamped copy is written to
 * data/backups/manual/ before any change.
 */
import { randomBytes, scryptSync } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const dataDir = (process.env.LEDGERLY_DATA_DIR || '').trim()
  ? resolve(process.env.LEDGERLY_DATA_DIR.trim())
  : resolve(process.cwd(), 'data')
const stateFile = join(dataDir, 'ledgerly-store.json')

function fail(message) {
  console.error(`\n${message}\n`)
  process.exit(1)
}

function atomicWriteJson(target, value) {
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  renameSync(temp, target)
}

if (!existsSync(stateFile)) {
  fail(
    `No persisted store found at ${stateFile}.\n` +
      'Start the app once so it creates the data directory, or set LEDGERLY_DATA_DIR.',
  )
}

let state
try {
  state = JSON.parse(readFileSync(stateFile, 'utf8'))
} catch (error) {
  fail(`Could not read ${stateFile}: ${error instanceof Error ? error.message : String(error)}`)
}

const users = Array.isArray(state.users) ? state.users : []
if (users.length === 0) {
  fail('The store contains no user accounts yet. Start the app and complete first-run setup.')
}

const [emailArg, password] = process.argv.slice(2)

if (!emailArg || emailArg === '--list') {
  console.log('\nAccounts in the persisted store:\n')
  for (const user of users) {
    console.log(`  ${user.email.padEnd(32)} ${user.role}${user.lockedUntil ? '  [locked]' : ''}`)
  }
  console.log(
    '\nUsage: npm run auth:reset -- user@example.com "New-Strong-Pass-1"\n',
  )
  process.exit(emailArg === '--list' ? 0 : 1)
}

if (!password || password.length < 12) {
  fail('Provide a password of at least 12 characters.')
}
if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
  fail('Password must include upper case, lower case, a number and a symbol.')
}

const email = emailArg.trim().toLowerCase()
const user = users.find((entry) => String(entry.email).toLowerCase() === email)
if (!user) {
  fail(`No account found for ${email}. Run "npm run auth:reset -- --list" to see accounts.`)
}

mkdirSync(join(dataDir, 'backups', 'manual'), { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backup = join(dataDir, 'backups', 'manual', `ledgerly-store-${stamp}.json`)
copyFileSync(stateFile, backup)

const salt = randomBytes(16)
const derived = scryptSync(password, salt, 64)
user.passwordHash = `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
user.failedAttempts = 0
user.lockedUntil = null
state.savedAt = new Date().toISOString()

atomicWriteJson(stateFile, state)

console.log(`\nPassword reset for ${email}.`)
console.log(`Account unlocked. Previous state saved to ${backup}.`)
console.log('Start the app again and sign in with the new password.\n')
