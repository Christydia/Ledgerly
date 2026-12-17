import { NextResponse } from 'next/server'
import { requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireApiSession('admin')
  if (auth.response) return auth.response
  return NextResponse.json({ users: getStore().listUsers() })
}
