'use client'

import { CreditCard, Download, Pencil, Search, Users, Wallet } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import useSWR from 'swr'
import type { ShellUser } from '@/components/layout/app-shell'
import { LoanDetailDialog } from '@/components/dashboard/loan-detail-dialog'
import { BorrowerProfileDialog } from '@/components/dashboard/borrower-profile-dialog'
import { Input } from '@/components/ui/input'
import { Button, buttonVariants } from '@/components/ui/button'
import { borrowerProfiles, type BorrowerProfile } from '@/lib/analytics'
import { formatCurrency, formatDate, formatRelative } from '@/lib/finance'
import { creditScoreBand } from '@/lib/loan-products'
import type { DashboardData } from '@/lib/types'
import { cn } from '@/lib/utils'

const fetcher = async (url: string): Promise<DashboardData> => {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error('Failed to sync customers')
  return response.json()
}

type CustomerFilter = 'all' | 'active' | 'pending' | 'at_risk' | 'closed'

const filters: { value: CustomerFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'pending', label: 'Pending' },
  { value: 'at_risk', label: 'At risk' },
  { value: 'closed', label: 'Closed' },
]

const statusLabel: Record<BorrowerProfile['status'], string> = {
  active: 'Active borrower',
  pending: 'Pending review',
  at_risk: 'At risk',
  closed: 'Closed',
}

const statusStyle: Record<BorrowerProfile['status'], string> = {
  active: 'bg-chart-1/12 text-chart-1 ring-chart-1/25',
  pending: 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
  at_risk: 'bg-destructive/12 text-destructive ring-destructive/25',
  closed: 'bg-muted text-muted-foreground ring-border',
}

const creditStyle: Record<string, string> = {
  excellent: 'bg-chart-1/12 text-chart-1',
  good: 'bg-chart-3/12 text-chart-3',
  fair: 'bg-chart-2/12 text-chart-2',
  poor: 'bg-destructive/12 text-destructive',
  unknown: 'bg-muted text-muted-foreground',
}

const avatarPalette = [
  'bg-[#dcefc9] text-[#2d4a2b]',
  'bg-[#d7e8f4] text-[#1f3d52]',
  'bg-[#f4e2cf] text-[#5b3a1f]',
  'bg-[#ecdcf0] text-[#4c2c56]',
  'bg-[#f2e6bd] text-[#544315]',
]

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}

function matches(profile: BorrowerProfile, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [profile.name, profile.email, String(profile.id), ...profile.loanIds.map(String)]
    .join(' ')
    .toLowerCase()
    .includes(q)
}

