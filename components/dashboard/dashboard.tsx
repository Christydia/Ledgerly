'use client'

import {
  ArrowDownRight,
  ArrowUpRight,
  FileText,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import useSWR from 'swr'
import { AppShell } from '@/components/layout/app-shell'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/finance'
import { roleLabel, type UserRole } from '@/lib/auth'
import type { DashboardData } from '@/lib/types'
import { ActivityFeed } from './activity-feed'
import { AIInsights } from './ai-insights'
import { CloudStack } from './cloud-stack'
import { FraudPanel } from './fraud-panel'
import { LoanAssistantChat } from './loan-assistant-chat'
import { LoanDetailDialog } from './loan-detail-dialog'
import { LoansTable } from './loans-table'
import { NewLoanDialog } from './new-loan-dialog'
import { NotificationBell } from './notification-bell'
import { CollectionsChart, StatusBreakdown } from './portfolio-charts'
import { StatCards } from './stat-cards'
import { TeamPanel } from './team-panel'

export type DashboardUser = {
  id: number
  email: string
  name: string
  role: UserRole
  borrowerId: number | null
  expiresAt: string | null
}

const fetcher = async (url: string): Promise<DashboardData> => {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error('Failed to sync')
  return res.json()
}

export function Dashboard({
  initialData,
  user,
}: {
  initialData: DashboardData
  user: DashboardUser
}) {
  const { data = initialData, mutate, error } = useSWR('/api/dashboard', fetcher, {
    fallbackData: initialData,
    refreshInterval: 4000,
    revalidateOnFocus: true,
  })
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const router = useRouter()
  const selected = data.loans.find((l) => l.id === selectedId) ?? null
  const refresh = () => {
    void mutate()
    router.refresh()
  }

  const isCustomer = user.role === 'customer'
  const isStaff = user.role !== 'customer'

  async function signOut() {
    setSigningOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // Clear the client state regardless; the cookie will expire server-side.
    } finally {
      window.location.assign('/login')
    }
  }

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-7">
        <header className="flex flex-col gap-5 border-b border-[var(--app-border)] pb-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#748176]">
              <span>Workspace</span><span className="text-muted-foreground/50">/</span><span className="text-foreground">Portfolio</span>
            </div>
            <h1 className="text-[27px] font-semibold tracking-[-0.04em] text-foreground sm:text-[32px]">Portfolio overview</h1>
            <p className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
              <span className={`size-1.5 rounded-full ${error ? 'bg-destructive' : 'bg-primary'}`} aria-hidden="true" />
              {error ? 'Connection lost — retrying' : 'Your lending activity, at a glance'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative hidden md:block">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#879187]" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search workspace"
                aria-label="Search workspace loans"
                className="w-48 rounded-xl border border-[#dfe3d8] bg-white/75 py-2.5 pr-3 pl-9 text-xs text-foreground placeholder:text-[#96a096] outline-none focus-visible:border-ring"
              />
            </div>
            <NotificationBell />
            <div className="relative">
              <button
                type="button"
                aria-label="Account menu"
                aria-expanded={profileOpen}
                onClick={() => {
                  setProfileOpen((open) => !open)
                }}
                className="flex h-10 items-center gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] px-2.5 text-xs font-medium text-foreground transition hover:bg-accent"
              >
                <span className="flex size-6 items-center justify-center rounded-lg bg-primary/12 text-[10px] font-semibold text-primary">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="hidden max-w-24 truncate sm:block">{user.name.split(' ')[0]}</span>
              </button>
              {profileOpen && (
                <div
                  role="dialog"
                  aria-label="Account"
                  className="absolute top-12 right-0 z-50 w-64 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 shadow-xl"
                >
                  <div className="border-b border-[var(--app-border)] pb-2.5">
                    <p className="truncate text-xs font-semibold text-foreground">{user.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
                    <span className="mt-1.5 inline-flex rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                      {roleLabel(user.role)}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-col gap-0.5">
                    <Link
                      href="/settings"
                      onClick={() => setProfileOpen(false)}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-accent"
                    >
                      <Settings className="size-3.5" aria-hidden="true" />
                      Settings
                    </Link>
                    <Link
                      href="/documents"
                      onClick={() => setProfileOpen(false)}
                      className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-foreground transition hover:bg-accent"
                    >
                      <FileText className="size-3.5" aria-hidden="true" />
                      Documents
                    </Link>
                  </div>
                  <button
                    type="button"
                    onClick={signOut}
                    disabled={signingOut}
                    className="mt-1 flex w-full items-center gap-2 rounded-xl border-t border-[var(--app-border)] px-2.5 pt-2.5 pb-2 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
                  >
                    <LogOut className="size-3.5" aria-hidden="true" />
                    {signingOut ? 'Signing out…' : 'Sign out'}
                  </button>
                </div>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => setAssistantOpen((open) => !open)}
              className="h-10 rounded-xl border-[var(--app-border)] bg-[var(--app-surface)] px-3.5 text-xs font-semibold text-foreground hover:bg-accent"
            >
              <MessageSquare className="size-3.5 text-primary" aria-hidden="true" /> AI Assistant
            </Button>
            <Button onClick={() => setNewOpen(true)} className="h-10 rounded-xl bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-90">
              <Plus aria-hidden="true" /> New application
            </Button>
          </div>
        </header>

        <section aria-label="Portfolio summary" className="relative overflow-hidden rounded-[24px] bg-[var(--app-hero)] px-5 py-6 text-white shadow-[0_18px_50px_-34px_rgba(20,35,31,0.65)] transition-colors duration-300 sm:px-8 sm:py-7">
          <div className="pointer-events-none absolute -top-20 right-10 size-64 rounded-full border border-white/[0.07]" />
          <div className="pointer-events-none absolute -top-8 right-22 size-40 rounded-full border border-white/[0.07]" />
          <div className="relative grid gap-7 md:grid-cols-[1.15fr_0.85fr] md:items-end">
            <div>
              <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#c3d1bd]"><Sparkles className="size-3.5 text-[var(--app-accent)]" aria-hidden="true" /> Lending snapshot</div>
              <p className="mt-4 text-xs text-white/70">Total portfolio disbursed</p>
              <div className="mt-1 flex flex-wrap items-baseline gap-3">
                <span className="text-4xl font-semibold tracking-[-0.055em] sm:text-5xl">{new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(data.stats.totalDisbursed)}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--app-accent)]/15 px-2 py-1 text-[10px] font-medium text-[var(--app-accent)]"><ArrowUpRight className="size-3" aria-hidden="true" /> Live portfolio</span>
              </div>
              <p className="mt-3 max-w-md text-xs leading-relaxed text-white/70">A consolidated view of active credit, collections, and upcoming review work.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.055] p-4">
                <p className="text-[10px] uppercase tracking-[0.16em] text-white/65">Outstanding</p>
                <p className="mt-2 text-xl font-semibold tracking-tight">{new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(data.stats.outstanding)}</p>
                <p className="mt-1 text-[10px] text-white/65">Across active facilities</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.055] p-4">
                <p className="text-[10px] uppercase tracking-[0.16em] text-[#b6c6b9]">Collected</p>
                <p className="mt-2 text-xl font-semibold tracking-tight">{new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(data.stats.collected)}</p>
                <p className="mt-1 inline-flex items-center gap-1 text-[10px] text-[var(--app-accent)]"><ArrowDownRight className="size-3" aria-hidden="true" /> Principal + interest</p>
              </div>
            </div>
          </div>
        </section>

        <StatCards stats={data.stats} />

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <CollectionsChart data={data.collectionsByMonth} />
          <StatusBreakdown counts={data.statusCounts} />
          {!isCustomer && <AIInsights />}
          {isStaff && <FraudPanel />}
          {user.role === 'admin' && <TeamPanel borrowers={data.borrowers} />}
          <CloudStack system={data.system} />
          <LoansTable
            loans={data.loans}
            onSelect={setSelectedId}
            query={searchQuery}
            onQueryChange={setSearchQuery}
          />
          <ActivityFeed payments={data.payments} onSelect={setSelectedId} />
        </div>
      </div>

      <LoanDetailDialog
        loan={selected}
        payments={data.payments}
        documents={data.documents ?? []}
        onClose={() => setSelectedId(null)}
        onChanged={refresh}
        role={user.role}
        currentBorrowerId={user.borrowerId}
      />
      <NewLoanDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        borrowers={data.borrowers}
        onCreated={refresh}
        lockedBorrowerId={isCustomer ? user.borrowerId : null}
      />
      <LoanAssistantChat
        borrowers={data.borrowers}
        open={assistantOpen}
        onOpenChange={setAssistantOpen}
        role={user.role}
        borrowerId={user.borrowerId}
      />
    </AppShell>
  )
}
