/**
 * One-click backup & restore for the durable local store.
 *
 * A backup is a single `.zip` containing:
 *   manifest.json         format, timestamp, counts, SHA-256 of the store
 *   ledgerly-store.json   the full ledger (borrowers, loans, payments, users…)
 *   uploads/**            every KYC document file
 *
 * Nothing here touches the in-memory store until `restoreBackupArchive`
 * succeeds; the current data is archived first, so a bad restore is reversible.
 */
import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import JSZip from 'jszip'
import {
  getDataDir,
  readJsonFile,
  writeFileAtomic,
  writeJsonAtomic,
} from './persistence'

export const BACKUP_FOLDER = 'backups'
export const RETENTION_OPTIONS = [7, 30] as const
export const DEFAULT_RETENTION_DAYS = 30
export const BACKUP_FORMAT = 'ledgerly-backup'
export const BACKUP_FORMAT_VERSION = 1

const MAX_RESTORE_BYTES = 512 * 1024 * 1024
const MAX_BACKUP_ENTRIES = 20_000

export type BackupManifest = {
  format: typeof BACKUP_FORMAT
  formatVersion: number
  createdAt: string
  storeBytes: number
  storeSha256: string
  uploadFiles: number
  uploadBytes: number
}

export type BackupEntry = {
  name: string
  kind: 'auto' | 'manual' | 'pre-restore'
  bytes: number
  createdAt: string
}

export type BackupSettings = {
  retentionDays: number
}

export class BackupError extends Error {
  statusCode: number

  constructor(message: string, statusCode = 400) {
    super(message)
    this.name = 'BackupError'
    this.statusCode = statusCode
  }
}

/* ------------------------------------------------------------------ */
/* Paths                                                              */
/* ------------------------------------------------------------------ */

export function backupsDir(): string {
  return join(getDataDir(), BACKUP_FOLDER)
}

export function storeFile(): string {
  return join(getDataDir(), 'ledgerly-store.json')
}

export function uploadsDir(): string {
  return join(getDataDir(), 'uploads')
}

function settingsFile(): string {
  return join(getDataDir(), 'backup-settings.json')
}

/* ------------------------------------------------------------------ */
/* Settings                                                           */
/* ------------------------------------------------------------------ */

export function getBackupSettings(): BackupSettings {
  try {
    const raw = readJsonFile<{ retentionDays?: unknown }>(settingsFile())
    const days = Number(raw?.retentionDays)
    if (RETENTION_OPTIONS.includes(days as (typeof RETENTION_OPTIONS)[number])) {
      return { retentionDays: days }
    }
  } catch {
    // A corrupt settings file falls back to the default.
  }
  return { retentionDays: DEFAULT_RETENTION_DAYS }
}

export function setRetentionDays(days: unknown): BackupSettings {
  const value = Number(days)
  if (!RETENTION_OPTIONS.includes(value as (typeof RETENTION_OPTIONS)[number])) {
    throw new BackupError(`Retention must be one of ${RETENTION_OPTIONS.join(' or ')} days.`)
  }
  const settings: BackupSettings = { retentionDays: value }
  writeJsonAtomic(settingsFile(), settings)
  return settings
}

/* ------------------------------------------------------------------ */
/* Validation                                                         */
/* ------------------------------------------------------------------ */

type StoreShape = {
  version: number
  borrowers: unknown[]
  loans: unknown[]
  payments: unknown[]
  documents: unknown[]
  users: unknown[]
}

