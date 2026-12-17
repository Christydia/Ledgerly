import { NextResponse } from 'next/server'
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from '@/lib/auth'
import { hashPassword, passwordPolicyError } from '@/lib/password'
import { getSession } from '@/lib/session'
import { getStore } from '@/lib/store'
import { demoAccountsEnabled } from '@/lib/runtime'

export const dynamic = 'force-dynamic'

export async function GET() {
  const store = getStore()
  const demoEnabled = demoAccountsEnabled()
  return NextResponse.json({
    needsSetup: !store.hasUsers(),
    demoEnabled,
    // The shared demo administrator is skipped when a real admin is configured,
    // so only advertise it when the account actually exists.
    demoAdminEnabled: demoEnabled && store.emailExists('admin@ledgerly.app'),
    bootstrapAllowed:
      !store.hasUsers() &&
      (process.env.NODE_ENV !== 'production' ||
        (process.env.ALLOW_BOOTSTRAP || '').toLowerCase() === 'true'),
  })
}

export async function POST(request: Request) {
  const store = getStore()

  if (store.hasUsers()) {
    return NextResponse.json(
      { error: 'An account already exists. Please sign in instead.' },
      { status: 409 },
    )
  }

  if (
    process.env.NODE_ENV === 'production' &&
    (process.env.ALLOW_BOOTSTRAP || '').toLowerCase() !== 'true'
  ) {
    return NextResponse.json(
      { error: 'First-run setup is disabled. Ask an administrator to provision your account.' },
      { status: 403 },
    )
  }

  let body: { displayName?: unknown; name?: unknown; email?: unknown; password?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const name = String(body.displayName ?? body.name ?? '').trim()
  const email = String(body.email ?? '').trim().toLowerCase()
  const password = String(body.password ?? '')

  if (name.length < 2 || name.length > 200) {
    return NextResponse.json({ error: 'Please enter your full name.' }, { status: 400 })
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
    return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 })
  }
  const policyError = passwordPolicyError(password)
  if (policyError) return NextResponse.json({ error: policyError }, { status: 400 })

  try {
    const user = store.bootstrapAdmin({
      name,
      email,
      passwordHash: hashPassword(password),
    })

    const token = await createSessionToken({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      borrowerId: user.borrowerId,
    })

    const response = NextResponse.json({ ok: true, user })
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions())
    return response
  } catch {
    return NextResponse.json({ error: 'Could not create the administrator account.' }, { status: 500 })
  }
}

/** Lets the login page know whether a session already exists. */
export async function HEAD() {
  const session = await getSession()
  return new NextResponse(null, { status: session ? 204 : 401 })
}
