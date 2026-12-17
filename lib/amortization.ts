import type { LoanRow, PaymentRow } from './types'

export type InstallmentStatus = 'paid' | 'partially_paid' | 'due' | 'upcoming'

export type AmortizationRow = {
  period: number
  dueDate: string | null
  openingBalance: number
  emi: number
  interest: number
  principal: number
  closingBalance: number
  paidAmount: number
  status: InstallmentStatus
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function addMonths(baseIso: string, months: number): string {
  const date = new Date(baseIso)
  if (Number.isNaN(date.getTime())) return ''
  const day = date.getUTCDate()
  const shifted = new Date(date.getTime())
  shifted.setUTCDate(1)
  shifted.setUTCMonth(shifted.getUTCMonth() + months)
  const lastDay = new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 0),
  ).getUTCDate()
  shifted.setUTCDate(Math.min(day, lastDay))
  return shifted.toISOString()
}

/**
 * Rebuilds a reducing-balance amortization schedule for a loan and allocates
 * recorded repayments to installments in order. The function is pure so the
 * same numbers drive the customer schedule, the staff view and the PDF/print
 * statement.
 *
 * @param loan Loan row from the ledger.
 * @param payments All payments for the loan (any order).
 * @param asOf Reference moment used to flag overdue installments.
 */
export function buildAmortizationSchedule(
  loan: Pick<
    LoanRow,
    'principal' | 'interestRate' | 'termMonths' | 'monthlyPayment' | 'startDate' | 'totalPaid'
  >,
  payments: PaymentRow[] = [],
  asOf: Date = new Date(),
): AmortizationRow[] {
  const periods = Math.max(0, Math.floor(loan.termMonths || 0))
  if (periods === 0 || loan.principal <= 0) return []

  const monthlyRate = Math.max(0, loan.interestRate) / 1200
  const emi = loan.monthlyPayment > 0
    ? loan.monthlyPayment
    : monthlyRate === 0
      ? loan.principal / periods
      : (loan.principal * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -periods))

  // Total repaid comes from the ledger; trust recorded payments when present.
  const recorded = payments.reduce((total, payment) => total + payment.amount, 0)
  const totalRepaid = payments.length > 0 ? recorded : Math.max(0, loan.totalPaid)

  const asOfTime = asOf.getTime()
  const rows: AmortizationRow[] = []
  let balance = loan.principal
  let unallocated = totalRepaid

  for (let period = 1; period <= periods; period++) {
    const opening = balance
    const interest = round2(opening * monthlyRate)
    const isFinal = period === periods
    const principalPortion = isFinal ? opening : round2(Math.min(opening, emi - interest))
    const installment = isFinal ? round2(opening + interest) : round2(emi)
    const closing = Math.max(0, round2(opening - principalPortion))

    const paid = round2(Math.min(unallocated, installment))
    unallocated = Math.max(0, round2(unallocated - paid))

    const dueDate = loan.startDate ? addMonths(loan.startDate, period - 1) || null : null
    const overdue = dueDate ? new Date(dueDate).getTime() <= asOfTime : false

    let status: InstallmentStatus
    if (paid >= installment - 0.01) status = 'paid'
    else if (paid > 0) status = 'partially_paid'
    else if (overdue) status = 'due'
    else status = 'upcoming'

    rows.push({
      period,
      dueDate,
      openingBalance: round2(opening),
      emi: installment,
      interest,
      principal: round2(principalPortion),
      closingBalance: closing,
      paidAmount: paid,
      status,
    })

    balance = closing
    if (balance <= 0) break
  }

  return rows
}

export function summarizeSchedule(rows: AmortizationRow[]) {
  const totalInterest = round2(rows.reduce((total, row) => total + row.interest, 0))
  const totalPrincipal = round2(rows.reduce((total, row) => total + row.principal, 0))
  const totalPayable = round2(rows.reduce((total, row) => total + row.emi, 0))
  const paidInstallments = rows.filter((row) => row.status === 'paid').length
  const overdueInstallments = rows.filter((row) => row.status === 'due').length
  const overdueAmount = round2(
    rows.filter((row) => row.status === 'due').reduce((total, row) => total + row.emi, 0),
  )
  const next = rows.find((row) => row.status !== 'paid') ?? null

  return {
    totalInterest,
    totalPrincipal,
    totalPayable,
    paidInstallments,
    overdueInstallments,
    overdueAmount,
    nextDue: next,
  }
}
