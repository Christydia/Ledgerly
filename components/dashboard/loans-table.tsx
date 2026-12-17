'use client'

import { CreditCard, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Input } from '@/components/ui/input'
import { formatCurrency } from '@/lib/finance'
import { filterLoans, loanFilters, type LoanFilter } from '@/lib/loan-filter'
import type { LoanRow } from '@/lib/types'
import { cn } from '@/lib/utils'
import { StatusBadge } from './status-badge'

export { filterLoans, loanFilters, type LoanFilter }

export function LoansTable({
  loans,
  onSelect,
  query: controlledQuery,
  onQueryChange,
  className,
}: {
  loans: LoanRow[]
  onSelect: (id: number) => void
  query?: string
  onQueryChange?: (value: string) => void
  className?: string
}) {
  const [internalQuery, setInternalQuery] = useState('')
  const [filter, setFilter] = useState<LoanFilter>('all')
  const query = controlledQuery ?? internalQuery

  function setQuery(value: string) {
    if (controlledQuery === undefined) setInternalQuery(value)
    onQueryChange?.(value)
  }

  const visible = useMemo(() => filterLoans(loans, query, filter), [loans, query, filter])

  return (
    <section id="loans" className={cn('scroll-mt-6 rounded-2xl border bg-card lg:col-span-2', className)}>
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-medium">Loan book</h2>
          <p className="text-xs text-muted-foreground" aria-live="polite">{visible.length} of {loans.length} loans</p>
        </div>
        <div className="relative sm:w-56">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            name="loan-search"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search borrower, purpose, status…"
            aria-label="Search loans"
            className="pl-8"
          />
        </div>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b px-4 py-2" role="tablist" aria-label="Filter by status">
        {loanFilters.map((item) => (
          <button
            key={item.value}
            type="button"
            role="tab"
            id={`loan-filter-${item.value}`}
            aria-selected={filter === item.value}
            aria-controls="loan-table-panel"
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

      <div id="loan-table-panel" role="tabpanel" aria-labelledby={`loan-filter-${filter}`} className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th scope="col" className="px-4 py-2.5 font-medium">Borrower</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Principal</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Terms</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Repaid</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((loan) => {
              const pct = loan.totalDue ? Math.min(100, (loan.totalPaid / loan.totalDue) * 100) : 0
              return (
                <tr key={loan.id} className="border-t transition-colors hover:bg-muted/40">
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => onSelect(loan.id)}
                      className="relative flex flex-col rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="font-medium hover:text-primary">{loan.borrowerName}</span>
                      <span className="text-xs text-muted-foreground">{loan.purpose ?? `Loan #${loan.id}`}</span>
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatCurrency(loan.principal)}</td>
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground tabular-nums">
                    {loan.interestRate.toFixed(1)}% · {loan.termMonths}mo
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="font-mono text-xs text-foreground tabular-nums">{Math.round(pct)}%</span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={loan.status} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    {(loan.status === 'active' || loan.status === 'defaulted') && loan.outstanding > 0 ? (
                      <button
                        type="button"
                        onClick={() => onSelect(loan.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <CreditCard className="size-3.5" aria-hidden="true" />
                        Pay online
                      </button>
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              )
            })}
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-sm text-muted-foreground">
                  No loans match your filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}
