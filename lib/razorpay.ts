import { createHmac, timingSafeEqual } from 'node:crypto'
import { isProductionRuntime } from './runtime'

export type RazorpayCredentials = {
  keyId: string
  keySecret: string
}

/**
 * `demo`/`disabled` mean no gateway calls at all. `blocked` means keys exist but
 * Ledgerly refuses to use them (for example live keys outside production).
 */
export type RazorpayMode = 'demo' | 'disabled' | 'test' | 'live' | 'blocked'

export type RazorpayStatus = {
  mode: RazorpayMode
  configured: boolean
  reason: string | null
}

export type RazorpayOrder = {
  id: string
  amount: number
  amount_paid: number
  currency: string
  status: string
  notes?: Record<string, string>
}

export type RazorpayPayment = {
  id: string
  order_id: string
  amount: number
  currency: string
  status: string
  method: string
}

export type RazorpayRefund = {
  id: string
  payment_id: string
  amount: number
  currency: string
  status: string
}

export class RazorpayApiError extends Error {
  statusCode: number

  constructor(statusCode: number) {
    super('Razorpay could not process the request.')
    this.name = 'RazorpayApiError'
    this.statusCode = statusCode
  }
}

export class RazorpayConfigurationError extends Error {
  constructor() {
    super('Razorpay is not configured. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.')
    this.name = 'RazorpayConfigurationError'
  }
}

/**
 * Raised when Razorpay keys are present but must not be used. This is separate
 * from "not configured" so a live key can never silently fall back to the demo
 * checkout, and never charge a real card from a development build.
 */
export class RazorpayLiveBlockedError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'RazorpayLiveBlockedError'
  }
}

/** Live keys need both a production runtime and an explicit opt-in. */
export function isLivePaymentsAllowed(): boolean {
  return (process.env.RAZORPAY_ALLOW_LIVE || '').trim().toLowerCase() === 'true'
}

/**
 * Demo checkout moves no money. It is on by default outside production and can
 * be explicitly enabled for a production-build demo with
 * `RAZORPAY_DEMO_CHECKOUT=true`. `false` always disables it.
 */
export function isDemoCheckoutAllowed(): boolean {
  const flag = (process.env.RAZORPAY_DEMO_CHECKOUT || '').trim().toLowerCase()
  if (flag === 'true') return true
  if (flag === 'false') return false
  return !isProductionRuntime()
}

/**
 * Single source of truth for what the gateway will do. The UI, order route,
 * verification route, refunds and webhooks all consult this before any network
 * call, so a test/demo build can never move real money.
 */
export function getRazorpayStatus(): RazorpayStatus {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim()
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim()

  if (!keyId || !keySecret) {
    return isDemoCheckoutAllowed()
      ? { mode: 'demo', configured: false, reason: null }
      : {
          mode: 'disabled',
          configured: false,
          reason: 'Online payments are disabled until RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are configured.',
        }
  }

  if (keyId.startsWith('rzp_test_')) {
    return { mode: 'test', configured: true, reason: null }
  }

  if (keyId.startsWith('rzp_live_')) {
    if (isProductionRuntime() && isLivePaymentsAllowed()) {
      return { mode: 'live', configured: true, reason: null }
    }
    return {
      mode: 'blocked',
      configured: false,
      reason:
        'Live Razorpay keys are blocked by default. Real payments require a production runtime and RAZORPAY_ALLOW_LIVE=true.',
    }
  }

  return {
    mode: 'blocked',
    configured: false,
    reason: 'RAZORPAY_KEY_ID must start with rzp_test_ (sandbox) or rzp_live_ (production).',
  }
}

export function getRazorpayCredentials(): RazorpayCredentials {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim()
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim()
  const status = getRazorpayStatus()

  if (status.mode === 'blocked') {
    throw new RazorpayLiveBlockedError(status.reason ?? 'Live Razorpay payments are blocked.')
  }
  if (!keyId || !keySecret || status.mode === 'demo' || status.mode === 'disabled') {
    throw new RazorpayConfigurationError()
  }
  return { keyId, keySecret }
}

export function verifyRazorpayPaymentSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string,
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false

  const expected = createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest()
  const provided = Buffer.from(signature, 'hex')
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

/**
 * Verifies the `x-razorpay-signature` header for server-to-server webhooks. The
 * signature is HMAC-SHA256 over the exact raw request body and the webhook
 * secret configured in the Razorpay dashboard.
 */
export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signature: string,
  webhookSecret: string,
): boolean {
  if (!webhookSecret || !/^[a-f0-9]{64}$/i.test(signature)) return false

  const expected = createHmac('sha256', webhookSecret).update(rawBody).digest()
  const provided = Buffer.from(signature, 'hex')
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

export async function createRazorpayOrder(
  credentials: RazorpayCredentials,
  payload: {
    amount: number
    currency: 'INR'
    receipt: string
    notes: Record<string, string>
    /** Capture automatically so verification never sees an authorised-only payment. */
    payment_capture: 1
  },
): Promise<RazorpayOrder> {
  const response = await razorpayRequest(credentials, '/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  const order = (await response.json()) as Partial<RazorpayOrder>
  if (
    typeof order.id !== 'string' ||
    typeof order.amount !== 'number' ||
    typeof order.currency !== 'string'
  ) {
    throw new RazorpayApiError(502)
  }
  return order as RazorpayOrder
}

export async function fetchRazorpayOrder(
  credentials: RazorpayCredentials,
  orderId: string,
): Promise<RazorpayOrder> {
  const response = await razorpayRequest(credentials, `/orders/${encodeURIComponent(orderId)}`)
  const order = (await response.json()) as Partial<RazorpayOrder>
  if (
    typeof order.id !== 'string' ||
    typeof order.amount !== 'number' ||
    typeof order.amount_paid !== 'number' ||
    typeof order.currency !== 'string' ||
    typeof order.status !== 'string'
  ) {
    throw new RazorpayApiError(502)
  }
  return order as RazorpayOrder
}

export async function fetchRazorpayPayment(
  credentials: RazorpayCredentials,
  paymentId: string,
): Promise<RazorpayPayment> {
  const response = await razorpayRequest(credentials, `/payments/${encodeURIComponent(paymentId)}`)
  const payment = (await response.json()) as Partial<RazorpayPayment>
  if (
    typeof payment.id !== 'string' ||
    typeof payment.order_id !== 'string' ||
    typeof payment.amount !== 'number' ||
    typeof payment.currency !== 'string' ||
    typeof payment.status !== 'string' ||
    typeof payment.method !== 'string'
  ) {
    throw new RazorpayApiError(502)
  }
  return payment as RazorpayPayment
}

/** Creates a full or partial refund against a captured Razorpay payment. */
export async function createRazorpayRefund(
  credentials: RazorpayCredentials,
  paymentId: string,
  amountInPaise: number,
  notes: Record<string, string> = {},
): Promise<RazorpayRefund> {
  if (!Number.isSafeInteger(amountInPaise) || amountInPaise <= 0) {
    throw new RazorpayApiError(400)
  }
  const response = await razorpayRequest(credentials, `/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: 'POST',
    body: JSON.stringify({ amount: amountInPaise, notes }),
  })
  const refund = (await response.json()) as Partial<RazorpayRefund>
  if (
    typeof refund.id !== 'string' ||
    typeof refund.payment_id !== 'string' ||
    typeof refund.amount !== 'number' ||
    typeof refund.currency !== 'string' ||
    typeof refund.status !== 'string'
  ) {
    throw new RazorpayApiError(502)
  }
  return refund as RazorpayRefund
}

async function razorpayRequest(
  credentials: RazorpayCredentials,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const authorization = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64')
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    ...init,
    cache: 'no-store',
    headers: {
      Authorization: `Basic ${authorization}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  })
  if (!response.ok) throw new RazorpayApiError(response.status)
  return response
}
