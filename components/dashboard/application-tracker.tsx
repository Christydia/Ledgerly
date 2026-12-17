'use client'

import { Check, FileSearch, HandCoins, Landmark, ShieldCheck, X } from 'lucide-react'
import { formatCurrency, formatDate } from '@/lib/finance'
import type { LoanRow } from '@/lib/types'
import { cn } from '@/lib/utils'

type StageState = 'done' | 'current' | 'rejected' | 'upcoming'

const STAGES = [
  { key: 'submitted', label: 'Submitted', icon: FileSearch },
  { key: 'review', label: 'Under review', icon: ShieldCheck },
  { key: 'decision', label: 'Decision', icon: Landmark },
  { key: 'repayment', label: 'Repayment', icon: HandCoins },
  { key: 'closed', label: 'Closed', icon: Check },
] as const

function stageStates(loan: LoanRow): Record<(typeof STAGES)[number]['key'], StageState> {
  const base: Record<(typeof STAGES)[number]['key'], StageState> = {
    submitted: 'done',
    review: 'upcoming',
    decision: 'upcoming',
    repayment: 'upcoming',
    closed: 'upcoming',
  }

  switch (loan.status) {
    case 'pending':
      base.review = 'current'
      break
    case 'rejected':
      base.review = 'done'
      base.decision = 'rejected'
      break
    case 'active':
      base.review = 'done'
      base.decision = 'done'
      base.repayment = 'current'
      break
    case 'defaulted':
      base.review = 'done'
      base.decision = 'done'
      base.repayment = 'rejected'
      break
    case 'paid':
      base.review = 'done'
      base.decision = 'done'
      base.repayment = 'done'
      base.closed = 'done'
      break
  }
  return base
}

const STATUS_COPY: Record<LoanRow['status'], string> = {
  pending: 'Awaiting a credit decision',
  rejected: 'Application declined',
  active: 'Disbursed — repayments in progress',
  defaulted: 'Repayment overdue — contact your branch',
  paid: 'Loan fully repaid and closed',
}

const STATUS_STYLE: Record<LoanRow['status'], string> = {
  pending: 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
  rejected: 'bg-destructive/12 text-destructive ring-destructive/25',
  active: 'bg-chart-1/12 text-chart-1 ring-chart-1/25',
  defaulted: 'bg-destructive/12 text-destructive ring-destructive/25',
  paid: 'bg-muted text-muted-foreground ring-border',
}

export function ApplicationTracker({ loans }: { loans: LoanRow[] }) {
  if (loans.length === 0) return null

  return (
    <section
      aria-label="Application tracking"
      className="flex flex-col gap-3 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4"
    >
      <div>
        <h2 className="text-sm font-semibold text-foreground">Application tracking</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Follow every application from submission to closure. Status updates appear here as your loan officer
          works on it.
        </p>
      </div>

      <ul className="flex flex-col gap-3">
        {loans.map((loan) => {
          const states = stageStates(loan)

          return (
            <li key={loan.id} className="rounded-xl border border-[var(--app-border)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-xs font-medium text-foreground">
                    Loan #{loan.id}
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset',
                        STATUS_STYLE[loan.status],
                      )}
                    >
                      {STATUS_COPY[loan.status]}
                    </span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {formatCurrency(loan.principal, 'compact')} · {loan.interestRate.toFixed(2)}% ·{' '}
                    {loan.termMonths} months · applied {formatDate(loan.createdAt)}
                  </p>
                </div>
                <p className="font-mono text-xs text-muted-foreground">
                  Outstanding {formatCurrency(loan.outstanding, 'compact')}
                </p>
              </div>

              <ol className="mt-3 flex items-center gap-1 overflow-x-auto">
                {STAGES.map((stage, index) => {
                  const state = states[stage.key]
                  const Icon = stage.icon
                  return (
                    <li key={stage.key} className="flex min-w-0 flex-1 items-center gap-1">
                      <div className="flex min-w-0 flex-col items-center gap-1 text-center">
                        <span
                          className={cn(
                            'flex size-6 shrink-0 items-center justify-center rounded-full ring-1',
                            state === 'done' && 'bg-chart-1/15 text-chart-1 ring-chart-1/30',
                            state === 'current' && 'bg-primary/15 text-primary ring-primary/40',
                            state === 'rejected' && 'bg-destructive/15 text-destructive ring-destructive/30',
                            state === 'upcoming' && 'bg-muted text-muted-foreground ring-border',
                          )}
                        >
                          {state === 'rejected' ? (
                            <X className="size-3" aria-hidden="true" />
                          ) : state === 'done' ? (
                            <Check className="size-3" aria-hidden="true" />
                          ) : (
                            <Icon className="size-3" aria-hidden="true" />
                          )}
                        </span>
                        <span
                          className={cn(
                            'w-full truncate text-[10px]',
                            state === 'current' && 'font-medium text-foreground',
                            state === 'rejected' && 'font-medium text-destructive',
                            state === 'upcoming' && 'text-muted-foreground',
                            state === 'done' && 'text-muted-foreground',
                          )}
                        >
                          {stage.label}
                        </span>
                      </div>
                      {index < STAGES.length - 1 && (
                        <span
                          className={cn(
                            'mb-4 h-px flex-1 rounded',
                            state === 'done' ? 'bg-chart-1/40' : 'bg-border',
                          )}
                          aria-hidden="true"
                        />
                      )}
                    </li>
                  )
                })}
              </ol>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
