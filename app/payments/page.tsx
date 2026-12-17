import type { Metadata } from 'next'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { PaymentsWorkspace } from '@/components/workspaces/payments-workspace'
import { getDashboardData } from '@/lib/data'
import { requirePageSession } from '@/lib/guards'
import { publicSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Payments',
}

export default async function PaymentsPage() {
  const session = await requirePageSession()
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Repayments"
          title="Payment ledger"
          description={
            session.role === 'customer'
              ? 'Every repayment on your loans, with downloadable receipts.'
              : 'The audited repayment ledger — UPI, bank transfer, card and cash — with a receipt for every entry.'
          }
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                {data.payments.length} receipts
              </span>
              <span>{data.stats.activeCount} active facilities</span>
            </>
          }
        />
        <PaymentsWorkspace initialData={data} user={user} />
      </div>
    </AppShell>
  )
}
