import { cn } from '@/lib/utils'
import type { LoanStatus } from '@/lib/finance'

export const statusStyles: Record<LoanStatus, { label: string; dot: string; badge: string; bar: string }> = {
  pending: { label: 'Pending', dot: 'bg-chart-2', badge: 'bg-chart-2/12 text-chart-2 ring-chart-2/25', bar: 'bg-chart-2' },
  active: { label: 'Active', dot: 'bg-chart-1', badge: 'bg-chart-1/12 text-chart-1 ring-chart-1/25', bar: 'bg-chart-1' },
  paid: { label: 'Paid off', dot: 'bg-chart-3', badge: 'bg-chart-3/12 text-chart-3 ring-chart-3/25', bar: 'bg-chart-3' },
  defaulted: { label: 'Defaulted', dot: 'bg-chart-4', badge: 'bg-chart-4/12 text-chart-4 ring-chart-4/25', bar: 'bg-chart-4' },
  rejected: { label: 'Rejected', dot: 'bg-chart-5', badge: 'bg-chart-5/12 text-muted-foreground ring-chart-5/25', bar: 'bg-chart-5' },
}

export function StatusBadge({ status, className }: { status: LoanStatus; className?: string }) {
  const s = statusStyles[status]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        s.badge,
        className,
      )}
    >
      <span className={cn('size-1.5 rounded-full', s.dot)} aria-hidden="true" />
      {s.label}
    </span>
  )
}
