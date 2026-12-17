import { NextResponse } from 'next/server'
import { canAccessLoan, canModifyLoanData } from '@/lib/auth'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import {
  fetchRazorpayOrder,
  fetchRazorpayPayment,
  getRazorpayCredentials,
  isDemoCheckoutAllowed,
  RazorpayApiError,
  RazorpayConfigurationError,
  RazorpayLiveBlockedError,
  verifyRazorpayPaymentSignature,
} from '@/lib/razorpay'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response
  if (!canModifyLoanData(auth.session.role)) {
    return NextResponse.json({ error: 'Your role has read-only access.' }, { status: 403 })
  }

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid payment verification request.' }, { status: 400 })
  }

  // ---- Development demo checkout (only when Razorpay keys are absent) ----
  const demoBody = body as {
    demo?: unknown
    demoOrderId?: unknown
    loanId?: unknown
    amount?: unknown
  }
  if (demoBody.demo === true) {
    if (!isDemoCheckoutAllowed()) {
      return NextResponse.json({ error: 'Demo payments are disabled by configuration.' }, { status: 403 })
    }
    if (
      typeof demoBody.demoOrderId !== 'string' ||
      !/^demo_order_[a-f0-9]{32}$/.test(demoBody.demoOrderId) ||
      typeof demoBody.loanId !== 'number' ||
      !Number.isInteger(demoBody.loanId) ||
      typeof demoBody.amount !== 'number' ||
      !Number.isFinite(demoBody.amount)
    ) {
      return NextResponse.json({ error: 'Invalid demo payment details.' }, { status: 400 })
    }

    const store = getStore()
    const loan = store.getLoanById(demoBody.loanId)
    if (!loan) return NextResponse.json({ error: 'Loan not found.' }, { status: 404 })
    if (!canAccessLoan(auth.session, loan)) {
      return NextResponse.json({ error: 'You cannot pay this loan.' }, { status: 403 })
    }
    if (loan.status !== 'active' && loan.status !== 'defaulted') {
      return NextResponse.json({ error: 'This loan is not accepting payments.' }, { status: 400 })
    }

    const amount = Math.round(demoBody.amount * 100) / 100
    if (amount < 1) {
      return NextResponse.json({ error: 'The minimum online payment is ₹1.00.' }, { status: 400 })
    }
    if (amount > loan.outstanding + 0.01) {
      return NextResponse.json({ error: 'Payment amount must be within the outstanding balance.' }, { status: 400 })
    }

    const marker = `[demo:${demoBody.demoOrderId}]`
    if (store.hasPaymentReference(marker)) {
      return NextResponse.json({ ok: true, duplicate: true, demo: true })
    }

    try {
      const result = store.recordPayment(
        loan.id,
        amount,
        'razorpay',
        `Demo Razorpay payment ${marker}`,
      )
      store.markPaymentTransactionPaid({
        orderId: demoBody.demoOrderId,
        gatewayPaymentId: demoBody.demoOrderId.replace('demo_order_', 'demo_pay_'),
        method: 'razorpay',
        amount,
        paymentId: result.payment.id,
        loanId: loan.id,
        borrowerId: loan.borrowerId,
      })
      store.audit({
        actorId: auth.session.id,
        actorEmail: auth.session.email,
        actorRole: auth.session.role,
        action: 'payment.demo.verified',
        target: `loan:${loan.id}`,
        detail: `Demo payment recorded ${marker}.`,
        ipHash: requestFingerprint(request),
      })
      return NextResponse.json({
        ok: true,
        demo: true,
        paymentId: result.payment.id,
        paidOff: result.paidOff,
      })
    } catch (error) {
      if (error instanceof StoreError) {
        return NextResponse.json({ error: error.message }, { status: error.statusCode })
      }
      throw error
    }
  }

  // ---- Live Razorpay verification ----
  const {
    razorpay_order_id: orderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: signature,
  } = body as {
    razorpay_order_id?: unknown
    razorpay_payment_id?: unknown
    razorpay_signature?: unknown
  }
  if (
    typeof orderId !== 'string' ||
    !/^order_[A-Za-z0-9]+$/.test(orderId) ||
    typeof paymentId !== 'string' ||
    !/^pay_[A-Za-z0-9]+$/.test(paymentId) ||
    typeof signature !== 'string'
  ) {
    return NextResponse.json({ error: 'Invalid Razorpay payment details.' }, { status: 400 })
  }

  try {
    const credentials = getRazorpayCredentials()
    if (!verifyRazorpayPaymentSignature(orderId, paymentId, signature, credentials.keySecret)) {
      return NextResponse.json({ error: 'Payment signature verification failed.' }, { status: 400 })
    }

    const [order, payment] = await Promise.all([
      fetchRazorpayOrder(credentials, orderId),
      fetchRazorpayPayment(credentials, paymentId),
    ])
    if (
      order.id !== orderId ||
      payment.id !== paymentId ||
      payment.order_id !== orderId ||
      order.currency !== 'INR' ||
      payment.currency !== 'INR' ||
      order.status !== 'paid' ||
      payment.status !== 'captured' ||
      order.amount_paid !== order.amount ||
      payment.amount !== order.amount ||
      !order.notes ||
      !/^\d+$/.test(order.notes.loanId ?? '') ||
      !/^\d+$/.test(order.notes.borrowerId ?? '')
    ) {
      return NextResponse.json({ error: 'Razorpay has not confirmed this payment.' }, { status: 400 })
    }

    const loanId = Number(order.notes.loanId)
    const borrowerId = Number(order.notes.borrowerId)
    const store = getStore()
    const loan = store.getLoanById(loanId)
    if (!loan || loan.borrowerId !== borrowerId) {
      return NextResponse.json({ error: 'The payment is not linked to a valid loan.' }, { status: 400 })
    }
    if (!canAccessLoan(auth.session, loan)) {
      return NextResponse.json({ error: 'You cannot verify a payment for this loan.' }, { status: 403 })
    }

    const marker = `[rzp:${paymentId}]`
    if (store.hasPaymentReference(marker)) {
      store.markPaymentTransactionPaid({
        orderId,
        gatewayPaymentId: paymentId,
        method: payment.method,
        amount: payment.amount / 100,
        loanId: loan.id,
        borrowerId: loan.borrowerId,
      })
      return NextResponse.json({ ok: true, duplicate: true })
    }

    const result = store.recordPayment(
      loan.id,
      payment.amount / 100,
      'razorpay',
      `Razorpay ${payment.method} payment ${marker}`,
    )
    store.markPaymentTransactionPaid({
      orderId,
      gatewayPaymentId: paymentId,
      method: payment.method,
      amount: payment.amount / 100,
      paymentId: result.payment.id,
      loanId: loan.id,
      borrowerId: loan.borrowerId,
    })
    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'payment.razorpay.verified',
      target: `loan:${loan.id}`,
      detail: `Razorpay payment ${marker} verified and recorded.`,
      ipHash: requestFingerprint(request),
    })

    return NextResponse.json({
      ok: true,
      paymentId: result.payment.id,
      paidOff: result.paidOff,
    })
  } catch (error) {
    if (error instanceof StoreError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    if (error instanceof RazorpayLiveBlockedError) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    if (error instanceof RazorpayConfigurationError) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    if (error instanceof RazorpayApiError) {
      console.error(`[ledgerly] Razorpay verification request failed with status ${error.statusCode}.`)
      return NextResponse.json({ error: 'Razorpay could not verify the payment.' }, { status: 502 })
    }
    console.error('[ledgerly] Razorpay verification failed:', error)
    return NextResponse.json({ error: 'Could not verify the payment.' }, { status: 502 })
  }
}
