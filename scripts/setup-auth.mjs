import { randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Generates the session/backend secrets in `.env` and can provision the seeded
 * administrator. Existing lines (comments, unrelated variables) are preserved;
 * only the keys managed here are replaced or appended.
 */
const envPath = resolve('.env')
const existing = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''

const managed = new Map()
const current = new Map()
for (const line of existing.split(/\r?\n/)) {
  const match = line.match(/^([A-Z][A-Z0-9_]*)=/)
  if (match) current.set(match[1], line.slice(match[1].length + 1))
}

managed.set('SESSION_SECRET', current.get('SESSION_SECRET') || randomBytes(48).toString('base64url'))
managed.set('BACKEND_API_TOKEN', current.get('BACKEND_API_TOKEN') || randomBytes(48).toString('base64url'))

/**
 * Optional: provision the seeded administrator.
 * Usage: npm run auth:setup -- admin@example.com "A-strong-password-1"
 * Passwords are stored only as salts + scrypt hashes, never in plain text.
 */
const [adminEmail, adminPassword] = process.argv.slice(2)
if (adminEmail && adminPassword) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(adminEmail)) {
    console.error('Please provide a valid administrator email address.')
    process.exit(1)
  }
  if (adminPassword.length < 12) {
    console.error('The administrator password must be at least 12 characters long.')
    process.exit(1)
  }
  if (
    !/[a-z]/.test(adminPassword) ||
    !/[A-Z]/.test(adminPassword) ||
    !/[0-9]/.test(adminPassword) ||
    !/[^A-Za-z0-9]/.test(adminPassword)
  ) {
    console.error('The administrator password must include upper case, lower case, a number and a symbol.')
    process.exit(1)
  }
  const salt = randomBytes(16)
  const derived = scryptSync(adminPassword, salt, 64)
  managed.set('ADMIN_EMAIL', adminEmail.trim().toLowerCase())
  // Escape `$` so Next's dotenv-expand does not treat hash segments as variables.
  managed.set(
    'ADMIN_PASSWORD_HASH',
    `scrypt\\$${salt.toString('hex')}\\$${derived.toString('hex')}`,
  )
  console.log(`Administrator credentials written for ${adminEmail.trim().toLowerCase()}.`)
}

const lines = existing ? existing.split(/\r?\n/) : []
if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()

const seen = new Set()
const updated = lines.map((line) => {
  const match = line.match(/^([A-Z][A-Z0-9_]*)=/)
  if (!match || !managed.has(match[1])) return line
  const key = match[1]
  if (seen.has(key)) return ''
  seen.add(key)
  return `${key}=${managed.get(key)}`
})
for (const [key, value] of managed) {
  if (!seen.has(key)) updated.push(`${key}=${value}`)
}

writeFileSync(envPath, `${updated.join('\n').replace(/\n+$/, '')}\n`, { mode: 0o600 })
console.log('Secrets are ready in root .env. Keep this file private and never commit it.')
