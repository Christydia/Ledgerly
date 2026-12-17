/**
 * Durable, dependency-free persistence helpers.
 *
 * The application keeps its working set in memory for speed, but every mutation
 * is mirrored to disk. Writes are atomic (temp file + fsync + rename) so a
 * crash or power loss never leaves a half-written JSON state file.
 */
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'

export const DEFAULT_BACKUP_DAYS = 90
export const DEFAULT_MONTHLY_BACKUPS = 120 // ten years
export const DEFAULT_LOG_RETENTION_MONTHS = 120 // ten years

/** Root directory for state, uploads, audit logs and backups. */
export function getDataDir(): string {
  const configured = (process.env.LEDGERLY_DATA_DIR || '').trim()
  return configured ? resolve(configured) : resolve(process.cwd(), 'data')
}

function tempPathFor(target: string): string {
  const token = randomBytes(4).toString('hex')
  return `${target}.${process.pid}.${Date.now()}.${token}.tmp`
}

/** Atomically replace `target` with `data`. */
export function writeFileAtomic(target: string, data: string | Uint8Array): void {
  mkdirSync(dirname(target), { recursive: true })
  const temp = tempPathFor(target)
  let fd: number | null = null
  try {
    fd = openSync(temp, 'w', 0o600)
    if (typeof data === 'string') writeFileSync(fd, data, 'utf8')
    else writeSync(fd, data)
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    replaceFile(temp, target)
  } catch (error) {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // ignore cleanup failure
      }
    }
    try {
      unlinkSync(temp)
    } catch {
      // ignore cleanup failure
    }
    throw error
  }
}

function replaceFile(source: string, target: string): void {
  try {
    renameSync(source, target)
  } catch (error) {
    // Windows can refuse replacement while a reader holds the file open. The
    // retry unlinks the destination first; the previous state still exists in
    // `*.bak` and daily backups if the process dies in this tiny window.
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EACCES') throw error
    try {
      unlinkSync(target)
    } catch {
      // target may not exist
    }
    renameSync(source, target)
  }
}

export function writeJsonAtomic(target: string, value: unknown): void {
  writeFileAtomic(target, `${JSON.stringify(value, null, 2)}\n`)
}

/**
 * Reads JSON. Returns null when the file does not exist. Throws when the file
 * exists but cannot be parsed, so callers can attempt backup recovery instead
 * of silently overwriting real data.
 */
export function readJsonFile<T>(target: string): T | null {
  if (!existsSync(target)) return null
  const raw = readFileSync(target, 'utf8')
  return JSON.parse(raw) as T
}

export function appendJsonLine(target: string, value: unknown): void {
  mkdirSync(dirname(target), { recursive: true })
  appendFileSync(target, `${JSON.stringify(value)}\n`, { encoding: 'utf8', mode: 0o600 })
}

/** `audit-2026-12.jsonl` style monthly log path. */
export function monthlyLogPath(directory: string, prefix: string, date = new Date()): string {
  const month = date.toISOString().slice(0, 7)
  return join(directory, `${prefix}-${month}.jsonl`)
}

function parseMonth(name: string, prefix: string): string | null {
  const match = name.match(new RegExp(`^${prefix}-(\\d{4}-\\d{2})\\.jsonl$`))
  return match ? match[1] : null
}

export function pruneMonthlyLogs(
  directory: string,
  prefix: string,
  keepMonths = DEFAULT_LOG_RETENTION_MONTHS,
  now = new Date(),
): string[] {
  if (!existsSync(directory)) return []
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - keepMonths, 1))
  const removed: string[] = []
  for (const name of readdirSync(directory)) {
    const month = parseMonth(name, prefix)
    if (!month) continue
    const [year, monthNumber] = month.split('-').map(Number)
    const fileDate = new Date(Date.UTC(year, monthNumber - 1, 1))
    if (fileDate < cutoff) {
      try {
        rmSync(join(directory, name), { force: true })
        removed.push(name)
      } catch {
        // keep going; retention failures should not stop the app
      }
    }
  }
  return removed
}

/**
 * Creates one backup per day and one per month (kept much longer). Returns the
 * paths written during this call.
 */
