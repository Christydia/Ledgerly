import { NextResponse } from 'next/server'
import { requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const data = getStore().getDashboardDataFor({
    role: auth.session.role,
    borrowerId: auth.session.borrowerId,
  })

  return NextResponse.json(data, {
    headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
  })
}
