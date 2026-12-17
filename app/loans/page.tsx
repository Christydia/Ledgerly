import type { Metadata } from 'next'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { LoansWorkspace } from '@/components/workspaces/loans-workspace'
import { getDashboardData } from '@/lib/data'
import { requirePageSession } from '@/lib/guards'
import { publicSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Loan book',
}

export default async function LoansPage({
  searchParams,
}: {
  searchParams: Promise<{ apply?: string }>
}) {
  const session = await requirePageSession()
  const user = publicSession(session)
  const params = await searchParams
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Loan book"
          title={session.role === 'customer' ? 'My loans' : 'Loan book'}
          description={
            session.role === 'customer'
              ? 'Track every application, repayment and document in one place.'
              : 'Search, review and service every application. Status changes are permission-checked and audited.'
          }
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                {data.loans.length} applications
              </span>
              <span>{data.stats.pendingCount} awaiting a decision</span>
              <span className="text-muted-foreground/50" aria-hidden="true">·</span>
              <span>Live, every 5 seconds</span>
            </>
          }
        />
        <LoansWorkspace initialData={data} user={user} initialNewOpen={params.apply === '1'} />
      </div>
    </AppShell>
  )
}
