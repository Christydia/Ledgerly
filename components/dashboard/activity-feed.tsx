import { ArrowDownLeft } from 'lucide-react'
import { formatCurrency, formatRelative, PAYMENT_METHOD_LABELS } from '@/lib/finance'
import type { PaymentRow } from '@/lib/types'

export function ActivityFeed({ payments, onSelect }: { payments: PaymentRow[]; onSelect: (loanId: number) => void }) {
  const recent = payments.slice(0, 8)
  return (
    <section id="activity" className="scroll-mt-6 flex flex-col rounded-2xl border bg-card">
      <div className="border-b p-4">
        <h2 className="text-sm font-medium">Live activity</h2>
        <p className="text-xs text-muted-foreground">Latest repayments across the book</p>
      </div>
      <ul className="flex flex-col divide-y">
        {recent.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onSelect(p.loanId)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 animate-in fade-in"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary">
                <ArrowDownLeft className="size-3.5" aria-hidden="true" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm">{p.borrowerName}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {PAYMENT_METHOD_LABELS[p.method] ?? p.method}
                  {p.note ? ` · ${p.note}` : ''} · {formatRelative(p.paidAt)}
                </span>
              </span>
              <span className="font-mono text-sm text-primary tabular-nums">+{formatCurrency(p.amount, 'precise')}</span>
            </button>
          </li>
        ))}
        {recent.length === 0 && <li className="px-4 py-10 text-center text-sm text-muted-foreground">No payments yet.</li>}
      </ul>
    </section>
  )
}
