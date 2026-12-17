import { NextResponse } from 'next/server'
import { requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * Silent officer/admin fraud feed. Customers never see these alerts.
 * Full audit trails are restricted to administrators.
 */
export async function GET() {
  const auth = await requireApiSession(['admin', 'manager', 'loan_officer', 'auditor'])
  if (auth.response) return auth.response

  const summary = getStore().getFraudSummary()
  return NextResponse.json({
    ...summary,
    audit: auth.session.role === 'admin' ? summary.audit : [],
  })
}
