import type { LoanStatus } from './finance'
import type { LoanRow } from './types'

export type LoanFilter = LoanStatus | 'all'

export const loanFilters: { value: LoanFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'active', label: 'Active' },
  { value: 'paid', label: 'Paid' },
  { value: 'defaulted', label: 'Defaulted' },
  { value: 'rejected', label: 'Rejected' },
]

export function filterLoans(loans: LoanRow[], query: string, filter: LoanFilter = 'all'): LoanRow[] {
  const trimmed = query.trim().toLowerCase()
  // "#44" / "loan 44" is an explicit loan-id lookup, so don't also match amounts.
  const idQuery = /^(?:loan\s*)?#\s*(\d+)$/.exec(trimmed) ?? /^loan\s+(\d+)$/.exec(trimmed)
  if (idQuery) {
    const id = Number(idQuery[1] ?? idQuery[2])
    return loans.filter((loan) => (filter === 'all' || loan.status === filter) && loan.id === id)
  }

  const q = trimmed
  const compact = q.replace(/[₹,\s]/g, '')
  const terms = compact && compact !== q ? [q, compact] : [q]
  return loans.filter((loan) => {
    if (filter !== 'all' && loan.status !== filter) return false
    if (!q) return true

    const searchable = [
      String(loan.id),
      String(loan.borrowerId),
      loan.borrowerName,
      loan.borrowerEmail,
      loan.purpose ?? '',
      loan.status,
      String(loan.principal),
      String(loan.interestRate),
      String(loan.termMonths),
      String(loan.monthlyPayment),
      String(loan.totalDue),
      String(loan.totalPaid),
      String(loan.outstanding),
      String(loan.paymentsCount),
      String(loan.documentsCount),
      loan.startDate ?? '',
      loan.createdAt,
      loan.manualReview ? 'manual review' : '',
      ...(loan.riskFlags ?? []),
    ]
      .filter((value) => typeof value === 'string' || typeof value === 'number')
      .join(' ')
      .toLowerCase()

    return terms.some((term) => searchable.includes(term))
  })
}
