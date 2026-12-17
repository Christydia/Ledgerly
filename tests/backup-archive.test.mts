import * as assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import JSZip from 'jszip'

// lib/backup-archive.ts imports './persistence' the way the Next.js bundler
// resolves it; teach plain Node the same extensions.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (specifier.startsWith('.')) {
        for (const suffix of ['.ts', '.mts', '/index.ts']) {
          try {
            return nextResolve(specifier + suffix, context)
          } catch {
            // try the next suffix
          }
        }
      }
      throw error
    }
  },
})

const root = mkdtempSync(join(tmpdir(), 'ledgerly-backup-'))
process.env.LEDGERLY_DATA_DIR = root

let backup!: typeof import('../lib/backup-archive.ts')

before(async () => {
  backup = await import('../lib/backup-archive.ts')
})

const storePath = join(root, 'ledgerly-store.json')

function store(overrides: Record<string, unknown> = {}) {
  return {
    version: 2,
    savedAt: '2026-12-11T00:00:00.000Z',
    borrowers: [{ id: 1, fullName: 'Maya Lin' }],
    loans: [{ id: 1 }],
    payments: [],
    documents: [{ id: 1, fileName: 'pan.pdf' }],
    users: [{ id: 1, role: 'admin' }],
    auditLogs: [],
    fraudAlerts: [],
    paymentTransactions: [],
    ...overrides,
  }
}

function writeStore(value: unknown) {
  mkdirSync(root, { recursive: true })
  writeFileSync(storePath, JSON.stringify(value))
}

function resetData() {
  for (const name of ['ledgerly-store.json', 'uploads', 'Backups', 'backup-settings.json']) {
    rmSync(join(root, name), { recursive: true, force: true })
  }
}

beforeEach(() => resetData())
after(() => rmSync(root, { recursive: true, force: true }))

test('a backup zip contains the manifest, the store and every upload', async () => {
  writeStore(store())
  mkdirSync(join(backup.uploadsDir(), 'kyc'), { recursive: true })
  writeFileSync(join(backup.uploadsDir(), 'pan.pdf'), Buffer.from('pan-bytes'))
  writeFileSync(join(backup.uploadsDir(), 'kyc', 'salary.txt'), 'salary')

  const archive = await backup.createBackupArchive({ kind: 'manual' })
  const zip = await JSZip.loadAsync(archive.buffer)

  assert.ok(zip.file('ledgerly-store.json'))
  assert.ok(zip.file('manifest.json'))
  assert.ok(zip.file('uploads/pan.pdf'))
  assert.ok(zip.file('uploads/kyc/salary.txt'))

  const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'))
  assert.equal(manifest.format, 'ledgerly-backup')
  assert.equal(manifest.formatVersion, 1)
  assert.equal(manifest.uploadFiles, 2)
  assert.equal(manifest.storeBytes, readFileSync(storePath).byteLength)
  assert.match(manifest.storeSha256, /^[0-9a-f]{64}$/)
  assert.match(archive.fileName, /^ledgerly-manual-.+\.zip$/)
})

test('backups refuse a missing or corrupt store instead of shipping junk', async () => {
  await assert.rejects(() => backup.createBackupArchive(), backup.BackupError)

  writeFileSync(storePath, '{not json')
  await assert.rejects(() => backup.createBackupArchive(), /valid Ledgerly JSON/)

  writeFileSync(storePath, JSON.stringify({ version: 2, borrowers: [] }))
  await assert.rejects(() => backup.createBackupArchive(), /missing the "loans" collection/)
})

test('restore replaces the store and uploads, and snapshots what it replaced', async () => {
  writeStore(store({ borrowers: [{ id: 1, fullName: 'Original' }] }))
  mkdirSync(backup.uploadsDir(), { recursive: true })
  writeFileSync(join(backup.uploadsDir(), 'old.pdf'), 'old')

  const archive = await backup.createBackupArchive({ kind: 'manual' })

  // Simulate later edits and a new document.
  writeStore(store({ borrowers: [{ id: 1, fullName: 'Edited' }], loans: [] }))
  writeFileSync(join(backup.uploadsDir(), 'later.pdf'), 'later')

  const result = await backup.restoreBackupArchive(archive.buffer)

  const restored = JSON.parse(readFileSync(storePath, 'utf8'))
  assert.equal(restored.borrowers[0].fullName, 'Original')
  assert.equal(restored.loans.length, 1)
  assert.equal(result.uploadFiles, 1)
  assert.ok(existsSync(join(backup.uploadsDir(), 'old.pdf')))
  assert.ok(!existsSync(join(backup.uploadsDir(), 'later.pdf')))
  assert.ok(result.snapshot, 'a pre-restore snapshot should be written')
  assert.ok(existsSync(join(backup.backupsDir(), result.snapshot!)))
})

