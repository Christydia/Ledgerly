export const LOAN_STATUSES = ['pending', 'active', 'paid', 'defaulted', 'rejected'] as const
export type LoanStatus = (typeof LOAN_STATUSES)[number]

export const DOCUMENT_CATEGORIES = [
  'id_proof',
  'income_proof',
  'bank_statement',
  'contract',
  'other',
] as const
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number]

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  id_proof: 'ID proof',
  income_proof: 'Income proof',
  bank_statement: 'Bank statement',
  contract: 'Loan contract',
  other: 'Other',
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  upi: 'UPI',
  bank_transfer: 'Bank transfer',
  card: 'Card',
  cash: 'Cash',
  check: 'Cheque',
  razorpay: 'Razorpay',
}

/** Monthly EMI for a fixed-rate reducing-balance loan; annualRatePct is a nominal annual rate. */
export function monthlyPayment(principal: number, annualRatePct: number, months: number) {
  if (principal <= 0 || months <= 0 || annualRatePct < 0) return 0
  const monthlyRate = annualRatePct / 1200
  if (monthlyRate === 0) return principal / months
  return (principal * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -months))
}

const wholeCurrency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

const preciseCurrency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

const compactCurrency = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  notation: 'compact',
  maximumFractionDigits: 1,
})

export function formatCurrency(value: number, mode: 'whole' | 'precise' | 'compact' = 'whole') {
  if (mode === 'precise') return preciseCurrency.format(value)
  if (mode === 'compact') return compactCurrency.format(value)
  return wholeCurrency.format(value)
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatDate(value: string | null) {
  if (!value) return '—'
  return new Date(value).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Kolkata' })
}

export function formatRelative(value: string) {
  const diff = Date.now() - new Date(value).getTime()
  const minutes = Math.round(diff / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}