function parseStore(buffer: Buffer): StoreShape {
  let parsed: unknown
  try {
    parsed = JSON.parse(buffer.toString('utf8'))
  } catch {
    throw new BackupError('The backup does not contain valid Ledgerly JSON.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BackupError('The backup store is not a JSON object.')
  }
  const candidate = parsed as Record<string, unknown>
  if (!Number.isInteger(candidate.version) || (candidate.version as number) < 1) {
    throw new BackupError('The backup store has no valid version.')
  }
  if ((candidate.version as number) > 2) {
    throw new BackupError(
      `The backup was written by a newer Ledgerly version (store v${candidate.version}).`,
    )
  }
  for (const key of ['borrowers', 'loans', 'payments', 'documents', 'users'] as const) {
    if (!Array.isArray(candidate[key])) {
      throw new BackupError(`The backup store is missing the "${key}" collection.`)
    }
  }
  return candidate as unknown as StoreShape
}

/* ------------------------------------------------------------------ */
/* Creating archives                                                  */
/* ------------------------------------------------------------------ */

function stamp(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

function isInside(base: string, candidate: string): boolean {
  const normalisedBase = resolve(base) + sep
  const normalisedCandidate = resolve(candidate)
  return normalisedCandidate === resolve(base) || normalisedCandidate.startsWith(normalisedBase)
}

function addDirectory(zip: JSZip, directory: string, prefix: string, counters: { files: number; bytes: number }) {
  if (!existsSync(directory)) return
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = join(directory, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      addDirectory(zip, absolute, `${prefix}${entry.name}/`, counters)
      continue
    }
    if (!entry.isFile()) continue
    const data = readFileSync(absolute)
    zip.file(`${prefix}${entry.name}`, data)
    counters.files += 1
    counters.bytes += data.byteLength
  }
}

export type BackupArchive = {
  buffer: Buffer
  manifest: BackupManifest
  fileName: string
}

export async function createBackupArchive(options: { kind?: BackupEntry['kind'] } = {}): Promise<BackupArchive> {
  const source = storeFile()
  if (!existsSync(source)) {
    throw new BackupError('There is no ledger store to back up yet.', 404)
  }

  const storeBuffer = readFileSync(source)
  const store = parseStore(storeBuffer)

  const counters = { files: 0, bytes: 0 }
  const zip = new JSZip()
  addDirectory(zip, uploadsDir(), 'uploads/', counters)

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt: new Date().toISOString(),
    storeBytes: storeBuffer.byteLength,
    storeSha256: createHash('sha256').update(storeBuffer).digest('hex'),
    uploadFiles: counters.files,
    uploadBytes: counters.bytes,
  }

  zip.file('manifest.json', `${JSON.stringify(manifest, null, 2)}\n`)
  zip.file('ledgerly-store.json', storeBuffer)

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  })

  const kind = options.kind ?? 'manual'
  const fileName = `ledgerly-${kind}-${stamp()}.zip`
  return { buffer, manifest, fileName }
}

/* ------------------------------------------------------------------ */
/* Local backup folder                                                */
/* ------------------------------------------------------------------ */

const ARCHIVE_PATTERN = /^ledgerly-(auto|manual|pre-restore)-(\d{4}-\d{2}-\d{2})T[\d-]+Z\.zip$/

