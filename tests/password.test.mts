import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  hashPassword,
  isSupportedHash,
  passwordPolicyError,
  verifyPassword,
} from '../lib/password.ts'

test('scrypt hashes verify and reject wrong passwords', () => {
  const hash = hashPassword('CorrectHorse@123')
  assert.match(hash, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/)
  assert.equal(isSupportedHash(hash), true)
  assert.equal(verifyPassword('CorrectHorse@123', hash), true)
  assert.equal(verifyPassword('WrongHorse@123', hash), false)
  assert.equal(verifyPassword('', hash), false)
})

test('dotenv-escaped hashes verify after normalisation', () => {
  const hash = hashPassword('EscapedHash@123')
  const escaped = hash.replace(/\$/g, '\\$')
  assert.equal(isSupportedHash(escaped), true)
  assert.equal(verifyPassword('EscapedHash@123', escaped), true)
})

test('malformed hashes fail closed', () => {
  assert.equal(isSupportedHash(''), false)
  assert.equal(isSupportedHash('plain-text'), false)
  assert.equal(isSupportedHash('scrypt$only$'), false)
  assert.equal(verifyPassword('anything', 'scrypt$zz$zz'), false)
})

test('password policy enforces length and character classes', () => {
  assert.ok(passwordPolicyError('short'))
  assert.ok(passwordPolicyError('alllowercase123!'))
  assert.ok(passwordPolicyError('NoNumbersHere!'))
  assert.ok(passwordPolicyError('NoSymbolsHere123'))
  assert.equal(passwordPolicyError('StrongPass@123'), null)
})
