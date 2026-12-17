import { BackupError, createBackupArchive } from '@/lib/backup-archive'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Streams one .zip containing the ledger store plus every uploaded document,
 * ready to be saved to a USB drive or a synced OneDrive/Google Drive folder.
 */
export async function GET(request: Request) {
  const auth = await requireApiSession('admin')
  if (auth.response) return auth.response

  try {
    const archive = await createBackupArchive({ kind: 'manual' })

    getStore().audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'backup.download',
      target: 'backup:download',
      detail: `Downloaded a backup archive (${archive.manifest.uploadFiles} documents, ${archive.buffer.byteLength} bytes).`,
      ipHash: requestFingerprint(request),
    })

    return new Response(new Uint8Array(archive.buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${archive.fileName}"`,
        'Content-Length': String(archive.buffer.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    const message = error instanceof BackupError ? error.message : 'The backup could not be created.'
    const status = error instanceof BackupError ? error.statusCode : 500
    return Response.json({ error: message }, { status })
  }
}
