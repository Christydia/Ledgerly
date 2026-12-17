import type { Metadata } from 'next'
import { DisbursementsPanel } from '@/components/dashboard/disbursements-panel'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { getDashboardData } from '@/lib/data'
import { requirePageSession } from '@/lib/guards'
import { publicSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Disbursements',
}

export default async function DisbursementsPage() {
  const session = await requirePageSession('auditor')
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Lending operations"
          title="Disbursements"
          description="Sanction records, loan account numbers and generated repayment schedules."
        />
        <DisbursementsPanel
          loans={data.loans}
          canDisburse={session.role === 'admin' || session.role === 'manager'}
        />
      </div>
    </AppShell>
  )
}
