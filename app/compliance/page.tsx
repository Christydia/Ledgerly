import type { Metadata } from 'next'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowRight,
  Download,
  FileCheck2,
  Landmark,
  Lock,
  Scale,
  ShieldCheck,
} from 'lucide-react'
import { FraudPanel } from '@/components/dashboard/fraud-panel'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { buttonVariants } from '@/components/ui/button'
import { getDashboardData } from '@/lib/data'
import { formatCurrency } from '@/lib/finance'
import { requirePageStaff } from '@/lib/guards'
import { publicSession } from '@/lib/session'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Compliance',
}

const policies = [
  {
    title: 'RBI fair-practice code',
    detail: 'Transparent pricing, key-fact statements and a documented grievance route for every borrower.',
    icon: Scale,
  },
  {
    title: 'KYC master direction',
    detail: 'PAN, Aadhaar and address evidence are stored in the access-controlled document vault.',
    icon: FileCheck2,
  },
  {
    title: 'DPDP Act 2023',
    detail: 'Data minimisation, purpose limitation, consent-aware processing and PII redaction in AI prompts.',
    icon: Lock,
  },
  {
    title: 'Audited operations',
    detail: 'Every status change, repayment, export and document download is written to an immutable audit trail.',
    icon: ShieldCheck,
  },
]

export default async function CompliancePage() {
  const session = await requirePageStaff()
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  const manualReview = data.loans.filter((loan) => loan.manualReview)
  const defaulted = data.loans.filter((loan) => loan.status === 'defaulted')
  const atRisk = defaulted.reduce((sum, loan) => sum + loan.outstanding, 0)

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Risk & controls"
          title="Compliance"
          description="Fraud signals, manual-review decisions and the administrator audit trail — the controls that keep an Indian lending book defensible."
          actions={
            <>
              <a
                href="/api/export?type=loans"
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}
              >
                <Download className="size-3.5" aria-hidden="true" /> Export evidence
              </a>
              <Link href="/loans" className={cn(buttonVariants({ size: 'sm' }), 'rounded-xl')}>
                <AlertTriangle className="size-3.5" aria-hidden="true" /> Review queue
              </Link>
            </>
          }
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                {manualReview.length} manual reviews
              </span>
              <span>{defaulted.length} defaulted</span>
              <span className="text-muted-foreground/50" aria-hidden="true">·</span>
              <span>{formatCurrency(atRisk, 'compact')} exposure</span>
            </>
          }
        />

        <section className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {policies.map((policy) => (
            <article key={policy.title} className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <policy.icon className="size-4" aria-hidden="true" />
              </span>
              <h2 className="mt-3 text-xs font-semibold text-foreground">{policy.title}</h2>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{policy.detail}</p>
            </article>
          ))}
        </section>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <FraudPanel />

          <aside className="flex flex-col gap-4">
            <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <AlertTriangle className="size-4 text-chart-2" aria-hidden="true" /> Manual review
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                High-risk applications require an administrator decision before approval.
              </p>
              {manualReview.length === 0 ? (
                <p className="mt-3 rounded-xl border border-chart-1/20 bg-chart-1/8 p-3 text-[11px] text-muted-foreground">
                  No applications are waiting on a manual decision.
                </p>
              ) : (
                <ul className="mt-3 flex flex-col divide-y divide-[var(--app-border)]">
                  {manualReview.slice(0, 6).map((loan) => (
                    <li key={loan.id} className="flex items-start justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-medium text-foreground">{loan.borrowerName}</span>
                        <span className="block text-[10px] text-muted-foreground">
                          #{loan.id} · {loan.riskFlags[0] ?? 'Manual review'}
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {formatCurrency(loan.principal, 'compact')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Link
                href="/loans"
                className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
              >
                Open loan book <ArrowRight className="size-3" aria-hidden="true" />
              </Link>
            </section>

            <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Landmark className="size-4 text-primary" aria-hidden="true" /> Governance cadence
              </h2>
              <ul className="mt-3 flex flex-col gap-2.5 text-[11px] text-muted-foreground">
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  Daily review of open fraud signals and manual approvals.
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  Weekly reconciliation of UPI and bank-transfer receipts.
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  Monthly audit-trail export and access review by an administrator.
                </li>
                <li className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  Quarterly policy review against RBI and DPDP guidance.
                </li>
              </ul>
            </section>
          </aside>
        </div>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Signals are advisory and silently visible to authorised staff only. They never expose risk reasons to
          customers. Confirm identity and intent before clearing an alert, and retain supporting evidence with the
          loan file.
        </p>
      </div>
    </AppShell>
  )
}
