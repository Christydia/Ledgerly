import { formatCurrency, LOAN_STATUSES } from '@/lib/finance'
import type { DashboardData } from '@/lib/types'
import { statusStyles } from './status-badge'

export function CollectionsChart({ data }: { data: DashboardData['collectionsByMonth'] }) {
  const max = Math.max(...data.map((d) => d.amount), 1)
  const total = data.reduce((s, d) => s + d.amount, 0)
  return (
    <section className="flex flex-col rounded-2xl border bg-card p-5 lg:col-span-2">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium">Collections</h2>
          <p className="text-xs text-muted-foreground">Repayments received, last 6 months</p>
        </div>
        <div className="text-right">
          <div className="font-mono text-lg font-semibold tabular-nums">{formatCurrency(total)}</div>
          <div className="text-xs text-muted-foreground">6-month total</div>
        </div>
      </div>
      <div className="mt-6 flex h-44 items-end gap-3" role="img" aria-label="Bar chart of monthly collections">
        {data.map((d, i) => {
          const height = Math.max((d.amount / max) * 100, d.amount > 0 ? 6 : 2)
          const isLast = i === data.length - 1
          return (
            <div key={d.month} className="flex flex-1 flex-col items-center gap-2">
              <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                {d.amount > 0 ? formatCurrency(d.amount, 'compact') : '—'}
              </span>
              <div className="flex h-32 w-full items-end">
                <div
                  className={`w-full rounded-md transition-all duration-500 ${isLast ? 'bg-primary' : 'bg-primary/25'}`}
                  style={{ height: `${height}%` }}
                />
              </div>
              <span className="text-xs text-muted-foreground">{d.month}</span>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function StatusBreakdown({ counts }: { counts: DashboardData['statusCounts'] }) {
  const total = Object.values(counts).reduce((s, n) => s + n, 0) || 1
  return (
    <section className="flex flex-col rounded-2xl border bg-card p-5">
      <h2 className="text-sm font-medium">Portfolio mix</h2>
      <p className="text-xs text-muted-foreground">Loans by lifecycle stage</p>
      <div className="mt-5 flex h-2.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {LOAN_STATUSES.map((s) =>
          counts[s] ? (
            <div key={s} className={`${statusStyles[s].bar} h-full`} style={{ width: `${(counts[s] / total) * 100}%` }} />
          ) : null,
        )}
      </div>
      <ul className="mt-5 flex flex-col gap-3">
        {LOAN_STATUSES.map((s) => (
          <li key={s} className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 text-muted-foreground">
              <span className={`size-2 rounded-full ${statusStyles[s].dot}`} aria-hidden="true" />
              {statusStyles[s].label}
            </span>
            <span className="font-mono tabular-nums">
              {counts[s]}
              <span className="ml-2 text-xs text-muted-foreground">
                · {Math.round((counts[s] / total) * 100)}%
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
