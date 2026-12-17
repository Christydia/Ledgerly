import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  backendTokenMatches,
  canAccessLoan,
  canModifyLoanData,
  constantTimeEqual,
  createSessionToken,
  isStaffRole,
  isValidRole,
  roleAtLeast,
  roleLabel,
  verifySessionToken,
} from '../lib/auth.ts'

test('backend service token helper rejects missing or incorrect tokens', () => {
  process.env.BACKEND_API_TOKEN = 'a-backend-service-secret-longer-than-32-bytes'
  assert.equal(backendTokenMatches('a-backend-service-secret-longer-than-32-bytes'), true)
  assert.equal(backendTokenMatches('wrong-token'), false)
  assert.equal(backendTokenMatches(null), false)
  process.env.BACKEND_API_TOKEN = 'short'
  assert.equal(backendTokenMatches('short'), false)
  delete process.env.BACKEND_API_TOKEN
  assert.equal(backendTokenMatches('anything'), false)
})

test('constant-time comparison matches string equality', () => {
  assert.equal(constantTimeEqual('abc', 'abc'), true)
  assert.equal(constantTimeEqual('abc', 'abd'), false)
  assert.equal(constantTimeEqual('abc', 'abcd'), false)
})

test('signed session tokens round-trip and reject tampering/expiry', async () => {
  process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough-123456'

  const token = await createSessionToken({
    id: 7,
    email: 'officer@ledgerly.app',
    name: 'Officer',
    role: 'loan_officer',
    borrowerId: null,
  })

  const payload = await verifySessionToken(token)
  assert.equal(payload?.role, 'loan_officer')
  assert.equal(payload?.email, 'officer@ledgerly.app')

  // Tampered signature / version / payload must fail closed.
  assert.equal(await verifySessionToken(`${token}x`), null)
  assert.equal(await verifySessionToken(`v2${token.slice(2)}`), null)
  const [version, payloadPart, signaturePart] = token.split('.')
  const flippedPayload = `${payloadPart.slice(0, -1)}${payloadPart.endsWith('A') ? 'B' : 'A'}`
  assert.equal(await verifySessionToken(`${version}.${flippedPayload}.${signaturePart}`), null)

  // Expired tokens are rejected.
  assert.equal(
    await verifySessionToken(token, { now: Date.now() + 9 * 60 * 60 * 1000 }),
    null,
  )

  // Missing/garbage tokens never throw.
  assert.equal(await verifySessionToken(null), null)
  assert.equal(await verifySessionToken('not-a-token'), null)
})

test('role helpers scope customer data and rank staff roles', () => {
  const customer = { role: 'customer' as const, borrowerId: 3 }
  const officer = { role: 'loan_officer' as const, borrowerId: null }

  assert.equal(canAccessLoan(customer, { borrowerId: 3 }), true)
  assert.equal(canAccessLoan(customer, { borrowerId: 4 }), false)
  assert.equal(canAccessLoan(officer, { borrowerId: 4 }), true)

  assert.equal(roleAtLeast('admin', 'loan_officer'), true)
  assert.equal(roleAtLeast('loan_officer', 'admin'), false)
  assert.equal(roleAtLeast('customer', 'loan_officer'), false)
})

test('manager and auditor roles are recognised with correct permissions', () => {
  const manager = { role: 'manager' as const, borrowerId: null }
  const auditor = { role: 'auditor' as const, borrowerId: null }

  assert.equal(isValidRole('manager'), true)
  assert.equal(isValidRole('auditor'), true)
  assert.equal(roleLabel('manager'), 'Loan Manager')
  assert.equal(roleLabel('auditor'), 'Auditor')

  // Managers rank above officers but below admins.
  assert.equal(roleAtLeast('manager', 'loan_officer'), true)
  assert.equal(roleAtLeast('manager', 'admin'), false)

  // Auditors can read every loan, but cannot satisfy officer checks or write.
  assert.equal(canAccessLoan(auditor, { borrowerId: 99 }), true)
  assert.equal(roleAtLeast('auditor', 'loan_officer'), false)
  assert.equal(canModifyLoanData('auditor'), false)
  assert.equal(canModifyLoanData('customer'), true)
  assert.equal(canModifyLoanData('manager'), true)

  assert.equal(isStaffRole('manager'), true)
  assert.equal(isStaffRole('auditor'), true)
  assert.equal(isStaffRole('customer'), false)
})
