import { NextResponse } from 'next/server'
import { getSession, publicSession } from '@/lib/session'
import { roleLabel } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await getSession()
  if (!session) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 })
  }
  return NextResponse.json({
    user: {
      ...publicSession(session),
      roleLabel: roleLabel(session.role),
    },
  })
}
