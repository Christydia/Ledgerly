import { formatCurrency } from './finance.ts'
import type { LoanRow, PaymentRow } from './types'

/**
 * Pure portfolio analytics helpers.
 *
 * Everything here is deterministic and side-effect free so the same numbers are
 * used by the dashboard, the analytics workspace and the automated tests.
 */

export type BorrowerProfile = {
  id: number
  name: string
  email: string
  creditScore: number | null
  loanCount: number
  activeCount: number
  pendingCount: number
  closedCount: number
  totalBorrowed: number
  outstanding: number
  repaid: number
  totalDue: number
  lastPaymentAt: string | null
  status: 'active' | 'pending' | 'at_risk' | 'closed'
  loanIds: number[]
}

export type PortfolioMetrics = {
  totalDisbursed: number
  outstanding: number
  collected: number
  atRiskAmount: number
  pendingAmount: number
  avgTicket: number
  approvalRate: number
  avgCreditScore: number | null
  activeBorrowers: number
  collectionEfficiency: number
  expectedMonthly: number
  manualReviewCount: number
}

export type HealthSignal = {
  score: number
  band: 'strong' | 'stable' | 'watch' | 'fragile'
  label: string
  summary: string
  reasons: string[]
}

export type PurposeSlice = {
  purpose: string
  count: number
  principal: number
  share: number
}

const round2 = (value: number) => Math.round(value * 100) / 100

