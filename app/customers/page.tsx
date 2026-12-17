import type { Metadata } from 'next'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { CustomersWorkspace } from '@/components/workspaces/customers-workspace'
import { getDashboardData } from '@/lib/data'
import { requirePageSession } from '@/lib/guards'
import { publicSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Customers',
}

export default async function CustomersPage() {
  const session = await requirePageSession()
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Relationships"
          title={session.role === 'customer' ? 'My profile' : 'Customers'}
          description={
            session.role === 'customer'
              ? 'Your borrower profile, credit position and loan relationships.'
              : 'One view of every borrower: exposure, repayment behaviour, credit quality and open facilities.'
          }
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                {session.role === 'customer'
                  ? 'Your borrower profile'
                  : `${new Set(data.loans.map((loan) => loan.borrowerId)).size} borrower${new Set(data.loans.map((loan) => loan.borrowerId)).size === 1 ? '' : 's'}`}
              </span>
              <span>
                {data.stats.borrowerCount} linked account{data.stats.borrowerCount === 1 ? '' : 's'}
              </span>
            </>
          }
        />
        <CustomersWorkspace initialData={data} user={user} />
      </div>
    </AppShell>
  )
}
