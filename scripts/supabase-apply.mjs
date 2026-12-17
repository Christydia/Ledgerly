/**
 * Apply supabase/schema.sql to a hosted Supabase project.
 *
 * Usage:
 *   npm run supabase:apply
 *
 * Requires:
 *   SUPABASE_ACCESS_TOKEN  Personal access token (https://supabase.com/dashboard/account/tokens)
 *   SUPABASE_PROJECT_REF   Project ref, or SUPABASE_URL=https://<ref>.supabase.co
 *
 * The script uses the Management API query endpoint, so it needs no database
 * password and no local psql/Docker installation. It is safe to re-run: the
 * schema is idempotent.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fail, loadEnv, requireEnv, resolveProjectRef } from './supabase-env.mjs'

loadEnv()

const { SUPABASE_ACCESS_TOKEN } = requireEnv(['SUPABASE_ACCESS_TOKEN'])
const projectRef = resolveProjectRef()
if (!projectRef) {
  fail(
    'Set SUPABASE_PROJECT_REF (or SUPABASE_URL=https://<ref>.supabase.co) so the project can be identified.',
  )
}

const schemaPath = resolve(process.cwd(), 'supabase', 'schema.sql')
const sql = readFileSync(schemaPath, 'utf8').trim()
if (!sql) fail(`No SQL found in ${schemaPath}.`)

console.log(`Applying supabase/schema.sql to project ${projectRef}…`)

const response = await fetch(
  `https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/database/query`,
  {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SUPABASE_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query: sql }),
  },
)

const raw = await response.text()
let body = null
try {
  body = raw ? JSON.parse(raw) : null
} catch {
  body = null
}

if (!response.ok) {
  console.error(`\nSupabase rejected the schema (HTTP ${response.status}):`)
  console.error(body?.message || raw || 'No response body.')
  process.exit(1)
}

if (Array.isArray(body) && body.length > 0) {
  console.log(`Applied. Last statement returned ${body.length} row(s).`)
} else {
  console.log('Applied. Schema is up to date.')
}
console.log('Next: npm run supabase:check')
