import { NextResponse } from 'next/server'
import { requireApiSession } from '@/lib/session'
import { getStore, type PortfolioInsights } from '@/lib/store'

export type { PortfolioInsights }

export const dynamic = 'force-dynamic'

export async function POST() {
  const auth = await requireApiSession(['admin', 'loan_officer'])
  if (auth.response) return auth.response

  try {
    const insights = getStore().portfolioInsights()
    getStore().audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'ai.insights',
      target: 'portfolio',
      detail: 'Generated portfolio insights.',
      ipHash: 'api',
    })
    return NextResponse.json(insights)
  } catch {
    return NextResponse.json({ error: 'Could not generate insights' }, { status: 500 })
  }
}
