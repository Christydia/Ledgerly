import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatGeminiError, getGeminiApiKey, getGeminiModel, isGeminiConfigured } from '../lib/gemini.ts'

test('Gemini key is optional, trimmed, unquoted and never exposed in errors', () => {
  const previousKey = process.env.GEMINI_API_KEY
  const key = 'TEST_GEMINI_KEY_0123456789abcdef'
  try {
    delete process.env.GEMINI_API_KEY
    assert.equal(isGeminiConfigured(), false)
    assert.equal(getGeminiApiKey(), '')

    process.env.GEMINI_API_KEY = `  "${key}"  `
    assert.equal(isGeminiConfigured(), true)
    assert.equal(getGeminiApiKey(), key)

    const { message, status } = formatGeminiError(new Error(`API_KEY_INVALID key=${key}`))
    assert.equal(status, 403)
    assert.ok(!message.includes(key))
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = previousKey
  }
})

test('Gemini model has safe default and trims env', () => {
  const previous = process.env.GEMINI_MODEL
  try {
    delete process.env.GEMINI_MODEL
    assert.equal(getGeminiModel(), 'gemini-flash-latest')
    process.env.GEMINI_MODEL = '  gemini-flash-latest  '
    assert.equal(getGeminiModel(), 'gemini-flash-latest')
    process.env.GEMINI_MODEL = '   '
    assert.equal(getGeminiModel(), 'gemini-flash-latest')
  } finally {
    if (previous === undefined) delete process.env.GEMINI_MODEL
    else process.env.GEMINI_MODEL = previous
  }
})

test('Gemini error statuses are mapped without leaking raw provider output', () => {
  assert.equal(formatGeminiError(new Error('RESOURCE_EXHAUSTED')).status, 429)
  assert.equal(formatGeminiError(new Error('NOT_FOUND')).status, 404)
  assert.equal(formatGeminiError(new Error('GEMINI_API_KEY is not configured')).status, 500)
  assert.ok(!formatGeminiError(new Error('Unknown provider failure')).message.includes('undefined'))
})
