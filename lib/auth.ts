/**
 * Edge-safe authentication helpers.
 *
 * Everything in this module runs in both the Node.js runtime and the Proxy
 * (Edge) runtime, so it must only use Web platform APIs (Web Crypto, TextEncoder).
 * Node-only password hashing lives in `lib/password.ts`.
 */

export const USER_ROLES = ['admin', 'manager', 'loan_officer', 'auditor', 'customer'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const SESSION_COOKIE = 'ledgerly_session'
export const SESSION_TTL_SECONDS = 60 * 60 * 8 // 8 hours
export const SESSION_SECRET_MIN_LENGTH = 32

/** Development-only fallback so the app boots without a configured secret. */
const DEV_SESSION_SECRET = 'ledgerly-development-only-session-secret-change-me'

export type SessionUser = {
  id: number
  email: string
  name: string
  role: UserRole
  borrowerId: number | null
}

export type SessionPayload = SessionUser & {
  iat: number
  exp: number
  jti: string
}

const encoder = new TextEncoder()
const HEX = '0123456789abcdef'

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBytes(value: string): Uint8Array | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

function encodeJson(value: unknown): string {
  return bytesToBase64Url(encoder.encode(JSON.stringify(value)))
}

function decodeJson<T>(value: string): T | null {
  const bytes = base64UrlToBytes(value)
  if (!bytes) return null
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T
  } catch {
    return null
  }
}

/** Returns the active session secret, or null when production is misconfigured. */
export function getSessionSecret(): string | null {
  const secret = (process.env.SESSION_SECRET || '').trim()
  if (secret.length >= SESSION_SECRET_MIN_LENGTH) return secret
  if (process.env.NODE_ENV === 'production') return null
  return DEV_SESSION_SECRET
}

export function isSessionSecretConfigured(): boolean {
  return getSessionSecret() !== null
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message))
  return new Uint8Array(signature)
}

function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i]
  return diff === 0
}

/** Compare two strings without leaking length/content through timing. */
export function constantTimeEqual(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let i = 0; i < length; i += 1) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0)
  }
  return diff === 0
}

/**
 * Validates the internal service token used to call the Python backend.
 * Kept here (and exported) so it can be unit-tested without Node crypto.
 */
export function backendTokenMatches(candidate: string | null | undefined): boolean {
  const expected = process.env.BACKEND_API_TOKEN
  if (!expected || expected.length < 32 || !candidate) return false
  return constantTimeEqual(expected, candidate)
}

export function isValidRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value)
}

export function createSessionId(): string {
  const bytes = new Uint8Array(18)
  crypto.getRandomValues(bytes)
  return bytesToBase64Url(bytes)
}

export async function createSessionToken(
  user: SessionUser,
  options: { ttlSeconds?: number; now?: number; jti?: string } = {},
): Promise<string> {
  const secret = getSessionSecret()
  if (!secret) {
    throw new Error(
      'SESSION_SECRET is not configured. Set a random string of at least 32 characters.',
    )
  }

  const issuedAt = Math.floor((options.now ?? Date.now()) / 1000)
  const payload: SessionPayload = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    borrowerId: user.borrowerId,
    iat: issuedAt,
    exp: issuedAt + (options.ttlSeconds ?? SESSION_TTL_SECONDS),
    jti: options.jti ?? createSessionId(),
  }

  const encodedPayload = encodeJson(payload)
  const signature = await hmacSha256(secret, encodedPayload)
  return `v1.${encodedPayload}.${bytesToBase64Url(signature)}`
}

export async function verifySessionToken(
  token: string | null | undefined,
  options: { now?: number } = {},
): Promise<SessionPayload | null> {
  if (!token || typeof token !== 'string') return null
  const secret = getSessionSecret()
  if (!secret) return null

  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== 'v1') return null

  const [, encodedPayload, encodedSignature] = parts
  const signature = base64UrlToBytes(encodedSignature)
  if (!signature) return null

  const expected = await hmacSha256(secret, encodedPayload)
  if (!constantTimeEqualBytes(signature, expected)) return null

  const payload = decodeJson<SessionPayload>(encodedPayload)
  if (!payload) return null

  const nowSeconds = Math.floor((options.now ?? Date.now()) / 1000)
  if (typeof payload.exp !== 'number' || payload.exp <= nowSeconds) return null
  if (
    typeof payload.id !== 'number' ||
    typeof payload.email !== 'string' ||
    typeof payload.name !== 'string' ||
    !isValidRole(payload.role)
  ) {
    return null
  }
  if (payload.borrowerId !== null && typeof payload.borrowerId !== 'number') return null

  return payload
}

/** Session cookie options shared by login/logout route handlers. */
export function sessionCookieOptions(maxAge: number = SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  }
}

export function canAccessLoan(
  session: Pick<SessionUser, 'role' | 'borrowerId'>,
  loan: { borrowerId: number },
): boolean {
  if (isStaffRole(session.role)) return true
  return session.borrowerId !== null && session.borrowerId === loan.borrowerId
}

/**
 * Rank controls who can satisfy a minimum-role check. Auditors sit below loan
 * officers so they cannot reach write endpoints, but above customers so they
 * can read every loan through `canAccessLoan`.
 */
export function roleAtLeast(role: UserRole, required: UserRole): boolean {
  const rank: Record<UserRole, number> = {
    customer: 1,
    auditor: 2,
    loan_officer: 3,
    manager: 4,
    admin: 5,
  }
  return rank[role] >= rank[required]
}

/** Staff roles can view the whole book; auditors may only read it. */
export function isStaffRole(role: UserRole): boolean {
  return role === 'admin' || role === 'manager' || role === 'loan_officer' || role === 'auditor'
}

/** Auditors have read-only access to loan records. */
export function canModifyLoanData(role: UserRole): boolean {
  return role !== 'auditor'
}

export function roleLabel(role: UserRole): string {
  if (role === 'admin') return 'Administrator'
  if (role === 'manager') return 'Loan Manager'
  if (role === 'loan_officer') return 'Loan Officer'
  if (role === 'auditor') return 'Auditor'
  return 'Customer'
}

/** Short, non-reversible fingerprint used in audit logs instead of raw IPs. */
export function fingerprint(value: string): string {
  let hash = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const unsigned = hash >>> 0
  let hex = ''
  let remainder = unsigned
  for (let i = 0; i < 8; i += 1) {
    hex = HEX[remainder & 0xf] + hex
    remainder >>>= 4
  }
  return `fp_${hex}`
}
