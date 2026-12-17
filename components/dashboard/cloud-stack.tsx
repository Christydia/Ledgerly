import { Bot, Database, Hexagon, RefreshCw } from 'lucide-react'
import type { DashboardData } from '@/lib/types'

export function CloudStack({ system }: { system: DashboardData['system'] }) {
  const isSupabase = system.storageMode === 'supabase'
  const rows = [
    { icon: Hexagon, label: 'Backend', value: system.nodeVersion, sub: 'Next.js App Router API' },
    {
      icon: Database,
      label: 'Database',
      value: isSupabase ? 'Supabase Postgres' : 'In-Memory Store',
      sub: `${system.dbLatencyMs}ms query latency · ${isSupabase ? 'Storage bucket' : 'Live state'}`,
    },
    { icon: Bot, label: 'Underwriting', value: 'Gemini + Risk Engine', sub: 'AI Assistant & deterministic scoring' },
    { icon: RefreshCw, label: 'Sync', value: 'Live · 4s', sub: `Mode: ${system.region}` },
  ]
  return (
    <section id="stack" className="scroll-mt-6 rounded-2xl border bg-card p-5">
      <h2 className="text-sm font-medium">Cloud stack</h2>
      <p className="text-xs text-muted-foreground">Infrastructure health</p>
      <ul className="mt-4 flex flex-col gap-3.5">
        {rows.map((r) => (
          <li key={r.label} className="flex items-center gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary">
              <r.icon className="size-4 text-muted-foreground" aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm">{r.value}</span>
              <span className="truncate font-mono text-[11px] text-muted-foreground">{r.sub}</span>
            </span>
            <span className="size-1.5 rounded-full bg-primary" aria-label="Healthy" />
          </li>
        ))}
      </ul>
    </section>
  )
}