export function listBackupArchives(): BackupEntry[] {
  const directory = backupsDir()
  if (!existsSync(directory)) return []
  const entries: BackupEntry[] = []
  for (const name of readdirSync(directory)) {
    const match = name.match(ARCHIVE_PATTERN)
    if (!match) continue
    const absolute = join(directory, name)
    try {
      const stats = statSync(absolute)
      entries.push({
        name,
        kind: match[1] as BackupEntry['kind'],
        bytes: stats.size,
        createdAt: stats.mtime.toISOString(),
      })
    } catch {
      // Skip unreadable entries.
    }
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** Removes auto backups older than the retention window. Returns removed names. */
export function pruneAutoBackups(retentionDays = getBackupSettings().retentionDays, now = new Date()): string[] {
  const directory = backupsDir()
  if (!existsSync(directory)) return []
  const cutoff = now.getTime() - retentionDays * 86_400_000
  const removed: string[] = []
  for (const name of readdirSync(directory)) {
    const match = name.match(ARCHIVE_PATTERN)
    if (!match || match[1] !== 'auto') continue
    const day = Date.parse(`${match[2]}T00:00:00.000Z`)
    if (!Number.isFinite(day)) continue
    if (day >= cutoff) continue
    try {
      rmSync(join(directory, name), { force: true })
      removed.push(name)
    } catch {
      // Retention failures must never stop the app.
    }
  }
  return removed
}

/** Writes today's automatic backup once, then applies retention. */
export async function runAutoBackup(
  now = new Date(),
): Promise<{ created: boolean; name: string | null; removed: string[] }> {
  const directory = backupsDir()
  mkdirSync(directory, { recursive: true })

  // One archive per calendar day (UTC). The scheduler runs every few hours, so
  // the fixed per-day name is what keeps it idempotent.
  const day = now.toISOString().slice(0, 10)
  const name = `ledgerly-auto-${day}T00-00-00-000Z.zip`
  let created = false
  if (!existsSync(join(directory, name))) {
    const archive = await createBackupArchive({ kind: 'auto' })
    writeFileAtomic(join(directory, name), archive.buffer)
    created = true
  }
  const removed = pruneAutoBackups(getBackupSettings().retentionDays, now)
  return { created, name: created ? name : null, removed }
}

/** A user-triggered backup saved into the local Backups folder. */
export async function runManualBackup(now = new Date()): Promise<BackupEntry> {
  const directory = backupsDir()
  mkdirSync(directory, { recursive: true })
  const archive = await createBackupArchive({ kind: 'manual' })
  const target = join(directory, archive.fileName)
  writeFileAtomic(target, archive.buffer)
  pruneAutoBackups(getBackupSettings().retentionDays, now)
  return {
    name: archive.fileName,
    kind: 'manual',
    bytes: archive.buffer.byteLength,
    createdAt: now.toISOString(),
  }
}

/* ------------------------------------------------------------------ */
/* Restore                                                            */
/* ------------------------------------------------------------------ */

function safeEntryName(raw: string): string {
  const name = raw.replace(/\\/g, '/')
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) {
    throw new BackupError('The backup contains an absolute file path.')
  }
  const segments = name.split('/')
  if (segments.some((segment) => segment === '..' || segment === '')) {
    throw new BackupError('The backup contains an unsafe file path.')
  }
  return name
}

export type RestoreResult = {
  storeBytes: number
  uploadFiles: number
  snapshot: string | null
  createdStore: boolean
}

export async function restoreBackupArchive(input: Buffer): Promise<RestoreResult> {
  if (input.byteLength === 0) throw new BackupError('The uploaded backup is empty.')
  if (input.byteLength > MAX_RESTORE_BYTES) {
    throw new BackupError('The backup is larger than the 512 MB restore limit.', 413)
  }

  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(input)
  } catch {
    throw new BackupError('That file is not a readable .zip backup.')
  }

  const entries = Object.values(zip.files).filter((entry) => !entry.dir)
  if (entries.length > MAX_BACKUP_ENTRIES) {
    throw new BackupError('The backup contains too many files.', 413)
  }

  let storeEntry: JSZip.JSZipObject | null = null
  const uploadEntries: { entry: JSZip.JSZipObject; name: string }[] = []

  for (const entry of entries) {
    const name = safeEntryName(entry.name)
    if (name === 'ledgerly-store.json') {
      storeEntry = entry
      continue
    }
    if (name === 'manifest.json') continue
    if (name.startsWith('uploads/')) {
      uploadEntries.push({ entry, name: name.slice('uploads/'.length) })
      continue
    }
    throw new BackupError(`The backup contains an unexpected file: ${name}`)
  }

  if (!storeEntry) {
    throw new BackupError('The backup is missing ledgerly-store.json.')
  }

  const storeBuffer = await (storeEntry as JSZip.JSZipObject).async('nodebuffer')
  parseStore(storeBuffer)

  // Everything is validated. Snapshot the current data before changing it.
  let snapshot: string | null = null
  if (existsSync(storeFile())) {
    const current = await createBackupArchive({ kind: 'pre-restore' })
    mkdirSync(backupsDir(), { recursive: true })
    const target = join(backupsDir(), current.fileName)
    writeFileAtomic(target, current.buffer)
    snapshot = current.fileName
  }

  const token = randomBytes(4).toString('hex')
  const staging = join(getDataDir(), `.restore-${token}`)
  mkdirSync(staging, { recursive: true })

  try {
    for (const { entry, name } of uploadEntries) {
      const target = join(staging, name)
      if (!isInside(staging, target)) {
        throw new BackupError('The backup contains an unsafe file path.')
      }
      mkdirSync(dirname(target), { recursive: true })
      writeFileAtomic(target, await entry.async('nodebuffer'))
    }

    // Swap the documents first, then commit the ledger. If either step fails,
    // the previous uploads are put back so the two stay in sync.
    const liveUploads = uploadsDir()
    const retired = existsSync(liveUploads) ? `${liveUploads}.old-${token}` : null
    if (retired) renameSync(liveUploads, retired)
    try {
      if (uploadEntries.length > 0) renameSync(staging, liveUploads)
      else mkdirSync(liveUploads, { recursive: true })
    } catch (error) {
      if (retired) renameSync(retired, liveUploads)
      throw error
    }

    try {
      writeFileAtomic(storeFile(), storeBuffer)
    } catch (error) {
      try {
        rmSync(liveUploads, { recursive: true, force: true })
        if (retired) renameSync(retired, liveUploads)
      } catch {
        // Best effort: report the original write failure below.
      }
      throw error
    }
    if (retired) rmSync(retired, { recursive: true, force: true })

    return {
      storeBytes: storeBuffer.byteLength,
      uploadFiles: uploadEntries.length,
      snapshot,
      createdStore: true,
    }
  } finally {
    try {
      rmSync(staging, { recursive: true, force: true })
    } catch {
      // Staging cleanup is best-effort.
    }
  }
}

/* ------------------------------------------------------------------ */
/* Scheduler                                                          */
/* ------------------------------------------------------------------ */

const HOUR = 3_600_000
const globalScheduler = globalThis as unknown as { __ledgerlyBackupTimer?: ReturnType<typeof setInterval> }

/**
 * Checks every six hours whether today's automatic backup exists. The first
 * check is delayed so server start-up is never blocked by compression.
 */
export function startBackupScheduler(intervalMs = 6 * HOUR): void {
  if (globalScheduler.__ledgerlyBackupTimer) return

  const run = () => {
    runAutoBackup().catch((error) => {
      console.error('[Ledgerly] automatic backup failed:', error instanceof Error ? error.message : error)
    })
  }

  const first = setTimeout(run, 15_000)
  first.unref?.()

  const timer = setInterval(run, intervalMs)
  timer.unref?.()
  globalScheduler.__ledgerlyBackupTimer = timer
}

export function backupFolderLabel(): string {
  return relative(process.cwd(), backupsDir()) || BACKUP_FOLDER
}