test('restore rejects zip-slip paths, unexpected files and newer stores', async () => {
  const slip = new JSZip()
  slip.file('../evil.txt', 'bad')
  slip.file('ledgerly-store.json', JSON.stringify(store()))
  const slipBuffer = await slip.generateAsync({ type: 'nodebuffer' })

  const extra = new JSZip()
  extra.file('ledgerly-store.json', JSON.stringify(store()))
  extra.file('secrets.txt', 'nope')
  const extraBuffer = await extra.generateAsync({ type: 'nodebuffer' })

  const newer = new JSZip()
  newer.file('ledgerly-store.json', JSON.stringify(store({ version: 9 })))
  const newerBuffer = await newer.generateAsync({ type: 'nodebuffer' })

  const missing = new JSZip()
  missing.file('manifest.json', '{}')
  const missingBuffer = await missing.generateAsync({ type: 'nodebuffer' })

  // JSZip normalises `..` while reading, so the traversal attempt surfaces as
  // a file outside the allowed set — rejected either way.
  await assert.rejects(() => backup.restoreBackupArchive(slipBuffer), /unsafe|unexpected file/)
  await assert.rejects(() => backup.restoreBackupArchive(extraBuffer), /unexpected file/)
  await assert.rejects(() => backup.restoreBackupArchive(newerBuffer), /newer Ledgerly/)
  await assert.rejects(() => backup.restoreBackupArchive(missingBuffer), /missing ledgerly-store/)
  await assert.rejects(() => backup.restoreBackupArchive(Buffer.from('not a zip')), /readable .zip/)
})

test('the daily automatic backup is idempotent and prunes only its own archives', async () => {
  writeStore(store())

  const now = new Date('2026-12-11T09:00:00.000Z')
  const first = await backup.runAutoBackup(now)
  const second = await backup.runAutoBackup(now)

  assert.equal(first.created, true)
  assert.equal(second.created, false)
  assert.ok(existsSync(join(backup.backupsDir(), first.name!)))

  mkdirSync(backup.backupsDir(), { recursive: true })
  writeFileSync(join(backup.backupsDir(), 'ledgerly-auto-2026-01-01T00-00-00-000Z.zip'), 'old')
  writeFileSync(join(backup.backupsDir(), 'ledgerly-auto-2026-12-10T00-00-00-000Z.zip'), 'recent')
  writeFileSync(join(backup.backupsDir(), 'ledgerly-manual-2026-01-01T00-00-00-000Z.zip'), 'manual')

  const removed = backup.pruneAutoBackups(7, now)
  assert.deepEqual(removed, ['ledgerly-auto-2026-01-01T00-00-00-000Z.zip'])
  assert.ok(existsSync(join(backup.backupsDir(), 'ledgerly-auto-2026-12-10T00-00-00-000Z.zip')))
  assert.ok(existsSync(join(backup.backupsDir(), 'ledgerly-manual-2026-01-01T00-00-00-000Z.zip')))

  const listed = backup.listBackupArchives()
  assert.ok(listed.some((entry) => entry.name === first.name))
  assert.ok(listed.every((entry) => entry.bytes > 0))
})

test('retention accepts only 7 or 30 days', () => {
  assert.deepEqual(backup.setRetentionDays(7), { retentionDays: 7 })
  assert.deepEqual(backup.getBackupSettings(), { retentionDays: 7 })
  assert.deepEqual(backup.setRetentionDays(30), { retentionDays: 30 })
  assert.throws(() => backup.setRetentionDays(365), backup.BackupError)
  assert.throws(() => backup.setRetentionDays('30 days'), backup.BackupError)
  assert.deepEqual(backup.getBackupSettings(), { retentionDays: 30 })
})
