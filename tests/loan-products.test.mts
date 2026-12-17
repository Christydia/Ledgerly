import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  amortizationSchedule,
  creditScoreBand,
  emiBreakdown,
  estimateAffordability,
  getLoanProduct,
  LOAN_PRODUCTS,
} from '../lib/loan-products.ts'

test('emiBreakdown matches the standard reducing-balance formula', () => {
  const breakdown = emiBreakdown(100_000, 12, 12)
  assert.ok(Math.abs(breakdown.emi - 8884.88) < 0.02)
  assert.ok(Math.abs(breakdown.totalPayable - 106_618.55) < 0.05)
  assert.ok(Math.abs(breakdown.totalInterest - 6_618.55) < 0.05)

  const zero = emiBreakdown(120_000, 0, 12)
  assert.equal(zero.emi, 10_000)
  assert.equal(zero.totalInterest, 0)
  assert.equal(zero.totalPayable, 120_000)
})

test('emiBreakdown guards invalid inputs', () => {
  assert.equal(emiBreakdown(0, 12, 12).emi, 0)
  assert.equal(emiBreakdown(100_000, 12, 0).emi, 0)
  assert.equal(emiBreakdown(Number.NaN, 12, 12).emi, 0)
})

test('estimateAffordability applies FOIR and existing obligations', () => {
  const result = estimateAffordability({
    monthlyIncome: 100_000,
    existingEmi: 10_000,
    annualRate: 12,
    months: 60,
    foir: 0.5,
  })
  assert.equal(result.maxEmi, 40_000)
  assert.ok(result.maxPrincipal > 1_700_000 && result.maxPrincipal < 1_900_000)
  assert.equal(result.foir, 50)

  const noIncome = estimateAffordability({ monthlyIncome: 0, annualRate: 12, months: 60 })
  assert.equal(noIncome.maxPrincipal, 0)
  assert.equal(noIncome.maxEmi, 0)
})

test('amortizationSchedule closes the balance and splits interest correctly', () => {
  const rows = amortizationSchedule(100_000, 12, 12)
  assert.equal(rows.length, 12)
  assert.equal(rows[0]!.month, 1)
  assert.equal(rows[0]!.openingBalance, 100_000)
  assert.ok(Math.abs(rows[0]!.interest - 1_000) < 0.01)
  assert.ok(Math.abs(rows[0]!.closingBalance - (100_000 - rows[0]!.principal)) < 0.02)
  assert.equal(rows[11]!.closingBalance, 0)
  const principalRepaid = rows.reduce((sum, row) => sum + row.principal, 0)
  assert.ok(Math.abs(principalRepaid - 100_000) < 0.1)
})

test('creditScoreBand maps CIBIL-style ranges', () => {
  assert.equal(creditScoreBand(800).tone, 'excellent')
  assert.equal(creditScoreBand(750).tone, 'excellent')
  assert.equal(creditScoreBand(725).tone, 'good')
  assert.equal(creditScoreBand(680).tone, 'fair')
  assert.equal(creditScoreBand(600).tone, 'poor')
  assert.equal(creditScoreBand(null).tone, 'unknown')
})

test('product catalogue is internally consistent', () => {
  assert.ok(LOAN_PRODUCTS.length >= 6)
  assert.equal(new Set(LOAN_PRODUCTS.map((product) => product.id)).size, LOAN_PRODUCTS.length)
  for (const product of LOAN_PRODUCTS) {
    assert.ok(product.rateMin > 0 && product.rateMax >= product.rateMin)
    assert.ok(product.amountMin > 0 && product.amountMax > product.amountMin)
    assert.ok(product.tenureMin > 0 && product.tenureMax >= product.tenureMin)
    assert.ok(product.highlights.length > 0)
  }
  assert.equal(getLoanProduct('gold')?.name, 'Gold loan')
  assert.equal(getLoanProduct('missing'), null)
})
