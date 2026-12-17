import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { safeRedirectPath } from '../lib/redirect.ts'

test('safeRedirectPath allows same-origin absolute paths', () => {
  assert.equal(safeRedirectPath('/'), '/')
  assert.equal(safeRedirectPath('/loans?status=pending'), '/loans?status=pending')
  assert.equal(safeRedirectPath('/#loans'), '/#loans')
  assert.equal(safeRedirectPath('  /overview  '), '/overview')
})

test('safeRedirectPath collapses open-redirect tricks to the home path', () => {
  for (const value of [
    null,
    undefined,
    '',
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/%5Cevil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '/\nsomething',
    '/\tsomething',
    'relative/path',
  ]) {
    assert.equal(safeRedirectPath(value), '/', `expected ${String(value)} to be rejected`)
  }
})