export function ensureBackups(
  stateFile: string,
  backupRoot: string,
  options: {
    dailyDays?: number
    monthlyCount?: number
    now?: Date
  } = {},
): string[] {
  if (!existsSync(stateFile)) return []
  const now = options.now ?? new Date()
  const day = now.toISOString().slice(0, 10)
  const month = now.toISOString().slice(0, 7)
  const written: string[] = []

  const dailyDir = join(backupRoot, 'daily')
  const monthlyDir = join(backupRoot, 'monthly')
  mkdirSync(dailyDir, { recursive: true })
  mkdirSync(monthlyDir, { recursive: true })

  const dailyTarget = join(dailyDir, `ledgerly-${day}.json`)
  if (!existsSync(dailyTarget)) {
    copyAtomic(stateFile, dailyTarget)
    written.push(dailyTarget)
  }

  const monthlyTarget = join(monthlyDir, `ledgerly-${month}.json`)
  if (!existsSync(monthlyTarget)) {
    copyAtomic(stateFile, monthlyTarget)
    written.push(monthlyTarget)
  }

  pruneBackups(dailyDir, options.dailyDays ?? DEFAULT_BACKUP_DAYS, now)
  pruneMonthlyBackups(monthlyDir, options.monthlyCount ?? DEFAULT_MONTHLY_BACKUPS, now)
  return written
}

function copyAtomic(source: string, target: string): void {
  const temp = tempPathFor(target)
  copyFileSync(source, temp)
  replaceFile(temp, target)
}

function pruneBackups(directory: string, keepDays: number, now: Date): void {
  const cutoff = now.getTime() - keepDays * 86_400_000
  for (const name of readdirSync(directory)) {
    const match = name.match(/^ledgerly-(\d{4}-\d{2}-\d{2})\.json$/)
    if (!match) continue
    const stamp = Date.parse(`${match[1]}T00:00:00.000Z`)
    if (Number.isFinite(stamp) && stamp < cutoff) {
      try {
        rmSync(join(directory, name), { force: true })
      } catch {
        // ignore
      }
    }
  }
}

function pruneMonthlyBackups(directory: string, keepMonths: number, now: Date): void {
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - keepMonths, 1))
  for (const name of readdirSync(directory)) {
    const match = name.match(/^ledgerly-(\d{4}-\d{2})\.json$/)
    if (!match) continue
    const [year, month] = match[1].split('-').map(Number)
    if (new Date(Date.UTC(year, month - 1, 1)) < cutoff) {
      try {
        rmSync(join(directory, name), { force: true })
      } catch {
        // ignore
      }
    }
  }
}

/** Newest first list of valid backup files. */
export function listBackups(backupRoot: string): string[] {
  const candidates: string[] = []
  for (const sub of ['daily', 'monthly']) {
    const directory = join(/*turbopackIgnore: true*/ backupRoot, sub)
    for (const name of readdirSyncSafe(directory)) {
      if (/^ledgerly-\d{4}-\d{2}(-\d{2})?\.json$/.test(name)) {
        candidates.push(join(/*turbopackIgnore: true*/ directory, name))
      }
    }
  }
  return candidates.sort((a, b) => statMtime(b) - statMtime(a))
}

function readdirSyncSafe(directory: string): string[] {
  try {
    return readdirSync(/*turbopackIgnore: true*/ directory)
  } catch {
    return []
  }
}

function statMtime(path: string): number {
  try {
    return statSync(/*turbopackIgnore: true*/ path).mtimeMs
  } catch {
    return 0
  }
}

/** Non-destructive writability probe used by the health endpoint. */
export function isDirectoryWritable(directory: string): boolean {
  try {
    mkdirSync(directory, { recursive: true })
    const probe = join(directory, `.write-probe-${process.pid}-${randomBytes(3).toString('hex')}`)
    writeFileSync(probe, 'ok', { mode: 0o600 })
    unlinkSync(probe)
    return true
  } catch {
    return false
  }
}

/** Human-readable size for status output. */
export function fileSize(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

export function displayPath(path: string): string {
  return basename(path)
}