export function CustomersWorkspace({
  initialData,
  user,
}: {
  initialData: DashboardData
  user: ShellUser
}) {
  const { data = initialData, mutate, error } = useSWR('/api/dashboard', fetcher, {
    fallbackData: initialData,
    refreshInterval: 8000,
    revalidateOnFocus: true,
  })
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<CustomerFilter>('all')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [editingBorrower, setEditingBorrower] = useState<{ id: number; name: string } | null>(null)

  const profiles = useMemo(() => borrowerProfiles(data.loans, data.payments), [data.loans, data.payments])
  const visible = useMemo(
    () =>
      profiles.filter((profile) => {
        if (filter !== 'all' && profile.status !== filter) return false
        return matches(profile, query)
      }),
    [profiles, filter, query],
  )

  const selected = data.loans.find((loan) => loan.id === selectedId) ?? null
  const isCustomer = user.role === 'customer'
  const totalOutstanding = profiles.reduce((sum, profile) => sum + profile.outstanding, 0)
  const activeLoans = data.loans.filter((loan) => loan.status === 'active').length
  const defaultedLoans = data.loans.filter((loan) => loan.status === 'defaulted').length

  return (
    <div className="flex flex-col gap-5">
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="text-[11px] text-muted-foreground">{isCustomer ? 'Your loans' : 'Customers'}</p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">
            {isCustomer ? data.loans.length : profiles.length}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {isCustomer ? 'Applications on file' : 'Unique borrower profiles'}
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="text-[11px] text-muted-foreground">{isCustomer ? 'Active loans' : 'Active borrowers'}</p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">
            {isCustomer ? activeLoans : profiles.filter((profile) => profile.status === 'active').length}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {isCustomer ? 'Currently being repaid' : 'With a live facility'}
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="text-[11px] text-muted-foreground">Outstanding</p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">
            {formatCurrency(totalOutstanding, 'compact')}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {isCustomer ? 'Remaining to repay' : 'Across the customer base'}
          </p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="text-[11px] text-muted-foreground">At risk</p>
          <p
            className={cn(
              'mt-2 font-mono text-xl font-semibold tabular-nums',
              (isCustomer ? defaultedLoans > 0 : profiles.some((p) => p.status === 'at_risk')) && 'text-destructive',
            )}
          >
            {isCustomer ? defaultedLoans : profiles.filter((profile) => profile.status === 'at_risk').length}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {isCustomer ? 'Defaulted loans' : 'With a defaulted loan'}
          </p>
        </div>
      </section>

      {!isCustomer && (
        <section className="flex flex-col gap-3 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search name, email or loan #"
                aria-label="Search customers"
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="/api/export?type=loans"
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}
              >
                <Download className="size-3.5" aria-hidden="true" /> Export
              </a>
              <Link href="/team" className={cn(buttonVariants({ size: 'sm' }), 'rounded-xl')}>
                <Users className="size-3.5" aria-hidden="true" /> Manage access
              </Link>
            </div>
          </div>
          <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Filter customers">
            {filters.map((item) => (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={filter === item.value}
                onClick={() => setFilter(item.value)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  filter === item.value ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {error ? 'Live sync paused — retrying.' : `${visible.length} of ${profiles.length} customers`}
          </p>
        </section>
      )}

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--app-border)] bg-[var(--app-surface)] px-6 py-14 text-center">
          <Users className="mx-auto size-7 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground">
            {isCustomer ? 'No borrower profile linked yet' : 'No customers match this view'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {isCustomer
              ? 'Contact your loan officer to link this account to your borrower profile.'
              : 'Try a different search term or status filter.'}
          </p>
        </div>
      ) : (
        <section aria-label="Customer profiles" className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((profile) => {
            const band = creditScoreBand(profile.creditScore)
            return (
              <article
                key={profile.id}
                className="flex flex-col rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 transition hover:border-[var(--app-border)] hover:shadow-sm"
              >
                <div className="flex items-start gap-3">
                  <span
                    className={cn(
                      'flex size-10 shrink-0 items-center justify-center rounded-xl text-xs font-semibold',
                      avatarPalette[profile.id % avatarPalette.length],
                    )}
                    aria-hidden="true"
                  >
                    {initials(profile.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-semibold text-foreground">{profile.name}</h2>
                    <p className="truncate text-[11px] text-muted-foreground">{profile.email}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset', statusStyle[profile.status])}>
                        {statusLabel[profile.status]}
                      </span>
                      <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-medium', creditStyle[band.tone])}>
                        {band.tone === 'unknown' ? band.label : `${band.label} · ${profile.creditScore}`}
                      </span>
                    </div>
                  </div>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-xl bg-muted/50 p-2.5">
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Borrowed</dt>
                    <dd className="mt-1 font-mono font-semibold tabular-nums">{formatCurrency(profile.totalBorrowed, 'compact')}</dd>
                  </div>
                  <div className="rounded-xl bg-muted/50 p-2.5">
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Outstanding</dt>
                    <dd className="mt-1 font-mono font-semibold tabular-nums">{formatCurrency(profile.outstanding, 'compact')}</dd>
                  </div>
                  <div className="rounded-xl bg-muted/50 p-2.5">
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Repaid</dt>
                    <dd className="mt-1 font-mono font-semibold tabular-nums">{formatCurrency(profile.repaid, 'compact')}</dd>
                  </div>
                  <div className="rounded-xl bg-muted/50 p-2.5">
                    <dt className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Loans</dt>
                    <dd className="mt-1 font-mono font-semibold tabular-nums">
                      {profile.loanCount} · {profile.activeCount} active
                    </dd>
                  </div>
                </dl>

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {profile.loanIds.slice(0, 4).map((loanId) => (
                    <button
                      key={loanId}
                      type="button"
                      onClick={() => setSelectedId(loanId)}
                      className="rounded-lg border border-[var(--app-border)] px-2 py-1 font-mono text-[10px] text-muted-foreground transition hover:bg-accent hover:text-foreground"
                    >
                      #{loanId}
                    </button>
                  ))}
                  {profile.loanIds.length > 4 && (
                    <span className="text-[10px] text-muted-foreground">+{profile.loanIds.length - 4} more</span>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--app-border)] pt-3 text-[11px] text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    <Wallet className="size-3" aria-hidden="true" />
                    {profile.lastPaymentAt ? `Paid ${formatRelative(profile.lastPaymentAt)}` : 'No repayments yet'}
                  </span>
                  {profile.loanIds[0] && (
                    <button
                      type="button"
                      onClick={() => setSelectedId(profile.loanIds[0]!)}
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      <CreditCard className="size-3" aria-hidden="true" /> Open loan
                    </button>
                  )}
                </div>

                {!isCustomer && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setEditingBorrower({ id: profile.id, name: profile.name })}
                    className="mt-2 w-full rounded-lg"
                  >
                    <Pencil className="size-3" aria-hidden="true" /> Edit profile
                  </Button>
                )}
              </article>
            )
          })}
        </section>
      )}

      <p className="text-[11px] text-muted-foreground">
        Customer data is scoped to your role. Credit scores are indicative and should be verified with the bureau before a final decision.
        {isCustomer && ` Your profile is linked to borrower #${user.borrowerId ?? '—'}.`}
      </p>

      <LoanDetailDialog
        loan={selected}
        payments={data.payments}
        documents={data.documents ?? []}
        onClose={() => setSelectedId(null)}
        onChanged={() => {
          void mutate()
          router.refresh()
        }}
        role={user.role}
        currentBorrowerId={user.borrowerId}
      />
      <BorrowerProfileDialog
        borrowerId={editingBorrower?.id ?? null}
        borrowerName={editingBorrower?.name}
        open={editingBorrower !== null}
        onOpenChange={(open) => {
          if (!open) setEditingBorrower(null)
        }}
        onSaved={() => {
          void mutate()
          router.refresh()
        }}
      />
    </div>
  )
}
