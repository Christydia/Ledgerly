import type { Metadata } from 'next'
import Link from 'next/link'
import {
  ArrowRight,
  BadgeCheck,
  Clock,
  Landmark,
  Layers,
  Percent,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { EmiCalculator } from '@/components/dashboard/emi-calculator'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { buttonVariants } from '@/components/ui/button'
import { getDashboardData } from '@/lib/data'
import { formatCurrency } from '@/lib/finance'
import { requirePageSession } from '@/lib/guards'
import { LOAN_PRODUCTS } from '@/lib/loan-products'
import { publicSession } from '@/lib/session'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Loan products',
}

export default async function ProductsPage() {
  const session = await requirePageSession()
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Product catalogue"
          title="Loan products"
          description="Six products built for Indian borrowers and MSMEs — from unsecured personal credit to gold, home and education finance. Estimate an EMI before you apply."
          actions={
            <Link href="/loans?apply=1" className={cn(buttonVariants({ size: 'sm' }), 'rounded-xl')}>
              Start an application <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          }
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                {LOAN_PRODUCTS.length} products
              </span>
              <span>Rates from 8.25% p.a.</span>
              <span className="text-muted-foreground/50" aria-hidden="true">·</span>
              <span>Up to ₹3 crore</span>
            </>
          }
        />

        <section className="relative overflow-hidden rounded-[24px] bg-[var(--app-hero)] px-5 py-6 text-white shadow-[0_18px_50px_-34px_rgba(20,35,31,0.65)] sm:px-8 sm:py-7">
          <div className="pointer-events-none absolute -top-20 right-10 size-64 rounded-full border border-white/[0.07]" aria-hidden="true" />
          <div className="relative grid gap-6 md:grid-cols-[1.3fr_0.7fr] md:items-center">
            <div>
              <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#c3d1bd]">
                <Sparkles className="size-3.5 text-[var(--app-accent)]" aria-hidden="true" /> Built for India
              </div>
              <h2 className="mt-3 max-w-xl text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">
                Transparent pricing. Digital KYC. UPI-first repayments.
              </h2>
              <p className="mt-2 max-w-lg text-xs leading-relaxed text-white/70">
                Every product is underwritten with bureau data, bank statements and a documented affordability check.
                No hidden charges, no surprise resets.
              </p>
              <div className="mt-4 flex flex-wrap gap-2 text-[10px] text-white/75">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1">
                  <ShieldCheck className="size-3 text-[var(--app-accent)]" aria-hidden="true" /> DPDP-aligned data handling
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1">
                  <BadgeCheck className="size-3 text-[var(--app-accent)]" aria-hidden="true" /> RBI fair-practice code
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1">
                  <Clock className="size-3 text-[var(--app-accent)]" aria-hidden="true" /> Same-day personal loans
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.055] p-4">
                <p className="text-[10px] uppercase tracking-[0.16em] text-white/60">Lowest rate</p>
                <p className="mt-1.5 font-mono text-xl font-semibold">8.25%</p>
                <p className="mt-1 text-[10px] text-white/60">Home loans</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.055] p-4">
                <p className="text-[10px] uppercase tracking-[0.16em] text-white/60">Max funding</p>
                <p className="mt-1.5 font-mono text-xl font-semibold">₹3 Cr</p>
                <p className="mt-1 text-[10px] text-white/60">Home & business</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.055] p-4">
                <p className="text-[10px] uppercase tracking-[0.16em] text-white/60">Fastest</p>
                <p className="mt-1.5 font-mono text-xl font-semibold">60 min</p>
                <p className="mt-1 text-[10px] text-white/60">Gold loans</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.055] p-4">
                <p className="text-[10px] uppercase tracking-[0.16em] text-white/60">Repayment</p>
                <p className="mt-1.5 font-mono text-xl font-semibold">UPI</p>
                <p className="mt-1 text-[10px] text-white/60">Instant receipts</p>
              </div>
            </div>
          </div>
        </section>

        <section aria-label="Loan product catalogue" className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {LOAN_PRODUCTS.map((product) => (
            <article
              key={product.id}
              className="flex flex-col rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5 transition hover:shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">{product.name}</h2>
                  <p className="mt-0.5 text-[11px] text-primary">{product.tagline}</p>
                </div>
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Layers className="size-4" aria-hidden="true" />
                </span>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{product.description}</p>

              <dl className="mt-4 grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-muted/50 p-2.5">
                  <dt className="flex items-center gap-1 text-muted-foreground">
                    <Percent className="size-2.5" aria-hidden="true" /> Rate
                  </dt>
                  <dd className="mt-0.5 font-mono font-semibold">{product.rateMin}–{product.rateMax}%</dd>
                </div>
                <div className="rounded-lg bg-muted/50 p-2.5">
                  <dt className="flex items-center gap-1 text-muted-foreground">
                    <Landmark className="size-2.5" aria-hidden="true" /> Amount
                  </dt>
                  <dd className="mt-0.5 font-mono font-semibold">
                    {formatCurrency(product.amountMin, 'compact')}–{formatCurrency(product.amountMax, 'compact')}
                  </dd>
                </div>
                <div className="rounded-lg bg-muted/50 p-2.5">
                  <dt className="text-muted-foreground">Tenure</dt>
                  <dd className="mt-0.5 font-mono font-semibold">
                    {product.tenureMin >= 12 ? `${Math.round(product.tenureMin / 12)}y` : `${product.tenureMin}mo`}–
                    {product.tenureMax >= 12 ? `${Math.round(product.tenureMax / 12)}y` : `${product.tenureMax}mo`}
                  </dd>
                </div>
                <div className="rounded-lg bg-muted/50 p-2.5">
                  <dt className="text-muted-foreground">Fee</dt>
                  <dd className="mt-0.5 font-mono font-semibold">{product.processingFeePct}%</dd>
                </div>
              </dl>

              <ul className="mt-3 flex flex-col gap-1.5 text-[11px] text-muted-foreground">
                {product.highlights.map((highlight) => (
                  <li key={highlight} className="flex items-start gap-1.5">
                    <BadgeCheck className="mt-0.5 size-3 shrink-0 text-chart-1" aria-hidden="true" />
                    {highlight}
                  </li>
                ))}
              </ul>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--app-border)] pt-3">
                <span className="text-[10px] text-muted-foreground">{product.turnaround}</span>
                <Link
                  href="/loans?apply=1"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                >
                  Apply <ArrowRight className="size-3" aria-hidden="true" />
                </Link>
              </div>
            </article>
          ))}
        </section>

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles className="size-4 text-primary" aria-hidden="true" /> Plan your repayment
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Move the sliders to see the EMI, interest cost and affordability before you apply.
          </p>
          <div className="mt-4">
            <EmiCalculator />
          </div>
        </section>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Indicative rates and eligibility. Final terms depend on credit assessment, income verification and collateral
          where applicable. Processing fees and statutory charges are disclosed in the key-fact statement before
          disbursal.
        </p>
      </div>
    </AppShell>
  )
}
