import { NextResponse } from 'next/server'
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  createSessionToken,
  sessionCookieOptions,
} from '@/lib/auth'
import { hashPassword, passwordPolicyError } from '@/lib/password'
import { publicSession, requestAgent, requestFingerprint, requestIp } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * Registration is intentionally customer-only. Staff accounts are provisioned
 * by an administrator from /team so that nobody can grant themselves elevated
 * access by signing up.
 */
const attempts = new Map<string, { count: number; resetAt: number }>()
const WINDOW_MS = 15 * 60 * 1000
const MAX_ATTEMPTS = 6

function throttled(key: string): boolean {
  const now = Date.now()
  const entry = attempts.get(key)
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS })
    if (attempts.size > 5000) attempts.clear()
    return false
  }
  entry.count += 1
  return entry.count > MAX_ATTEMPTS
}

function badRequest(error: string, status = 400) {
  return NextResponse.json({ error }, { status })
}

export async function POST(request: Request) {
  let body: {
    name?: unknown
    email?: unknown
    phone?: unknown
    password?: unknown
    confirmPassword?: unknown
  }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON request body.')
  }

  const name = String(body.name ?? '').trim()
  const email = String(body.email ?? '').trim().toLowerCase()
  const phone = String(body.phone ?? '').trim()
  const password = String(body.password ?? '')
  const confirmPassword = body.confirmPassword === undefined ? password : String(body.confirmPassword)

  if (name.length < 2 || name.length > 200) {
    return badRequest('Enter your full name (2–200 characters).')
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
    return badRequest('Enter a valid email address.')
  }
  if (phone.length > 40) return badRequest('Phone number is too long.')
  if (password !== confirmPassword) return badRequest('The two passwords do not match.')

  const policyError = passwordPolicyError(password)
  if (policyError) return badRequest(policyError)

  const fingerprint = requestFingerprint(request)
  if (throttled(fingerprint)) {
    return badRequest('Too many accounts created from this device. Try again later.', 429)
  }

  const store = getStore()
  let created
  try {
    created = store.registerCustomer({
      name,
      email,
      phone,
      passwordHash: hashPassword(password),
    })
  } catch (error) {
    if (error instanceof StoreError) return badRequest(error.message, error.statusCode)
    return badRequest('Could not create the account. Try again.', 500)
  }

  store.audit({
    actorId: created.id,
    actorEmail: created.email,
    actorRole: 'customer',
    action: 'auth.register',
    target: `user:${created.id}`,
    detail: `Self-service customer registration from ${requestAgent(request).slice(0, 80)} (${requestIp(request).slice(0, 40)}).`,
    ipHash: fingerprint,
  })

  const token = await createSessionToken({
    id: created.id,
    email: created.email,
    name: created.name,
    role: created.role,
    borrowerId: created.borrowerId,
  })

  const response = NextResponse.json(
    {
      ok: true,
      user: publicSession({
        ...created,
        exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
      }),
    },
    { status: 201 },
  )
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions())
  return response
}
