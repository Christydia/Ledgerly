import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { demoAccountsEnabled, isProductionRuntime } from '../lib/runtime.ts'

function setEnv(name: 'NODE_ENV' | 'APP_ENV', value: string | undefined) {
  const env = process.env as Record<string, string | undefined>
  if (value === undefined) delete env[name]
  else env[name] = value
}

test('production mode is detected from NODE_ENV or APP_ENV', () => {
  const nodeEnv = process.env.NODE_ENV
  const appEnv = process.env.APP_ENV
  try {
    setEnv('NODE_ENV', 'development')
    setEnv('APP_ENV', 'development')
    assert.equal(isProductionRuntime(), false)
    assert.equal(demoAccountsEnabled(), true)

    setEnv('APP_ENV', 'production')
    assert.equal(isProductionRuntime(), true)
    assert.equal(demoAccountsEnabled(), false)

    setEnv('APP_ENV', 'development')
    setEnv('NODE_ENV', 'production')
    assert.equal(isProductionRuntime(), true)
    assert.equal(demoAccountsEnabled(), false)
  } finally {
    setEnv('NODE_ENV', nodeEnv)
    setEnv('APP_ENV', appEnv)
  }
})
