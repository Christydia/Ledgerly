import { NextResponse } from 'next/server'
import { BackupError, restoreBackupArchive } from '@/lib/backup-archive'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore, reloadStore } from '@/lib/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_UPLOAD_BYTES = 512 * 1024 * 1024

/**
 * Replaces the local store and uploads from a Ledgerly .zip. The current data
 * is archived first, so a wrong file is recoverable. Admin-only.
 */
export async function POST(request: Request) {
  const auth = await requireApiSession('admin')
  if (auth.response) return auth.response

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: 'Send the backup as a multipart form upload.' }, { status: 400 })
  }

  const file = form.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Choose a .zip backup to restore.' }, { status: 400 })
  }
  if (file.size === 0) {
    return NextResponse.json({ error: 'The chosen backup is empty.' }, { status: 400 })
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: 'The backup is larger than the 512 MB limit.' }, { status: 413 })
  }

  try {
    const result = await restoreBackupArchive(Buffer.from(await file.arrayBuffer()))

    // The files on disk are the source of truth again; drop the in-memory copy
    // so the very next request reads the restored data.
    reloadStore()

    getStore().audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'backup.restore',
      target: `backup:${file.name.slice(0, 120)}`,
      detail:
        `Restored a backup (${result.uploadFiles} documents, ${result.storeBytes} bytes of store). ` +
        `Pre-restore snapshot: ${result.snapshot ?? 'none'}.`,
      ipHash: requestFingerprint(request),
    })

    return NextResponse.json({
      ok: true,
      restored: {
        uploadFiles: result.uploadFiles,
        storeBytes: result.storeBytes,
      },
      snapshot: result.snapshot,
    })
  } catch (error) {
    const message =
      error instanceof BackupError ? error.message : 'The backup could not be restored.'
    const status = error instanceof BackupError ? error.statusCode : 500
    return NextResponse.json({ error: message }, { status })
  }
}
