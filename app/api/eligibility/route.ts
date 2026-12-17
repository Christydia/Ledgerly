import { NextResponse } from 'next/server'
import { evaluateEligibility, type EligibilityInput } from '@/lib/eligibility'
import { DOCUMENT_CATEGORIES, type DocumentCategory } from '@/lib/finance'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * Transparent pre-eligibility check. It is advisory only: no application is
 * created, no credit decision is made, and no bureau data is consulted.
 */
export async function POST(request: Request) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid eligibility request.' }, { status: 400 })
  }

  const input = body as Record<string, unknown>
  const productId = typeof input.productId === 'string' ? input.productId.trim() : ''
  if (!productId) {
    return NextResponse.json({ error: 'Choose a loan product.' }, { status: 400 })
  }

  const store = getStore()
  const profile =
    auth.session.role === 'customer' && auth.session.borrowerId !== null
      ? store.getBorrowerProfile(auth.session.borrowerId)
      : null

  const numberOr = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value)
      ? value
      : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))
        ? Number(value)
        : fallback

  const documentsProvided: DocumentCategory[] = Array.isArray(input.documentsProvided)
    ? input.documentsProvided.filter((value): value is DocumentCategory =>
        DOCUMENT_CATEGORIES.includes(value as DocumentCategory),
      )
    : []

  const employmentType = ['salaried', 'self_employed', 'business', 'student', 'other'].includes(
    String(input.employmentType ?? ''),
  )
    ? (input.employmentType as EligibilityInput['employmentType'])
    : 'salaried'

  try {
    const result = evaluateEligibility({
      productId,
      requestedAmount: numberOr(input.requestedAmount, 0),
      tenureMonths: numberOr(input.tenureMonths, 0),
      monthlyIncome: numberOr(input.monthlyIncome, profile?.monthlyIncome ?? 0),
      existingEmi: numberOr(input.existingEmi, 0),
      employmentType,
      employmentMonths: numberOr(input.employmentMonths, 0),
      documentsProvided,
      interestRate:
        input.interestRate === undefined || input.interestRate === null
          ? undefined
          : numberOr(input.interestRate, 0),
      maxDti: input.maxDti === undefined ? undefined : numberOr(input.maxDti, 0.55),
    })

    store.audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'eligibility.check',
      target: `product:${productId}`,
      detail: `Indicative eligibility check: ${result.passed ? 'checks passed' : 'needs attention'}, estimated EMI ${result.estimatedEmi}.`,
      ipHash: requestFingerprint(request),
    })

    return NextResponse.json({ result })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not complete the check.'
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