function safeNumber(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** Repaid amount as a percentage of the contractual amount due. */
export function collectionEfficiency(loans: LoanRow[]): number {
  const due = loans.reduce((sum, loan) => sum + safeNumber(loan.totalDue), 0)
  const paid = loans.reduce((sum, loan) => sum + safeNumber(loan.totalPaid), 0)
  if (due <= 0) return 0
  return Math.min(100, Math.max(0, (paid / due) * 100))
}

export function portfolioMetrics(loans: LoanRow[], payments: PaymentRow[] = []): PortfolioMetrics {
  const disbursedLoans = loans.filter((loan) => loan.status !== 'rejected')
  const decided = loans.filter((loan) => loan.status !== 'pending')
  const approved = decided.filter((loan) => loan.status !== 'rejected')

  const totalDisbursed = disbursedLoans.reduce((sum, loan) => sum + safeNumber(loan.principal), 0)
  const outstanding = loans.reduce((sum, loan) => sum + safeNumber(loan.outstanding), 0)
  const collected =
    loans.reduce((sum, loan) => sum + safeNumber(loan.totalPaid), 0) ||
    payments.reduce((sum, payment) => sum + safeNumber(payment.amount), 0)
  const atRiskAmount = loans
    .filter((loan) => loan.status === 'defaulted')
    .reduce((sum, loan) => sum + safeNumber(loan.outstanding), 0)
  const pendingAmount = loans
    .filter((loan) => loan.status === 'pending')
    .reduce((sum, loan) => sum + safeNumber(loan.principal), 0)

  const scores = loans
    .map((loan) => loan.creditScore)
    .filter((score): score is number => typeof score === 'number' && Number.isFinite(score))

  return {
    totalDisbursed,
    outstanding,
    collected,
    atRiskAmount,
    pendingAmount,
    avgTicket: disbursedLoans.length > 0 ? totalDisbursed / disbursedLoans.length : 0,
    approvalRate: decided.length > 0 ? (approved.length / decided.length) * 100 : 0,
    avgCreditScore:
      scores.length > 0 ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
    activeBorrowers: new Set(
      loans.filter((loan) => loan.status === 'active').map((loan) => loan.borrowerId),
    ).size,
    collectionEfficiency: collectionEfficiency(loans),
    expectedMonthly: loans
      .filter((loan) => loan.status === 'active')
      .reduce((sum, loan) => sum + safeNumber(loan.monthlyPayment), 0),
    manualReviewCount: loans.filter((loan) => loan.manualReview).length,
  }
}

/**
 * A single 0–100 score that explains book quality. Higher is healthier.
 * Weighted towards collections and away from defaults / manual review.
 */
export function portfolioHealth(loans: LoanRow[]): HealthSignal {
  const metrics = portfolioMetrics(loans)
  const defaulted = loans.filter((loan) => loan.status === 'defaulted').length
  const decided = loans.filter((loan) => loan.status !== 'pending').length
  const defaultRate = decided > 0 ? (defaulted / decided) * 100 : 0
  const pendingShare = loans.length > 0 ? (loans.filter((loan) => loan.status === 'pending').length / loans.length) * 100 : 0
  const reviewShare = loans.length > 0 ? (metrics.manualReviewCount / loans.length) * 100 : 0

  let score = 72
  score += Math.min(20, metrics.collectionEfficiency * 0.2)
  score -= Math.min(34, defaultRate * 1.7)
  score -= Math.min(12, pendingShare * 0.22)
  score -= Math.min(12, reviewShare * 0.3)
  score = Math.max(0, Math.min(100, Math.round(score)))

  const band: HealthSignal['band'] =
    score >= 80 ? 'strong' : score >= 65 ? 'stable' : score >= 45 ? 'watch' : 'fragile'
  const labels: Record<HealthSignal['band'], string> = {
    strong: 'Strong book',
    stable: 'Stable book',
    watch: 'Watch list',
    fragile: 'Needs intervention',
  }

  const reasons: string[] = []
  reasons.push(`${metrics.collectionEfficiency.toFixed(1)}% of contractual dues collected`)
  if (defaultRate > 0) reasons.push(`${defaultRate.toFixed(1)}% of decided loans defaulted`)
  if (metrics.manualReviewCount > 0) {
    reasons.push(`${metrics.manualReviewCount} application${metrics.manualReviewCount === 1 ? '' : 's'} flagged for manual review`)
  }
  if (metrics.atRiskAmount > 0) reasons.push(`${formatCurrency(metrics.atRiskAmount)} outstanding on defaulted accounts`)

  return {
    score,
    band,
    label: labels[band],
    summary:
      band === 'strong'
        ? 'Collections and credit quality are tracking above plan.'
        : band === 'stable'
          ? 'The book is healthy, with a few accounts worth monitoring.'
          : band === 'watch'
            ? 'Collections or defaults are drifting; review the queue this week.'
            : 'Multiple risk signals are present. Prioritise recovery and compliance review.',
    reasons: reasons.filter(Boolean),
  }
}

/** Borrower-level rollup used by the customers workspace. */
export function borrowerProfiles(loans: LoanRow[], payments: PaymentRow[] = []): BorrowerProfile[] {
  const lastPaymentByLoan = new Map<number, string>()
  for (const payment of payments) {
    const current = lastPaymentByLoan.get(payment.loanId)
    if (!current || new Date(payment.paidAt).getTime() > new Date(current).getTime()) {
      lastPaymentByLoan.set(payment.loanId, payment.paidAt)
    }
  }

  const map = new Map<number, BorrowerProfile>()
  for (const loan of loans) {
    const existing = map.get(loan.borrowerId)
    const profile: BorrowerProfile =
      existing ??
      {
        id: loan.borrowerId,
        name: loan.borrowerName,
        email: loan.borrowerEmail,
        creditScore: loan.creditScore,
        loanCount: 0,
        activeCount: 0,
        pendingCount: 0,
        closedCount: 0,
        totalBorrowed: 0,
        outstanding: 0,
        repaid: 0,
        totalDue: 0,
        lastPaymentAt: null,
        status: 'closed',
        loanIds: [],
      }

    profile.loanCount += 1
    profile.loanIds.push(loan.id)
    profile.totalBorrowed += safeNumber(loan.principal)
    profile.outstanding += safeNumber(loan.outstanding)
    profile.repaid += safeNumber(loan.totalPaid)
    profile.totalDue += safeNumber(loan.totalDue)
    if (loan.creditScore !== null) profile.creditScore = loan.creditScore

    if (loan.status === 'active') profile.activeCount += 1
    else if (loan.status === 'pending') profile.pendingCount += 1
    else if (loan.status === 'paid' || loan.status === 'rejected') profile.closedCount += 1

    const lastPayment = lastPaymentByLoan.get(loan.id) ?? null
    if (
      lastPayment &&
      (!profile.lastPaymentAt ||
        new Date(lastPayment).getTime() > new Date(profile.lastPaymentAt).getTime())
    ) {
      profile.lastPaymentAt = lastPayment
    }

    map.set(loan.borrowerId, profile)
  }

  const profiles = [...map.values()]
  for (const profile of profiles) {
    const group = loans.filter((loan) => loan.borrowerId === profile.id)
    if (group.some((loan) => loan.status === 'defaulted')) profile.status = 'at_risk'
    else if (group.some((loan) => loan.status === 'active')) profile.status = 'active'
    else if (group.some((loan) => loan.status === 'pending')) profile.status = 'pending'
    else profile.status = 'closed'
    profile.totalBorrowed = round2(profile.totalBorrowed)
    profile.outstanding = round2(profile.outstanding)
    profile.repaid = round2(profile.repaid)
    profile.totalDue = round2(profile.totalDue)
  }

  return profiles.sort((a, b) => b.outstanding - a.outstanding || b.totalBorrowed - a.totalBorrowed)
}

/** Principal concentration by stated purpose. */
export function purposeBreakdown(loans: LoanRow[]): PurposeSlice[] {
  const map = new Map<string, { count: number; principal: number }>()
  for (const loan of loans) {
    if (loan.status === 'rejected') continue
    const key = (loan.purpose || 'General').trim() || 'General'
    const entry = map.get(key) ?? { count: 0, principal: 0 }
    entry.count += 1
    entry.principal += safeNumber(loan.principal)
    map.set(key, entry)
  }

  const total = [...map.values()].reduce((sum, entry) => sum + entry.principal, 0)
  return [...map.entries()]
    .map(([purpose, entry]) => ({
      purpose,
      count: entry.count,
      principal: round2(entry.principal),
      share: total > 0 ? (entry.principal / total) * 100 : 0,
    }))
    .sort((a, b) => b.principal - a.principal)
}

/** Month-over-month movement in collections, as a percentage. */
export function collectionMomentum(series: { month: string; amount: number }[]): number {
  if (series.length < 2) return 0
  const current = series[series.length - 1]?.amount ?? 0
  const previous = series[series.length - 2]?.amount ?? 0
  if (previous <= 0) return current > 0 ? 100 : 0
  return ((current - previous) / previous) * 100
}

export function formatPercent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—'
  return `${value.toFixed(digits)}%`
}
