import { NextResponse } from 'next/server'
import { canAccessLoan, canModifyLoanData } from '@/lib/auth'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ docId: string }> }) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const { docId } = await params
  try {
    const id = Number(docId)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Invalid document ID' }, { status: 400 })
    }

    const store = getStore()
    const document = store.getDocumentById(id)
    if (!document) return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    if (!canAccessLoan(auth.session, document)) {
      return NextResponse.json({ error: 'You cannot access this document.' }, { status: 403 })
    }

    const { meta, content } = store.downloadDocument(id)
    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'document.download',
      target: `document:${id}`,
      detail: `Downloaded ${meta.fileName} for loan ${document.loanId}.`,
      ipHash: requestFingerprint(request),
    })

    return new Response(Buffer.from(content), {
      status: 200,
      headers: {
        'Content-Type': meta.mimeType || 'application/octet-stream',
        'Content-Disposition': `inline; filename="${meta.fileName.replace(/"/g, '')}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    if (err instanceof StoreError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Document not found' }, { status: 500 })
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ docId: string }> }) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response
  if (!canModifyLoanData(auth.session.role)) {
    return NextResponse.json({ error: 'Your role has read-only access.' }, { status: 403 })
  }

  const { docId } = await params
  try {
    const id = Number(docId)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Invalid document ID' }, { status: 400 })
    }

    const store = getStore()
    const document = store.getDocumentById(id)
    if (!document) return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    if (!canAccessLoan(auth.session, document)) {
      return NextResponse.json({ error: 'You cannot delete this document.' }, { status: 403 })
    }

    store.deleteDocument(id)
    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'document.delete',
      target: `document:${id}`,
      detail: `Deleted ${document.fileName} from loan ${document.loanId}.`,
      ipHash: requestFingerprint(request),
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof StoreError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Failed to delete document' }, { status: 500 })
  }
}
