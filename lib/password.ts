import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/**
 * Password hashing for the Node.js runtime only.
 *
 * Format: `scrypt$<salt-hex>$<derived-key-hex>`
 * The same format is used by the seeded administrator hash in `.env`, so an
 * existing ADMIN_PASSWORD_HASH keeps working after upgrades.
 */

const KEY_LENGTH = 64
const SALT_LENGTH = 16

export const MIN_PASSWORD_LENGTH = 12

/**
 * Next.js loads `.env` through dotenv-expand, which treats `$name` as a variable
 * reference. Hash segments are hex, so a segment starting with a letter would be
 * expanded away. The setup script escapes `$` as `\$`; normalise both forms so
 * escaped and legacy hashes verify identically.
 */
export function normaliseStoredHash(stored: string | null | undefined): string | null {
  if (typeof stored !== 'string') return null
  const value = stored.trim().replace(/\\\$/g, '$')
  return value.length > 0 ? value : null
}

export function hashPassword(password: string): string {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password is required.')
  }
  const salt = randomBytes(SALT_LENGTH)
  const derived = scryptSync(password, salt, KEY_LENGTH)
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`
}

export function isSupportedHash(stored: string | null | undefined): boolean {
  const normalised = normaliseStoredHash(stored)
  if (!normalised) return false
  const parts = normalised.split('$')
  return parts.length === 3 && parts[0] === 'scrypt' && parts[1].length > 0 && parts[2].length > 0
}

export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (typeof password !== 'string' || password.length === 0) return false
  const normalised = normaliseStoredHash(stored)
  if (!isSupportedHash(normalised)) return false

  const [, saltHex, keyHex] = normalised!.split('$')
  try {
    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(keyHex, 'hex')
    if (salt.length === 0 || expected.length === 0) return false
    const derived = scryptSync(password, salt, expected.length)
    return derived.length === expected.length && timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}

/** Returns a human-readable policy failure, or null when the password is acceptable. */
export function passwordPolicyError(password: string): string | null {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
  }
  if (password.length > 1024) return 'Password is too long.'
  if (!/[a-z]/.test(password)) return 'Password must include a lowercase letter.'
  if (!/[A-Z]/.test(password)) return 'Password must include an uppercase letter.'
  if (!/[0-9]/.test(password)) return 'Password must include a number.'
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must include a symbol.'
  return null
}
