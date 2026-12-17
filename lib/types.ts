import type { DocumentCategory, LoanStatus } from './finance'

/** Roles understood by the application. Mirrors `lib/auth.ts`. */
export type UserRole = 'admin' | 'manager' | 'loan_officer' | 'auditor' | 'customer'

export type LoanRow = {
  id: number
  borrowerId: number
  /** Null for legacy applications created before products were linked. */
  productId?: string | null
  borrowerName: string
  borrowerEmail: string
  borrowerPhone?: string | null
  creditScore: number | null
  monthlyIncome: number | null
  principal: number
  interestRate: number
  termMonths: number
  purpose: string | null
  status: LoanStatus
  startDate: string | null
  createdAt: string
  monthlyPayment: number
  totalDue: number
  totalPaid: number
  outstanding: number
  paymentsCount: number
  documentsCount: number
  /** True when compliance/fraud checks require a human decision. */
  manualReview: boolean
  /** Human-readable risk reasons; never shown to customers. */
  riskFlags: string[]
}

export type PaymentRow = {
  id: number
  loanId: number
  borrowerName: string
  amount: number
  method: string
  note: string | null
  paidAt: string
}

export type PaymentTransactionStatus = 'created' | 'paid' | 'failed' | 'refunded'

/** Gateway transaction lifecycle, separate from the repayment ledger. */
export type PaymentTransactionRow = {
  id: number
  loanId: number
  borrowerId: number
  borrowerName: string
  borrowerEmail: string
  orderId: string | null
  gatewayPaymentId: string | null
  paymentId: number | null
  amount: number
  currency: string
  status: PaymentTransactionStatus
  method: string | null
  failureReason: string | null
  refundId: string | null
  refundedAmount: number
  createdAt: string
  updatedAt: string
  paidAt: string | null
}

export type PaymentRefundRow = {
  id: number
  paymentId: number
  transactionId: number | null
  amount: number
  reason: string | null
  gatewayRefundId: string
  status: string
  actorEmail: string
  createdAt: string
}

export type PaymentTransactionStats = {
  created: number
  paid: number
  failed: number
  refunded: number
  successfulAmount: number
  failedAmount: number
  refundedAmount: number
  todayAmount: number
  monthAmount: number
}

export type DocumentVerificationStatus = 'pending' | 'verified' | 'rejected'

export type DocumentRow = {
  id: number
  loanId: number
  borrowerId: number
  fileName: string
  mimeType: string
  sizeBytes: number
  category: DocumentCategory
  uploadedAt: string
  verificationStatus: DocumentVerificationStatus
  reviewNote: string | null
  reviewedBy: string | null
  reviewedAt: string | null
}

export type PaymentReceipt = {
  receiptNumber: string
  paymentId: number
  loanId: number
  borrowerId: number
  borrowerName: string
  borrowerEmail: string
  borrowerPhone: string | null
  amount: number
  method: string
  note: string | null
  gatewayReference: string | null
  paidAt: string
  loanPrincipal: number
  loanPurpose: string | null
  interestRate: number
  termMonths: number
  monthlyPayment: number
  totalDue: number
  totalPaid: number
  remainingBalance: number
  loanStatus: LoanStatus
}

export type BorrowerOption = {
  id: number
  fullName: string
  email: string
  creditScore: number | null
}

/** Full borrower record used by self-service profile screens. */
export type BorrowerProfile = {
  id: number
  fullName: string
  email: string
  phone: string | null
  creditScore: number | null
  monthlyIncome: number | null
  createdAt: string
}

export type DashboardData = {
  loans: LoanRow[]
  payments: PaymentRow[]
  documents: DocumentRow[]
  borrowers: BorrowerOption[]
  stats: {
    totalDisbursed: number
    outstanding: number
    collected: number
    activeCount: number
    pendingCount: number
    defaultRate: number
    avgRate: number
    borrowerCount: number
  }
  statusCounts: Record<LoanStatus, number>
  collectionsByMonth: { month: string; amount: number }[]
  system: {
    dbLatencyMs: number
    nodeVersion: string
    region: string
    storageMode?: 'supabase' | 'local'
  }
  updatedAt: string
}

export type ActionResult =
  | { ok: true; loanId?: number; paidOff?: boolean; paymentId?: number }
  | { ok: false; error: string }

/* ------------------------------------------------------------------ */
/* Identity, audit & fraud                                             */
/* ------------------------------------------------------------------ */

export type UserSummary = {
  id: number
  email: string
  name: string
  role: UserRole
  borrowerId: number | null
  createdAt: string
  lastLoginAt: string | null
  locked: boolean
}

export type AuditLogRow = {
  id: number
  actorId: number | null
  actorEmail: string
  actorRole: UserRole | 'system' | 'anonymous'
  action: string
  target: string
  detail: string
  ipHash: string
  at: string
}

export type FraudAlertType =
  | 'duplicate_kyc'
  | 'rapid_requests'
  | 'unusual_login'
  | 'prompt_injection'
  | 'pii_attempt'
  | 'repeated_failures'

export type FraudAlertSeverity = 'low' | 'medium' | 'high' | 'critical'

export type FraudAlertRow = {
  id: number
  type: FraudAlertType
  severity: FraudAlertSeverity
  title: string
  detail: string
  borrowerId: number | null
  loanIds: number[]
  status: 'open' | 'reviewing' | 'cleared'
  createdAt: string
  acknowledgedBy: string | null
  acknowledgedAt: string | null
}

export type FraudSummary = {
  alerts: FraudAlertRow[]
  openCount: number
  criticalCount: number
  manualReviewLoans: number
  audit: AuditLogRow[]
}

/* ------------------------------------------------------------------ */
/* Disbursement & notifications                                        */
/* ------------------------------------------------------------------ */

export type RepaymentScheduleRow = {
  month: number
  openingBalance: number
  emi: number
  interest: number
  principal: number
  closingBalance: number
}

export type DisbursementRow = {
  id: number
  loanId: number
  borrowerId: number
  loanAccountNumber: string
  sanctionedAmount: number
  disbursedAmount: number
  interestRate: number
  tenureMonths: number
  emi: number
  referenceNumber: string
  disbursementDate: string
  approvedBy: string
  createdAt: string
  schedule: RepaymentScheduleRow[]
}

export type NotificationCategory =
  | 'application'
  | 'approval'
  | 'payment'
  | 'document'
  | 'disbursement'
  | 'system'

export type NotificationRow = {
  id: number
  /** Set for a specific staff account; null means visible to all staff. */
  userId: number | null
  /** Set for notifications belonging to a borrower's loan. */
  borrowerId: number | null
  title: string
  message: string
  category: NotificationCategory
  severity: 'info' | 'success' | 'warning' | 'critical'
  read: boolean
  createdAt: string
  readAt: string | null
  link: string | null
}
