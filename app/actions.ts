'use server'

import { revalidatePath } from 'next/cache'
import { getStore, StoreError } from '@/lib/store'
import { getSession } from '@/lib/session'
import { hashPassword, passwordPolicyError } from '@/lib/password'
import type { ActionResult, UserRole } from '@/lib/types'

const OFFICER_ROLES: UserRole[] = ['admin', 'manager', 'loan_officer']

function unauthorized(message = 'Authentication required.'): ActionResult {
  return { ok: false, error: message }
}

export async function createLoan(payload: {
  borrowerId?: string
  newBorrower?: {
    fullName?: string
    email?: string
    phone?: string
    creditScore?: string
    monthlyIncome?: string
  }
  productId?: string
  principal: string
  interestRate?: string
  termMonths: string
  purpose?: string
}): Promise<ActionResult> {
  const session = await getSession()
  if (!session) return unauthorized()
  if (session.role === 'auditor') return unauthorized('Auditors have read-only access.')

  // Customers may only apply for themselves. Staff may apply for any borrower.
  const scopedPayload = { ...payload }
  if (session.role === 'customer') {
    if (session.borrowerId === null) {
      return { ok: false, error: 'Your account is not linked to a borrower profile.' }
    }
    scopedPayload.borrowerId = String(session.borrowerId)
    scopedPayload.newBorrower = undefined
  }

  try {
    const created = getStore().createLoan(scopedPayload)
    getStore().audit({
      actorId: session.id,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'loan.create',
      target: `loan:${created.id}`,
      detail: `Loan application created for principal ${scopedPayload.principal}.`,
      ipHash: 'server-action',
    })
    revalidatePath('/')
    return { ok: true, loanId: created.id }
  } catch (err) {
    if (err instanceof StoreError) return { ok: false, error: err.message }
    return { ok: false, error: 'Could not submit loan application' }
  }
}

export async function updateLoanStatus(
  loanId: number,
  action: 'approve' | 'reject' | 'default' | 'reactivate',
): Promise<ActionResult> {
  const session = await getSession()
  if (!session) return unauthorized()
  if (!OFFICER_ROLES.includes(session.role)) {
    return { ok: false, error: 'Only loan officers and administrators can change loan status.' }
  }

  try {
    const loan = getStore().getLoanById(loanId)
    if (!loan) return { ok: false, error: 'Loan not found.' }

    // High-risk / fraud-flagged accounts can only be cleared by an administrator.
    if (action === 'approve' && loan.manualReview && session.role !== 'admin') {
      return {
        ok: false,
        error:
          'This application is flagged for manual compliance review and requires an administrator decision.',
      }
    }

    getStore().updateLoanStatus(loanId, action)
    getStore().audit({
      actorId: session.id,
      actorEmail: session.email,
      actorRole: session.role,
      action: `loan.${action}`,
      target: `loan:${loanId}`,
      detail: `Loan status changed via ${action}.`,
      ipHash: 'server-action',
    })
    revalidatePath('/')
    return { ok: true }
  } catch (err) {
    if (err instanceof StoreError) return { ok: false, error: err.message }
    return { ok: false, error: 'Could not update loan status' }
  }
}

export async function recordPayment(payload: {
  loanId: number
  amount: number
  method: string
  note?: string
}): Promise<ActionResult> {
  const session = await getSession()
  if (!session) return unauthorized()
  if (!OFFICER_ROLES.includes(session.role)) {
    return {
      ok: false,
      error: 'Payments must be recorded by an authorized loan officer or administrator.',
    }
  }

  try {
    const data = getStore().recordPayment(
      payload.loanId,
      payload.amount,
      payload.method,
      payload.note,
    )
    getStore().audit({
      actorId: session.id,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'payment.record',
      target: `loan:${payload.loanId}`,
      detail: `Payment of ${payload.amount} recorded via ${payload.method}.`,
      ipHash: 'server-action',
    })
    revalidatePath('/')
    return { ok: true, paidOff: data.paidOff, paymentId: data.payment.id }
  } catch (err) {
    if (err instanceof StoreError) return { ok: false, error: err.message }
    return { ok: false, error: 'Could not record payment' }
  }
}

export async function acknowledgeAlert(alertId: number): Promise<ActionResult> {
  const session = await getSession()
  if (!session) return unauthorized()
  if (!OFFICER_ROLES.includes(session.role)) {
    return { ok: false, error: 'Only staff can acknowledge compliance alerts.' }
  }

  try {
    getStore().acknowledgeAlert(alertId, session.email)
    getStore().audit({
      actorId: session.id,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'fraud.acknowledge',
      target: `alert:${alertId}`,
      detail: 'Compliance alert acknowledged and cleared.',
      ipHash: 'server-action',
    })
    revalidatePath('/')
    return { ok: true }
  } catch (err) {
    if (err instanceof StoreError) return { ok: false, error: err.message }
    return { ok: false, error: 'Could not acknowledge alert' }
  }
}

export async function createTeamMember(payload: {
  name: string
  email: string
  password: string
  role: UserRole
  borrowerId?: number | null
}): Promise<ActionResult> {
  const session = await getSession()
  if (!session) return unauthorized()
  if (session.role !== 'admin') {
    return { ok: false, error: 'Only administrators can create accounts.' }
  }

  const policyError = passwordPolicyError(payload.password)
  if (policyError) return { ok: false, error: policyError }

  try {
    const created = getStore().createUser({
      name: payload.name,
      email: payload.email,
      passwordHash: hashPassword(payload.password),
      role: payload.role,
      borrowerId: payload.borrowerId ?? null,
    })
    getStore().audit({
      actorId: session.id,
      actorEmail: session.email,
      actorRole: session.role,
      action: 'user.create',
      target: `user:${created.id}`,
      detail: `Created ${created.role} account for ${created.email}.`,
      ipHash: 'server-action',
    })
    revalidatePath('/')
    return { ok: true }
  } catch (err) {
    if (err instanceof StoreError) return { ok: false, error: err.message }
    return { ok: false, error: 'Could not create account' }
  }
}
