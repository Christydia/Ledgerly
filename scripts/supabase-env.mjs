/**
 * Shared helpers for the Supabase tooling scripts.
 *
 * Next.js loads .env files automatically; plain Node scripts do not, so read
 * them here. Values already present in the environment win.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

function parseEnvFile(path) {
  const values = {}
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const separator = line.indexOf('=')
    if (separator < 1) continue
    const key = line.slice(0, separator).trim()
    let value = line.slice(separator + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values[key] = value
  }
  return values
}

/** Load .env.local then .env (later files win) without overwriting real env vars. */
export function loadEnv() {
  const files = ['.env.local', '.env', '.env.development.local', '.env.development']
  for (const name of files) {
    const path = resolve(process.cwd(), name)
    if (!existsSync(path)) continue
    const values = parseEnvFile(path)
    for (const [key, value] of Object.entries(values)) {
      if (process.env[key] === undefined) process.env[key] = value
    }
  }
}

export function requireEnv(names) {
  const missing = names.filter((name) => !(process.env[name] || '').trim())
  if (missing.length > 0) {
    console.error(
      `\nMissing environment variable${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.\n` +
        'Add them to .env.local (see .env.example) or export them in this shell.\n',
    )
    process.exit(1)
  }
  return Object.fromEntries(names.map((name) => [name, process.env[name].trim()]))
}

/** Resolve the project ref from SUPABASE_PROJECT_REF or a https://<ref>.supabase.co URL. */
export function resolveProjectRef() {
  const explicit = (process.env.SUPABASE_PROJECT_REF || '').trim()
  if (explicit) return explicit
  const url = (process.env.SUPABASE_URL || '').trim()
  const match = url.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co\/?$/i)
  return match ? match[1] : ''
}

export function normalizeBaseUrl() {
  return (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '')
}

export function fail(message) {
  console.error(`\n${message}\n`)
  process.exit(1)
}
