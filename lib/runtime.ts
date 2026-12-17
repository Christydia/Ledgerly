/**
 * Runtime mode helpers.
 *
 * `APP_ENV` is the documented switch, but `NODE_ENV=production` (set by
 * `next build`/`next start`) is treated as production too. This is defence in
 * depth: forgetting `APP_ENV=production` must never seed demo credentials.
 */
export function isProductionRuntime(): boolean {
  const appEnv = (process.env.APP_ENV || '').trim().toLowerCase()
  return process.env.NODE_ENV === 'production' || appEnv === 'production'
}

/** Demo accounts and first-run helpers are only available outside production. */
export function demoAccountsEnabled(): boolean {
  return !isProductionRuntime()
}
