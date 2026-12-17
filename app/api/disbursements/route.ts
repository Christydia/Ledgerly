import { NextResponse } from 'next/server'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

/** Read-only for borrowers and auditors; only managers/admins can disburse. */
export async function GET() {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const store = getStore()
  const borrowerId = auth.session.role === 'customer' ? auth.session.borrowerId : null
  return NextResponse.json({ disbursements: store.listDisbursements(borrowerId) })
}

export async function POST(request: Request) {
  const auth = await requireApiSession(['admin', 'manager'])
  if (auth.response) return auth.response

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid disbursement request.' }, { status: 400 })
  }

  const input = body as {
    loanId?: unknown
    referenceNumber?: unknown
    disbursementDate?: unknown
    disbursedAmount?: unknown
  }
  if (typeof input.loanId !== 'number' || !Number.isInteger(input.loanId) || input.loanId <= 0) {
    return NextResponse.json({ error: 'A valid loan id is required.' }, { status: 400 })
  }

  const store = getStore()
  try {
    const record = store.createDisbursement({
      loanId: input.loanId,
      approvedBy: auth.session.email,
      referenceNumber: typeof input.referenceNumber === 'string' ? input.referenceNumber : undefined,
      disbursementDate: typeof input.disbursementDate === 'string' ? input.disbursementDate : undefined,
      disbursedAmount:
        typeof input.disbursedAmount === 'number' ? input.disbursedAmount : undefined,
    })

    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'loan.disburse',
      target: `loan:${input.loanId}`,
      detail: `Disbursed ₹${record.disbursedAmount.toLocaleString('en-IN')} under account ${record.loanAccountNumber}. No external transfer was initiated.`,
      ipHash: requestFingerprint(request),
    })

    return NextResponse.json({ disbursement: record }, { status: 201 })
  } catch (error) {
    if (error instanceof StoreError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    return NextResponse.json({ error: 'Could not record the disbursement.' }, { status: 500 })
  }
}
