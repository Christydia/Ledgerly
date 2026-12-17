import { NextResponse } from 'next/server'
import { canAccessLoan } from '@/lib/auth'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

const STATUSES = new Set(['pending', 'verified', 'rejected'])

/**
 * Staff-only document verification. Customers can never change the review
 * state of their own uploads; the decision is audited with the reviewer email.
 */
export async function POST(request: Request, { params }: { params: Promise<{ docId: string }> }) {
  const auth = await requireApiSession(['admin', 'loan_officer'])
  if (auth.response) return auth.response

  const { docId } = await params
  const id = Number(docId)
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: 'Invalid document ID.' }, { status: 400 })
  }

  const body: { status?: unknown; note?: unknown } = await request
    .json()
    .catch(() => ({} as { status?: unknown; note?: unknown }))
  const status = typeof body.status === 'string' ? body.status : ''
  if (!STATUSES.has(status)) {
    return NextResponse.json({ error: 'Choose a valid verification status.' }, { status: 400 })
  }

  const store = getStore()
  const document = store.getDocumentById(id)
  if (!document) {
    return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
  }
  if (!canAccessLoan(auth.session, { borrowerId: document.borrowerId })) {
    return NextResponse.json({ error: 'You cannot review this document.' }, { status: 403 })
  }

  try {
    const updated = store.reviewDocument({
      documentId: id,
      status: status as 'pending' | 'verified' | 'rejected',
      note: typeof body.note === 'string' ? body.note : null,
      reviewerEmail: auth.session.email,
    })
    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: `document.${status}`,
      target: `document:${id}`,
      detail: `Loan #${document.loanId} · ${document.fileName} marked ${status}.${
        updated.reviewNote ? ` Note: ${updated.reviewNote}` : ''
      }`.slice(0, 300),
      ipHash: requestFingerprint(request),
    })
    return NextResponse.json({ ok: true, document: updated })
  } catch (error) {
    // Turbopack can instantiate a module twice in dev, so class identity is not
    // reliable; fall back to the StoreError shape (name + numeric statusCode).
    const storeError =
      error instanceof StoreError
        ? error
        : error instanceof Error &&
            error.name === 'StoreError' &&
            typeof (error as StoreError).statusCode === 'number'
          ? (error as StoreError)
          : null
    if (storeError) {
      return NextResponse.json({ error: storeError.message }, { status: storeError.statusCode })
    }
    console.error('[ledgerly] Document review failed:', error)
    return NextResponse.json({ error: 'Could not update the document.' }, { status: 500 })
  }
}
