import { ArrowDownToLine, CircleDollarSign, Percent, TrendingUp } from 'lucide-react'
import { formatCurrency } from '@/lib/finance'
import type { DashboardData } from '@/lib/types'

export function StatCards({ stats }: { stats: DashboardData['stats'] }) {
  const items = [
    {
      label: 'Total disbursed',
      value: formatCurrency(stats.totalDisbursed),
      hint: `${stats.borrowerCount} borrowers · avg ${stats.avgRate.toFixed(1)}% APR`,
      icon: CircleDollarSign,
    },
    {
      label: 'Outstanding balance',
      value: formatCurrency(stats.outstanding),
      hint: `${stats.activeCount} active loans`,
      icon: TrendingUp,
    },
    {
      label: 'Collected to date',
      value: formatCurrency(stats.collected),
      hint: 'Principal + interest received',
      icon: ArrowDownToLine,
    },
    {
      label: 'Default rate',
      value: `${stats.defaultRate.toFixed(1)}%`,
      hint: 'Share of loans in default',
      icon: Percent,
      danger: stats.defaultRate > 10,
    },
  ]

  return (
    <section aria-label="Key metrics" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="rounded-2xl border bg-card p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">{item.label}</span>
            <item.icon className="size-4 text-muted-foreground" aria-hidden="true" />
          </div>
          <div
            className={`mt-3 font-mono text-2xl font-semibold tracking-tight tabular-nums ${item.danger ? 'text-destructive' : ''}`}
          >
            {item.value}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">{item.hint}</div>
        </div>
      ))}
    </section>
  )
}
