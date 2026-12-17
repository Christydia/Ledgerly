import { NextResponse } from 'next/server'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

function scopeFor(session: { role: string; id: number; borrowerId: number | null }) {
  return session.role === 'customer'
    ? { borrowerId: session.borrowerId ?? -1 }
    : { userId: session.id }
}

/** Persisted, role-scoped notifications. Never returns another customer's data. */
export async function GET() {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const store = getStore()
  const scope = scopeFor(auth.session)
  return NextResponse.json({
    notifications: store.listNotifications(scope),
    unread: store.unreadNotificationCount(scope),
  })
}

export async function PATCH(request: Request) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const body: unknown = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid notification request.' }, { status: 400 })
  }

  const store = getStore()
  const scope = scopeFor(auth.session)
  const input = body as { id?: unknown; all?: unknown }

  try {
    let changed = 0
    if (input.all === true) {
      changed = store.markAllNotificationsRead(scope)
    } else if (typeof input.id === 'number' && Number.isInteger(input.id)) {
      changed = store.markNotificationRead(input.id, scope) ? 1 : 0
    } else {
      return NextResponse.json({ error: 'Provide a notification id or set all=true.' }, { status: 400 })
    }

    if (changed > 0) {
      store.audit({
        actorId: auth.session.id,
        actorEmail: auth.session.email,
        actorRole: auth.session.role,
        action: 'notification.read',
        target: input.all === true ? 'notifications:all' : `notification:${input.id}`,
        detail: `Marked ${changed} notification(s) as read.`,
        ipHash: requestFingerprint(request),
      })
    }

    return NextResponse.json({
      changed,
      notifications: store.listNotifications(scope),
      unread: store.unreadNotificationCount(scope),
    })
  } catch (error) {
    if (error instanceof StoreError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    return NextResponse.json({ error: 'Could not update notifications.' }, { status: 500 })
  }
}
