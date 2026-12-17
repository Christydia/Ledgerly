import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  borrowerProfiles,
  collectionEfficiency,
  collectionMomentum,
  formatPercent,
  portfolioHealth,
  portfolioMetrics,
  purposeBreakdown,
} from '../lib/analytics.ts'
import type { LoanRow, PaymentRow } from '../lib/types.ts'

function loan(overrides: Partial<LoanRow> = {}): LoanRow {
  return {
    id: 1,
    borrowerId: 1,
    borrowerName: 'Asha Rao',
    borrowerEmail: 'asha@example.com',
    creditScore: 760,
    monthlyIncome: 90_000,
    principal: 100_000,
    interestRate: 12,
    termMonths: 12,
    purpose: 'Personal',
    status: 'active',
    startDate: '2026-01-01',
    createdAt: '2026-01-01T00:00:00.000Z',
    monthlyPayment: 8884.88,
    totalDue: 106_618.55,
    totalPaid: 53_309.28,
    outstanding: 53_309.27,
    paymentsCount: 6,
    documentsCount: 2,
    manualReview: false,
    riskFlags: [],
    ...overrides,
  }
}

const payments: PaymentRow[] = [
  {
    id: 1,
    loanId: 1,
    borrowerName: 'Asha Rao',
    amount: 8884.88,
    method: 'upi',
    note: null,
    paidAt: '2026-02-01T00:00:00.000Z',
  },
  {
    id: 2,
    loanId: 1,
    borrowerName: 'Asha Rao',
    amount: 8884.88,
    method: 'upi',
    note: null,
    paidAt: '2026-05-01T00:00:00.000Z',
  },
]

test('collectionEfficiency is paid over contractual due', () => {
  assert.ok(Math.abs(collectionEfficiency([loan()]) - 50) < 0.001)
  assert.equal(collectionEfficiency([loan({ totalDue: 0, totalPaid: 0 })]), 0)
})

test('portfolioMetrics aggregates the book', () => {
  const metrics = portfolioMetrics(
    [
      loan(),
      loan({ id: 2, borrowerId: 2, borrowerName: 'Vikram', status: 'pending', creditScore: 680, principal: 50_000, outstanding: 0, totalPaid: 0, totalDue: 0, monthlyPayment: 0 }),
      loan({ id: 3, borrowerId: 3, borrowerName: 'Neha', status: 'defaulted', creditScore: null, principal: 80_000, outstanding: 40_000, manualReview: true }),
      loan({ id: 4, borrowerId: 4, borrowerName: 'Ravi', status: 'rejected', creditScore: null, principal: 25_000, outstanding: 0, totalPaid: 0, totalDue: 0 }),
    ],
    payments,
  )

  assert.equal(metrics.totalDisbursed, 230_000)
  assert.ok(Math.abs(metrics.outstanding - 93_309.27) < 0.01)
  assert.equal(metrics.atRiskAmount, 40_000)
  assert.equal(metrics.pendingAmount, 50_000)
  assert.equal(metrics.manualReviewCount, 1)
  assert.equal(metrics.avgCreditScore, 720)
  assert.equal(metrics.activeBorrowers, 1)
  assert.ok(metrics.approvalRate > 66 && metrics.approvalRate < 67)
})

test('borrowerProfiles rolls loans up by borrower and flags risk', () => {
  const profiles = borrowerProfiles(
    [
      loan(),
      loan({ id: 2, principal: 50_000, status: 'defaulted', outstanding: 20_000 }),
      loan({ id: 3, borrowerId: 9, borrowerName: 'New Borrower', borrowerEmail: 'new@example.com', status: 'pending', creditScore: null, principal: 10_000, outstanding: 0, totalPaid: 0, totalDue: 0 }),
    ],
    payments,
  )

  const asha = profiles.find((profile) => profile.id === 1)!
  assert.equal(asha.loanCount, 2)
  assert.equal(asha.status, 'at_risk')
  assert.equal(asha.totalBorrowed, 150_000)
  assert.equal(asha.lastPaymentAt, '2026-05-01T00:00:00.000Z')
  assert.equal(asha.creditScore, 760)

  const newBorrower = profiles.find((profile) => profile.id === 9)!
  assert.equal(newBorrower.status, 'pending')
  assert.equal(newBorrower.creditScore, null)
})

test('purposeBreakdown shares add up to 100%', () => {
  const slices = purposeBreakdown([
    loan({ id: 1, purpose: 'Personal', principal: 60_000 }),
    loan({ id: 2, purpose: 'Personal', principal: 40_000 }),
    loan({ id: 3, purpose: 'Home', principal: 120_000 }),
    loan({ id: 4, purpose: 'Rejected', principal: 999_000, status: 'rejected' }),
  ])

  assert.equal(slices.length, 2)
  assert.equal(slices[0]!.purpose, 'Home')
  assert.ok(Math.abs(slices[0]!.share - 54.5454) < 0.01)
  assert.ok(Math.abs(slices.reduce((sum, slice) => sum + slice.share, 0) - 100) < 0.001)
})

test('collectionMomentum and formatPercent handle edges', () => {
  assert.equal(collectionMomentum([]), 0)
  assert.equal(collectionMomentum([{ month: 'Jan', amount: 100 }]), 0)
  assert.equal(collectionMomentum([{ month: 'Jan', amount: 100 }, { month: 'Feb', amount: 150 }]), 50)
  assert.equal(collectionMomentum([{ month: 'Jan', amount: 0 }, { month: 'Feb', amount: 50 }]), 100)
  assert.equal(collectionMomentum([{ month: 'Jan', amount: 200 }, { month: 'Feb', amount: 100 }]), -50)
  assert.equal(formatPercent(12.345), '12.3%')
  assert.equal(formatPercent(Number.NaN), '—')
})

test('portfolioHealth returns a bounded score and an explanation', () => {
  const health = portfolioHealth([loan(), loan({ id: 2, status: 'defaulted', outstanding: 10_000 })])
  assert.ok(health.score >= 0 && health.score <= 100)
  assert.ok(['strong', 'stable', 'watch', 'fragile'].includes(health.band))
  assert.ok(health.reasons.length > 0)
  assert.ok(health.summary.length > 0)
})
