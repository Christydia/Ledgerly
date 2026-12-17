import * as assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  appendJsonLine,
  ensureBackups,
  isDirectoryWritable,
  listBackups,
  monthlyLogPath,
  pruneMonthlyLogs,
  readJsonFile,
  writeFileAtomic,
  writeJsonAtomic,
} from '../lib/persistence.ts'

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'ledgerly-test-'))
}

test('atomic writes replace content and readJsonFile reports missing files', () => {
  const dir = tempDir()
  try {
    const target = join(dir, 'nested', 'state.json')
    assert.equal(readJsonFile(target), null)
    writeJsonAtomic(target, { hello: 'world' })
    assert.deepEqual(readJsonFile<{ hello: string }>(target), { hello: 'world' })
    writeJsonAtomic(target, { hello: 'again', count: 2 })
    assert.deepEqual(readJsonFile<{ hello: string; count: number }>(target), {
      hello: 'again',
      count: 2,
    })
    writeFileAtomic(join(dir, 'blob.bin'), new Uint8Array([1, 2, 3]))
    assert.deepEqual([...readFileSync(join(dir, 'blob.bin'))], [1, 2, 3])
    assert.equal(isDirectoryWritable(dir), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('backups are created once per day and retained', () => {
  const dir = tempDir()
  try {
    const state = join(dir, 'ledgerly-store.json')
    writeFileSync(state, '{"version":1}')
    const first = ensureBackups(state, join(dir, 'backups'), { now: new Date('2026-12-05T10:00:00Z') })
    assert.equal(first.length, 2)
    const second = ensureBackups(state, join(dir, 'backups'), {
      now: new Date('2026-12-05T18:00:00Z'),
    })
    assert.equal(second.length, 0)
    const nextDay = ensureBackups(state, join(dir, 'backups'), {
      now: new Date('2026-12-06T00:01:00Z'),
    })
    assert.equal(nextDay.length, 1)
    assert.ok(listBackups(join(dir, 'backups')).length >= 3)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('monthly logs are pruned by retention window', () => {
  const dir = tempDir()
  try {
    appendJsonLine(monthlyLogPath(dir, 'audit', new Date('2020-01-15T00:00:00Z')), { a: 1 })
    appendJsonLine(monthlyLogPath(dir, 'audit', new Date('2026-12-01T00:00:00Z')), { a: 2 })
    const removed = pruneMonthlyLogs(dir, 'audit', 24, new Date('2026-12-05T00:00:00Z'))
    assert.equal(removed.length, 1)
    assert.equal(existsSync(join(dir, 'audit-2026-12.jsonl')), true)
    assert.equal(existsSync(join(dir, 'audit-2020-01.jsonl')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
