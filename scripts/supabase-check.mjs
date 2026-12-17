/**
 * Verify a hosted Supabase project is ready for Ledgerly.
 *
 * Usage:
 *   npm run supabase:check
 *
 * Requires:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 * Optional:
 *   SUPABASE_ANON_KEY       verifies browser roles are denied
 *   SUPABASE_ACCESS_TOKEN   runs SQL introspection for RLS/grants/policies
 *   SUPABASE_PROJECT_REF    overrides the ref derived from SUPABASE_URL
 *
 * Exits 0 only when every check passes.
 */
import { fail, loadEnv, normalizeBaseUrl, requireEnv, resolveProjectRef } from './supabase-env.mjs'

loadEnv()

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

const env = requireEnv(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'])
const baseUrl = normalizeBaseUrl()
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY
const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim()
const accessToken = (process.env.SUPABASE_ACCESS_TOKEN || '').trim()
const projectRef = resolveProjectRef()

const results = []
function record(ok, label, detail = '') {
  results.push({ ok, label, detail })
  console.log(`${ok ? '  ok  ' : ' FAIL '}  ${label}${detail ? ` — ${detail}` : ''}`)
}

async function rest(path, key) {
  const response = await fetch(`${baseUrl}/rest/v1/${path}`, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
    },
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

console.log(`\nLedgerly · Supabase readiness check\nProject: ${baseUrl}\n`)

// 1. Service role can read every table.
const missing = []
for (const table of TABLES) {
  const { response, body, text } = await rest(`${table}?select=*&limit=1`, serviceKey)
  if (response.ok) {
    record(true, `service_role can read ${table}`)
    continue
  }
  const message = body?.message || body?.error || text.slice(0, 160) || `HTTP ${response.status}`
  if (response.status === 404 || /does not exist|schema cache/i.test(message)) {
    missing.push(table)
    record(false, `service_role can read ${table}`, 'missing table')
  } else {
    record(false, `service_role can read ${table}`, message)
  }
}

if (missing.length > 0) {
  console.log(
    `\n${missing.length} table(s) missing. Run "npm run supabase:apply" to create/upgrade the schema.`,
  )
}

// 2. Browser roles must be denied at the REST layer.
if (anonKey) {
  for (const table of TABLES) {
    const { response, body, text } = await rest(`${table}?select=*&limit=1`, anonKey)
    const denied = !response.ok
    const message = body?.message || text.slice(0, 160)
    record(denied, `anon cannot read ${table}`, denied ? `HTTP ${response.status}` : 'READ ALLOWED')
    if (denied && response.status >= 500) {
      record(false, `anon denial is a clean auth error (${table})`, message)
    }
  }
} else {
  console.log('  skip   anon access check — set SUPABASE_ANON_KEY to verify browser denial')
}

// 3. Deep checks through the Management API when a personal access token exists.
if (accessToken && projectRef) {
  const tableList = TABLES.map((table) => `'${table}'`).join(', ')
  const sql = `
    select
      c.relname,
      c.relrowsecurity as rls_enabled,
      (select count(*) from pg_policies p
        where p.schemaname = 'public' and p.tablename = c.relname) as policy_count,
      has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
      has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated_select,
      has_table_privilege('service_role', c.oid, 'SELECT') as service_select,
      has_table_privilege('service_role', c.oid, 'INSERT') as service_insert,
      has_table_privilege('service_role', c.oid, 'UPDATE') as service_update,
      has_table_privilege('service_role', c.oid, 'DELETE') as service_delete
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname in (${tableList})
    order by c.relname
  `
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/database/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query: sql }),
    },
  )
  const text = await response.text()
  if (!response.ok) {
    record(false, 'SQL introspection', `HTTP ${response.status}: ${text.slice(0, 200)}`)
  } else {
    const rows = JSON.parse(text)
    const byTable = new Map(rows.map((row) => [row.relname, row]))
    for (const table of TABLES) {
      const row = byTable.get(table)
      if (!row) {
        record(false, `RLS/grant introspection for ${table}`, 'table not found')
        continue
      }
      record(row.rls_enabled === true, `RLS enabled on ${table}`)
      record(row.policy_count === 0, `no permissive policies on ${table}`, `${row.policy_count} policy(ies)`)
      record(!row.anon_select, `anon has no SELECT on ${table}`)
      record(!row.authenticated_select, `authenticated has no SELECT on ${table}`)
      record(
        row.service_select && row.service_insert && row.service_update && row.service_delete,
        `service_role has full DML on ${table}`,
      )
    }

    const bucketResponse = await fetch(
      `https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/database/query`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query:
            "select id, public from storage.buckets where id = 'loan-documents' limit 1",
        }),
      },
    )
    const bucketText = await bucketResponse.text()
    if (!bucketResponse.ok) {
      record(false, 'document bucket check', `HTTP ${bucketResponse.status}`)
    } else {
      const [bucket] = JSON.parse(bucketText)
      record(Boolean(bucket), 'loan-documents bucket exists')
      record(bucket?.public === false, 'loan-documents bucket is private')
    }
  }
} else {
  console.log(
    '  skip   RLS/grants/bucket introspection — set SUPABASE_ACCESS_TOKEN (and project ref) to verify',
  )
}

const failed = results.filter((result) => !result.ok)
console.log(
  `\n${results.length - failed.length}/${results.length} checks passed${
    failed.length ? `, ${failed.length} failed` : ''
  }.\n`,
)
if (failed.length > 0) {
  fail(
    'Supabase is not ready yet. Fix the failed checks above, then run this again.\n' +
      'If tables are missing: npm run supabase:apply',
  )
}
