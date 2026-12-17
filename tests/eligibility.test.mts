import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateEligibility, type EligibilityInput } from '../lib/eligibility.ts'
import { LOAN_PRODUCTS, getLoanProduct } from '../lib/loan-products.ts'

const base: EligibilityInput = {
  productId: 'personal',
  requestedAmount: 200_000,
  tenureMonths: 24,
  monthlyIncome: 80_000,
  existingEmi: 5_000,
  employmentType: 'salaried',
  employmentMonths: 24,
  documentsProvided: ['id_proof', 'income_proof', 'bank_statement'],
}

test('all configured loan products are present with valid bands', () => {
  assert.equal(LOAN_PRODUCTS.length, 9)
  const ids = new Set(LOAN_PRODUCTS.map((product) => product.id))
  for (const id of ['personal', 'home', 'education', 'business', 'vehicle', 'gold', 'salary', 'property', 'emergency']) {
    assert.equal(ids.has(id as never), true, `${id} should be configured`)
  }
  for (const product of LOAN_PRODUCTS) {
    assert.equal(getLoanProduct(product.id)?.name, product.name)
    assert.ok(product.amountMin > 0 && product.amountMax >= product.amountMin)
    assert.ok(product.tenureMin > 0 && product.tenureMax >= product.tenureMin)
    assert.ok(product.rateMin >= 0 && product.rateMax >= product.rateMin)
  }
})

test('eligibility passes clear cases and reports indicative EMI without deciding approval', () => {
  const result = evaluateEligibility(base)
  assert.equal(result.passed, true)
  assert.equal(result.indicativeOnly, true)
  assert.ok(result.estimatedEmi > 0)
  assert.ok(result.totalInterest > 0)
  assert.ok(result.processingFee > 0)
  assert.equal(result.missingDocuments.length, 0)
  assert.match(result.summary, /not an approval/i)
  assert.equal(result.factors.every((factor) => factor.passed), true)
})

test('eligibility flags out-of-range amounts, missing documents and weak affordability', () => {
  const tooSmall = evaluateEligibility({ ...base, requestedAmount: 1_000 })
  assert.equal(tooSmall.passed, false)
  assert.equal(tooSmall.factors.find((factor) => factor.key === 'amount')?.passed, false)

  const missingDocs = evaluateEligibility({ ...base, documentsProvided: [] })
  assert.equal(missingDocs.passed, false)
  assert.equal(missingDocs.factors.find((factor) => factor.key === 'documents')?.passed, false)
  assert.deepEqual(missingDocs.missingDocuments, ['ID proof', 'Income proof', 'Bank statement'])

  const overCommitted = evaluateEligibility({ ...base, monthlyIncome: 12_000, existingEmi: 11_000 })
  assert.equal(overCommitted.passed, false)
  assert.equal(overCommitted.factors.find((factor) => factor.key === 'dti')?.passed, false)
  assert.equal(overCommitted.factors.find((factor) => factor.key === 'affordability')?.passed, false)
})

test('product-specific rules apply to gold and property loans', () => {
  const gold = evaluateEligibility({
    ...base,
    productId: 'gold',
    requestedAmount: 100_000,
    tenureMonths: 12,
    documentsProvided: ['id_proof'],
  })
  assert.equal(gold.passed, true)

  const property = evaluateEligibility({
    ...base,
    productId: 'property',
    requestedAmount: 1_000,
    tenureMonths: 12,
    documentsProvided: ['id_proof'],
  })
  assert.equal(property.passed, false)
  assert.equal(property.factors.find((factor) => factor.key === 'amount')?.passed, false)
})

test('unknown product is rejected rather than silently priced', () => {
  assert.throws(() => evaluateEligibility({ ...base, productId: 'crypto' }), /Unknown loan product/)
})
