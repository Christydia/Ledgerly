import { redirect } from 'next/navigation'
import { roleAtLeast, type SessionPayload, type UserRole } from './auth'
import { getSession } from './session'

/**
 * Page-level guard. The proxy already blocks anonymous requests; this keeps
 * server components correct even if the proxy matcher changes.
 */
export async function requirePageSession(minimumRole?: UserRole): Promise<SessionPayload> {
  const session = await getSession()
  if (!session) redirect('/login')
  if (minimumRole && !roleAtLeast(session.role, minimumRole)) redirect('/')
  return session
}

export function requirePageStaff(): Promise<SessionPayload> {
  return requirePageSession('loan_officer')
}

export function requirePageAdmin(): Promise<SessionPayload> {
  return requirePageSession('admin')
}
