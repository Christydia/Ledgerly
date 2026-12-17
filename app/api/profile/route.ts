import { NextResponse } from 'next/server'
import { requireApiSession, requestFingerprint } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

function targetBorrowerId(session: { role: string; borrowerId: number | null }, requested: string | null) {
  if (session.role === 'customer') return session.borrowerId
  const id = Number(requested)
  return Number.isInteger(id) && id > 0 ? id : null
}

export async function GET(request: Request) {
  const auth = await requireApiSession()
  if (!auth.session) return auth.response

  const url = new URL(request.url)
  const borrowerId = targetBorrowerId(auth.session, url.searchParams.get('borrowerId'))
  if (!borrowerId) {
    return NextResponse.json({ error: 'No borrower profile is linked to this account.' }, { status: 404 })
  }

  const profile = getStore().getBorrowerProfile(borrowerId)
  if (!profile) return NextResponse.json({ error: 'Borrower profile not found.' }, { status: 404 })
  return NextResponse.json({ profile })
}

export async function PATCH(request: Request) {
  const auth = await requireApiSession()
  if (!auth.session) return auth.response

  let body: { borrowerId?: unknown; fullName?: unknown; phone?: unknown; monthlyIncome?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const requested =
    body.borrowerId === undefined || body.borrowerId === null ? null : String(body.borrowerId)
  const borrowerId = targetBorrowerId(auth.session, requested)
  if (!borrowerId) {
    return NextResponse.json({ error: 'No borrower profile is linked to this account.' }, { status: 404 })
  }

  const patch: { fullName?: string; phone?: string | null; monthlyIncome?: number | string | null } = {}
  if (body.fullName !== undefined) patch.fullName = String(body.fullName)
  if (body.phone !== undefined) patch.phone = body.phone === null ? null : String(body.phone)
  if (body.monthlyIncome !== undefined) {
    patch.monthlyIncome = body.monthlyIncome as number | string | null
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'No profile changes were supplied.' }, { status: 400 })
  }

  try {
    const profile = getStore().updateBorrowerProfile(borrowerId, patch)
    getStore().audit({
      actorId: auth.session.id,
      actorEmail: auth.session.email,
      actorRole: auth.session.role,
      action: 'borrower.profile_updated',
      target: `borrower:${borrowerId}`,
      detail: `Updated fields: ${Object.keys(patch).join(', ')}.`,
      ipHash: requestFingerprint(request),
    })
    return NextResponse.json({ ok: true, profile })
  } catch (error) {
    if (error instanceof StoreError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    return NextResponse.json({ error: 'Could not update the profile.' }, { status: 500 })
  }
}
