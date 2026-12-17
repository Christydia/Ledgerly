import { NextResponse } from 'next/server'
import { getRazorpayStatus } from '@/lib/razorpay'
import { requireApiSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

/**
 * Non-secret gateway configuration for the checkout UI. The key secret never
 * leaves the server; the key id is public by design in Razorpay Checkout.
 *
 * `mode` is authoritative:
 *   demo      - no keys, development only, labelled checkout that moves no money
 *   disabled  - no keys in production, online payments turned off
 *   test      - rzp_test_ keys, sandbox gateway
 *   live      - production + RAZORPAY_ALLOW_LIVE=true
 *   blocked   - keys present but refused (live keys outside production, bad prefix)
 */
export async function GET() {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const status = getRazorpayStatus()

  return NextResponse.json({
    provider: 'Razorpay',
    currency: 'INR',
    mode: status.mode,
    configured: status.configured,
    demoMode: status.mode === 'demo',
    testMode: status.mode === 'test',
    liveMode: status.mode === 'live',
    blocked: status.mode === 'blocked',
    reason: status.reason,
    methods: ['upi', 'card', 'netbanking', 'wallet'],
    cardTokenisation: true,
  })
}
