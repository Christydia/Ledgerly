import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { filterLoans, loanFilters, type LoanFilter } from '../lib/loan-filter.ts'
import type { LoanRow } from '../lib/types.ts'

const base: LoanRow = {
  id: 42,
  borrowerId: 7,
  borrowerName: 'Maya Lin',
  borrowerEmail: 'maya.lin@example.com',
  creditScore: 762,
  monthlyIncome: 8200,
  principal: 25000,
  interestRate: 8.5,
  termMonths: 24,
  purpose: 'Equipment expansion',
  status: 'active',
  startDate: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  monthlyPayment: 1136.39,
  totalDue: 27273.36,
  totalPaid: 2272.78,
  outstanding: 24999,
  paymentsCount: 2,
  documentsCount: 1,
  manualReview: false,
  riskFlags: [],
}

const loans: LoanRow[] = [
  base,
  { ...base, id: 43, borrowerName: 'Carlos Rivera', borrowerEmail: 'carlos@example.com', purpose: 'Working capital', status: 'pending' },
  { ...base, id: 44, borrowerName: 'Elena Rostova', borrowerEmail: 'elena@example.com', purpose: 'Inventory', status: 'rejected', riskFlags: ['duplicate KYC'] },
]

test('search filters by borrower, purpose, email, id, status and risk text', () => {
  assert.equal(filterLoans(loans, 'maya').length, 1)
  assert.equal(filterLoans(loans, ' working CAPITAL ').length, 1)
  assert.equal(filterLoans(loans, 'carlos@example.com').length, 1)
  assert.equal(filterLoans(loans, '44').length, 1)
  assert.equal(filterLoans(loans, '#44').length, 1)
  assert.equal(filterLoans(loans, 'loan #44').length, 1)
  assert.equal(filterLoans(loans, 'loan 44').length, 1)
  assert.equal(filterLoans(loans, '₹25,000').length, 3)
  assert.equal(filterLoans(loans, 'rejected').length, 1)
  assert.equal(filterLoans(loans, 'duplicate kyc').length, 1)
  assert.equal(filterLoans(loans, 'equipment').length, 1)
})

test('status tabs combine with search and include rejected loans', () => {
  const filters: LoanFilter[] = loanFilters.map((item) => item.value)
  assert.ok(filters.includes('rejected'))
  assert.equal(filterLoans(loans, '', 'pending').length, 1)
  assert.equal(filterLoans(loans, 'example.com', 'pending').length, 1)
  assert.equal(filterLoans(loans, 'maya', 'pending').length, 0)
  assert.equal(filterLoans(loans, '', 'rejected')[0].borrowerName, 'Elena Rostova')
})

test('empty or whitespace query returns all loans subject to filter', () => {
  assert.equal(filterLoans(loans, '   ').length, loans.length)
  assert.equal(filterLoans(loans, '', 'all').length, loans.length)
})
