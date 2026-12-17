'use client'

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileText,
  Plus,
  RefreshCw,
  Sparkles,
  Wallet,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useState } from 'react'
import useSWR from 'swr'
import type { ShellUser } from '@/components/layout/app-shell'
import { Button, buttonVariants } from '@/components/ui/button'
import { collectionEfficiency, portfolioMetrics } from '@/lib/analytics'
import { formatCurrency, formatRelative } from '@/lib/finance'
import { statusStyles } from '@/components/dashboard/status-badge'
import type { DashboardData } from '@/lib/types'
import { LoanDetailDialog } from '@/components/dashboard/loan-detail-dialog'
import { LoansTable } from '@/components/dashboard/loans-table'
import { NewLoanDialog } from '@/components/dashboard/new-loan-dialog'
import { ApplicationTracker } from '@/components/dashboard/application-tracker'
import { cn } from '@/lib/utils'

const fetcher = async (url: string): Promise<DashboardData> => {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error('Failed to sync the loan book')
  return response.json()
}

function MiniStat({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string
  value: string
  hint: string
  tone?: 'default' | 'warn' | 'good'
}) {
  return (
    <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-2 font-mono text-xl font-semibold tracking-tight tabular-nums',
          tone === 'warn' && 'text-destructive',
          tone === 'good' && 'text-chart-1',
        )}
      >
        {value}
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
    </div>
  )
}

