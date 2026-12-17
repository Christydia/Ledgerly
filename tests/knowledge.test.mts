import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { KNOWLEDGE_PASSAGES, retrieveKnowledge } from '../lib/knowledge.ts'

test('knowledge base contains one passage per configured product plus policy passages', () => {
  const ids = new Set(KNOWLEDGE_PASSAGES.map((passage) => passage.id))
  for (const id of [
    'product-personal', 'product-home', 'product-education', 'product-business',
    'product-vehicle', 'product-gold', 'product-salary', 'product-property',
  ]) {
    assert.equal(ids.has(id), true)
  }
  assert.equal(ids.has('eligibility-policy'), true)
  assert.equal(ids.has('emi-formula'), true)
  assert.equal(ids.has('disbursement-policy'), true)
})

test('retrieval finds the relevant product and policy passages', () => {
  const home = retrieveKnowledge('What is the home loan interest rate and maximum tenure?', 3)
  assert.ok(home.some((passage) => passage.id === 'product-home'))
  assert.ok(home[0])

  const emi = retrieveKnowledge('How is the EMI calculated for a zero interest loan?', 3)
  assert.ok(emi.some((passage) => passage.id === 'emi-formula'))

  const security = retrieveKnowledge('Who can approve a loan and can the AI reject it?', 3)
  assert.ok(security.some((passage) => passage.id === 'eligibility-policy'))
})

test('retrieval returns nothing for unrelated questions instead of inventing context', () => {
  assert.deepEqual(retrieveKnowledge('xyzzy qqqwww', 3), [])
  assert.deepEqual(retrieveKnowledge('', 3), [])
})
