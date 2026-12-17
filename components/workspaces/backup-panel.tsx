'use client'

import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FolderOpen,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type BackupEntry = {
  name: string
  kind: 'auto' | 'manual' | 'pre-restore'
  bytes: number
  createdAt: string
}

type BackupStatus = {
  folder: string
  retentionDays: number
  retentionOptions: number[]
  backups: BackupEntry[]
  totalBackups: number
  latest: BackupEntry | null
  storeBytes: number
}

const KIND_LABELS: Record<BackupEntry['kind'], string> = {
  auto: 'Automatic',
  manual: 'Saved',
  'pre-restore': 'Before restore',
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatWhen(value: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value))
  } catch {
    return value
  }
}

export function BackupPanel() {
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<'save' | 'retention' | 'restore' | null>(null)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [downloading, setDownloading] = useState(false)
  const fileInput = useRef<HTMLInputElement | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/backups', { cache: 'no-store' })
      if (!response.ok) throw new Error('Could not load backup status.')
      setStatus((await response.json()) as BackupStatus)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load backup status.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function saveNow() {
    setBusy('save')
    try {
      const response = await fetch('/api/backups/run', { method: 'POST' })
      const body = await response.json()
      if (!response.ok) throw new Error(body?.error ?? 'Backup failed.')
      toast.success('Backup saved to the local backups folder')
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Backup failed.')
    } finally {
      setBusy(null)
    }
  }

  async function downloadBackup() {
    setDownloading(true)
    try {
      const response = await fetch('/api/backups/download', { cache: 'no-store' })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(body?.error ?? 'Download failed.')
      }
      const blob = await response.blob()
      const disposition = response.headers.get('content-disposition') ?? ''
      const match = disposition.match(/filename="?([^";]+)"?/i)
      const name = match?.[1] ?? 'ledgerly-backup.zip'
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = name
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      toast.success('Backup downloaded')
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Download failed.')
    } finally {
      setDownloading(false)
    }
  }

  async function updateRetention(days: number) {
    setBusy('retention')
    try {
      const response = await fetch('/api/backups', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retentionDays: days }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body?.error ?? 'Could not save retention.')
      toast.success(`Keeping the last ${days} days of automatic backups`)
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save retention.')
    } finally {
      setBusy(null)
    }
  }

  function chooseFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null
    if (file && !file.name.toLowerCase().endsWith('.zip')) {
      toast.error('Choose a Ledgerly .zip backup')
      event.target.value = ''
      return
    }
    setPendingFile(file)
  }

  async function restore() {
    if (!pendingFile) return
    setBusy('restore')
    try {
      const form = new FormData()
      form.append('file', pendingFile)
      const response = await fetch('/api/backups/restore', { method: 'POST', body: form })
      const body = await response.json()
      if (!response.ok) throw new Error(body?.error ?? 'Restore failed.')
      toast.success('Backup restored - reloading the workspace')
      setPendingFile(null)
      if (fileInput.current) fileInput.current.value = ''
      setTimeout(() => window.location.reload(), 900)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Restore failed.')
      setBusy(null)
    }
  }

  return (
    <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Archive className="size-4 text-primary" aria-hidden="true" /> Backup & restore
          </h2>
          <p className="mt-1 max-w-xl text-xs text-muted-foreground">
            One .zip contains the whole ledger and every uploaded document. Automatic backups run
            daily in the background; download a copy to a USB drive or a folder your own cloud app
            syncs.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void load()}
          disabled={loading || busy !== null}
          className="rounded-xl"
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden="true" /> Refresh
        </Button>
      </div>

      {loading ? (
        <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Reading backup folder…
        </p>
      ) : status ? (
        <>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-muted/50 p-3">
              <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Automatic backups</p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {status.latest ? formatWhen(status.latest.createdAt) : 'None yet'}
              </p>
            </div>
            <div className="rounded-xl bg-muted/50 p-3">
              <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Archives kept</p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {status.totalBackups} · last {status.retentionDays} days
              </p>
            </div>
            <div className="rounded-xl bg-muted/50 p-3">
              <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Ledger size</p>
              <p className="mt-1 text-sm font-semibold text-foreground">{formatBytes(status.storeBytes)}</p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => void downloadBackup()}
              disabled={downloading || busy !== null}
              className="rounded-xl"
            >
              {downloading ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="size-3.5" aria-hidden="true" />
              )}
              Download backup
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void saveNow()}
              disabled={busy !== null}
              className="rounded-xl"
            >
              {busy === 'save' ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <HardDriveDownload className="size-3.5" aria-hidden="true" />
              )}
              Save backup on this PC
            </Button>

            <label
              className={cn(
                buttonVariants({ variant: 'outline', size: 'default' }),
                'cursor-pointer rounded-xl',
                busy !== null && 'pointer-events-none opacity-60',
              )}
            >
              <Upload className="size-3.5" aria-hidden="true" /> Restore from file
              <input
                ref={fileInput}
                type="file"
                accept=".zip,application/zip"
                className="sr-only"
                onChange={chooseFile}
              />
            </label>
          </div>

          {pendingFile && (
            <div
              role="alert"
              className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3"
            >
              <p className="flex items-center gap-2 text-xs font-semibold text-destructive">
                <AlertTriangle className="size-3.5" aria-hidden="true" /> Replace all local data with{' '}
                <span className="font-mono">{pendingFile.name}</span>?
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                The current store and documents are archived first, so this can be undone from the
                list below.
              </p>
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="rounded-xl"
                  onClick={() => void restore()}
                  disabled={busy !== null}
                >
                  {busy === 'restore' ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                  )}
                  Restore now
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="rounded-xl"
                  onClick={() => {
                    setPendingFile(null)
                    if (fileInput.current) fileInput.current.value = ''
                  }}
                  disabled={busy !== null}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--app-border)] p-3">
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <FolderOpen className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="break-all font-mono">{status.folder}</span>
            </div>
            <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
              Keep automatic backups for
              <select
                value={status.retentionDays}
                disabled={busy !== null}
                onChange={(event) => void updateRetention(Number(event.target.value))}
                className="rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-2 py-1 text-[11px] font-medium text-foreground"
              >
                {status.retentionOptions.map((days) => (
                  <option key={days} value={days}>
                    {days} days
                  </option>
                ))}
              </select>
            </label>
          </div>

          {status.backups.length > 0 && (
            <ul className="mt-3 divide-y divide-[var(--app-border)] text-xs">
              {status.backups.slice(0, 6).map((backup) => (
                <li key={backup.name} className="flex items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <CheckCircle2 className="size-3.5 shrink-0 text-chart-1" aria-hidden="true" />
                    <span className="truncate font-mono text-[11px] text-foreground">{backup.name}</span>
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {KIND_LABELS[backup.kind]} · {formatBytes(backup.bytes)} · {formatWhen(backup.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <p className="mt-4 text-xs text-muted-foreground">Backup status is unavailable right now.</p>
      )}
    </section>
  )
}
