import { NextResponse } from 'next/server'
import { SESSION_COOKIE, sessionCookieOptions } from '@/lib/auth'
import { getSession, requestFingerprint } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const session = await getSession()
  if (session) {
    getStore().audit({
      actorId: session.id,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'auth.logout',
      target: `user:${session.id}`,
      detail: 'User signed out.',
      ipHash: requestFingerprint(request),
    })
  }

  const response = NextResponse.json({ ok: true })
  response.cookies.set(SESSION_COOKIE, '', { ...sessionCookieOptions(0), maxAge: 0 })
  return response
}
