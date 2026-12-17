import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import {
  fetchRazorpayOrder,
  fetchRazorpayPayment,
  getRazorpayCredentials,
  RazorpayApiError,
  RazorpayConfigurationError,
  RazorpayLiveBlockedError,
  verifyRazorpayWebhookSignature,
} from '@/lib/razorpay'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

type WebhookBody = {
  event?: unknown
  payload?: {
    payment?: { entity?: Record<string, unknown> }
    refund?: { entity?: Record<string, unknown> }
  }
}

/**
 * Server-to-server reconciliation for Razorpay. Checkout verifies and records
 * payments from the browser callback; this webhook covers the case where the
 * browser closes after paying but before the callback runs. Every event is
 * signature-verified with RAZORPAY_WEBHOOK_SECRET and deduplicated by the
 * provider event id (or a hash of the raw body) before it is applied.
 */
export async function POST(request: Request) {
  const rawBody = await request.text()
  const signature = request.headers.get('x-razorpay-signature') ?? ''
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim()

  if (!webhookSecret) {
    return NextResponse.json(
      { error: 'Razorpay webhooks are not configured. Set RAZORPAY_WEBHOOK_SECRET.' },
      { status: 503 },
    )
  }
  if (!verifyRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 400 })
  }

  let body: WebhookBody
  try {
    body = JSON.parse(rawBody) as WebhookBody
  } catch {
    return NextResponse.json({ error: 'Invalid webhook payload.' }, { status: 400 })
  }

  const event = typeof body.event === 'string' ? body.event : 'unknown'
  const eventId =
    request.headers.get('x-razorpay-event-id')?.trim() ||
    `body_${createHash('sha256').update(rawBody).digest('hex')}`

  const store = getStore()
  if (!store.recordPaymentWebhookEvent(eventId, event)) {
    return NextResponse.json({ ok: true, duplicate: true })
  }

  try {
    if (event === 'payment.captured' || event === 'order.paid') {
      return await handleCaptured(body)
    }
    if (event === 'payment.failed') {
      return handleFailed(body)
    }
    if (event === 'refund.processed' || event === 'refund.created' || event === 'refund.failed') {
      return handleRefund(event, body)
    }
    return NextResponse.json({ ok: true, ignored: true })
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
      console.error(`[ledgerly] Razorpay webhook request failed with status ${error.statusCode}.`)
      return NextResponse.json({ error: 'Razorpay could not verify the payment.' }, { status: 502 })
    }
    console.error('[ledgerly] Razorpay webhook failed:', error)
    return NextResponse.json({ error: 'Could not process the webhook.' }, { status: 502 })
  }
}

async function handleCaptured(body: WebhookBody) {
  const entity = body.payload?.payment?.entity
  if (
    !entity ||
    typeof entity.id !== 'string' ||
    !/^pay_[A-Za-z0-9]+$/.test(entity.id) ||
    typeof entity.order_id !== 'string' ||
    !/^order_[A-Za-z0-9]+$/.test(entity.order_id)
  ) {
    return NextResponse.json({ error: 'Invalid webhook payment details.' }, { status: 400 })
  }

  const credentials = getRazorpayCredentials()
  const [order, payment] = await Promise.all([
    fetchRazorpayOrder(credentials, entity.order_id),
    fetchRazorpayPayment(credentials, entity.id),
  ])

  if (
    payment.id !== entity.id ||
    payment.order_id !== entity.order_id ||
    payment.order_id !== order.id ||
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

  const marker = `[rzp:${payment.id}]`
  if (store.hasPaymentReference(marker)) {
    store.markPaymentTransactionPaid({
      orderId: order.id,
      gatewayPaymentId: payment.id,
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
    orderId: order.id,
    gatewayPaymentId: payment.id,
    method: payment.method,
    amount: payment.amount / 100,
    paymentId: result.payment.id,
    loanId: loan.id,
    borrowerId: loan.borrowerId,
  })
  store.audit({
    actorRole: 'system',
    actorEmail: 'gateway@razorpay',
    action: 'payment.razorpay.webhook',
    target: `loan:${loan.id}`,
    detail: `Razorpay webhook recorded payment ${marker}.`,
    ipHash: 'razorpay-webhook',
  })

  return NextResponse.json({ ok: true, paymentId: result.payment.id, paidOff: result.paidOff })
}

function handleFailed(body: WebhookBody) {
  const entity = body.payload?.payment?.entity
  if (!entity || typeof entity.id !== 'string' || typeof entity.order_id !== 'string') {
    return NextResponse.json({ error: 'Invalid webhook payment details.' }, { status: 400 })
  }
  const reason =
    typeof entity.error_description === 'string'
      ? entity.error_description
      : typeof entity.error_reason === 'string'
        ? entity.error_reason
        : 'Payment failed at the gateway.'

  const store = getStore()
  store.markPaymentTransactionFailed({
    orderId: entity.order_id,
    gatewayPaymentId: entity.id,
    reason,
  })
  store.audit({
    actorRole: 'system',
    actorEmail: 'gateway@razorpay',
    action: 'payment.razorpay.failed',
    target: `order:${entity.order_id}`,
    detail: `Razorpay reported a failed payment: ${reason}`.slice(0, 300),
    ipHash: 'razorpay-webhook',
  })
  return NextResponse.json({ ok: true, failed: true })
}

function handleRefund(event: string, body: WebhookBody) {
  const entity = body.payload?.refund?.entity
  if (
    !entity ||
    typeof entity.id !== 'string' ||
    typeof entity.payment_id !== 'string' ||
    typeof entity.amount !== 'number'
  ) {
    return NextResponse.json({ error: 'Invalid webhook refund details.' }, { status: 400 })
  }

  const store = getStore()
  const transaction = store.markPaymentTransactionRefunded({
    gatewayPaymentId: entity.payment_id,
    gatewayRefundId: entity.id,
    amount: entity.amount / 100,
  })
  const paymentId = store.findPaymentIdByGatewayReference(entity.payment_id)
  if (transaction && paymentId !== null) {
    store.addPaymentRefund({
      paymentId,
      transactionId: transaction.id,
      amount: entity.amount / 100,
      reason: `Gateway webhook ${event}`,
      gatewayRefundId: entity.id,
      status: typeof entity.status === 'string' ? entity.status : 'processed',
      actorEmail: 'gateway@razorpay',
    })
  }
  store.audit({
    actorRole: 'system',
    actorEmail: 'gateway@razorpay',
    action: `payment.razorpay.${event}`,
    target: `payment:${entity.payment_id}`,
    detail: `Razorpay refund ${entity.id} for ${entity.amount / 100} INR.`,
    ipHash: 'razorpay-webhook',
  })
  return NextResponse.json({ ok: true, refundId: entity.id })
}
