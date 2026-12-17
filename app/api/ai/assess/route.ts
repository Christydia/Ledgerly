import { NextResponse } from 'next/server'
import { getStore, StoreError, type RiskAssessment } from '@/lib/store'
import { requireApiSession } from '@/lib/session'

export type { RiskAssessment }

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await requireApiSession(['admin', 'loan_officer'])
  if (auth.response) return auth.response

  try {
    const body = (await request.json()) as { loanId?: number | string }
    const loanId = Number(body?.loanId)
    if (!Number.isInteger(loanId) || loanId <= 0) {
      return NextResponse.json({ error: 'Invalid loan ID' }, { status: 400 })
    }
    const assessment = getStore().assessLoan(loanId)
    getStore().audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'ai.assess',
      target: `loan:${loanId}`,
      detail: `Ran underwriting assessment (risk ${assessment.riskScore}).`,
      ipHash: 'api',
    })
    return NextResponse.json(assessment)
  } catch (err) {
    if (err instanceof StoreError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'AI assessment failed' }, { status: 500 })
  }
}
