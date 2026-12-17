'use client'

import { AlertTriangle, Loader2, Sparkles } from 'lucide-react'
import useSWRMutation from 'swr/mutation'
import { Button } from '@/components/ui/button'
import type { PortfolioInsights } from '@/app/api/ai/insights/route'

async function fetchInsights(url: string): Promise<PortfolioInsights> {
  const res = await fetch(url, { method: 'POST' })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? 'Could not generate insights')
  }
  return res.json()
}

export function AIInsights() {
  const { trigger, data, isMutating, error } = useSWRMutation('/api/ai/insights', fetchInsights)

  return (
    <section
      id="ai"
      className="relative scroll-mt-6 overflow-hidden rounded-2xl border bg-card p-5 lg:col-span-2"
      aria-busy={isMutating}
    >
      <div
        className="pointer-events-none absolute -top-24 -right-24 size-64 rounded-full bg-primary/10 blur-3xl"
        aria-hidden="true"
      />
      <div className="relative flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              AI portfolio analyst
            </h2>
            <p className="text-xs text-muted-foreground">Live analysis of your loan book via underwriting engine</p>
          </div>
          <Button size="sm" onClick={() => trigger()} disabled={isMutating}>
            {isMutating ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
            {data ? 'Refresh' : 'Analyze portfolio'}
          </Button>
        </div>

        {error && <p className="text-sm text-destructive">{error.message}</p>}

        {!data && !isMutating && !error && (
          <p className="text-sm text-muted-foreground text-pretty">
            Get a plain-English health check, concentration risks, and the accounts that need attention today.
          </p>
        )}

        {isMutating && !data && (
          <div className="flex flex-col gap-2" aria-hidden="true">
            {[80, 95, 70].map((w) => (
              <div key={w} className="h-3 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
            ))}
          </div>
        )}

        {data && (
          <div className="flex flex-col gap-4 animate-in fade-in">
            <p className="text-base font-medium text-pretty">{data.headline}</p>
            <ul className="flex flex-col gap-2">
              {data.insights.map((i) => (
                <li key={i} className="flex gap-2 text-sm text-muted-foreground">
                  <span className="mt-2 size-1 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  {i}
                </li>
              ))}
            </ul>
            {data.alerts.length > 0 && (
              <div className="flex flex-col gap-2 rounded-xl border border-chart-2/25 bg-chart-2/8 p-3">
                {data.alerts.map((a) => (
                  <p key={a} className="flex gap-2 text-sm text-chart-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    {a}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
