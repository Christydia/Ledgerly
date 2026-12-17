import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { csvCell, sanitizeFilename, toCsv } from '../lib/csv.ts'

test('csvCell escapes commas, quotes and newlines', () => {
  assert.equal(csvCell('plain'), 'plain')
  assert.equal(csvCell('a,b'), '"a,b"')
  assert.equal(csvCell('say "hi"'), '"say ""hi"""')
  assert.equal(csvCell('line\nbreak'), '"line\nbreak"')
  assert.equal(csvCell(null), '')
  assert.equal(csvCell(undefined), '')
})

test('csvCell neutralises spreadsheet formula injection', () => {
  assert.equal(csvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)")
  assert.equal(csvCell('+91 98765 43210'), "'+91 98765 43210")
  assert.equal(csvCell('-42'), "'-42")
  assert.equal(csvCell('@import'), "'@import")
})

test('toCsv writes a header and one row per record', () => {
  const rows = [
    { id: 1, name: 'Asha, Rao', amount: 1000 },
    { id: 2, name: 'Vikram', amount: 2000 },
  ]
  const csv = toCsv(
    [
      { key: 'id', label: 'ID', value: (row) => row.id },
      { key: 'name', label: 'Borrower', value: (row) => row.name },
      { key: 'amount', label: 'Amount (INR)', value: (row) => row.amount },
    ],
    rows,
  )
  const lines = csv.split('\r\n')
  assert.equal(lines.length, 3)
  assert.equal(lines[0], 'ID,Borrower,Amount (INR)')
  assert.equal(lines[1], '1,"Asha, Rao",1000')
  assert.equal(lines[2], '2,Vikram,2000')
})

test('sanitizeFilename keeps exports safe', () => {
  assert.equal(sanitizeFilename('ledgerly-loans-2026-12-07.csv'), 'ledgerly-loans-2026-12-07.csv')
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd')
  assert.equal(sanitizeFilename(''), 'export')
})
