import * as assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

// The app's TypeScript uses extensionless relative imports resolved by the
// Next.js bundler. Teach Node's test runner the same resolution for the
// ledger store, which is otherwise only exercised through the web routes.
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

const dataDir = mkdtempSync(join(tmpdir(), 'ledgerly-store-test-'))
process.env.LEDGERLY_DATA_DIR = dataDir

let ledger: typeof import('../lib/store.ts')

before(async () => {
  ledger = await import('../lib/store.ts')
})

after(() => {
  ledger?.__resetStoreForTests()
  rmSync(dataDir, { recursive: true, force: true })
})

test('customer self-registration creates a customer-scoped account and borrower profile', () => {
  const store = ledger.getStore()
  const before = store.getBorrowerOptions().length
  const user = store.registerCustomer({
    name: 'New Customer',
    email: 'new.customer@example.com',
    phone: '+91 90000 00000',
    passwordHash: 'test-hash',
  })

  assert.equal(user.role, 'customer')
  assert.ok(user.borrowerId && user.borrowerId > 0)
  assert.equal(store.getBorrowerOptions().length, before + 1)
  const profile = store.getBorrowerProfile(user.borrowerId!)
  assert.equal(profile?.email, 'new.customer@example.com')

  assert.throws(
    () =>
      store.registerCustomer({
        name: 'Duplicate',
        email: 'NEW.customer@example.com',
        passwordHash: 'test-hash',
      }),
    (error: unknown) => error instanceof ledger.StoreError && error.statusCode === 409,
  )

  assert.throws(
    () => store.registerCustomer({ name: 'Bad Email', email: 'not-an-email', passwordHash: 'x' }),
    (error: unknown) => error instanceof ledger.StoreError,
  )
})

test('gateway transactions track order, capture and failure with idempotent lookups', () => {
  const store = ledger.getStore()
  const activeLoan = store.getDashboardData().loans.find((loan) => loan.status === 'active')
  assert.ok(activeLoan)

  const created = store.createPaymentTransaction({
    loanId: activeLoan!.id,
    amount: 2500,
    orderId: 'order_test_1',
  })
  assert.equal(created.status, 'created')
  assert.equal(created.orderId, 'order_test_1')

  const paid = store.markPaymentTransactionPaid({
    orderId: 'order_test_1',
    gatewayPaymentId: 'pay_test_1',
    method: 'upi',
    amount: 2500,
  })
  assert.equal(paid.transaction.status, 'paid')
  assert.equal(paid.alreadyPaid, false)

  const repeat = store.markPaymentTransactionPaid({
    orderId: 'order_test_1',
    gatewayPaymentId: 'pay_test_1',
    method: 'upi',
    amount: 2500,
  })
  assert.equal(repeat.alreadyPaid, true)

  const found = store.findPaymentTransaction({ gatewayPaymentId: 'pay_test_1' })
  assert.equal(found?.id, created.id)

  const stats = store.paymentTransactionStats()
  assert.ok(stats.paid >= 1)
  assert.ok(stats.successfulAmount >= 2500)

  const failedOrder = store.createPaymentTransaction({
    loanId: activeLoan!.id,
    amount: 999,
    orderId: 'order_test_2',
  })
  const failed = store.markPaymentTransactionFailed({
    orderId: failedOrder.orderId,
    gatewayPaymentId: 'pay_test_2',
    reason: 'Card declined',
  })
  assert.equal(failed?.status, 'failed')
  assert.equal(failed?.failureReason, 'Card declined')

  // A late capture for the same order (a successful retry) supersedes the
  // failed attempt and clears the failure reason.
  const recovered = store.markPaymentTransactionPaid({
    orderId: 'order_test_2',
    gatewayPaymentId: 'pay_test_3',
    amount: 999,
  })
  assert.equal(recovered.transaction.status, 'paid')
  assert.equal(recovered.transaction.failureReason, null)

  // A late failure notification must never downgrade a captured payment.
  const afterFailure = store.markPaymentTransactionFailed({
    orderId: 'order_test_2',
    gatewayPaymentId: 'pay_test_3',
    reason: 'Late decline',
  })
  assert.equal(afterFailure?.status, 'paid')
})