export function LoansWorkspace({
  initialData,
  user,
  initialNewOpen = false,
}: {
  initialData: DashboardData
  user: ShellUser
  initialNewOpen?: boolean
}) {
  const { data = initialData, mutate, error, isValidating } = useSWR('/api/dashboard', fetcher, {
    fallbackData: initialData,
    refreshInterval: 5000,
    revalidateOnFocus: true,
  })
  const router = useRouter()
  const pathname = usePathname()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [newOpen, setNewOpen] = useState(initialNewOpen)
  const [query, setQuery] = useState('')

  const handleNewOpenChange = useCallback(
    (open: boolean) => {
      setNewOpen(open)
      if (!open && typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('apply')) {
        router.replace(pathname, { scroll: false })
      }
    },
    [pathname, router],
  )

  const selected = data.loans.find((loan) => loan.id === selectedId) ?? null
  const metrics = portfolioMetrics(data.loans, data.payments)
  const isCustomer = user.role === 'customer'
  const isStaff = !isCustomer
  const refresh = () => {
    void mutate()
    router.refresh()
  }

  const reviewQueue = data.loans
    .filter((loan) => loan.status === 'pending' || loan.status === 'defaulted' || loan.manualReview)
    .sort((a, b) => {
      const weight = (loan: typeof a) => (loan.status === 'defaulted' ? 0 : loan.manualReview ? 1 : 2)
      return weight(a) - weight(b) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    })
    .slice(0, 6)

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-4 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Wallet className="size-4 text-primary" aria-hidden="true" />
            {isCustomer ? 'Your loan book' : 'Loan operations'}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {error
              ? 'Live sync paused — retrying automatically.'
              : `${data.loans.length} applications · ${metrics.manualReviewCount} flagged for manual review`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={isValidating}
            className="rounded-xl"
          >
            <RefreshCw className={cn('size-3.5', isValidating && 'animate-spin')} aria-hidden="true" />
            Sync
          </Button>
          <a
            href="/api/export?type=loans"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}
          >
            <Download className="size-3.5" aria-hidden="true" />
            Export CSV
          </a>
          <Button type="button" onClick={() => setNewOpen(true)} className="rounded-xl">
            <Plus aria-hidden="true" />
            {isCustomer ? 'Apply for a loan' : 'New application'}
          </Button>
        </div>
      </section>

      <section aria-label="Loan book metrics" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MiniStat
          label="Book size"
          value={formatCurrency(metrics.totalDisbursed, 'compact')}
          hint={`${data.loans.length} applications on file`}
        />
        <MiniStat
          label="Outstanding"
          value={formatCurrency(metrics.outstanding, 'compact')}
          hint={`${data.stats.activeCount} active facilities`}
        />
        <MiniStat
          label="Collection efficiency"
          value={`${collectionEfficiency(data.loans).toFixed(1)}%`}
          hint="Repaid against contractual dues"
          tone="good"
        />
        <MiniStat
          label="Awaiting decision"
          value={String(data.stats.pendingCount)}
          hint={metrics.atRiskAmount > 0 ? `${formatCurrency(metrics.atRiskAmount)} at risk` : 'No defaulted exposure'}
          tone={data.stats.pendingCount > 0 ? 'warn' : 'default'}
        />
      </section>

      {isCustomer && <ApplicationTracker loans={data.loans} />}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_336px]">        <LoansTable
          loans={data.loans}
          onSelect={setSelectedId}
          query={query}
          onQueryChange={setQuery}
          className="lg:col-span-1"
        />

        <aside className="flex flex-col gap-4">
          <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]">
            <div className="flex items-center justify-between border-b border-[var(--app-border)] px-4 py-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <AlertTriangle className="size-4 text-chart-2" aria-hidden="true" />
                Review queue
              </h2>
              <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                {reviewQueue.length}
              </span>
            </div>
            {reviewQueue.length === 0 ? (
              <div className="flex items-start gap-2 px-4 py-5 text-xs text-muted-foreground">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-chart-1" aria-hidden="true" />
                Nothing needs a decision right now. New signals will appear here automatically.
              </div>
            ) : (
              <ul className="divide-y divide-[var(--app-border)]">
                {reviewQueue.map((loan) => (
                  <li key={loan.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(loan.id)}
                      className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-accent/60"
                    >
                      <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', statusStyles[loan.status].dot)} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium text-foreground">{loan.borrowerName}</span>
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            {formatCurrency(loan.principal, 'compact')}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                          Loan #{loan.id} · {loan.manualReview ? 'Manual review' : statusStyles[loan.status].label}
                          {loan.riskFlags.length > 0 ? ` · ${loan.riskFlags[0]}` : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              Work faster
            </h2>
            <div className="mt-3 flex flex-col gap-2">
              <Link
                href="/payments"
                className="flex items-center justify-between rounded-xl border border-[var(--app-border)] px-3 py-2.5 text-xs font-medium text-foreground transition hover:bg-accent"
              >
                <span className="flex items-center gap-2">
                  <Wallet className="size-3.5 text-primary" aria-hidden="true" /> Repayment ledger
                </span>
                <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
              </Link>
              <Link
                href="/documents"
                className="flex items-center justify-between rounded-xl border border-[var(--app-border)] px-3 py-2.5 text-xs font-medium text-foreground transition hover:bg-accent"
              >
                <span className="flex items-center gap-2">
                  <FileText className="size-3.5 text-primary" aria-hidden="true" /> KYC document vault
                </span>
                <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
              </Link>
              {isStaff && (
                <Link
                  href="/analytics"
                  className="flex items-center justify-between rounded-xl border border-[var(--app-border)] px-3 py-2.5 text-xs font-medium text-foreground transition hover:bg-accent"
                >
                  <span className="flex items-center gap-2">
                    <Sparkles className="size-3.5 text-primary" aria-hidden="true" /> Portfolio analytics
                  </span>
                  <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </Link>
              )}
            </div>
            {data.payments[0] && (
              <p className="mt-3 text-[11px] text-muted-foreground">
                Latest repayment {formatRelative(data.payments[0].paidAt)} ·{' '}
                {formatCurrency(data.payments[0].amount, 'precise')}
              </p>
            )}
          </section>
        </aside>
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
        onOpenChange={handleNewOpenChange}
        borrowers={data.borrowers}
        onCreated={refresh}
        lockedBorrowerId={isCustomer ? user.borrowerId : null}
      />
    </div>
  )
}
