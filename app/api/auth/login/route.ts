import { NextResponse } from 'next/server'
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  createSessionToken,
  sessionCookieOptions,
} from '@/lib/auth'
import { publicSession, requestAgent, requestFingerprint, requestIp } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * Lightweight in-process throttle. The authoritative per-account lockout lives
 * in the store; this layer blunts credential-stuffing from a single client.
 */
const attempts = new Map<string, { count: number; resetAt: number }>()
const ATTEMPT_WINDOW_MS = 5 * 60 * 1000
const MAX_ATTEMPTS = 10

function throttled(key: string): boolean {
  const now = Date.now()
  const entry = attempts.get(key)
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS })
    return false
  }
  entry.count += 1
  if (attempts.size > 5000) attempts.clear()
  return entry.count > MAX_ATTEMPTS
}

export async function POST(request: Request) {
  let body: { email?: unknown; password?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const email = String(body.email ?? '').trim().toLowerCase()
  const password = String(body.password ?? '')

  if (!email || email.length > 254 || !password || password.length > 1024) {
    return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 })
  }

  const fingerprint = requestFingerprint(request)
  if (throttled(fingerprint)) {
    return NextResponse.json(
      { error: 'Too many sign-in attempts. Please wait a few minutes and try again.' },
      { status: 429 },
    )
  }

  const store = getStore()
  const result = store.authenticate({
    email,
    password,
    fingerprint,
    ipHash: fingerprint,
  })

  if (!result.ok) {
    if (result.reason === 'locked') {
      return NextResponse.json(
        {
          error:
            'This account is temporarily locked after repeated failed sign-ins. Try again later or contact an administrator.',
        },
        { status: 423 },
      )
    }
    return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 })
  }

  // Successful sign-in clears the per-client throttle window.
  attempts.delete(fingerprint)

  // Record agent context for the audit trail without storing the raw value.
  store.audit({
    actorId: result.user.id,
    actorEmail: result.user.email,
    actorRole: result.user.role,
    action: 'auth.session',
    target: `user:${result.user.id}`,
    detail: `Session issued from ${requestAgent(request).slice(0, 80)} (${requestIp(request).slice(0, 40)}).`,
    ipHash: fingerprint,
  })

  const token = await createSessionToken({
    id: result.user.id,
    email: result.user.email,
    name: result.user.name,
    role: result.user.role,
    borrowerId: result.user.borrowerId,
  })

  const response = NextResponse.json({
    ok: true,
    user: publicSession({
      ...result.user,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    }),
  })
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions())
  return response
}
