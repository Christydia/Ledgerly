import { NextResponse } from 'next/server'
import {
  BackupError,
  RETENTION_OPTIONS,
  backupsDir,
  getBackupSettings,
  listBackupArchives,
  setRetentionDays,
  storeFile,
} from '@/lib/backup-archive'
import { fileSize, getDataDir } from '@/lib/persistence'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Backup status for the admin Settings page. */
export async function GET() {
  const auth = await requireApiSession('admin')
  if (auth.response) return auth.response

  const settings = getBackupSettings()
  const backups = listBackupArchives()

  return NextResponse.json({
    folder: backupsDir(),
    dataDir: getDataDir(),
    retentionDays: settings.retentionDays,
    retentionOptions: [...RETENTION_OPTIONS],
    totalBackups: backups.length,
    backups: backups.slice(0, 12),
    latest: backups[0] ?? null,
    storeBytes: fileSize(storeFile()),
  })
}

/** Change how many days of automatic backups are kept (7 or 30). */
export async function PATCH(request: Request) {
  const auth = await requireApiSession('admin')
  if (auth.response) return auth.response

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  try {
    const settings = setRetentionDays((body as { retentionDays?: unknown }).retentionDays)
    getStore().audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'backup.retention',
      target: 'settings:backups',
      detail: `Automatic backup retention set to ${settings.retentionDays} days.`,
      ipHash: requestFingerprint(request),
    })
    return NextResponse.json({ ok: true, ...settings })
  } catch (error) {
    if (error instanceof BackupError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    return NextResponse.json({ error: 'Could not save the retention setting.' }, { status: 500 })
  }
}
