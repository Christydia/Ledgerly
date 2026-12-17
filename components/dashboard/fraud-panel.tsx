'use client'

import { AlertTriangle, Check, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useTransition } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { acknowledgeAlert } from '@/app/actions'
import { Button } from '@/components/ui/button'
import { formatRelative } from '@/lib/finance'
import type { FraudSummary } from '@/lib/types'
import { cn } from '@/lib/utils'

const fetcher = async (url: string): Promise<FraudSummary> => {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? 'Could not load compliance signals')
  }
  return response.json()
}

const severityStyles: Record<string, string> = {
  critical: 'bg-destructive/12 text-destructive ring-destructive/25',
  high: 'bg-chart-4/12 text-chart-4 ring-chart-4/25',
  medium: 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
  low: 'bg-muted text-muted-foreground ring-border',
}

export function FraudPanel() {
  const { data, error, mutate, isLoading } = useSWR('/api/fraud', fetcher, {
    refreshInterval: 10000,
    revalidateOnFocus: true,
  })
  const [pending, startTransition] = useTransition()

  function clearAlert(alertId: number) {
    startTransition(async () => {
      const result = await acknowledgeAlert(alertId)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success('Alert acknowledged')
      void mutate()
    })
  }

  return (
    <section
      id="fraud"
      aria-busy={isLoading}
      className="relative scroll-mt-6 overflow-hidden rounded-2xl border bg-card p-5 xl:col-span-2"
    >
      <div className="pointer-events-none absolute -top-20 -right-16 size-52 rounded-full bg-destructive/8 blur-3xl" aria-hidden="true" />
      <div className="relative flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <ShieldAlert className="size-4 text-destructive" aria-hidden="true" />
              Fraud & compliance signals
            </h2>
            <p className="text-xs text-muted-foreground">
              Silent officer alerts for duplicate KYC, rapid applications and unusual sign-ins.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-right">
            <div className="rounded-lg bg-muted px-2.5 py-1.5">
              <p className="font-mono text-sm font-semibold tabular-nums text-foreground">{data?.openCount ?? 0}</p>
              <p className="text-[10px] text-muted-foreground">open</p>
            </div>
            <div className="rounded-lg bg-muted px-2.5 py-1.5">
              <p className="font-mono text-sm font-semibold tabular-nums text-destructive">{data?.criticalCount ?? 0}</p>
              <p className="text-[10px] text-muted-foreground">critical</p>
            </div>
            <div className="rounded-lg bg-muted px-2.5 py-1.5">
              <p className="font-mono text-sm font-semibold tabular-nums text-foreground">{data?.manualReviewLoans ?? 0}</p>
              <p className="text-[10px] text-muted-foreground">review</p>
            </div>
          </div>
        </div>

        {error && <p className="text-sm text-destructive">{error.message}</p>}

        {!data && isLoading && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Loading compliance signals…
          </div>
        )}

        {data && data.alerts.length === 0 && (
          <div className="flex items-start gap-2 rounded-xl border border-chart-1/20 bg-chart-1/8 p-3 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-chart-1" aria-hidden="true" />
            No open signals. Duplicate KYC, rapid applications and unusual sign-ins are continuously monitored.
          </div>
        )}

        {data && data.alerts.length > 0 && (
          <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
            {data.alerts.map((alert) => (
              <li
                key={alert.id}
                className={cn(
                  'rounded-xl border p-3 text-xs',
                  alert.status === 'cleared' ? 'border-border bg-muted/30 opacity-70' : 'border-border bg-muted/20',
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ring-1 ring-inset',
                          severityStyles[alert.severity] ?? severityStyles.low,
                        )}
                      >
                        {alert.severity}
                      </span>
                      <span className="font-medium text-foreground">{alert.title}</span>
                      {alert.status === 'cleared' && (
                        <span className="rounded-full bg-chart-1/12 px-2 py-0.5 text-[10px] font-medium text-chart-1">
                          cleared
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-muted-foreground">{alert.detail}</p>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      {formatRelative(alert.createdAt)}
                      {alert.loanIds.length > 0 && ` · Loans ${alert.loanIds.map((id) => `#${id}`).join(', ')}`}
                      {alert.acknowledgedBy && ` · Cleared by ${alert.acknowledgedBy}`}
                    </p>
                  </div>
                  {alert.status !== 'cleared' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={pending}
                      onClick={() => clearAlert(alert.id)}
                      className="shrink-0"
                    >
                      {pending ? <Loader2 className="size-3 animate-spin" aria-hidden="true" /> : <Check className="size-3" aria-hidden="true" />}
                      Clear
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {data && data.audit.length > 0 && (
          <div className="rounded-xl border border-border bg-muted/20 p-3">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Administrator audit trail
            </p>
            <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
              {data.audit.slice(0, 12).map((entry) => (
                <li key={entry.id} className="flex items-start gap-2 text-[11px]">
                  <AlertTriangle className="mt-0.5 size-3 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                  <span className="min-w-0 flex-1 text-muted-foreground">
                    <span className="font-mono text-foreground">{entry.action}</span> · {entry.actorEmail} · {formatRelative(entry.at)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}
