import { NextResponse } from 'next/server'
import { canAccessLoan, canModifyLoanData } from '@/lib/auth'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ loanId: string }> }) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const { loanId } = await params
  try {
    const id = Number(loanId)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Invalid loan ID' }, { status: 400 })
    }
    const store = getStore()
    const loan = store.getLoanById(id)
    if (!loan) return NextResponse.json({ error: 'Loan not found.' }, { status: 404 })
    if (!canAccessLoan(auth.session, loan)) {
      return NextResponse.json({ error: 'You cannot access this loan.' }, { status: 403 })
    }
    return NextResponse.json({ documents: store.listDocuments(id) })
  } catch (err) {
    if (err instanceof StoreError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Failed to list documents' }, { status: 500 })
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ loanId: string }> }) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response
  if (!canModifyLoanData(auth.session.role)) {
    return NextResponse.json({ error: 'Your role has read-only access.' }, { status: 403 })
  }

  const { loanId } = await params
  try {
    const id = Number(loanId)
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'Invalid loan ID' }, { status: 400 })
    }

    const store = getStore()
    const loan = store.getLoanById(id)
    if (!loan) return NextResponse.json({ error: 'Loan not found.' }, { status: 404 })
    if (!canAccessLoan(auth.session, loan)) {
      return NextResponse.json({ error: 'You cannot upload documents to this loan.' }, { status: 403 })
    }

    const formData = await request.formData()
    const file = formData.get('file')
    const category = String(formData.get('category') || 'other')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }
    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json({ error: 'File exceeds the 10 MB limit.' }, { status: 413 })
    }

    const content = new Uint8Array(await file.arrayBuffer())
    const document = store.uploadDocument({
      loanId: id,
      fileName: file.name || 'document.pdf',
      mimeType: file.type || 'application/octet-stream',
      content,
      category,
    })

    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'document.upload',
      target: `loan:${id}`,
      detail: `Uploaded ${document.fileName} as ${document.category}.`,
      ipHash: requestFingerprint(request),
    })

    return NextResponse.json({ document }, { status: 201 })
  } catch (err) {
    if (err instanceof StoreError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Document upload failed' }, { status: 500 })
  }
}
