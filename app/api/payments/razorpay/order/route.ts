import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { canAccessLoan, canModifyLoanData } from '@/lib/auth'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import {
  createRazorpayOrder,
  getRazorpayCredentials,
  isDemoCheckoutAllowed,
  RazorpayApiError,
  RazorpayConfigurationError,
  RazorpayLiveBlockedError,
} from '@/lib/razorpay'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response
  if (!canModifyLoanData(auth.session.role)) {
    return NextResponse.json({ error: 'Your role has read-only access.' }, { status: 403 })
  }

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid payment request.' }, { status: 400 })
  }

  const { loanId, amount } = body as { loanId?: unknown; amount?: unknown }
  if (
    typeof loanId !== 'number' ||
    !Number.isInteger(loanId) ||
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    return NextResponse.json({ error: 'Loan ID and a valid payment amount are required.' }, { status: 400 })
  }

  const store = getStore()
  const loan = store.getLoanById(loanId)
  if (!loan) return NextResponse.json({ error: 'Loan not found.' }, { status: 404 })
  if (!canAccessLoan(auth.session, loan)) {
    return NextResponse.json({ error: 'You cannot pay this loan.' }, { status: 403 })
  }
  if (loan.status !== 'active' && loan.status !== 'defaulted') {
    return NextResponse.json({ error: 'This loan is not accepting payments.' }, { status: 400 })
  }
  if (loan.outstanding <= 0) {
    return NextResponse.json({ error: 'No outstanding balance remains on this loan.' }, { status: 400 })
  }

  // The amount is re-validated against the server-side loan record; only the
  // verified gateway amount is ever credited to the ledger.
  const amountInPaise = Math.round(amount * 100)
  if (!Number.isSafeInteger(amountInPaise) || amountInPaise < 100) {
    return NextResponse.json({ error: 'The minimum online payment is ₹1.00.' }, { status: 400 })
  }
  if (amountInPaise / 100 > loan.outstanding + 0.01) {
    return NextResponse.json({ error: 'Payment amount must be within the outstanding balance.' }, { status: 400 })
  }

  try {
    let credentials
    try {
      credentials = getRazorpayCredentials()
    } catch (error) {
      if (isDemoCheckoutAllowed() && error instanceof RazorpayConfigurationError) {
        const demoOrderId = `demo_order_${randomUUID().replace(/-/g, '')}`
        store.createPaymentTransaction({
          loanId: loan.id,
          amount: amountInPaise / 100,
          orderId: demoOrderId,
          method: 'razorpay',
        })
        store.audit({
          actorId: auth.session.id,
          actorEmail: auth.session.email,
          actorRole: auth.session.role,
          action: 'payment.demo.order',
          target: `loan:${loan.id}`,
          detail: `Demo checkout opened for ${amountInPaise} paise.`,
          ipHash: requestFingerprint(request),
        })
        return NextResponse.json({
          demo: true,
          orderId: demoOrderId,
          amount: amountInPaise,
          currency: 'INR',
          borrowerName: loan.borrowerName,
          borrowerEmail: loan.borrowerEmail,
          loanId: loan.id,
        })
      }
      throw error
    }

    const order = await createRazorpayOrder(credentials, {
      amount: amountInPaise,
      currency: 'INR',
      receipt: `ldg-${loan.id}-${randomUUID().replace(/-/g, '')}`,
      payment_capture: 1,
      notes: {
        loanId: String(loan.id),
        borrowerId: String(loan.borrowerId),
      },
    })

    if (order.amount !== amountInPaise || order.currency !== 'INR') {
      console.error('[ledgerly] Razorpay returned an order with an unexpected amount or currency.')
      return NextResponse.json({ error: 'Could not create a valid payment order.' }, { status: 502 })
    }

    store.createPaymentTransaction({
      loanId: loan.id,
      amount: order.amount / 100,
      orderId: order.id,
    })

    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'payment.razorpay.order',
      target: `loan:${loan.id}`,
      detail: `Razorpay order created for ${amountInPaise} paise.`,
      ipHash: requestFingerprint(request),
    })

    return NextResponse.json({
      keyId: credentials.keyId,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      borrowerName: loan.borrowerName,
      borrowerEmail: loan.borrowerEmail,
      loanId: loan.id,
    })
  } catch (error) {
    if (error instanceof RazorpayLiveBlockedError) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    if (error instanceof RazorpayConfigurationError) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    if (error instanceof RazorpayApiError) {
      console.error(`[ledgerly] Razorpay order request failed with status ${error.statusCode}.`)
      return NextResponse.json({ error: 'Razorpay could not create the payment order.' }, { status: 502 })
    }
    console.error('[ledgerly] Razorpay order request failed:', error)
    return NextResponse.json({ error: 'Could not create the payment order.' }, { status: 502 })
  }
}
