import * as assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { registerHooks } from 'node:module'
import { before, test } from 'node:test'

// lib/razorpay.ts uses the app's extensionless imports; teach Node the same
// resolution used by the Next.js bundler.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (specifier.startsWith('.')) {
        for (const suffix of ['.ts', '.mts', '/index.ts']) {
          try {
            return nextResolve(specifier + suffix, context)
          } catch {
            // try the next suffix
          }
        }
      }
      throw error
    }
  },
})

type RazorpayModule = typeof import('../lib/razorpay.ts')
let razor: RazorpayModule

before(async () => {
  razor = await import('../lib/razorpay.ts')
})

test('verifies a Razorpay payment signature and rejects changed or malformed values', () => {
  const orderId = 'order_test123'
  const paymentId = 'pay_test456'
  const secret = 'test-secret'
  const signature = createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex')

  assert.equal(razor.verifyRazorpayPaymentSignature(orderId, paymentId, signature, secret), true)
  assert.equal(razor.verifyRazorpayPaymentSignature(orderId, 'pay_other', signature, secret), false)
  assert.equal(razor.verifyRazorpayPaymentSignature(orderId, paymentId, 'not-a-signature', secret), false)
})

test('verifies a Razorpay webhook signature over the raw body', () => {
  const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1' } } } })
  const secret = 'webhook-secret'
  const signature = createHmac('sha256', secret).update(body).digest('hex')

  assert.equal(razor.verifyRazorpayWebhookSignature(body, signature, secret), true)
  assert.equal(razor.verifyRazorpayWebhookSignature(body + ' ', signature, secret), false)
  assert.equal(razor.verifyRazorpayWebhookSignature(body, signature, 'other-secret'), false)
  assert.equal(razor.verifyRazorpayWebhookSignature(body, 'not-a-signature', secret), false)
  assert.equal(razor.verifyRazorpayWebhookSignature(body, signature, ''), false)
})

const MANAGED_KEYS = [
  'NODE_ENV',
  'APP_ENV',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_ALLOW_LIVE',
] as const

type ManagedKey = (typeof MANAGED_KEYS)[number]

function withEnv(values: Partial<Record<ManagedKey, string | undefined>>, run: () => void) {
  const env = process.env as Record<string, string | undefined>
  const snapshot = Object.fromEntries(MANAGED_KEYS.map((key) => [key, env[key]]))
  try {
    for (const key of MANAGED_KEYS) {
      const value = values[key]
      if (value === undefined) delete env[key]
      else env[key] = value
    }
    run()
  } finally {
    for (const key of MANAGED_KEYS) {
      const value = snapshot[key]
      if (value === undefined) delete env[key]
      else env[key] = value
    }
  }
}

test('without keys, development is demo-only and production disables online pay', () => {
  withEnv(
    { NODE_ENV: 'development', APP_ENV: 'development', RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined },
    () => {
      assert.equal(razor.getRazorpayStatus().mode, 'demo')
      assert.equal(razor.getRazorpayStatus().configured, false)
      assert.throws(() => razor.getRazorpayCredentials(), razor.RazorpayConfigurationError)
    },
  )

  withEnv(
    { NODE_ENV: 'production', APP_ENV: 'production', RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined },
    () => {
      assert.equal(razor.getRazorpayStatus().mode, 'disabled')
      assert.throws(() => razor.getRazorpayCredentials(), razor.RazorpayConfigurationError)
    },
  )
})

test('test keys are used, but live keys never move money outside an explicit production opt-in', () => {
  withEnv(
    {
      NODE_ENV: 'development',
      APP_ENV: 'development',
      RAZORPAY_KEY_ID: 'rzp_test_abc123',
      RAZORPAY_KEY_SECRET: 'test-secret',
      RAZORPAY_ALLOW_LIVE: undefined,
    },
    () => {
      assert.equal(razor.getRazorpayStatus().mode, 'test')
      assert.deepEqual(razor.getRazorpayCredentials(), {
        keyId: 'rzp_test_abc123',
        keySecret: 'test-secret',
      })
    },
  )

  for (const allow of [undefined, 'false']) {
    withEnv(
      {
        NODE_ENV: 'development',
        APP_ENV: 'development',
        RAZORPAY_KEY_ID: 'rzp_live_abc123',
        RAZORPAY_KEY_SECRET: 'live-secret',
        RAZORPAY_ALLOW_LIVE: allow,
      },
      () => {
        assert.equal(razor.getRazorpayStatus().mode, 'blocked')
        assert.equal(razor.getRazorpayStatus().configured, false)
        assert.throws(() => razor.getRazorpayCredentials(), razor.RazorpayLiveBlockedError)
      },
    )
  }

  withEnv(
    {
      NODE_ENV: 'production',
      APP_ENV: 'production',
      RAZORPAY_KEY_ID: 'rzp_live_abc123',
      RAZORPAY_KEY_SECRET: 'live-secret',
      RAZORPAY_ALLOW_LIVE: undefined,
    },
    () => {
      assert.equal(razor.getRazorpayStatus().mode, 'blocked')
      assert.throws(() => razor.getRazorpayCredentials(), razor.RazorpayLiveBlockedError)
    },
  )

  withEnv(
    {
      NODE_ENV: 'production',
      APP_ENV: 'production',
      RAZORPAY_KEY_ID: 'rzp_live_abc123',
      RAZORPAY_KEY_SECRET: 'live-secret',
      RAZORPAY_ALLOW_LIVE: 'true',
    },
    () => {
      assert.equal(razor.getRazorpayStatus().mode, 'live')
      assert.deepEqual(razor.getRazorpayCredentials(), {
        keyId: 'rzp_live_abc123',
        keySecret: 'live-secret',
      })
    },
  )
})

test('unrecognised keys fail closed and live opt-in requires the exact flag', () => {
  withEnv(
    {
      NODE_ENV: 'production',
      APP_ENV: 'production',
      RAZORPAY_KEY_ID: 'pk_live_looking',
      RAZORPAY_KEY_SECRET: 'secret',
      RAZORPAY_ALLOW_LIVE: 'true',
    },
    () => {
      assert.equal(razor.getRazorpayStatus().mode, 'blocked')
      assert.throws(() => razor.getRazorpayCredentials(), razor.RazorpayLiveBlockedError)
    },
  )

  withEnv({ RAZORPAY_ALLOW_LIVE: ' TRUE ' }, () => assert.equal(razor.isLivePaymentsAllowed(), true))
  withEnv({ RAZORPAY_ALLOW_LIVE: 'yes' }, () => assert.equal(razor.isLivePaymentsAllowed(), false))
})
