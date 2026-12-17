import { NextResponse } from 'next/server'
import { requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

const STATUSES = new Set(['created', 'paid', 'failed', 'refunded'])

export async function GET(request: Request) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const url = new URL(request.url)
  const statusParam = url.searchParams.get('status')
  const status = statusParam && STATUSES.has(statusParam) ? statusParam : null
  const method = url.searchParams.get('method')?.trim() || null
  const loanIdRaw = url.searchParams.get('loanId')
  const loanId = loanIdRaw && /^\d+$/.test(loanIdRaw) ? Number(loanIdRaw) : null
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const q = url.searchParams.get('q')

  // Customers only ever see their own gateway history.
  const borrowerId = auth.session.role === 'customer' ? auth.session.borrowerId : null
  if (auth.session.role === 'customer' && borrowerId === null) {
    return NextResponse.json({ transactions: [], refunds: [], stats: null })
  }

  const store = getStore()
  const transactions = store.listPaymentTransactions({
    borrowerId,
    status,
    method,
    loanId,
    from,
    to,
    q,
    limit: 200,
  })
  const refunds = store.listPaymentRefunds(borrowerId)
  const stats = store.paymentTransactionStats(borrowerId)

  return NextResponse.json({ transactions, refunds, stats })
}
