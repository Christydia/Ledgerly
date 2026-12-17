import type { Metadata } from 'next'
import Link from 'next/link'
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Download,
  Percent,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Users,
} from 'lucide-react'
import { AIInsights } from '@/components/dashboard/ai-insights'
import { CollectionsChart, StatusBreakdown } from '@/components/dashboard/portfolio-charts'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { buttonVariants } from '@/components/ui/button'
import {
  borrowerProfiles,
  collectionMomentum,
  formatPercent,
  portfolioHealth,
  portfolioMetrics,
  purposeBreakdown,
} from '@/lib/analytics'
import { getDashboardData } from '@/lib/data'
import { formatCurrency, formatDate } from '@/lib/finance'
import { requirePageStaff } from '@/lib/guards'
import { publicSession } from '@/lib/session'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Analytics',
}

const healthTone: Record<string, string> = {
  strong: 'text-[var(--app-accent)]',
  stable: 'text-[var(--app-accent)]',
  watch: 'text-chart-2',
  fragile: 'text-chart-4',
}

export default async function AnalyticsPage() {
  const session = await requirePageStaff()
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  const metrics = portfolioMetrics(data.loans, data.payments)
  const health = portfolioHealth(data.loans)
  const purposes = purposeBreakdown(data.loans)
  const momentum = collectionMomentum(data.collectionsByMonth)
  const profiles = borrowerProfiles(data.loans, data.payments).slice(0, 6)

  const kpis = [
    {
      label: 'Collection efficiency',
      value: formatPercent(metrics.collectionEfficiency),
      hint: 'Repaid vs contractual dues',
      icon: Target,
    },
    {
      label: 'Average ticket',
      value: formatCurrency(metrics.avgTicket, 'compact'),
      hint: `${data.loans.length} applications`,
      icon: BarChart3,
    },
    {
      label: 'Approval rate',
      value: formatPercent(metrics.approvalRate),
      hint: 'Of decided applications',
      icon: Percent,
    },
    {
      label: 'Expected monthly EMI',
      value: formatCurrency(metrics.expectedMonthly, 'compact'),
      hint: `${data.stats.activeCount} active facilities`,
      icon: TrendingUp,
    },
    {
      label: 'Average credit score',
      value: metrics.avgCreditScore !== null ? String(metrics.avgCreditScore) : '—',
      hint: 'Across scored borrowers',
      icon: ShieldCheck,
    },
    {
      label: 'Exposure at risk',
      value: formatCurrency(metrics.atRiskAmount, 'compact'),
      hint: 'Defaulted outstanding',
      icon: ArrowDownRight,
    },
  ]

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Portfolio intelligence"
          title="Analytics"
          description="Credit quality, collections and concentration in one decision surface. All figures respect your role scope and refresh from the live book."
          actions={
            <>
              <a
                href="/api/export?type=loans"
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}
              >
                <Download className="size-3.5" aria-hidden="true" /> Export book
              </a>
              <Link href="/compliance" className={cn(buttonVariants({ size: 'sm' }), 'rounded-xl')}>
                <ShieldCheck className="size-3.5" aria-hidden="true" /> Compliance
              </Link>
            </>
          }
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                {health.label}
              </span>
              <span>Updated {formatDate(data.updatedAt)}</span>
              <span className="text-muted-foreground/50" aria-hidden="true">·</span>
              <span>Collections momentum {momentum >= 0 ? '+' : ''}{momentum.toFixed(1)}%</span>
            </>
          }
        />

        <section className="relative overflow-hidden rounded-[24px] bg-[var(--app-hero)] px-5 py-6 text-white shadow-[0_18px_50px_-34px_rgba(20,35,31,0.65)] sm:px-8 sm:py-7">
          <div className="pointer-events-none absolute -top-24 right-10 size-64 rounded-full border border-white/[0.07]" aria-hidden="true" />
          <div className="relative grid gap-7 md:grid-cols-[1.2fr_0.8fr] md:items-center">
            <div>
              <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#c3d1bd]">
                <Sparkles className="size-3.5 text-[var(--app-accent)]" aria-hidden="true" /> Book health
              </div>
              <h2 className="mt-3 text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">{health.label}</h2>
              <p className="mt-2 max-w-lg text-xs leading-relaxed text-white/70">{health.summary}</p>
              <ul className="mt-4 flex flex-wrap gap-2">
                {health.reasons.map((reason) => (
                  <li key={reason} className="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[10px] text-white/75">
                    {reason}
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex items-center gap-5">
              <div
                className="relative flex size-28 shrink-0 items-center justify-center rounded-full"
                style={{
                  background: `conic-gradient(var(--app-accent) ${health.score}%, rgba(255,255,255,0.12) ${health.score}% 100%)`,
                }}
                role="img"
                aria-label={`Portfolio health score ${health.score} out of 100`}
              >
                <div className="flex size-[88px] flex-col items-center justify-center rounded-full bg-[var(--app-hero)]">
                  <span className="font-mono text-2xl font-semibold tabular-nums">{health.score}</span>
                  <span className="text-[9px] uppercase tracking-[0.16em] text-white/55">/ 100</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-white/55">Outstanding</p>
                  <p className="mt-1 font-mono font-semibold">{formatCurrency(metrics.outstanding, 'compact')}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-white/55">Collected</p>
                  <p className="mt-1 font-mono font-semibold">{formatCurrency(metrics.collected, 'compact')}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-white/55">Active borrowers</p>
                  <p className="mt-1 font-mono font-semibold">{metrics.activeBorrowers}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-white/55">Manual review</p>
                  <p className={cn('mt-1 font-mono font-semibold', healthTone[health.band])}>{metrics.manualReviewCount}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section aria-label="Key performance indicators" className="grid grid-cols-2 gap-3 xl:grid-cols-3 2xl:grid-cols-6">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">{kpi.label}</p>
                <kpi.icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="mt-2 font-mono text-lg font-semibold tracking-tight tabular-nums">{kpi.value}</p>
              <p className="mt-1 text-[10px] text-muted-foreground">{kpi.hint}</p>
            </div>
          ))}
        </section>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          <CollectionsChart data={data.collectionsByMonth} />
          <StatusBreakdown counts={data.statusCounts} />
          <AIInsights />
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1fr]">
          <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Concentration by purpose</h2>
                <p className="text-xs text-muted-foreground">Share of disbursed principal</p>
              </div>
              <BarChart3 className="size-4 text-muted-foreground" aria-hidden="true" />
            </div>
            <ul className="mt-4 flex flex-col gap-3">
              {purposes.slice(0, 6).map((slice) => (
                <li key={slice.purpose}>
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="truncate text-foreground">{slice.purpose}</span>
                    <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                      {formatCurrency(slice.principal, 'compact')} · {slice.share.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, slice.share)}%` }} />
                  </div>
                </li>
              ))}
              {purposes.length === 0 && <li className="text-xs text-muted-foreground">No disbursed loans yet.</li>}
            </ul>
          </section>

          <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Users className="size-4 text-primary" aria-hidden="true" /> Top exposures
                </h2>
                <p className="text-xs text-muted-foreground">Borrowers ranked by outstanding balance</p>
              </div>
              <Link href="/customers" className="text-[11px] font-medium text-primary hover:underline">
                View all
              </Link>
            </div>
            <ul className="mt-4 flex flex-col divide-y divide-[var(--app-border)]">
              {profiles.map((profile) => (
                <li key={profile.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-[10px] font-semibold text-primary">
                    {profile.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">{profile.name}</span>
                    <span className="block text-[10px] text-muted-foreground">
                      {profile.loanCount} loan{profile.loanCount === 1 ? '' : 's'} · {profile.status.replace('_', ' ')}
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block font-mono text-xs font-semibold tabular-nums">{formatCurrency(profile.outstanding, 'compact')}</span>
                    <span className="block text-[10px] text-muted-foreground">outstanding</span>
                  </span>
                </li>
              ))}
              {profiles.length === 0 && <li className="py-4 text-xs text-muted-foreground">No borrowers yet.</li>}
            </ul>
          </section>
        </div>

        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] px-5 py-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-2">
            <ArrowUpRight className="size-3.5 text-chart-1" aria-hidden="true" />
            {momentum >= 0 ? 'Collections are improving month over month.' : 'Collections softened versus last month.'}
          </span>
          <Link href="/loans" className="font-medium text-primary hover:underline">
            Open the loan book →
          </Link>
        </section>
      </div>
    </AppShell>
  )
}
