import type { Metadata } from 'next'
import Link from 'next/link'
import { KeyRound, ShieldCheck, UserCog, Users } from 'lucide-react'
import { TeamPanel } from '@/components/dashboard/team-panel'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { buttonVariants } from '@/components/ui/button'
import { getDashboardData } from '@/lib/data'
import { requirePageAdmin } from '@/lib/guards'
import { publicSession } from '@/lib/session'
import { cn } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Team & access',
}

const capabilities = [
  { label: 'View own loans and documents', admin: true, officer: true, customer: true },
  { label: 'Create loan applications', admin: true, officer: true, customer: true },
  { label: 'Approve, reject or default loans', admin: true, officer: true, customer: false },
  { label: 'Record repayments and receipts', admin: true, officer: true, customer: false },
  { label: 'View fraud signals and audit trail', admin: true, officer: true, customer: false },
  { label: 'View portfolio analytics', admin: true, officer: true, customer: false },
  { label: 'Provision accounts and roles', admin: true, officer: false, customer: false },
  { label: 'Clear high-risk manual reviews', admin: true, officer: false, customer: false },
]

function Tick({ allowed }: { allowed: boolean }) {
  return allowed ? (
    <span className="inline-flex size-5 items-center justify-center rounded-full bg-chart-1/12 text-chart-1" aria-label="Allowed">
      ✓
    </span>
  ) : (
    <span className="inline-flex size-5 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-label="Not allowed">
      —
    </span>
  )
}

export default async function TeamPage() {
  const session = await requirePageAdmin()
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Administration"
          title="Team & access"
          description="Provision officers and customer accounts, then review the role matrix that governs every action in Ledgerly."
          actions={
            <Link href="/settings" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}>
              <ShieldCheck className="size-3.5" aria-hidden="true" /> Security settings
            </Link>
          }
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                Administrator only
              </span>
              <span>{data.borrowers.length} borrower profiles</span>
              <span className="text-muted-foreground/50" aria-hidden="true">·</span>
              <span>Changes are audited</span>
            </>
          }
        />

        <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="flex items-start gap-3 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Users className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-xs font-semibold text-foreground">Role-scoped by default</h2>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                Sessions carry a signed role. Customers only ever see their own loans, payments and documents.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <KeyRound className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-xs font-semibold text-foreground">Strong password policy</h2>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                Minimum 12 characters with mixed case, a number and a symbol. Passwords are scrypt-hashed.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <UserCog className="size-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-xs font-semibold text-foreground">Customer linking</h2>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                Link a customer account to a borrower profile so their portal is scoped to the right loans.
              </p>
            </div>
          </div>
        </section>

        <TeamPanel borrowers={data.borrowers} />

        <section className="overflow-hidden rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]">
          <div className="border-b border-[var(--app-border)] px-5 py-4">
            <h2 className="text-sm font-semibold text-foreground">Permission matrix</h2>
            <p className="text-xs text-muted-foreground">What each role can do. Enforced in server actions and route handlers.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-[var(--app-border)] text-left text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                  <th scope="col" className="px-5 py-3 font-medium">Capability</th>
                  <th scope="col" className="px-4 py-3 text-center font-medium">Admin</th>
                  <th scope="col" className="px-4 py-3 text-center font-medium">Loan officer</th>
                  <th scope="col" className="px-4 py-3 text-center font-medium">Customer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--app-border)]">
                {capabilities.map((row) => (
                  <tr key={row.label} className="hover:bg-muted/25">
                    <td className="px-5 py-3 text-xs text-foreground">{row.label}</td>
                    <td className="px-4 py-3 text-center"><Tick allowed={row.admin} /></td>
                    <td className="px-4 py-3 text-center"><Tick allowed={row.officer} /></td>
                    <td className="px-4 py-3 text-center"><Tick allowed={row.customer} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppShell>
  )
}
