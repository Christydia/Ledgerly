import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import {
  SESSION_COOKIE,
  fingerprint,
  roleAtLeast,
  verifySessionToken,
  type SessionPayload,
  type SessionUser,
  type UserRole,
} from './auth'

/** Reads and verifies the signed session cookie in a Server Component. */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies()
  return verifySessionToken(store.get(SESSION_COOKIE)?.value)
}

export type ApiAuthResult =
  | { session: SessionPayload; response?: never }
  | { session?: never; response: NextResponse }

/**
 * Route-handler guard. Returns the verified session or a ready-to-return
 * 401/403 response. Never trust a role supplied by the client.
 */
export async function requireApiSession(
  allowedRoles?: UserRole | UserRole[],
): Promise<ApiAuthResult> {
  const session = await getSession()
  if (!session) {
    return {
      response: NextResponse.json({ error: 'Authentication required.' }, { status: 401 }),
    }
  }

  if (allowedRoles) {
    const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles]
    const permitted = roles.some((role) => session.role === role || roleAtLeast(session.role, role))
    if (!permitted) {
      return {
        response: NextResponse.json(
          { error: 'You do not have permission to perform this action.' },
          { status: 403 },
        ),
      }
    }
  }

  return { session }
}

/**
 * Forwarded-IP headers are attacker-controlled unless the app is behind a
 * trusted reverse proxy. Throttles and fraud fingerprints must not trust them
 * by default, so set TRUST_PROXY=1 only when you control the proxy chain.
 */
export function requestIp(request: Request): string {
  if (process.env.TRUST_PROXY === '1') {
    const forwarded = request.headers.get('x-forwarded-for')
    if (forwarded) return forwarded.split(',')[0]!.trim().slice(0, 64)
    const real = request.headers.get('x-real-ip')
    if (real) return real.trim().slice(0, 64)
  }
  return 'local'
}

export function requestAgent(request: Request): string {
  return (request.headers.get('user-agent') || 'unknown').slice(0, 200)
}

/** Client fingerprint for fraud detection, without storing raw PII. */
export function requestFingerprint(request: Request): string {
  return fingerprint(`${requestIp(request)}|${requestAgent(request)}`)
}

export function publicSession(session: SessionUser & { exp?: number }) {
  return {
    id: session.id,
    email: session.email,
    name: session.name,
    role: session.role,
    borrowerId: session.borrowerId,
    expiresAt: session.exp ? new Date(session.exp * 1000).toISOString() : null,
  }
}
