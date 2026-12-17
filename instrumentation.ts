/**
 * Runs once per server process, before the first request.
 *
 * The only job today is starting the daily backup scheduler. Keeping it here
 * means backups happen whether or not anyone opens the Settings page, and the
 * web app and the Windows desktop build behave identically.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  if (process.env.NEXT_PHASE === 'phase-production-build') return

  const { startBackupScheduler } = await import('./lib/backup-archive')
  startBackupScheduler()
}
