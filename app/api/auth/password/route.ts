import { NextResponse } from 'next/server'
import { hashPassword, passwordPolicyError } from '@/lib/password'
import { requireApiSession, requestFingerprint } from '@/lib/session'
import { getStore, StoreError } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await requireApiSession()
  if (!auth.session) return auth.response

  let body: { currentPassword?: unknown; newPassword?: unknown; confirmPassword?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 })
  }

  const currentPassword = String(body.currentPassword ?? '')
  const newPassword = String(body.newPassword ?? '')
  const confirmPassword = body.confirmPassword === undefined ? newPassword : String(body.confirmPassword)

  if (!currentPassword) {
    return NextResponse.json({ error: 'Enter your current password.' }, { status: 400 })
  }
  if (newPassword !== confirmPassword) {
    return NextResponse.json({ error: 'The two new passwords do not match.' }, { status: 400 })
  }

  const policyError = passwordPolicyError(newPassword)
  if (policyError) return NextResponse.json({ error: policyError }, { status: 400 })
  if (newPassword === currentPassword) {
    return NextResponse.json({ error: 'Choose a password you have not used before.' }, { status: 400 })
  }

  try {
    getStore().changePassword({
      userId: auth.session.id,
      currentPassword,
      newPasswordHash: hashPassword(newPassword),
      ipHash: requestFingerprint(request),
    })
    return NextResponse.json({ ok: true })
  } catch (error) {
    if (error instanceof StoreError) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode })
    }
    return NextResponse.json({ error: 'Could not change the password.' }, { status: 500 })
  }
}