test('webhook events are deduplicated by provider event id', () => {
  const store = ledger.getStore()
  assert.equal(store.recordPaymentWebhookEvent('evt_test_1', 'payment.captured'), true)
  assert.equal(store.recordPaymentWebhookEvent('evt_test_1', 'payment.captured'), false)
  assert.equal(store.recordPaymentWebhookEvent('evt_test_2', 'payment.failed'), true)
})

test('document verification records the reviewer and requires a rejection reason', () => {
  const store = ledger.getStore()
  const activeLoan = store.getDashboardData().loans.find((loan) => loan.status === 'active')
  assert.ok(activeLoan)

  const doc = store.uploadDocument({
    loanId: activeLoan!.id,
    fileName: 'pan.pdf',
    mimeType: 'application/pdf',
    content: new Uint8Array([1, 2, 3, 4]),
    category: 'id_proof',
  })
  assert.equal(doc.verificationStatus, 'pending')

  const verified = store.reviewDocument({
    documentId: doc.id,
    status: 'verified',
    note: 'PAN matches the application',
    reviewerEmail: 'officer@ledgerly.app',
  })
  assert.equal(verified.verificationStatus, 'verified')
  assert.equal(verified.reviewedBy, 'officer@ledgerly.app')

  assert.throws(
    () =>
      store.reviewDocument({
        documentId: doc.id,
        status: 'rejected',
        reviewerEmail: 'officer@ledgerly.app',
      }),
    (error: unknown) => error instanceof ledger.StoreError,
  )
})

test('applications can be linked to a configured product with product-governed pricing', () => {
  const store = ledger.getStore()
  const created = store.createLoan({
    productId: 'personal',
    newBorrower: {
      fullName: 'Product Linked Borrower',
      email: 'product.linked@example.com',
      monthlyIncome: 90_000,
    },
    principal: 150_000,
    termMonths: 24,
  })

  const loan = store.getLoanById(created.id)
  assert.equal(loan?.productId, 'personal')
  assert.equal(loan?.interestRate, 14.5) // midpoint of the configured 10.5–18.5% band
  assert.equal(loan?.purpose, 'Personal loan')

  assert.throws(
    () =>
      store.createLoan({
        productId: 'gold',
        newBorrower: { fullName: 'Too Small', email: 'gold.small@example.com' },
        principal: 1_000,
        termMonths: 12,
      }),
    (error: unknown) => error instanceof ledger.StoreError,
  )

  assert.throws(
    () =>
      store.createLoan({
        productId: 'unknown-product',
        principal: 50_000,
        termMonths: 12,
      }),
    (error: unknown) => error instanceof ledger.StoreError,
  )
})

test('disbursement creates an account number, schedule and borrower notification', () => {
  const store = ledger.getStore()
  const created = store.createLoan({
    productId: 'personal',
    newBorrower: { fullName: 'Disburse Borrower', email: 'disburse@example.com' },
    principal: 100_000,
    termMonths: 12,
  })
  const loan = store.getLoanById(created.id)
  assert.ok(loan)

  store.updateLoanStatus(created.id, 'approve')
  const record = store.createDisbursement({
    loanId: created.id,
    approvedBy: 'manager@ledgerly.app',
    referenceNumber: 'UTR-TEST-1',
  })

  assert.match(record.loanAccountNumber, /^LN-\d{4}-\d{6}$/)
  assert.equal(record.sanctionedAmount, 100_000)
  assert.equal(record.schedule.length, 12)
  assert.ok(record.emi > 0)
  assert.equal(store.getDisbursementByLoan(created.id)?.referenceNumber, 'UTR-TEST-1')

  const notifications = store.listNotifications({ borrowerId: loan!.borrowerId })
  const disbursementNotice = notifications.find((entry) => entry.category === 'disbursement')
  assert.ok(disbursementNotice)
  assert.equal(disbursementNotice?.read, false)
  assert.equal(store.unreadNotificationCount({ borrowerId: loan!.borrowerId }) >= 1, true)
  assert.equal(store.markNotificationRead(disbursementNotice!.id, { borrowerId: loan!.borrowerId }), true)
  assert.equal(store.markNotificationRead(disbursementNotice!.id, { borrowerId: loan!.borrowerId }), false)

  assert.throws(
    () => store.createDisbursement({ loanId: created.id, approvedBy: 'manager@ledgerly.app' }),
    (error: unknown) => error instanceof ledger.StoreError,
  )
})
