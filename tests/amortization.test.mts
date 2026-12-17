import * as assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { buildAmortizationSchedule, summarizeSchedule } from '../lib/amortization.ts'
import type { LoanRow, PaymentRow } from '../lib/types.ts'

function loan(overrides: Partial<LoanRow> = {}): LoanRow {
  return {
    id: 1,
    borrowerId: 1,
    borrowerName: 'Test Borrower',
    borrowerEmail: 'test@example.com',
    creditScore: 720,
    monthlyIncome: 50000,
    principal: 120_000,
    interestRate: 12,
    termMonths: 12,
    purpose: 'Test',
    status: 'active',
    startDate: '2026-01-01T00:00:00.000Z',
    createdAt: '2025-12-01T00:00:00.000Z',
    monthlyPayment: 10_661.85,
    totalDue: 127_942.2,
    totalPaid: 0,
    outstanding: 120_000,
    paymentsCount: 0,
    documentsCount: 0,
    manualReview: false,
    riskFlags: [],
    ...overrides,
  }
}

function payment(id: number, amount: number, paidAt: string): PaymentRow {
  return { id, loanId: 1, borrowerName: 'Test Borrower', amount, method: 'upi', note: null, paidAt }
}

const asOf = new Date('2026-06-15T00:00:00.000Z')

test('zero-interest schedule repays principal exactly across all installments', () => {
  const schedule = buildAmortizationSchedule(
    loan({ principal: 1200, interestRate: 0, termMonths: 12, monthlyPayment: 100, totalDue: 1200 }),
    [],
    asOf,
  )
  assert.equal(schedule.length, 12)
  assert.equal(schedule[0].interest, 0)
  assert.equal(schedule.at(-1)!.closingBalance, 0)
  const summary = summarizeSchedule(schedule)
  assert.equal(summary.totalInterest, 0)
  assert.ok(Math.abs(summary.totalPrincipal - 1200) < 0.05)
})

test('reducing-balance schedule accrues interest and closes at zero', () => {
  const schedule = buildAmortizationSchedule(loan(), [], asOf)
  assert.equal(schedule.length, 12)
  assert.ok(schedule[0].interest > 0)
  assert.ok(schedule[0].principal < schedule[0].emi)
  assert.equal(schedule.at(-1)!.closingBalance, 0)
  for (const row of schedule) {
    assert.ok(Math.abs(row.openingBalance - row.principal - row.closingBalance) < 0.05)
  }
})

test('repayments are allocated in order and mark installments paid, due or upcoming', () => {
  const base = loan()
  const schedule = buildAmortizationSchedule(
    base,
    [payment(1, base.monthlyPayment, '2026-02-01T00:00:00.000Z'), payment(2, base.monthlyPayment, '2026-03-01T00:00:00.000Z')],
    asOf,
  )
  assert.equal(schedule[0].status, 'paid')
  assert.equal(schedule[1].status, 'paid')
  assert.equal(schedule[2].status, 'due')
  assert.equal(schedule[11].status, 'upcoming')
  const summary = summarizeSchedule(schedule)
  assert.equal(summary.paidInstallments, 2)
  assert.ok(summary.overdueInstallments >= 1)
})

test('a partial repayment marks only one installment as partially paid', () => {
  const base = loan()
  const schedule = buildAmortizationSchedule(base, [payment(1, 500, '2026-02-01T00:00:00.000Z')], asOf)
  assert.equal(schedule[0].status, 'partially_paid')
  assert.ok(schedule[0].paidAmount > 0)
  assert.equal(schedule[1].status, 'due')
})
