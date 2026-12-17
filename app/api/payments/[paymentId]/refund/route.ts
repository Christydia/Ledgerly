import { NextResponse } from 'next/server'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import {
  createRazorpayRefund,
  getRazorpayCredentials,
  RazorpayApiError,
  RazorpayConfigurationError,
  RazorpayLiveBlockedError,
} from '@/lib/razorpay'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * Administrator-only refunds. Only live Razorpay captures can be refunded; the
 * amount is capped at the recorded repayment and is confirmed by Razorpay
 * before the local transaction is marked refunded.
 */
export async function POST(request: Request, { params }: { params: Promise<{ paymentId: string }> }) {
  const auth = await requireApiSession('admin')
  if (auth.response) return auth.response

  const { paymentId: rawPaymentId } = await params
  const paymentId = Number(rawPaymentId)
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return NextResponse.json({ error: 'Invalid payment ID.' }, { status: 400 })
  }

  const body: { amount?: unknown; reason?: unknown } = await request
    .json()
    .catch(() => ({} as { amount?: unknown; reason?: unknown }))
  const reason = String(body.reason ?? '').trim().slice(0, 500)

  const store = getStore()
  let receipt
  try {
    receipt = store.getPaymentReceipt(paymentId)
  } catch (error) {
    if (error instanceof StoreError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    return NextResponse.json({ error: 'Payment not found.' }, { status: 404 })
  }

  if (receipt.method !== 'razorpay') {
    return NextResponse.json(
      { error: 'Only online Razorpay payments can be refunded through the gateway.' },
      { status: 400 },
    )
  }

  const gatewayMatch = /\[rzp:(pay_[A-Za-z0-9]+)\]/.exec(receipt.note ?? '')
  if (!gatewayMatch) {
    return NextResponse.json(
      { error: 'This repayment has no live gateway reference and cannot be refunded online.' },
      { status: 400 },
    )
  }
  const gatewayPaymentId = gatewayMatch[1]!

  const requested = body.amount === undefined ? receipt.amount : Number(body.amount)
  if (!Number.isFinite(requested) || requested <= 0) {
    return NextResponse.json({ error: 'Enter a refund amount greater than zero.' }, { status: 400 })
  }
  if (requested > receipt.amount + 0.001) {
    return NextResponse.json(
      { error: 'A refund cannot exceed the original repayment amount.' },
      { status: 400 },
    )
  }

  const amountInPaise = Math.round(requested * 100)
  try {
    const credentials = getRazorpayCredentials()
    const refund = await createRazorpayRefund(credentials, gatewayPaymentId, amountInPaise, {
      paymentId: String(paymentId),
      loanId: String(receipt.loanId),
    })

    if (
      refund.payment_id !== gatewayPaymentId ||
      refund.currency !== 'INR' ||
      refund.amount !== amountInPaise
    ) {
      return NextResponse.json({ error: 'Razorpay returned an unexpected refund.' }, { status: 502 })
    }

    const transaction = store.markPaymentTransactionRefunded({
      gatewayPaymentId,
      gatewayRefundId: refund.id,
      amount: refund.amount / 100,
    })
    store.addPaymentRefund({
      paymentId,
      transactionId: transaction?.id ?? null,
      amount: refund.amount / 100,
      reason: reason || 'Refund approved by administrator',
      gatewayRefundId: refund.id,
      status: refund.status,
      actorEmail: auth.session.email,
    })
    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'payment.refund.created',
      target: `payment:${paymentId}`,
      detail: `Refund ${refund.id} for ${refund.amount / 100} INR via Razorpay. ${reason ? `Reason: ${reason}` : ''}`.slice(0, 300),
      ipHash: requestFingerprint(request),
    })

    return NextResponse.json({
      ok: true,
      refund: {
        id: refund.id,
        amount: refund.amount / 100,
        status: refund.status,
      },
    })
  } catch (error) {
    if (error instanceof RazorpayLiveBlockedError) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    if (error instanceof RazorpayConfigurationError) {
      return NextResponse.json({ error: error.message }, { status: 503 })
    }
    if (error instanceof RazorpayApiError) {
      console.error(`[ledgerly] Razorpay refund failed with status ${error.statusCode}.`)
      return NextResponse.json({ error: 'Razorpay could not process the refund.' }, { status: 502 })
    }
    console.error('[ledgerly] Refund failed:', error)
    return NextResponse.json({ error: 'Could not process the refund.' }, { status: 502 })
  }
}
