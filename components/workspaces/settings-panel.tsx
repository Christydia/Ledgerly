'use client'

import {
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  KeyRound,
  Landmark,
  LogOut,
  Palette,
  Server,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { ShellUser } from '@/components/layout/app-shell'
import { ThemeSelector } from '@/components/layout/theme-provider'
import { Button, buttonVariants } from '@/components/ui/button'
import { BackupPanel } from '@/components/workspaces/backup-panel'
import { PasswordForm, ProfileForm } from '@/components/workspaces/account-forms'
import { roleLabel } from '@/lib/auth'
import { formatDate } from '@/lib/finance'
import type { BorrowerProfile, DashboardData } from '@/lib/types'
import { cn } from '@/lib/utils'

const controls = [
  {
    title: 'Signed session cookies',
    detail: 'HMAC-signed, HTTP-only cookies with an 8-hour expiry and server-side verification on every request.',
    icon: KeyRound,
  },
  {
    title: 'Role-based access control',
    detail: 'Every server action and route handler re-checks the signed role. Client-supplied roles are never trusted.',
    icon: ShieldCheck,
  },
  {
    title: 'PII and prompt-injection defence',
    detail: 'Sensitive identifiers are redacted before AI calls; prompts are scanned for injection and PII attempts.',
    icon: Landmark,
  },
  {
    title: 'Immutable audit trail',
    detail: 'Loan decisions, repayments, exports, document access and account changes are all recorded.',
    icon: Database,
  },
]

export function SettingsPanel({
  user,
  data,
  profile = null,
}: {
  user: ShellUser
  data: DashboardData
  profile?: BorrowerProfile | null
}) {
  const [signingOut, setSigningOut] = useState(false)

  async function signOut() {
    setSigningOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // Cookie expiry still applies.
    } finally {
      window.location.assign('/login')
    }
  }

  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(user.email)
      toast.success('Email copied')
    } catch {
      toast.error('Could not copy the email address')
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex flex-col gap-4">
        {profile && <ProfileForm profile={profile} />}

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <span className="flex size-12 items-center justify-center rounded-2xl bg-primary text-lg font-semibold text-primary-foreground">
                {user.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-base font-semibold text-foreground">{user.name}</h2>
                <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                <span className="mt-1.5 inline-flex rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                  {roleLabel(user.role)}
                </span>
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyEmail()} className="rounded-xl">
              <Copy className="size-3.5" aria-hidden="true" /> Copy email
            </Button>
          </div>

          <dl className="mt-5 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-xl bg-muted/50 p-3">
              <dt className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                <UserRound className="size-3" aria-hidden="true" /> Account ID
              </dt>
              <dd className="mt-1 font-mono font-semibold text-foreground">#{user.id}</dd>
            </div>
            <div className="rounded-xl bg-muted/50 p-3">
              <dt className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                <Clock className="size-3" aria-hidden="true" /> Session expires
              </dt>
              <dd className="mt-1 font-medium text-foreground">
                {user.expiresAt ? formatDate(user.expiresAt) : 'Managed server-side'}
              </dd>
            </div>
            <div className="rounded-xl bg-muted/50 p-3">
              <dt className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                <Landmark className="size-3" aria-hidden="true" /> Borrower link
              </dt>
              <dd className="mt-1 font-medium text-foreground">
                {user.borrowerId !== null ? `Borrower #${user.borrowerId}` : 'Staff account'}
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" /> Security posture
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">Controls that are active for this workspace right now.</p>
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {controls.map((control) => (
              <li key={control.title} className="rounded-xl border border-[var(--app-border)] p-3">
                <div className="flex items-center gap-2">
                  <span className="flex size-6 items-center justify-center rounded-md bg-chart-1/12 text-chart-1">
                    <control.icon className="size-3.5" aria-hidden="true" />
                  </span>
                  <span className="text-xs font-semibold text-foreground">{control.title}</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">{control.detail}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Download className="size-4 text-primary" aria-hidden="true" /> Your data
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Download a copy of the records you are allowed to see. Exports are written to the audit trail.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href="/api/export?type=loans" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}>
              <Download className="size-3.5" aria-hidden="true" /> Loans CSV
            </a>
            <a href="/api/export?type=payments" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}>
              <Download className="size-3.5" aria-hidden="true" /> Payments CSV
            </a>
            <a href="/api/export?type=documents" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}>
              <Download className="size-3.5" aria-hidden="true" /> Document index
            </a>
          </div>
        </section>

        {user.role === 'admin' && <BackupPanel />}
      </div>

      <aside className="flex flex-col gap-4">
        <PasswordForm />

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Palette className="size-4 text-primary" aria-hidden="true" /> Appearance
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">Choose a palette. Your choice is saved on this device.</p>
          <ThemeSelector className="mt-3" />
        </section>

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Server className="size-4 text-primary" aria-hidden="true" /> System
          </h2>
          <dl className="mt-3 flex flex-col gap-2.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Storage</dt>
              <dd className="font-medium text-foreground">{data.system.storageMode === 'supabase' ? 'Supabase' : 'Durable local store'}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Database latency</dt>
              <dd className="font-mono font-medium text-foreground">{data.system.dbLatencyMs} ms</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Region</dt>
              <dd className="font-medium text-foreground">{data.system.region}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Runtime</dt>
              <dd className="font-mono text-[11px] font-medium text-foreground">{data.system.nodeVersion}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Last sync</dt>
              <dd className="font-medium text-foreground">{formatDate(data.updatedAt)}</dd>
            </div>
          </dl>
          <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-chart-1/8 px-2.5 py-2 text-[10px] text-muted-foreground">
            <CheckCircle2 className="size-3 text-chart-1" aria-hidden="true" />
            Health checks, backups and audit logs are active.
          </p>
        </section>

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <h2 className="text-sm font-semibold text-foreground">Session</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Signing out clears the signed cookie on this device. Any other active session is unaffected.
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void signOut()}
            disabled={signingOut}
            className="mt-3 w-full rounded-xl"
          >
            <LogOut className="size-3.5" aria-hidden="true" />
            {signingOut ? 'Signing out…' : 'Sign out'}
          </Button>
        </section>
      </aside>
    </div>
  )
}
