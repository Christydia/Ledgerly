import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  formatBytes,
  formatCurrency,
  monthlyPayment,
} from '../lib/finance.ts'

test('monthlyPayment computes zero-interest and standard amortized payments', () => {
  assert.equal(monthlyPayment(1200, 0, 12), 100)
  assert.equal(monthlyPayment(0, 10, 12), 0)
  const payment = monthlyPayment(10000, 12, 12)
  assert.ok(Math.abs(payment - 888.49) < 0.05)
  assert.ok(Math.abs(monthlyPayment(100000, 12, 12) - 8884.87) < 0.05)
})

test('formatCurrency and formatBytes format values accurately', () => {
  assert.match(formatCurrency(1500), /1,500/)
  assert.match(formatCurrency(150000), /1,50,000/)
  assert.match(formatCurrency(1500.5, 'precise'), /1,500\.50/)
  assert.equal(formatBytes(512), '512 B')
  assert.equal(formatBytes(2048), '2.0 KB')
})

test('every document category has a human label', () => {
  for (const category of DOCUMENT_CATEGORIES) {
    assert.ok(DOCUMENT_CATEGORY_LABELS[category].length > 0)
  }
})
