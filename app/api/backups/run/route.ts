import { NextResponse } from 'next/server'
import { BackupError, backupsDir, runManualBackup } from '@/lib/backup-archive'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Saves a backup into the local Backups folder (no download prompt). */
export async function POST(request: Request) {
  const auth = await requireApiSession('admin')
  if (auth.response) return auth.response

  try {
    const entry = await runManualBackup()

    getStore().audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'backup.create',
      target: `backup:${entry.name}`,
      detail: `Created a local backup (${entry.bytes} bytes) in ${backupsDir()}.`,
      ipHash: requestFingerprint(request),
    })

    return NextResponse.json({ ok: true, backup: entry, folder: backupsDir() })
  } catch (error) {
    const message = error instanceof BackupError ? error.message : 'The backup could not be created.'
    const status = error instanceof BackupError ? error.statusCode : 500
    return NextResponse.json({ error: message }, { status })
  }
}
