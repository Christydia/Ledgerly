import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs'
import { USER_ROLES } from './auth'
import { join, resolve, sep } from 'node:path'
import {
  DOCUMENT_CATEGORIES,
  monthlyPayment,
  type DocumentCategory,
  type LoanStatus,
} from './finance'
import { amortizationSchedule, getLoanProduct } from './loan-products'
import { hashPassword, isSupportedHash, verifyPassword } from './password'
import { isProductionRuntime } from './runtime'
import { redactPII } from './security'
import {
  appendJsonLine,
  ensureBackups,
  fileSize,
  getDataDir,
  isDirectoryWritable,
  listBackups,
  monthlyLogPath,
  pruneMonthlyLogs,
  readJsonFile,
  writeFileAtomic,
  writeJsonAtomic,
} from './persistence'
import type {
  AuditLogRow,
  BorrowerOption,
  BorrowerProfile,
  DashboardData,
  DisbursementRow,
  DocumentRow,
  DocumentVerificationStatus,
  FraudAlertRow,
  FraudAlertSeverity,
  FraudAlertType,
  FraudSummary,
  LoanRow,
  NotificationCategory,
  NotificationRow,
  PaymentReceipt,
  PaymentRefundRow,
  PaymentRow,
  PaymentTransactionRow,
  PaymentTransactionStats,
  PaymentTransactionStatus,
  RepaymentScheduleRow,
  UserRole,
  UserSummary,
} from './types'

export class StoreError extends Error {
  statusCode: number

  constructor(message: string, statusCode = 400) {
    super(message)
    this.name = 'StoreError'
    this.statusCode = statusCode
  }
}

export type RiskAssessment = {
  riskScore: number
  riskLevel: 'low' | 'moderate' | 'elevated' | 'high'
  summary: string
  factors: { label: string; impact: 'positive' | 'negative' | 'neutral' }[]
  recommendation: string
  suggestedRate: number
}

export type PortfolioInsights = {
  headline: string
  insights: string[]
  alerts: string[]
}

const PAYMENT_METHODS = new Set(['upi', 'bank_transfer', 'card', 'cash', 'check', 'razorpay'])
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.docx'])
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream',
])
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

const inrWhole = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 0,
})
const inrPrecise = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

interface BorrowerRecord {
  id: number
  fullName: string
  email: string
  phone: string | null
  creditScore: number | null
  monthlyIncome: number | null
  createdAt: string
}

interface LoanRecord {
  id: number
  borrowerId: number
  /** Links the application to a configured product. Legacy loans keep null. */
  productId?: string | null
  principal: number
  interestRate: number
  termMonths: number
  purpose: string | null
  status: LoanStatus
  startDate: string | null
  createdAt: string
  manualReview: boolean
  riskFlags: string[]
}

interface PaymentRecord {
  id: number
  loanId: number
  amount: number
  method: string
  note: string | null
  paidAt: string
}

interface DocumentRecord {
  id: number
  loanId: number
  borrowerId: number
  fileName: string
  storedName: string
  mimeType: string
  sizeBytes: number
  category: DocumentCategory
  uploadedAt: string
  /** SHA-256 of the uploaded bytes, used for duplicate-KYC detection. */
  sha256: string
  verificationStatus: DocumentVerificationStatus
  reviewNote: string | null
  reviewedBy: string | null
  reviewedAt: string | null
}

interface PaymentTransactionRecord {
  id: number
  loanId: number
  borrowerId: number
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

interface PaymentRefundRecord {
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

interface PaymentWebhookEventRecord {
  id: number
  eventId: string
  event: string
  receivedAt: string
}

interface UserRecord {
  id: number
  email: string
  name: string
  role: UserRole
  borrowerId: number | null
  passwordHash: string
  createdAt: string
  lastLoginAt: string | null
  lastLoginFingerprint: string | null
  failedAttempts: number
  lockedUntil: string | null
}

interface AuditRecord {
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

interface FraudAlertRecord extends Omit<FraudAlertRow, 'status'> {
  status: 'open' | 'reviewing' | 'cleared'
  dedupeKey: string
}

interface PersistedState {
  version: number
  savedAt: string
  borrowers: BorrowerRecord[]
  loans: LoanRecord[]
  payments: PaymentRecord[]
  documents: DocumentRecord[]
  users: UserRecord[]
  auditLogs: AuditRecord[]
  fraudAlerts: FraudAlertRecord[]
  paymentTransactions: PaymentTransactionRecord[]
  paymentRefunds: PaymentRefundRecord[]
  paymentWebhookEvents: PaymentWebhookEventRecord[]
  disbursements?: DisbursementRow[]
  notifications?: NotificationRow[]
  counters: {
    borrower: number
    loan: number
    payment: number
    document: number
    user: number
    audit: number
    alert: number
    transaction: number
    refund: number
    webhookEvent: number
    disbursement?: number
    notification?: number
  }
}

export type StorageStatus = {
  mode: 'file'
  writable: boolean
  lastSavedAt: string | null
  lastError: string | null
  stateBytes: number
  counts: {
    borrowers: number
    loans: number
    payments: number
    documents: number
    users: number
    auditRows: number
    alerts: number
  }
}

const STATE_VERSION = 2

const RAPID_REQUEST_WINDOW_MS = 10 * 60 * 1000
const RAPID_REQUEST_THRESHOLD = 3
const LOGIN_LOCK_ATTEMPTS = 5
const LOGIN_LOCK_MS = 15 * 60 * 1000
const MAX_AUDIT_ROWS = 500
const MAX_ALERTS = 200
const MAX_PRINCIPAL = 100_000_000
const MAX_PURPOSE_CHARS = 500
const MAX_PAYMENT_NOTE_CHARS = 500
const MAX_NAME_CHARS = 200

/**
 * Valid scrypt hash verified for unknown accounts so a missing email costs the
 * same as a wrong password. Prevents account enumeration through timing.
 */
const UNKNOWN_ACCOUNT_HASH =
  'scrypt$00112233445566778899aabbccddeeff$f79e487d536362f1e005e79036600b49c04c13f07e4c8116b2e5ca9286649bdccdbbd84811f06cc61b85c915dfe30e17ed018219eadb08ea6f460a0165026850'

function sha256(input: Uint8Array): string {
  return createHash('sha256').update(input).digest('hex')
}

function nowIso() {
  return new Date().toISOString()
}

function daysAgoIso(reference: Date, days: number): string {
  return new Date(reference.getTime() - days * 86_400_000).toISOString()
}

function sanitizeFilename(name: string): string {
  const base = (name || 'document').split(/[/\\]/).pop() || 'document'
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '')
  return cleaned || 'document'
}

function getExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : ''
}

function monthShift(reference: Date, deltaMonths: number): { year: number; month: number } {
  const totalMonths = reference.getUTCFullYear() * 12 + reference.getUTCMonth() + deltaMonths
  const year = Math.floor(totalMonths / 12)
  const month = ((totalMonths % 12) + 12) % 12
  return { year, month }
}

function serializeDocument(doc: DocumentRecord): DocumentRow {
  return {
    id: doc.id,
    loanId: doc.loanId,
    borrowerId: doc.borrowerId,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    category: doc.category,
    uploadedAt: doc.uploadedAt,
    verificationStatus: doc.verificationStatus ?? 'pending',
    reviewNote: doc.reviewNote ?? null,
    reviewedBy: doc.reviewedBy ?? null,
    reviewedAt: doc.reviewedAt ?? null,
  }
}

class LedgerStore {
  private borrowers: BorrowerRecord[] = []
  private loans: LoanRecord[] = []
  private payments: PaymentRecord[] = []
  private documents: DocumentRecord[] = []
  private users: UserRecord[] = []
  private auditLogs: AuditRecord[] = []
  private fraudAlerts: FraudAlertRecord[] = []
  private paymentTransactions: PaymentTransactionRecord[] = []
  private paymentRefunds: PaymentRefundRecord[] = []
  private paymentWebhookEvents: PaymentWebhookEventRecord[] = []
  private disbursements: DisbursementRow[] = []
  private notifications: NotificationRow[] = []

  private nextBorrowerId = 1
  private nextLoanId = 1
  private nextPaymentId = 1
  private nextDocumentId = 1
  private nextUserId = 1
  private nextAuditId = 1
  private nextAlertId = 1
  private nextTransactionId = 1
  private nextRefundId = 1
  private nextWebhookEventId = 1
  private nextDisbursementId = 1
  private nextNotificationId = 1

  private readonly dataDir = getDataDir()
  private readonly stateFile = join(this.dataDir, 'ledgerly-store.json')
  private readonly backupDir = join(this.dataDir, 'backups')
  private readonly uploadDir = join(this.dataDir, 'uploads')
  private readonly auditDir = join(this.dataDir, 'audit')
  private readonly alertDir = join(this.dataDir, 'fraud')
  private lastSavedAt: string | null = null
  private lastPersistenceError: string | null = null

  constructor() {
    const restored = this.loadState()
    if (!restored) this.seed()
    this.ensureIdentity()
    this.pruneLogs()
    this.persist()
  }

  private seed() {
    const now = new Date()

    const borrowersSeed: Omit<BorrowerRecord, 'id'>[] = [
      {
        fullName: 'Maya Lin',
        email: 'maya.lin@example.com',
        phone: '+1-415-555-0142',
        creditScore: 762,
        monthlyIncome: 8200.0,
        createdAt: daysAgoIso(now, 90),
      },
      {
        fullName: 'Carlos Rivera',
        email: 'carlos.rivera@example.com',
        phone: '+1-312-555-0188',
        creditScore: 694,
        monthlyIncome: 5900.0,
        createdAt: daysAgoIso(now, 75),
      },
      {
        fullName: 'Elena Rostova',
        email: 'elena.rostova@example.com',
        phone: '+1-206-555-0119',
        creditScore: 615,
        monthlyIncome: 4300.0,
        createdAt: daysAgoIso(now, 60),
      },
      {
        fullName: 'Jordan Vance',
        email: 'jordan.vance@example.com',
        phone: '+1-646-555-0174',
        creditScore: 735,
        monthlyIncome: 9500.0,
        createdAt: daysAgoIso(now, 20),
      },
    ]

    for (const b of borrowersSeed) {
      this.borrowers.push({ id: this.nextBorrowerId++, ...b })
    }

    const loansSeed: Array<Omit<LoanRecord, 'id' | 'manualReview' | 'riskFlags'>> = [
      {
        borrowerId: 1,
        principal: 25000.0,
        interestRate: 8.5,
        termMonths: 24,
        purpose: 'Equipment expansion',
        status: 'active',
        startDate: daysAgoIso(now, 85),
        createdAt: daysAgoIso(now, 88),
      },
      {
        borrowerId: 2,
        principal: 12000.0,
        interestRate: 10.2,
        termMonths: 18,
        purpose: 'Working capital',
        status: 'active',
        startDate: daysAgoIso(now, 50),
        createdAt: daysAgoIso(now, 52),
      },
      {
        borrowerId: 3,
        principal: 8500.0,
        interestRate: 14.5,
        termMonths: 12,
        purpose: 'Inventory bridge',
        status: 'defaulted',
        startDate: daysAgoIso(now, 45),
        createdAt: daysAgoIso(now, 47),
      },
      {
        borrowerId: 4,
        principal: 18000.0,
        interestRate: 9.0,
        termMonths: 36,
        purpose: 'Fleet upgrade',
        status: 'pending',
        startDate: null,
        createdAt: daysAgoIso(now, 3),
      },
      {
        borrowerId: 1,
        principal: 6000.0,
        interestRate: 7.2,
        termMonths: 6,
        purpose: 'POS hardware',
        status: 'paid',
        startDate: daysAgoIso(now, 180),
        createdAt: daysAgoIso(now, 185),
      },
    ]

    for (const l of loansSeed) {
      this.loans.push({ id: this.nextLoanId++, ...l, manualReview: false, riskFlags: [] })
    }

    const paymentsSeed: Omit<PaymentRecord, 'id'>[] = [
      {
        loanId: 1,
        amount: 1136.39,
        method: 'bank_transfer',
        note: 'Installment #1',
        paidAt: daysAgoIso(now, 55),
      },
      {
        loanId: 1,
        amount: 1136.39,
        method: 'bank_transfer',
        note: 'Installment #2',
        paidAt: daysAgoIso(now, 25),
      },
      {
        loanId: 2,
        amount: 721.85,
        method: 'card',
        note: 'Auto-debit #1',
        paidAt: daysAgoIso(now, 18),
      },
      {
        loanId: 3,
        amount: 765.24,
        method: 'cash',
        note: 'Partial recovery',
        paidAt: daysAgoIso(now, 32),
      },
      {
        loanId: 5,
        amount: 6126.6,
        method: 'bank_transfer',
        note: 'Early full payoff',
        paidAt: daysAgoIso(now, 110),
      },
    ]

    for (const p of paymentsSeed) {
      this.payments.push({ id: this.nextPaymentId++, ...p })
    }
  }

  /* ---------------------------------------------------------------- */
  /* Identity, sessions & audit                                       */
  /* ---------------------------------------------------------------- */

  private ensureIdentity() {
    const isProduction = isProductionRuntime()

    const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase()
    const adminHash = (process.env.ADMIN_PASSWORD_HASH || '').trim()
    // A hash mangled by dotenv-expand (e.g. `$` segments stripped, leaving
    // `scrypt`) would create an account nobody can ever sign into. Refuse to
    // provision it and say exactly how to fix it instead of failing silently.
    const adminHashValid = adminHash ? isSupportedHash(adminHash) : false
    if (adminEmail && adminHash && !adminHashValid) {
      console.error(
        '[Ledgerly] ADMIN_PASSWORD_HASH is malformed and was ignored. ' +
          'Regenerate it with `npm run auth:setup -- <email> "<password>"`, which escapes `$` for .env.',
      )
    }
    const hasConfiguredAdmin = Boolean(adminEmail && adminHashValid)
    if (hasConfiguredAdmin && !this.users.some((user) => user.email === adminEmail)) {
      this.users.push({
        id: this.nextUserId++,
        email: adminEmail,
        name: process.env.ADMIN_NAME?.trim() || 'Administrator',
        role: 'admin',
        borrowerId: null,
        passwordHash: adminHash,
        createdAt: nowIso(),
        lastLoginAt: null,
        lastLoginFingerprint: null,
        failedAttempts: 0,
        lockedUntil: null,
      })
    }

    // Never seed shared demo credentials in production.
    if (isProduction) return

    const addIfMissing = (user: Omit<UserRecord, 'id'>) => {
      if (this.users.some((entry) => entry.email === user.email)) return
      this.users.push({ id: this.nextUserId++, ...user })
    }

    // Do not create the shared demo administrator when a real administrator
    // has been provisioned through ADMIN_EMAIL/ADMIN_PASSWORD_HASH.
    if (!hasConfiguredAdmin) {
      addIfMissing({
        email: 'admin@ledgerly.app',
        name: 'Demo Administrator',
        role: 'admin',
        borrowerId: null,
        passwordHash: hashPassword('Admin@123456'),
        createdAt: nowIso(),
        lastLoginAt: null,
        lastLoginFingerprint: null,
        failedAttempts: 0,
        lockedUntil: null,
      })
    }

    addIfMissing({
      email: 'officer@ledgerly.app',
      name: 'Demo Loan Officer',
      role: 'loan_officer',
      borrowerId: null,
      passwordHash: hashPassword('Officer@123456'),
      createdAt: nowIso(),
      lastLoginAt: null,
      lastLoginFingerprint: null,
      failedAttempts: 0,
      lockedUntil: null,
    })

    addIfMissing({
      email: 'maya.lin@example.com',
      name: 'Maya Lin',
      role: 'customer',
      borrowerId: 1,
      passwordHash: hashPassword('Customer@123456'),
      createdAt: nowIso(),
      lastLoginAt: null,
      lastLoginFingerprint: null,
      failedAttempts: 0,
      lockedUntil: null,
    })
  }

  /* ---------------------------------------------------------------- */
  /* Durable state, backups & audit history                           */
  /* ---------------------------------------------------------------- */

  private loadState(): boolean {
    const candidates = [this.stateFile, `${this.stateFile}.bak`, ...listBackups(this.backupDir)]
    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue
      try {
        const state = this.normaliseState(readJsonFile<unknown>(candidate))
        this.hydrate(state)
        this.lastSavedAt = state.savedAt || null
        if (candidate !== this.stateFile) {
          writeJsonAtomic(this.stateFile, state)
          console.warn(`[ledgerly] Recovered persisted state from ${candidate}.`)
        }
        return true
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        if (candidate === this.stateFile) {
          console.error(`[ledgerly] Primary state file is unreadable (${detail}); trying backups.`)
          this.quarantine(candidate)
        } else {
          console.error(`[ledgerly] Ignoring unreadable backup ${candidate}: ${detail}`)
        }
      }
    }
    return false
  }

  private normaliseState(raw: unknown): PersistedState {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('State file is not a JSON object.')
    }
    const value = raw as Partial<PersistedState>
    const version = typeof value.version === 'number' ? value.version : STATE_VERSION
    if (version > STATE_VERSION) {
      throw new Error(
        `State version ${version} is newer than this build supports (${STATE_VERSION}). Upgrade the app instead of overwriting data.`,
      )
    }

    for (const key of [
      'borrowers',
      'loans',
      'payments',
      'documents',
      'users',
      'auditLogs',
      'fraudAlerts',
    ] as const) {
      if (!Array.isArray(value[key])) throw new Error(`State is missing the "${key}" collection.`)
    }

    const maxId = (rows: { id: number }[]) => rows.reduce((max, row) => Math.max(max, row.id), 0)
    const borrowers = (value.borrowers as BorrowerRecord[]).filter(
      (row) => row && typeof row.id === 'number',
    )
    const loans = (value.loans as LoanRecord[])
      .filter((row) => row && typeof row.id === 'number' && typeof row.borrowerId === 'number')
      .map((row) => ({
        ...row,
        manualReview: Boolean(row.manualReview),
        riskFlags: Array.isArray(row.riskFlags) ? row.riskFlags.filter((f) => typeof f === 'string') : [],
        startDate: row.startDate ?? null,
        purpose: row.purpose ?? null,
        productId: typeof row.productId === 'string' ? row.productId : null,
      }))
    const payments = (value.payments as PaymentRecord[]).filter(
      (row) => row && typeof row.id === 'number' && typeof row.loanId === 'number',
    )
    const documents = (value.documents as DocumentRecord[])
      .filter((row) => row && typeof row.id === 'number' && typeof row.loanId === 'number')
      .map((row) => ({
        ...row,
        sha256: typeof row.sha256 === 'string' ? row.sha256 : '',
        sizeBytes: Number.isFinite(row.sizeBytes) ? row.sizeBytes : 0,
        verificationStatus:
          row.verificationStatus === 'verified' || row.verificationStatus === 'rejected'
            ? row.verificationStatus
            : ('pending' as DocumentVerificationStatus),
        reviewNote: row.reviewNote ?? null,
        reviewedBy: row.reviewedBy ?? null,
        reviewedAt: row.reviewedAt ?? null,
      }))
    const users = (value.users as UserRecord[])
      .filter((row) => row && typeof row.id === 'number' && typeof row.email === 'string')
      .map((row) => ({
        ...row,
        borrowerId: row.borrowerId ?? null,
        createdAt: row.createdAt || nowIso(),
        lastLoginAt: row.lastLoginAt ?? null,
        lastLoginFingerprint: row.lastLoginFingerprint ?? null,
        failedAttempts: Number.isFinite(row.failedAttempts) ? row.failedAttempts : 0,
        lockedUntil: row.lockedUntil ?? null,
      }))
    const auditLogs = (value.auditLogs as AuditRecord[]).filter(
      (row) => row && typeof row.id === 'number',
    )
    const fraudAlerts = (value.fraudAlerts as FraudAlertRecord[])
      .filter((row) => row && typeof row.id === 'number')
      .map((row) => ({
        ...row,
        loanIds: Array.isArray(row.loanIds) ? row.loanIds.filter((id) => typeof id === 'number') : [],
        status:
          row.status === 'reviewing' || row.status === 'cleared' || row.status === 'open'
            ? row.status
            : 'open',
        acknowledgedBy: row.acknowledgedBy ?? null,
        acknowledgedAt: row.acknowledgedAt ?? null,
        dedupeKey: row.dedupeKey || `legacy:${row.id}`,
      }))

    // Added in state version 2; older snapshots simply have no gateway history.
    const paymentTransactions = (Array.isArray(value.paymentTransactions)
      ? (value.paymentTransactions as PaymentTransactionRecord[])
      : []
    )
      .filter((row) => row && typeof row.id === 'number' && typeof row.loanId === 'number')
      .map((row) => ({
        ...row,
        orderId: row.orderId ?? null,
        gatewayPaymentId: row.gatewayPaymentId ?? null,
        paymentId: row.paymentId ?? null,
        currency: row.currency || 'INR',
        status: (row.status === 'paid' || row.status === 'failed' || row.status === 'refunded'
          ? row.status
          : 'created') as PaymentTransactionStatus,
        method: row.method ?? null,
        failureReason: row.failureReason ?? null,
        refundId: row.refundId ?? null,
        refundedAmount: Number.isFinite(row.refundedAmount) ? row.refundedAmount : 0,
        createdAt: row.createdAt || nowIso(),
        updatedAt: row.updatedAt || row.createdAt || nowIso(),
        paidAt: row.paidAt ?? null,
      }))

    const paymentRefunds = (Array.isArray(value.paymentRefunds)
      ? (value.paymentRefunds as PaymentRefundRecord[])
      : []
    )
      .filter((row) => row && typeof row.id === 'number' && typeof row.paymentId === 'number')
      .map((row) => ({
        ...row,
        transactionId: row.transactionId ?? null,
        reason: row.reason ?? null,
        status: row.status || 'processed',
        actorEmail: row.actorEmail || 'system',
        createdAt: row.createdAt || nowIso(),
      }))

    const paymentWebhookEvents = (Array.isArray(value.paymentWebhookEvents)
      ? (value.paymentWebhookEvents as PaymentWebhookEventRecord[])
      : []
    )
      .filter((row) => row && typeof row.id === 'number' && typeof row.eventId === 'string')
      .map((row) => ({
        ...row,
        event: row.event || 'unknown',
        receivedAt: row.receivedAt || nowIso(),
      }))

    const disbursements = (Array.isArray(value.disbursements)
      ? (value.disbursements as DisbursementRow[])
      : []
    )
      .filter((row) => row && typeof row.id === 'number' && typeof row.loanId === 'number')
      .map((row) => ({
        ...row,
        schedule: Array.isArray(row.schedule) ? row.schedule : [],
        approvedBy: row.approvedBy || 'system',
        createdAt: row.createdAt || nowIso(),
      }))

    const notifications = (Array.isArray(value.notifications)
      ? (value.notifications as NotificationRow[])
      : []
    )
      .filter((row) => row && typeof row.id === 'number' && typeof row.title === 'string')
      .map((row) => ({
        ...row,
        read: Boolean(row.read),
        readAt: row.readAt ?? null,
        createdAt: row.createdAt || nowIso(),
        link: row.link ?? null,
        userId: row.userId ?? null,
        borrowerId: row.borrowerId ?? null,
      }))

    const counters = value.counters ?? ({} as PersistedState['counters'])
    return {
      version: STATE_VERSION,
      savedAt: typeof value.savedAt === 'string' ? value.savedAt : nowIso(),
      borrowers,
      loans,
      payments,
      documents,
      users,
      auditLogs,
      fraudAlerts,
      paymentTransactions,
      paymentRefunds,
      paymentWebhookEvents,
      disbursements,
      notifications,
      counters: {
        borrower: Math.max(counters.borrower ?? 1, maxId(borrowers) + 1),
        loan: Math.max(counters.loan ?? 1, maxId(loans) + 1),
        payment: Math.max(counters.payment ?? 1, maxId(payments) + 1),
        document: Math.max(counters.document ?? 1, maxId(documents) + 1),
        user: Math.max(counters.user ?? 1, maxId(users) + 1),
        audit: Math.max(counters.audit ?? 1, maxId(auditLogs) + 1),
        alert: Math.max(counters.alert ?? 1, maxId(fraudAlerts) + 1),
        transaction: Math.max(counters.transaction ?? 1, maxId(paymentTransactions) + 1),
        refund: Math.max(counters.refund ?? 1, maxId(paymentRefunds) + 1),
        webhookEvent: Math.max(counters.webhookEvent ?? 1, maxId(paymentWebhookEvents) + 1),
        disbursement: Math.max(counters.disbursement ?? 1, maxId(disbursements) + 1),
        notification: Math.max(counters.notification ?? 1, maxId(notifications) + 1),
      },
    }
  }

  private hydrate(state: PersistedState): void {
    this.borrowers = state.borrowers
    this.loans = state.loans
    this.payments = state.payments
    this.documents = state.documents
    this.users = state.users
    this.auditLogs = state.auditLogs
    this.fraudAlerts = state.fraudAlerts
    this.paymentTransactions = state.paymentTransactions
    this.paymentRefunds = state.paymentRefunds
    this.paymentWebhookEvents = state.paymentWebhookEvents
    this.disbursements = state.disbursements ?? []
    this.notifications = state.notifications ?? []
    this.nextBorrowerId = state.counters.borrower
    this.nextLoanId = state.counters.loan
    this.nextPaymentId = state.counters.payment
    this.nextDocumentId = state.counters.document
    this.nextUserId = state.counters.user
    this.nextAuditId = state.counters.audit
    this.nextAlertId = state.counters.alert
    this.nextTransactionId = state.counters.transaction
    this.nextRefundId = state.counters.refund
    this.nextWebhookEventId = state.counters.webhookEvent
    this.nextDisbursementId = state.counters.disbursement ?? 1
    this.nextNotificationId = state.counters.notification ?? 1
  }

  private snapshot(): PersistedState {
    return {
      version: STATE_VERSION,
      savedAt: nowIso(),
      borrowers: this.borrowers,
      loans: this.loans,
      payments: this.payments,
      documents: this.documents,
      users: this.users,
      auditLogs: this.auditLogs,
      fraudAlerts: this.fraudAlerts,
      paymentTransactions: this.paymentTransactions,
      paymentRefunds: this.paymentRefunds,
      paymentWebhookEvents: this.paymentWebhookEvents,
      disbursements: this.disbursements,
      notifications: this.notifications,
      counters: {
        borrower: this.nextBorrowerId,
        loan: this.nextLoanId,
        payment: this.nextPaymentId,
        document: this.nextDocumentId,
        user: this.nextUserId,
        audit: this.nextAuditId,
        alert: this.nextAlertId,
        transaction: this.nextTransactionId,
        refund: this.nextRefundId,
        webhookEvent: this.nextWebhookEventId,
        disbursement: this.nextDisbursementId,
        notification: this.nextNotificationId,
      },
    }
  }

  /** Mirrors state to disk. Never throws: failures surface via `/api/health`. */
  private persist(): void {
    const state = this.snapshot()
    try {
      if (existsSync(this.stateFile)) {
        try {
          writeFileAtomic(`${this.stateFile}.bak`, readFileSync(this.stateFile))
        } catch {
          // A missing previous copy should not block the new snapshot.
        }
      }
      writeJsonAtomic(this.stateFile, state)
      this.lastSavedAt = state.savedAt
      this.lastPersistenceError = null
      ensureBackups(this.stateFile, this.backupDir)
    } catch (error) {
      this.lastPersistenceError = error instanceof Error ? error.message : String(error)
      console.error('[ledgerly] Could not persist state to disk:', this.lastPersistenceError)
    }
  }

  private pruneLogs(): void {
    const configured = Number(process.env.LEDGERLY_LOG_RETENTION_MONTHS)
    const retention = Number.isFinite(configured) && configured > 0 ? configured : 120
    pruneMonthlyLogs(this.auditDir, 'audit', retention)
    pruneMonthlyLogs(this.alertDir, 'fraud', retention)
  }

  private quarantine(path: string): void {
    try {
      const directory = join(this.dataDir, 'corrupt')
      mkdirSync(directory, { recursive: true })
      renameSync(path, join(directory, `ledgerly-${Date.now()}.corrupt.json`))
    } catch {
      // If the file cannot be moved it will be tried again on next boot.
    }
  }

  private appendAuditHistory(record: AuditRecord): void {
    try {
      appendJsonLine(monthlyLogPath(this.auditDir, 'audit', new Date(record.at)), record)
    } catch (error) {
      this.lastPersistenceError = error instanceof Error ? error.message : String(error)
      console.error('[ledgerly] Could not append to the audit log:', this.lastPersistenceError)
    }
  }

  private appendAlertHistory(record: FraudAlertRecord): void {
    try {
      appendJsonLine(monthlyLogPath(this.alertDir, 'fraud', new Date(record.createdAt)), record)
    } catch (error) {
      this.lastPersistenceError = error instanceof Error ? error.message : String(error)
      console.error('[ledgerly] Could not append to the fraud log:', this.lastPersistenceError)
    }
  }

  private documentPath(storedName: string): string {
    const root = resolve(this.uploadDir)
    const full = resolve(root, storedName)
    if (full !== root && !full.startsWith(`${root}${sep}`)) {
      throw new StoreError('Invalid document path.', 400)
    }
    return full
  }

  getStorageStatus(): StorageStatus {
    return {
      mode: 'file',
      writable: isDirectoryWritable(this.dataDir),
      lastSavedAt: this.lastSavedAt,
      lastError: this.lastPersistenceError,
      stateBytes: fileSize(this.stateFile),
      counts: {
        borrowers: this.borrowers.length,
        loans: this.loans.length,
        payments: this.payments.length,
        documents: this.documents.length,
        users: this.users.length,
        auditRows: this.auditLogs.length,
        alerts: this.fraudAlerts.length,
      },
    }
  }

  hasUsers(): boolean {
    return this.users.length > 0
  }

  emailExists(email: string): boolean {
    const normalized = email.trim().toLowerCase()
    return this.users.some((user) => user.email === normalized)
  }

  getBorrowerOptions(): BorrowerOption[] {
    return [...this.borrowers]
      .sort((a, b) => a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase()))
      .map((b) => ({ id: b.id, fullName: b.fullName, email: b.email, creditScore: b.creditScore }))
  }

  getBorrowerProfile(borrowerId: number): BorrowerProfile | null {
    const borrower = this.borrowers.find((entry) => entry.id === borrowerId)
    return borrower ? { ...borrower } : null
  }

  updateBorrowerProfile(
    borrowerId: number,
    input: { fullName?: string; phone?: string | null; monthlyIncome?: number | string | null },
  ): BorrowerProfile {
    const borrower = this.borrowers.find((entry) => entry.id === borrowerId)
    if (!borrower) throw new StoreError('Borrower not found.', 404)

    if (input.fullName !== undefined) {
      const fullName = String(input.fullName).trim()
      if (fullName.length < 2 || fullName.length > MAX_NAME_CHARS) {
        throw new StoreError(`Name must be 2–${MAX_NAME_CHARS} characters.`)
      }
      if (fullName !== borrower.fullName) {
        borrower.fullName = fullName
        // Keep the linked sign-in identity in step with the borrower record.
        for (const user of this.users) {
          if (user.borrowerId === borrowerId) user.name = fullName
        }
      }
    }

    if (input.phone !== undefined) {
      const phone = String(input.phone ?? '').trim()
      if (phone.length > 40) throw new StoreError('Phone number is too long.')
      borrower.phone = phone || null
    }

    if (input.monthlyIncome !== undefined) {
      const raw = input.monthlyIncome
      if (raw === null || String(raw).trim() === '') {
        borrower.monthlyIncome = null
      } else {
        const income = Number(raw)
        if (!Number.isFinite(income) || income < 0) {
          throw new StoreError('Monthly income cannot be negative.')
        }
        borrower.monthlyIncome = Math.round(income * 100) / 100
      }
    }

    this.persist()
    return { ...borrower }
  }

  /**
   * Creates a borrower profile and a customer sign-in in one step. Existing
   * borrower emails are rejected: claiming an existing profile by knowing its
   * email address would be an account-takeover path.
   */
  registerCustomer(input: {
    name: string
    email: string
    phone?: string
    passwordHash: string
  }): UserSummary {
    const name = input.name.trim()
    const email = input.email.trim().toLowerCase()
    const phone = (input.phone ?? '').trim()

    if (name.length < 2 || name.length > MAX_NAME_CHARS) {
      throw new StoreError(`Name must be 2–${MAX_NAME_CHARS} characters.`)
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
      throw new StoreError('A valid email is required.')
    }
    if (phone.length > 40) throw new StoreError('Phone number is too long.')
    if (this.emailExists(email)) {
      throw new StoreError('An account with that email already exists. Sign in instead.', 409)
    }
    if (this.borrowers.some((borrower) => borrower.email.toLowerCase() === email)) {
      throw new StoreError(
        'A borrower profile already uses this email. Contact your branch to link a sign-in.',
        409,
      )
    }

    const borrower: BorrowerRecord = {
      id: this.nextBorrowerId++,
      fullName: name,
      email,
      phone: phone || null,
      creditScore: null,
      monthlyIncome: null,
      createdAt: nowIso(),
    }
    this.borrowers.push(borrower)

    const user: UserRecord = {
      id: this.nextUserId++,
      email,
      name,
      role: 'customer',
      borrowerId: borrower.id,
      passwordHash: input.passwordHash,
      createdAt: nowIso(),
      lastLoginAt: null,
      lastLoginFingerprint: null,
      failedAttempts: 0,
      lockedUntil: null,
    }
    this.users.push(user)
    this.persist()
    return this.toUserSummary(user)
  }

  private toUserSummary(user: UserRecord): UserSummary {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      borrowerId: user.borrowerId,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      locked: Boolean(user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()),
    }
  }

  listUsers(): UserSummary[] {
    return [...this.users]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((user) => this.toUserSummary(user))
  }

  getUserById(id: number): UserSummary | null {
    const user = this.users.find((entry) => entry.id === id)
    return user ? this.toUserSummary(user) : null
  }

  createUser(input: {
    name: string
    email: string
    passwordHash: string
    role: UserRole
    borrowerId?: number | null
  }): UserSummary {
    const name = input.name.trim()
    const email = input.email.trim().toLowerCase()
    if (name.length < 2 || name.length > MAX_NAME_CHARS) {
      throw new StoreError(`Name must be 2–${MAX_NAME_CHARS} characters.`)
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
      throw new StoreError('A valid email is required.')
    }
    if (this.emailExists(email)) throw new StoreError('An account with that email already exists.', 409)
    if (!USER_ROLES.includes(input.role)) {
      throw new StoreError('Invalid role.')
    }

    let borrowerId: number | null = input.borrowerId ?? null
    if (input.role === 'customer') {
      if (borrowerId === null) {
        throw new StoreError('Customer accounts must be linked to a borrower.')
      }
      if (!this.borrowers.some((borrower) => borrower.id === borrowerId)) {
        throw new StoreError('Linked borrower was not found.', 404)
      }
    } else {
      borrowerId = null
    }

    const user: UserRecord = {
      id: this.nextUserId++,
      email,
      name,
      role: input.role,
      borrowerId,
      passwordHash: input.passwordHash,
      createdAt: nowIso(),
      lastLoginAt: null,
      lastLoginFingerprint: null,
      failedAttempts: 0,
      lockedUntil: null,
    }
    this.users.push(user)
    this.persist()
    return this.toUserSummary(user)
  }

  bootstrapAdmin(input: { name: string; email: string; passwordHash: string }): UserSummary {
    if (this.users.length > 0) {
      throw new StoreError('An administrator account already exists.', 409)
    }
    const created = this.createUser({
      name: input.name,
      email: input.email,
      passwordHash: input.passwordHash,
      role: 'admin',
    })
    this.audit({
      actorRole: 'system',
      actorEmail: created.email,
      action: 'auth.bootstrap',
      target: `user:${created.id}`,
      detail: 'First administrator account created via bootstrap.',
      ipHash: 'system',
    })
    return created
  }

  /** Verifies credentials, applies lockout policy, and records login telemetry. */
  authenticate(input: {
    email: string
    password: string
    fingerprint: string
    ipHash: string
  }):
    | { ok: true; user: UserSummary; unusual: boolean }
    | { ok: false; reason: 'invalid' | 'locked'; lockedUntil?: string } {
    const email = input.email.trim().toLowerCase()
    const user = this.users.find((entry) => entry.email === email)

    if (!user) {
      // Burn the same scrypt cost as a real password check so attackers cannot
      // enumerate accounts by timing the response.
      verifyPassword(input.password, UNKNOWN_ACCOUNT_HASH)
      this.audit({
        actorRole: 'anonymous',
        actorEmail: email || 'unknown',
        action: 'auth.login_failed',
        target: 'session',
        detail: 'Login attempt for an unknown account.',
        ipHash: input.ipHash,
      })
      return { ok: false, reason: 'invalid' }
    }

    const passwordValid = verifyPassword(input.password, user.passwordHash)
    const currentlyLocked =
      Boolean(user.lockedUntil) && new Date(user.lockedUntil as string).getTime() > Date.now()

    if (currentlyLocked) {
      this.audit({
        actorId: user.id,
        actorRole: user.role,
        actorEmail: user.email,
        action: 'auth.login_blocked',
        target: `user:${user.id}`,
        detail: 'Login attempted while the account was temporarily locked.',
        ipHash: input.ipHash,
      })
      // Only reveal the lock state to someone who already knows the password,
      // otherwise every locked account becomes an enumeration oracle.
      return passwordValid
        ? { ok: false, reason: 'locked', lockedUntil: user.lockedUntil as string }
        : { ok: false, reason: 'invalid' }
    }

    if (!passwordValid) {
      user.failedAttempts += 1
      let lockedUntil: string | undefined
      if (user.failedAttempts >= LOGIN_LOCK_ATTEMPTS) {
        user.lockedUntil = new Date(Date.now() + LOGIN_LOCK_MS).toISOString()
        lockedUntil = user.lockedUntil
        this.createAlert({
          type: 'repeated_failures',
          severity: 'medium',
          title: 'Repeated failed sign-ins',
          detail: `${user.email} triggered ${user.failedAttempts} consecutive failed sign-ins and was locked for 15 minutes.`,
          borrowerId: user.borrowerId,
          loanIds: [],
          dedupeKey: `repeated_failures:${user.id}`,
        })
      }
      this.audit({
        actorId: user.id,
        actorRole: user.role,
        actorEmail: user.email,
        action: 'auth.login_failed',
        target: `user:${user.id}`,
        detail: `Invalid password (attempt ${user.failedAttempts}).`,
        ipHash: input.ipHash,
      })
      return { ok: false, reason: lockedUntil ? 'locked' : 'invalid', lockedUntil }
    }

    const unusual =
      user.lastLoginFingerprint !== null && user.lastLoginFingerprint !== input.fingerprint

    user.failedAttempts = 0
    user.lockedUntil = null
    user.lastLoginAt = nowIso()
    user.lastLoginFingerprint = input.fingerprint

    this.audit({
      actorId: user.id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'auth.login',
      target: `user:${user.id}`,
      detail: unusual ? 'Successful sign-in from a new device or network.' : 'Successful sign-in.',
      ipHash: input.ipHash,
    })

    if (unusual) {
      this.createAlert({
        type: 'unusual_login',
        severity: 'high',
        title: 'Sign-in from a new device or network',
        detail: `${user.email} signed in from a fingerprint that has not been seen before.`,
        borrowerId: user.borrowerId,
        loanIds: [],
        dedupeKey: `unusual_login:${user.id}:${input.fingerprint}`,
      })
    }

    return { ok: true, user: this.toUserSummary(user), unusual }
  }

  /** Verifies the current password before replacing the stored scrypt hash. */
  changePassword(input: {
    userId: number
    currentPassword: string
    newPasswordHash: string
    ipHash: string
  }): void {
    const user = this.users.find((entry) => entry.id === input.userId)
    if (!user) throw new StoreError('Account not found.', 404)
    if (!verifyPassword(input.currentPassword, user.passwordHash)) {
      this.audit({
        actorId: user.id,
        actorRole: user.role,
        actorEmail: user.email,
        action: 'auth.password_change_failed',
        target: `user:${user.id}`,
        detail: 'Password change rejected: current password did not match.',
        ipHash: input.ipHash,
      })
      throw new StoreError('Your current password is incorrect.', 400)
    }

    user.passwordHash = input.newPasswordHash
    user.failedAttempts = 0
    user.lockedUntil = null
    this.audit({
      actorId: user.id,
      actorRole: user.role,
      actorEmail: user.email,
      action: 'auth.password_changed',
      target: `user:${user.id}`,
      detail: 'Password changed from the account settings screen.',
      ipHash: input.ipHash,
    })
    this.persist()
  }

  audit(input: {
    actorId?: number | null
    actorEmail?: string
    actorRole?: UserRole | 'system' | 'anonymous'
    action: string
    target: string
    detail: string
    ipHash: string
  }): void {
    const record: AuditRecord = {
      id: this.nextAuditId++,
      actorId: input.actorId ?? null,
      actorEmail: (input.actorEmail || 'system').slice(0, 254),
      actorRole: input.actorRole ?? 'system',
      action: input.action.slice(0, 80),
      target: input.target.slice(0, 160),
      detail: this.redactForLog(input.detail),
      ipHash: input.ipHash.slice(0, 40),
      at: nowIso(),
    }
    this.auditLogs.push(record)
    this.appendAuditHistory(record)
    if (this.auditLogs.length > MAX_AUDIT_ROWS) {
      this.auditLogs.splice(0, this.auditLogs.length - MAX_AUDIT_ROWS)
    }
    this.persist()
  }

  listAudit(limit = 50): AuditLogRow[] {
    return [...this.auditLogs]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, Math.max(1, Math.min(limit, 200)))
  }

  /** Best-effort PII scrub for free-text log fields. */
  private redactForLog(value: string): string {
    return redactPII(value).text.slice(0, 1000)
  }

  /* ---------------------------------------------------------------- */
  /* Fraud detection & manual review                                  */
  /* ---------------------------------------------------------------- */

  createAlert(input: {
    type: FraudAlertType
    severity: FraudAlertSeverity
    title: string
    detail: string
    borrowerId?: number | null
    loanIds?: number[]
    dedupeKey: string
  }): FraudAlertRow {
    const dedupeWindowStart = Date.now() - 24 * 60 * 60 * 1000
    const existing = this.fraudAlerts.find(
      (alert) =>
        alert.dedupeKey === input.dedupeKey &&
        alert.status !== 'cleared' &&
        new Date(alert.createdAt).getTime() >= dedupeWindowStart,
    )
    if (existing) return existing

    const alert: FraudAlertRecord = {
      id: this.nextAlertId++,
      type: input.type,
      severity: input.severity,
      title: input.title.slice(0, 160),
      detail: this.redactForLog(input.detail),
      borrowerId: input.borrowerId ?? null,
      loanIds: input.loanIds ?? [],
      status: 'open',
      createdAt: nowIso(),
      acknowledgedBy: null,
      acknowledgedAt: null,
      dedupeKey: input.dedupeKey,
    }
    this.fraudAlerts.push(alert)
    this.appendAlertHistory(alert)
    if (this.fraudAlerts.length > MAX_ALERTS) {
      this.fraudAlerts.splice(0, this.fraudAlerts.length - MAX_ALERTS)
    }
    this.persist()
    return alert
  }

  flagManualReview(loanId: number, reason: string): void {
    const loan = this.loans.find((entry) => entry.id === loanId)
    if (!loan) return
    loan.manualReview = true
    const clean = this.redactForLog(reason).slice(0, 160)
    if (!loan.riskFlags.includes(clean)) loan.riskFlags.push(clean)
    this.persist()
  }

  listFraudAlerts(limit = 50): FraudAlertRow[] {
    return [...this.fraudAlerts]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.max(1, Math.min(limit, 200)))
  }

  acknowledgeAlert(alertId: number, actorEmail: string): FraudAlertRow {
    const alert = this.fraudAlerts.find((entry) => entry.id === alertId)
    if (!alert) throw new StoreError('Alert not found.', 404)
    alert.status = 'cleared'
    alert.acknowledgedBy = actorEmail
    alert.acknowledgedAt = nowIso()
    this.persist()
    return alert
  }

  getFraudSummary(): FraudSummary {
    const alerts = this.listFraudAlerts(100)
    return {
      alerts,
      openCount: alerts.filter((alert) => alert.status === 'open').length,
      criticalCount: alerts.filter(
        (alert) => alert.status === 'open' && alert.severity === 'critical',
      ).length,
      manualReviewLoans: this.loans.filter((loan) => loan.manualReview).length,
      audit: this.listAudit(40),
    }
  }

  getDashboardData(): DashboardData {
    const started = performance.now()
    const borrowerById = new Map<number, BorrowerRecord>(
      this.borrowers.map((b) => [b.id, b]),
    )

    const paidByLoan = new Map<number, { total: number; count: number }>()
    for (const payment of this.payments) {
      const entry = paidByLoan.get(payment.loanId) ?? { total: 0, count: 0 }
      entry.total += payment.amount
      entry.count += 1
      paidByLoan.set(payment.loanId, entry)
    }

    const docsByLoan = new Map<number, number>()
    for (const doc of this.documents) {
      docsByLoan.set(doc.loanId, (docsByLoan.get(doc.loanId) ?? 0) + 1)
    }

    const sortedLoans = [...this.loans].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    )

    const loanList: LoanRow[] = sortedLoans.map((loan) => {
      const borrower = borrowerById.get(loan.borrowerId)
      const monthly = monthlyPayment(loan.principal, loan.interestRate, loan.termMonths)
      const totalDue = monthly * loan.termMonths
      const paidEntry = paidByLoan.get(loan.id) ?? { total: 0, count: 0 }
      const outstanding =
        loan.status === 'active' || loan.status === 'defaulted'
          ? Math.max(0, totalDue - paidEntry.total)
          : 0

      return {
        id: loan.id,
        borrowerId: loan.borrowerId,
        productId: loan.productId ?? null,
        borrowerName: borrower?.fullName ?? 'Unknown borrower',
        borrowerEmail: borrower?.email ?? '',
        borrowerPhone: borrower?.phone ?? null,
        creditScore: borrower?.creditScore ?? null,
        monthlyIncome: borrower?.monthlyIncome ?? null,
        principal: loan.principal,
        interestRate: loan.interestRate,
        termMonths: loan.termMonths,
        purpose: loan.purpose,
        status: loan.status,
        startDate: loan.startDate,
        createdAt: loan.createdAt,
        monthlyPayment: monthly,
        totalDue,
        totalPaid: paidEntry.total,
        outstanding,
        paymentsCount: paidEntry.count,
        documentsCount: docsByLoan.get(loan.id) ?? 0,
        manualReview: loan.manualReview,
        riskFlags: [...loan.riskFlags],
      }
    })

    const loanById = new Map<number, LoanRow>(loanList.map((l) => [l.id, l]))

    const paymentList: PaymentRow[] = [...this.payments]
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt))
      .map((payment) => ({
        id: payment.id,
        loanId: payment.loanId,
        borrowerName: loanById.get(payment.loanId)?.borrowerName ?? 'Unknown',
        amount: payment.amount,
        method: payment.method,
        note: payment.note,
        paidAt: payment.paidAt,
      }))

    const documentList: DocumentRow[] = [...this.documents]
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      .map(serializeDocument)

    const statusCounts: Record<LoanStatus, number> = {
      pending: 0,
      active: 0,
      paid: 0,
      defaulted: 0,
      rejected: 0,
    }
    for (const loan of loanList) {
      statusCounts[loan.status] += 1
    }

    const disbursed = loanList.filter(
      (loan) =>
        loan.status === 'active' ||
        loan.status === 'paid' ||
        loan.status === 'defaulted',
    )
    const totalDisbursed = disbursed.reduce((sum, loan) => sum + loan.principal, 0)
    const outstandingTotal = loanList.reduce((sum, loan) => sum + loan.outstanding, 0)
    const collectedTotal = paymentList.reduce((sum, p) => sum + p.amount, 0)
    const avgRate = disbursed.length
      ? disbursed.reduce((sum, loan) => sum + loan.interestRate, 0) / disbursed.length
      : 0
    const defaultRate = disbursed.length
      ? (statusCounts.defaulted / disbursed.length) * 100
      : 0

    const now = new Date()
    const collectionsByMonth: { month: string; amount: number }[] = []
    for (let offset = 0; offset < 6; offset++) {
      const { year, month } = monthShift(now, -(5 - offset))
      const label = new Date(Date.UTC(year, month, 1)).toLocaleString('en-US', {
        month: 'short',
        timeZone: 'UTC',
      })
      let monthSum = 0
      for (const payment of this.payments) {
        const dt = new Date(payment.paidAt)
        if (dt.getUTCFullYear() === year && dt.getUTCMonth() === month) {
          monthSum += payment.amount
        }
      }
      collectionsByMonth.push({
        month: label,
        amount: Math.round(monthSum * 100) / 100,
      })
    }

    const borrowers: BorrowerOption[] = [...this.borrowers]
      .sort((a, b) => a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase()))
      .map((b) => ({
        id: b.id,
        fullName: b.fullName,
        email: b.email,
        creditScore: b.creditScore,
      }))

    const dbLatencyMs = Math.max(1, Math.round(performance.now() - started))

    return {
      loans: loanList,
      payments: paymentList,
      documents: documentList,
      borrowers,
      stats: {
        totalDisbursed,
        outstanding: outstandingTotal,
        collected: collectedTotal,
        activeCount: statusCounts.active,
        pendingCount: statusCounts.pending,
        defaultRate,
        avgRate,
        borrowerCount: this.borrowers.length,
      },
      statusCounts,
      collectionsByMonth,
      system: {
        dbLatencyMs,
        nodeVersion: `Node ${process.version}`,
        region: 'local',
        storageMode: 'local',
      },
      updatedAt: new Date().toISOString(),
    }
  }

  /**
   * Returns dashboard data scoped to the caller's role. Customers only ever
   * receive their own loans, payments and documents; compliance flags are
   * hidden from them so officer alerts stay silent.
   */
  getDashboardDataFor(scope: { role: UserRole; borrowerId: number | null }): DashboardData {
    const data = this.getDashboardData()
    if (scope.role !== 'customer') return data

    const borrowerId = scope.borrowerId
    const loans =
      borrowerId === null
        ? []
        : data.loans
            .filter((loan) => loan.borrowerId === borrowerId)
            .map((loan) => ({ ...loan, manualReview: false, riskFlags: [] }))

    const loanIds = new Set(loans.map((loan) => loan.id))
    const payments = data.payments.filter((payment) => loanIds.has(payment.loanId))
    const documents = data.documents.filter((document) => loanIds.has(document.loanId))
    const borrowers =
      borrowerId === null ? [] : data.borrowers.filter((borrower) => borrower.id === borrowerId)

    const statusCounts: Record<LoanStatus, number> = {
      pending: 0,
      active: 0,
      paid: 0,
      defaulted: 0,
      rejected: 0,
    }
    for (const loan of loans) statusCounts[loan.status] += 1

    const disbursed = loans.filter(
      (loan) =>
        loan.status === 'active' || loan.status === 'paid' || loan.status === 'defaulted',
    )
    const totalDisbursed = disbursed.reduce((sum, loan) => sum + loan.principal, 0)
    const outstanding = loans.reduce((sum, loan) => sum + loan.outstanding, 0)
    const collected = payments.reduce((sum, payment) => sum + payment.amount, 0)
    const avgRate = disbursed.length
      ? disbursed.reduce((sum, loan) => sum + loan.interestRate, 0) / disbursed.length
      : 0
    const defaultRate = disbursed.length
      ? (statusCounts.defaulted / disbursed.length) * 100
      : 0

    const now = new Date()
    const collectionsByMonth: { month: string; amount: number }[] = []
    for (let offset = 0; offset < 6; offset += 1) {
      const { year, month } = monthShift(now, -(5 - offset))
      const label = new Date(Date.UTC(year, month, 1)).toLocaleString('en-US', {
        month: 'short',
        timeZone: 'UTC',
      })
      let monthSum = 0
      for (const payment of payments) {
        const dt = new Date(payment.paidAt)
        if (dt.getUTCFullYear() === year && dt.getUTCMonth() === month) monthSum += payment.amount
      }
      collectionsByMonth.push({ month: label, amount: Math.round(monthSum * 100) / 100 })
    }

    return {
      loans,
      payments,
      documents,
      borrowers,
      stats: {
        totalDisbursed,
        outstanding,
        collected,
        activeCount: statusCounts.active,
        pendingCount: statusCounts.pending,
        defaultRate,
        avgRate,
        borrowerCount: borrowers.length,
      },
      statusCounts,
      collectionsByMonth,
      system: data.system,
      updatedAt: data.updatedAt,
    }
  }

  getLoanById(loanId: number): LoanRow | null {
    return this.getDashboardData().loans.find((loan) => loan.id === loanId) ?? null
  }

  /* ---------------------------------------------------------------- */
  /* Notifications                                                     */
  /* ---------------------------------------------------------------- */

  private addNotification(input: {
    userId?: number | null
    borrowerId?: number | null
    title: string
    message: string
    category: NotificationCategory
    severity?: NotificationRow['severity']
    link?: string | null
  }): NotificationRow {
    const title = input.title.trim().slice(0, 160)
    const message = input.message.trim().slice(0, 500)
    if (!title) throw new StoreError('Notification title is required.')

    const notification: NotificationRow = {
      id: this.nextNotificationId++,
      userId: input.userId ?? null,
      borrowerId: input.borrowerId ?? null,
      title,
      message,
      category: input.category,
      severity: input.severity ?? 'info',
      read: false,
      createdAt: nowIso(),
      readAt: null,
      link: input.link ?? null,
    }
    this.notifications.push(notification)
    if (this.notifications.length > 500) {
      this.notifications.splice(0, this.notifications.length - 500)
    }
    return notification
  }

  /** Sends a notification to the borrower who owns a loan, if they have an account. */
  private notifyLoanBorrower(
    loanId: number,
    input: Omit<Parameters<LedgerStore['addNotification']>[0], 'borrowerId' | 'userId'>,
  ): void {
    const loan = this.loans.find((entry) => entry.id === loanId)
    if (!loan) return
    const account = this.users.find((user) => user.borrowerId === loan.borrowerId)
    this.addNotification({
      ...input,
      userId: account?.id ?? null,
      borrowerId: loan.borrowerId,
      link: input.link ?? `/loans?loan=${loanId}`,
    })
  }

  createNotification(input: Parameters<LedgerStore['addNotification']>[0]): NotificationRow {
    const notification = this.addNotification(input)
    this.persist()
    return notification
  }

  /** Customers see only their own notifications; staff see staff-wide ones. */
  listNotifications(scope: { userId?: number | null; borrowerId?: number | null }): NotificationRow[] {
    return this.notifications
      .filter((notification) => {
        if (typeof scope.borrowerId === 'number') {
          return notification.borrowerId === scope.borrowerId
        }
        if (typeof scope.userId === 'number') {
          return (
            notification.userId === scope.userId || (notification.userId === null && notification.borrowerId === null)
          )
        }
        return false
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 100)
  }

  unreadNotificationCount(scope: { userId?: number | null; borrowerId?: number | null }): number {
    return this.listNotifications(scope).filter((notification) => !notification.read).length
  }

  markNotificationRead(id: number, scope: { userId?: number | null; borrowerId?: number | null }): boolean {
    const notification = this.listNotifications(scope).find((entry) => entry.id === id)
    if (!notification || notification.read) return false
    notification.read = true
    notification.readAt = nowIso()
    this.persist()
    return true
  }

  markAllNotificationsRead(scope: { userId?: number | null; borrowerId?: number | null }): number {
    let count = 0
    for (const notification of this.listNotifications(scope)) {
      if (!notification.read) {
        notification.read = true
        notification.readAt = nowIso()
        count++
      }
    }
    if (count > 0) this.persist()
    return count
  }

  /* ---------------------------------------------------------------- */
  /* Disbursement                                                      */
  /* ---------------------------------------------------------------- */

  createDisbursement(input: {
    loanId: number
    approvedBy: string
    referenceNumber?: string
    disbursementDate?: string
    disbursedAmount?: number
  }): DisbursementRow {
    const loan = this.loans.find((entry) => entry.id === input.loanId)
    if (!loan) throw new StoreError('Loan not found.', 404)
    if (loan.status !== 'active') {
      throw new StoreError('Only an approved, active loan can be disbursed.')
    }
    if (this.disbursements.some((entry) => entry.loanId === loan.id)) {
      throw new StoreError('This loan has already been disbursed.', 409)
    }

    const amount =
      input.disbursedAmount === undefined ? loan.principal : Math.round(Number(input.disbursedAmount) * 100) / 100
    if (!Number.isFinite(amount) || amount <= 0 || amount > loan.principal + 0.01) {
      throw new StoreError('Disbursed amount must be positive and cannot exceed the sanctioned amount.')
    }

    const reference = (input.referenceNumber || '').trim().slice(0, 80)
    const record: DisbursementRow = {
      id: this.nextDisbursementId++,
      loanId: loan.id,
      borrowerId: loan.borrowerId,
      loanAccountNumber: `LN-${new Date().getFullYear()}-${String(this.nextDisbursementId - 1).padStart(6, '0')}`,
      sanctionedAmount: loan.principal,
      disbursedAmount: amount,
      interestRate: loan.interestRate,
      tenureMonths: loan.termMonths,
      emi: Math.round(monthlyPayment(loan.principal, loan.interestRate, loan.termMonths) * 100) / 100,
      referenceNumber: reference || `auto-${this.nextDisbursementId - 1}`,
      disbursementDate: (input.disbursementDate || '').trim() || nowIso(),
      approvedBy: input.approvedBy.trim() || 'system',
      createdAt: nowIso(),
      schedule: amortizationSchedule(loan.principal, loan.interestRate, loan.termMonths),
    }
    this.disbursements.push(record)
    loan.startDate = loan.startDate ?? record.disbursementDate

    this.notifyLoanBorrower(loan.id, {
      title: 'Loan disbursed',
      message: `Loan account ${record.loanAccountNumber} has been disbursed. Your EMI is ₹${record.emi.toLocaleString('en-IN')}.`,
      category: 'disbursement',
      severity: 'success',
      link: '/loans',
    })
    this.persist()
    return record
  }

  listDisbursements(borrowerId?: number | null): DisbursementRow[] {
    return this.disbursements
      .filter((entry) => typeof borrowerId !== 'number' || entry.borrowerId === borrowerId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((entry) => ({ ...entry, schedule: [...entry.schedule] }))
  }

  getDisbursementByLoan(loanId: number): DisbursementRow | null {
    const entry = this.disbursements.find((record) => record.loanId === loanId)
    return entry ? { ...entry, schedule: [...entry.schedule] } : null
  }

  createLoan(payload: {
    borrowerId?: string | number
    newBorrower?: {
      fullName?: string
      email?: string
      phone?: string
      creditScore?: string | number
      monthlyIncome?: string | number
    }
    productId?: string
    principal: string | number
    interestRate?: string | number
    termMonths: string | number
    purpose?: string
  }): { id: number; status: LoanStatus } {
    const product = payload.productId ? getLoanProduct(payload.productId) : null
    if (payload.productId && !product) {
      throw new StoreError('Unknown loan product.')
    }
    if (payload.interestRate === undefined && !product) {
      throw new StoreError('Interest rate is required when no product is selected.')
    }

    const principal = Number(payload.principal)
    const interestRate = Number(
      payload.interestRate ?? (product ? (product.rateMin + product.rateMax) / 2 : 0),
    )
    const termMonths = Number.parseInt(String(payload.termMonths), 10)

    if (!Number.isFinite(principal) || !Number.isFinite(interestRate) || !Number.isFinite(termMonths)) {
      throw new StoreError('Principal, interest rate, and term must be valid numbers.')
    }
    if (principal < 1000) {
      throw new StoreError('Loan amount must be at least ₹1,000.')
    }
    if (principal > MAX_PRINCIPAL) {
      throw new StoreError('Loan amount exceeds the maximum supported value.')
    }
    if (interestRate < 0 || interestRate > 100) {
      throw new StoreError('Annual interest rate must be between 0% and 100%.')
    }
    if (termMonths < 1 || termMonths > 360) {
      throw new StoreError('Term must be between 1 and 360 months.')
    }
    if (product) {
      if (principal < product.amountMin || principal > product.amountMax) {
        throw new StoreError(
          `${product.name} amount must be between ₹${product.amountMin.toLocaleString('en-IN')} and ₹${product.amountMax.toLocaleString('en-IN')}.`,
        )
      }
      if (termMonths < product.tenureMin || termMonths > product.tenureMax) {
        throw new StoreError(
          `${product.name} tenure must be between ${product.tenureMin} and ${product.tenureMax} months.`,
        )
      }
      if (
        payload.interestRate !== undefined &&
        (interestRate < product.rateMin || interestRate > product.rateMax)
      ) {
        throw new StoreError(
          `${product.name} interest rate must be between ${product.rateMin}% and ${product.rateMax}%.`,
        )
      }
    }
    const purpose = (payload.purpose || '').trim()
    if (purpose.length > MAX_PURPOSE_CHARS) {
      throw new StoreError(`Loan purpose must be ${MAX_PURPOSE_CHARS} characters or fewer.`)
    }

    const borrowerId = this.resolveOrCreateBorrower(payload)
    const loan: LoanRecord = {
      id: this.nextLoanId++,
      borrowerId,
      productId: product?.id ?? null,
      principal: Math.round(principal * 100) / 100,
      interestRate: Math.round(interestRate * 1000) / 1000,
      termMonths,
      purpose: purpose || product?.name || null,
      status: 'pending',
      startDate: null,
      createdAt: new Date().toISOString(),
      manualReview: false,
      riskFlags: [],
    }
    this.loans.push(loan)

    // Fraud signal: several applications from the same borrower in a short
    // window are routed to manual review and raised silently to officers.
    const windowStart = Date.now() - RAPID_REQUEST_WINDOW_MS
    const recentApplications = this.loans.filter(
      (entry) =>
        entry.borrowerId === borrowerId &&
        new Date(entry.createdAt).getTime() >= windowStart,
    )
    if (recentApplications.length >= RAPID_REQUEST_THRESHOLD) {
      const loanIds = recentApplications.map((entry) => entry.id)
      for (const id of loanIds) {
        this.flagManualReview(id, 'Rapid successive loan applications')
      }
      this.createAlert({
        type: 'rapid_requests',
        severity: 'high',
        title: 'Rapid loan application burst',
        detail: `${recentApplications.length} applications were submitted by the same borrower within 10 minutes.`,
        borrowerId,
        loanIds,
        dedupeKey: `rapid_requests:${borrowerId}:${loanIds[0]}`,
      })
    }

    this.notifyLoanBorrower(loan.id, {
      title: 'Application submitted',
      message: `Your ${product?.name ?? 'loan'} application for ₹${loan.principal.toLocaleString('en-IN')} was received. Reference #${loan.id}.`,
      category: 'application',
      link: '/loans',
    })
    this.persist()
    return { id: loan.id, status: loan.status }
  }

  private resolveOrCreateBorrower(payload: {
    borrowerId?: string | number
    newBorrower?: {
      fullName?: string
      email?: string
      phone?: string
      creditScore?: string | number
      monthlyIncome?: string | number
    }
  }): number {
    if (payload.borrowerId !== undefined && payload.borrowerId !== '') {
      const id = Number(payload.borrowerId)
      const existing = this.borrowers.find((b) => b.id === id)
      if (!existing) {
        throw new StoreError('Selected borrower was not found.', 404)
      }
      return existing.id
    }

    const nb = payload.newBorrower
    if (!nb || typeof nb !== 'object') {
      throw new StoreError('Please select an existing borrower or provide new borrower details.')
    }

    const fullName = String(nb.fullName || '').trim()
    const email = String(nb.email || '').trim().toLowerCase()
    const phone = String(nb.phone || '').trim()
    if (fullName.length < 2 || fullName.length > MAX_NAME_CHARS) {
      throw new StoreError(`Borrower full name must be 2–${MAX_NAME_CHARS} characters.`)
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) {
      throw new StoreError('Borrower email is not valid.')
    }
    if (phone.length > 40) {
      throw new StoreError('Borrower phone number is too long.')
    }

    const existingByEmail = this.borrowers.find((b) => b.email.toLowerCase() === email)
    if (existingByEmail) {
      return existingByEmail.id
    }

    let creditScore: number | null = null
    if (nb.creditScore !== undefined && nb.creditScore !== null && nb.creditScore !== '') {
      creditScore = Number.parseInt(String(nb.creditScore), 10)
      if (!Number.isFinite(creditScore) || creditScore < 300 || creditScore > 900) {
        throw new StoreError('Credit score must be between 300 and 900.')
      }
    }

    let monthlyIncome: number | null = null
    if (nb.monthlyIncome !== undefined && nb.monthlyIncome !== null && nb.monthlyIncome !== '') {
      monthlyIncome = Number(nb.monthlyIncome)
      if (!Number.isFinite(monthlyIncome) || monthlyIncome < 0) {
        throw new StoreError('Monthly income cannot be negative.')
      }
    }

    const created: BorrowerRecord = {
      id: this.nextBorrowerId++,
      fullName,
      email,
      phone: phone || null,
      creditScore,
      monthlyIncome,
      createdAt: new Date().toISOString(),
    }
    this.borrowers.push(created)
    return created.id
  }

  updateLoanStatus(
    loanId: number,
    action: 'approve' | 'reject' | 'default' | 'reactivate',
  ): { id: number; status: LoanStatus } {
    const loan = this.loans.find((l) => l.id === loanId)
    if (!loan) {
      throw new StoreError('Loan not found.', 404)
    }

    if (action === 'approve') {
      if (loan.status !== 'pending') {
        throw new StoreError('Only pending loans can be approved.')
      }
      loan.status = 'active'
      loan.startDate = loan.startDate ?? new Date().toISOString()
    } else if (action === 'reject') {
      if (loan.status !== 'pending') {
        throw new StoreError('Only pending loans can be rejected.')
      }
      loan.status = 'rejected'
    } else if (action === 'default') {
      if (loan.status !== 'active') {
        throw new StoreError('Only active loans can be marked as defaulted.')
      }
      loan.status = 'defaulted'
    } else if (action === 'reactivate') {
      if (loan.status !== 'defaulted') {
        throw new StoreError('Only defaulted loans can be reactivated.')
      }
      loan.status = 'active'
    } else {
      throw new StoreError('Unsupported loan status action.')
    }

    const statusText: Record<typeof action, string> = {
      approve: 'approved',
      reject: 'rejected',
      default: 'marked as overdue',
      reactivate: 'reactivated',
    }
    this.notifyLoanBorrower(loanId, {
      title: 'Loan status updated',
      message: `Loan #${loanId} was ${statusText[action]}.`,
      category: action === 'approve' ? 'approval' : 'application',
      severity: action === 'reject' || action === 'default' ? 'warning' : 'success',
    })
    this.persist()
    return { id: loan.id, status: loan.status }
  }

  listLoanPayments(loanId: number): PaymentRow[] {
    const loan = this.loans.find((l) => l.id === loanId)
    if (!loan) throw new StoreError('Loan not found.', 404)
    const borrower = this.borrowers.find((entry) => entry.id === loan.borrowerId)
    return this.payments
      .filter((payment) => payment.loanId === loanId)
      .sort((a, b) => a.paidAt.localeCompare(b.paidAt))
      .map((payment) => ({
        id: payment.id,
        loanId: payment.loanId,
        borrowerName: borrower?.fullName ?? 'Unknown borrower',
        amount: payment.amount,
        method: payment.method,
        note: payment.note,
        paidAt: payment.paidAt,
      }))
  }

  recordPayment(
    loanId: number,
    amount: number,
    method: string,
    note?: string,
  ): {
    payment: Omit<PaymentRow, 'borrowerName'>
    loanStatus: LoanStatus
    paidOff: boolean
    remainingBalance: number
  } {
    const loan = this.loans.find((l) => l.id === loanId)
    if (!loan) {
      throw new StoreError('Loan not found.', 404)
    }
    if (loan.status !== 'active' && loan.status !== 'defaulted') {
      throw new StoreError('Payments can only be recorded for active or defaulted loans.')
    }
    if (!PAYMENT_METHODS.has(method)) {
      throw new StoreError('Unsupported payment method.')
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new StoreError('Payment amount must be greater than zero.')
    }

    const roundedAmount = Math.round(amount * 100) / 100
    if (roundedAmount <= 0) {
      throw new StoreError('Payment amount must be at least ₹0.01.')
    }
    const cleanNote = (note || '').trim()
    if (cleanNote.length > MAX_PAYMENT_NOTE_CHARS) {
      throw new StoreError(`Payment note must be ${MAX_PAYMENT_NOTE_CHARS} characters or fewer.`)
    }

    const priorPaid = this.payments
      .filter((p) => p.loanId === loanId)
      .reduce((sum, p) => sum + p.amount, 0)
    const monthly = monthlyPayment(loan.principal, loan.interestRate, loan.termMonths)
    const totalDue = monthly * loan.termMonths
    const remainingBefore = Math.max(0, totalDue - priorPaid)

    if (remainingBefore > 0 && roundedAmount > remainingBefore + 0.01) {
      throw new StoreError(
        `Payment exceeds remaining balance (₹${inrPrecise.format(remainingBefore)}). Use full remaining balance instead.`,
      )
    }

    const payment: PaymentRecord = {
      id: this.nextPaymentId++,
      loanId,
      amount: roundedAmount,
      method,
      note: cleanNote || null,
      paidAt: new Date().toISOString(),
    }
    this.payments.push(payment)

    const newTotalPaid = priorPaid + roundedAmount
    const paidOff = newTotalPaid >= totalDue - 0.01
    if (paidOff) {
      loan.status = 'paid'
    }

    this.notifyLoanBorrower(loanId, {
      title: paidOff ? 'Loan closed' : 'Payment recorded',
      message: `A payment of ₹${roundedAmount.toLocaleString('en-IN')} was recorded against loan #${loanId}.${paidOff ? ' The loan is now fully repaid.' : ''}`,
      category: 'payment',
      severity: 'success',
      link: '/payments',
    })
    this.persist()
    return {
      payment: {
        id: payment.id,
        loanId: payment.loanId,
        amount: payment.amount,
        method: payment.method,
        note: payment.note,
        paidAt: payment.paidAt,
      },
      loanStatus: loan.status,
      paidOff,
      remainingBalance: Math.round(Math.max(0, totalDue - newTotalPaid) * 100) / 100,
    }
  }

  /**
   * Check whether a gateway payment was already recorded. Ledgerly keeps the
   * gateway payment id inside the payment note so callback retries cannot
   * credit the same Razorpay payment twice.
   */
  hasPaymentReference(marker: string): boolean {
    if (!marker) return false
    return this.payments.some((payment) => (payment.note ?? '').includes(marker))
  }

  findPaymentIdByGatewayReference(gatewayPaymentId: string): number | null {
    if (!gatewayPaymentId) return null
    const marker = `[rzp:${gatewayPaymentId}]`
    return this.payments.find((payment) => (payment.note ?? '').includes(marker))?.id ?? null
  }

  /* ---------------------------------------------------------------- */
  /* Gateway payment transactions, webhooks and refunds                */
  /* ---------------------------------------------------------------- */

  private toTransactionRow(record: PaymentTransactionRecord): PaymentTransactionRow {
    const borrower = this.borrowers.find((entry) => entry.id === record.borrowerId)
    return {
      ...record,
      borrowerName: borrower?.fullName ?? 'Unknown borrower',
      borrowerEmail: borrower?.email ?? '',
      refundedAmount: Math.round(record.refundedAmount * 100) / 100,
    }
  }

  createPaymentTransaction(input: {
    loanId: number
    amount: number
    currency?: string
    orderId?: string | null
    method?: string | null
  }): PaymentTransactionRow {
    const loan = this.loans.find((entry) => entry.id === input.loanId)
    if (!loan) throw new StoreError('Loan not found.', 404)
    const now = nowIso()
    const record: PaymentTransactionRecord = {
      id: this.nextTransactionId++,
      loanId: loan.id,
      borrowerId: loan.borrowerId,
      orderId: input.orderId ?? null,
      gatewayPaymentId: null,
      paymentId: null,
      amount: Math.round(input.amount * 100) / 100,
      currency: input.currency ?? 'INR',
      status: 'created',
      method: input.method ?? null,
      failureReason: null,
      refundId: null,
      refundedAmount: 0,
      createdAt: now,
      updatedAt: now,
      paidAt: null,
    }
    this.paymentTransactions.push(record)
    this.persist()
    return this.toTransactionRow(record)
  }

  findPaymentTransaction(input: {
    orderId?: string | null
    gatewayPaymentId?: string | null
  }): PaymentTransactionRow | null {
    const record = this.paymentTransactions.find(
      (entry) =>
        (input.orderId && entry.orderId === input.orderId) ||
        (input.gatewayPaymentId && entry.gatewayPaymentId === input.gatewayPaymentId),
    )
    return record ? this.toTransactionRow(record) : null
  }

  markPaymentTransactionPaid(input: {
    orderId: string
    gatewayPaymentId: string
    method?: string | null
    amount?: number
    paymentId?: number | null
    loanId?: number
    borrowerId?: number
  }): { transaction: PaymentTransactionRow; alreadyPaid: boolean } {
    let record =
      this.paymentTransactions.find((entry) => entry.gatewayPaymentId === input.gatewayPaymentId) ??
      this.paymentTransactions.find((entry) => entry.orderId === input.orderId)

    if (!record) {
      // A webhook can arrive before the order row is persisted. Never invent a
      // loan-less ledger entry: require the verified loan from the caller.
      if (!input.loanId || input.loanId <= 0) {
        throw new StoreError('Payment order was not recognised; no ledger entry was created.', 400)
      }
      record = {
        id: this.nextTransactionId++,
        loanId: input.loanId,
        borrowerId: input.borrowerId ?? 0,
        orderId: input.orderId,
        gatewayPaymentId: input.gatewayPaymentId,
        paymentId: input.paymentId ?? null,
        amount: Math.round((input.amount ?? 0) * 100) / 100,
        currency: 'INR',
        status: 'created',
        method: input.method ?? null,
        failureReason: null,
        refundId: null,
        refundedAmount: 0,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        paidAt: null,
      }
      this.paymentTransactions.push(record)
    }

    const alreadyPaid = record.status === 'paid' || record.status === 'refunded'
    record.gatewayPaymentId = input.gatewayPaymentId
    record.orderId = record.orderId ?? input.orderId
    if (input.paymentId) record.paymentId = input.paymentId
    if (input.method) record.method = input.method
    if (record.amount <= 0 && input.amount) record.amount = Math.round(input.amount * 100) / 100
    if (!alreadyPaid) {
      record.status = 'paid'
      record.paidAt = nowIso()
      record.updatedAt = nowIso()
      record.failureReason = null
    }
    this.persist()
    return { transaction: this.toTransactionRow(record), alreadyPaid }
  }

  markPaymentTransactionFailed(input: {
    orderId?: string | null
    gatewayPaymentId?: string | null
    reason?: string | null
  }): PaymentTransactionRow | null {
    const record = this.paymentTransactions.find(
      (entry) =>
        (input.orderId && entry.orderId === input.orderId) ||
        (input.gatewayPaymentId && entry.gatewayPaymentId === input.gatewayPaymentId),
    )
    if (!record) return null
    if (record.status === 'paid' || record.status === 'refunded') return this.toTransactionRow(record)
    record.status = 'failed'
    record.failureReason = (input.reason ?? 'Payment failed at the gateway.').slice(0, 500)
    if (input.gatewayPaymentId) record.gatewayPaymentId = input.gatewayPaymentId
    record.updatedAt = nowIso()
    this.persist()
    return this.toTransactionRow(record)
  }

  markPaymentTransactionRefunded(input: {
    gatewayPaymentId?: string | null
    orderId?: string | null
    gatewayRefundId: string
    amount?: number | null
  }): PaymentTransactionRow | null {
    const record = this.paymentTransactions.find(
      (entry) =>
        (input.gatewayPaymentId && entry.gatewayPaymentId === input.gatewayPaymentId) ||
        (input.orderId && entry.orderId === input.orderId),
    )
    if (!record) return null
    record.status = 'refunded'
    record.refundId = input.gatewayRefundId
    record.refundedAmount = Math.round(
      Math.min(record.amount, input.amount ?? record.amount) * 100,
    ) / 100
    record.updatedAt = nowIso()
    this.persist()
    return this.toTransactionRow(record)
  }

  recordPaymentWebhookEvent(eventId: string, event: string): boolean {
    if (!eventId) return false
    if (this.paymentWebhookEvents.some((entry) => entry.eventId === eventId)) return false
    this.paymentWebhookEvents.push({
      id: this.nextWebhookEventId++,
      eventId: eventId.slice(0, 200),
      event: event.slice(0, 120),
      receivedAt: nowIso(),
    })
    // Keep the dedupe window bounded; Razorpay event ids are unique forever.
    if (this.paymentWebhookEvents.length > 1000) {
      this.paymentWebhookEvents.splice(0, this.paymentWebhookEvents.length - 1000)
    }
    this.persist()
    return true
  }

  addPaymentRefund(input: {
    paymentId: number
    transactionId?: number | null
    amount: number
    reason?: string | null
    gatewayRefundId: string
    status?: string
    actorEmail: string
  }): PaymentRefundRow {
    const record: PaymentRefundRecord = {
      id: this.nextRefundId++,
      paymentId: input.paymentId,
      transactionId: input.transactionId ?? null,
      amount: Math.round(input.amount * 100) / 100,
      reason: (input.reason ?? '').trim().slice(0, 500) || null,
      gatewayRefundId: input.gatewayRefundId,
      status: input.status ?? 'processed',
      actorEmail: input.actorEmail.slice(0, 254),
      createdAt: nowIso(),
    }
    this.paymentRefunds.push(record)
    this.persist()
    return { ...record }
  }

  listPaymentRefunds(borrowerId?: number | null): PaymentRefundRow[] {
    const visibleLoanIds =
      borrowerId === undefined || borrowerId === null
        ? null
        : new Set(this.loans.filter((loan) => loan.borrowerId === borrowerId).map((loan) => loan.id))
    return [...this.paymentRefunds]
      .filter((refund) => {
        if (!visibleLoanIds) return true
        const transaction = this.paymentTransactions.find((entry) => entry.id === refund.transactionId)
        const payment = this.payments.find((entry) => entry.id === refund.paymentId)
        const loanId = transaction?.loanId ?? payment?.loanId
        return loanId !== undefined && visibleLoanIds.has(loanId)
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((refund) => ({ ...refund }))
  }

  listPaymentTransactions(filters: {
    borrowerId?: number | null
    status?: string | null
    method?: string | null
    loanId?: number | null
    from?: string | null
    to?: string | null
    q?: string | null
    limit?: number
  } = {}): PaymentTransactionRow[] {
    const query = (filters.q ?? '').trim().toLowerCase()
    const from = filters.from ? new Date(filters.from).getTime() : null
    const to = filters.to ? new Date(filters.to).getTime() + 86_400_000 : null

    return this.paymentTransactions
      .filter((entry) => {
        if (filters.borrowerId !== undefined && filters.borrowerId !== null && entry.borrowerId !== filters.borrowerId) {
          return false
        }
        if (filters.status && entry.status !== filters.status) return false
        if (filters.method && entry.method !== filters.method) return false
        if (filters.loanId && entry.loanId !== filters.loanId) return false
        const created = new Date(entry.createdAt).getTime()
        if (from !== null && created < from) return false
        if (to !== null && created >= to) return false
        if (!query) return true
        return [
          String(entry.id),
          String(entry.loanId),
          entry.orderId ?? '',
          entry.gatewayPaymentId ?? '',
          entry.method ?? '',
          entry.status,
          entry.failureReason ?? '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(query)
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, filters.limit ?? 200)
      .map((entry) => this.toTransactionRow(entry))
  }

  paymentTransactionStats(borrowerId?: number | null): PaymentTransactionStats {
    const rows = this.paymentTransactions.filter(
      (entry) => borrowerId === undefined || borrowerId === null || entry.borrowerId === borrowerId,
    )
    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
    const sum = (list: PaymentTransactionRecord[]) =>
      Math.round(list.reduce((total, entry) => total + entry.amount, 0) * 100) / 100

    const paid = rows.filter((entry) => entry.status === 'paid')
    return {
      created: rows.filter((entry) => entry.status === 'created').length,
      paid: paid.length,
      failed: rows.filter((entry) => entry.status === 'failed').length,
      refunded: rows.filter((entry) => entry.status === 'refunded').length,
      successfulAmount: sum(paid),
      failedAmount: sum(rows.filter((entry) => entry.status === 'failed')),
      refundedAmount:
        Math.round(
          rows.reduce((total, entry) => total + (entry.status === 'refunded' ? entry.refundedAmount : 0), 0) * 100,
        ) / 100,
      todayAmount: sum(
        paid.filter((entry) => entry.paidAt && new Date(entry.paidAt).getTime() >= startOfToday),
      ),
      monthAmount: sum(
        paid.filter((entry) => entry.paidAt && new Date(entry.paidAt).getTime() >= startOfMonth),
      ),
    }
  }

  getPaymentReceipt(paymentId: number): PaymentReceipt {
    const payment = this.payments.find((p) => p.id === paymentId)
    if (!payment) {
      throw new StoreError('Payment not found.', 404)
    }
    const loan = this.loans.find((l) => l.id === payment.loanId)
    if (!loan) {
      throw new StoreError('Associated loan not found.', 404)
    }
    const borrower = this.borrowers.find((b) => b.id === loan.borrowerId)
    const totalPaid = this.payments
      .filter((p) => p.loanId === loan.id)
      .reduce((sum, p) => sum + p.amount, 0)
    const monthly = monthlyPayment(loan.principal, loan.interestRate, loan.termMonths)
    const totalDue = monthly * loan.termMonths
    const marker = payment.note?.match(/\[(?:rzp|demo):([^\]]+)\]/)
    const gatewayReference = marker ? marker[1] : null
    const note = payment.note?.replace(/\s*\[(?:rzp|demo):[^\]]+\]\s*/g, ' ').trim() || null

    return {
      receiptNumber: `RCP-${String(loan.id).padStart(4, '0')}-${String(payment.id).padStart(5, '0')}`,
      paymentId: payment.id,
      loanId: loan.id,
      borrowerId: loan.borrowerId,
      borrowerName: borrower?.fullName ?? 'Unknown borrower',
      borrowerEmail: borrower?.email ?? '',
      borrowerPhone: borrower?.phone ?? null,
      amount: payment.amount,
      method: payment.method,
      note,
      gatewayReference,
      paidAt: payment.paidAt,
      loanPrincipal: loan.principal,
      loanPurpose: loan.purpose,
      interestRate: loan.interestRate,
      termMonths: loan.termMonths,
      monthlyPayment: Math.round(monthly * 100) / 100,
      totalDue: Math.round(totalDue * 100) / 100,
      totalPaid: Math.round(totalPaid * 100) / 100,
      remainingBalance: Math.round(Math.max(0, totalDue - totalPaid) * 100) / 100,
      loanStatus: loan.status,
    }
  }

  listDocuments(loanId: number): DocumentRow[] {
    const loan = this.loans.find((l) => l.id === loanId)
    if (!loan) {
      throw new StoreError('Loan not found.', 404)
    }
    return this.documents
      .filter((d) => d.loanId === loanId)
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      .map(serializeDocument)
  }

  getDocumentById(docId: number): DocumentRow | null {
    const doc = this.documents.find((d) => d.id === docId)
    return doc ? serializeDocument(doc) : null
  }

  /**
   * Staff verification of an uploaded document. Approving a document clears
   * the "missing documents" fraud alert for its loan; rejecting keeps the file
   * in the vault but marks it as unusable for underwriting.
   */
  reviewDocument(input: {
    documentId: number
    status: DocumentVerificationStatus
    note?: string | null
    reviewerEmail: string
  }): DocumentRow {
    if (input.status !== 'verified' && input.status !== 'rejected' && input.status !== 'pending') {
      throw new StoreError('Invalid verification status.')
    }
    const doc = this.documents.find((d) => d.id === input.documentId)
    if (!doc) throw new StoreError('Document not found.', 404)

    const note = (input.note ?? '').trim().slice(0, 500)
    if (input.status === 'rejected' && !note) {
      throw new StoreError('A reason is required when rejecting a document.')
    }

    doc.verificationStatus = input.status
    doc.reviewNote = note || null
    doc.reviewedBy = input.reviewerEmail.slice(0, 254)
    doc.reviewedAt = new Date().toISOString()
    if (input.status === 'rejected') {
      this.notifyLoanBorrower(doc.loanId, {
        title: 'Document needs attention',
        message: `A submitted document was not accepted: ${note}`,
        category: 'document',
        severity: 'warning',
        link: '/documents',
      })
    }
    this.persist()
    return serializeDocument(doc)
  }

  uploadDocument(input: {
    loanId: number
    fileName: string
    mimeType: string
    content: Uint8Array
    category?: string
  }): DocumentRow {
    const loan = this.loans.find((l) => l.id === input.loanId)
    if (!loan) {
      throw new StoreError('Loan not found.', 404)
    }
    const category = (input.category || 'other') as DocumentCategory
    if (!DOCUMENT_CATEGORIES.includes(category)) {
      throw new StoreError('Invalid document category.')
    }
    if (!input.content || input.content.byteLength === 0) {
      throw new StoreError('Uploaded file is empty.')
    }
    if (input.content.byteLength > MAX_UPLOAD_BYTES) {
      throw new StoreError('File exceeds maximum allowed size of 10 MB.')
    }

    const safeName = sanitizeFilename(input.fileName)
    if (!ALLOWED_EXTENSIONS.has(getExtension(safeName))) {
      throw new StoreError('Unsupported file type. Allowed: PDF, PNG, JPG, WEBP, DOCX.')
    }

    const cleanMime = input.mimeType || 'application/octet-stream'
    if (!ALLOWED_MIME_TYPES.has(cleanMime)) {
      throw new StoreError('Unsupported MIME type.')
    }

    const storedName = `loan_${input.loanId}/${crypto.randomUUID()}_${safeName}`
    const target = this.documentPath(storedName)
    try {
      writeFileAtomic(target, input.content)
    } catch {
      throw new StoreError('Could not store the uploaded document on disk.', 500)
    }
    const digest = sha256(input.content)

    const doc: DocumentRecord = {
      id: this.nextDocumentId++,
      loanId: input.loanId,
      borrowerId: loan.borrowerId,
      fileName: safeName,
      storedName,
      mimeType: cleanMime,
      sizeBytes: input.content.byteLength,
      category,
      uploadedAt: new Date().toISOString(),
      sha256: digest,
      verificationStatus: 'pending',
      reviewNote: null,
      reviewedBy: null,
      reviewedAt: null,
    }
    this.documents.push(doc)

    // Fraud signal: the exact same file (e.g. an ID proof) has already been
    // used for a different borrower. Route both accounts to manual review.
    const duplicates = this.documents.filter(
      (entry) =>
        entry.id !== doc.id &&
        entry.sha256 === digest &&
        entry.borrowerId !== loan.borrowerId,
    )
    if (duplicates.length > 0) {
      const otherLoanIds = [...new Set(duplicates.map((entry) => entry.loanId))]
      this.flagManualReview(input.loanId, 'Duplicate KYC document detected')
      for (const otherLoanId of otherLoanIds) {
        this.flagManualReview(otherLoanId, 'Duplicate KYC document detected')
      }
      this.createAlert({
        type: 'duplicate_kyc',
        severity: 'critical',
        title: 'Duplicate KYC document across borrowers',
        detail: `The same ${category} file was uploaded for borrower ${loan.borrowerId} and ${duplicates.length} other record(s).`,
        borrowerId: loan.borrowerId,
        loanIds: [input.loanId, ...otherLoanIds],
        dedupeKey: `duplicate_kyc:${digest}`,
      })
    }

    this.persist()
    return serializeDocument(doc)
  }

  downloadDocument(docId: number): {
    meta: { id: number; fileName: string; mimeType: string }
    content: Uint8Array
  } {
    const doc = this.documents.find((d) => d.id === docId)
    if (!doc) {
      throw new StoreError('Document not found.', 404)
    }
    let content: Uint8Array
    try {
      content = new Uint8Array(readFileSync(this.documentPath(doc.storedName)))
    } catch {
      throw new StoreError('Stored document file is missing.', 404)
    }
    return {
      meta: {
        id: doc.id,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
      },
      content,
    }
  }

  deleteDocument(docId: number): void {
    const index = this.documents.findIndex((d) => d.id === docId)
    if (index === -1) {
      throw new StoreError('Document not found.', 404)
    }
    const [removed] = this.documents.splice(index, 1)
    this.persist()
    try {
      unlinkSync(this.documentPath(removed.storedName))
    } catch {
      // Metadata is gone; an orphaned file is harmless and can be pruned later.
    }
  }

  assessLoan(loanId: number): RiskAssessment {
    const loan = this.loans.find((l) => l.id === loanId)
    if (!loan) {
      throw new StoreError('Loan not found.', 404)
    }

    const borrower = this.borrowers.find((b) => b.id === loan.borrowerId)
    const payments = this.payments.filter((p) => p.loanId === loanId)
    const documents = this.documents.filter((d) => d.loanId === loanId)

    const installment = monthlyPayment(loan.principal, loan.interestRate, loan.termMonths)
    const totalDue = installment * loan.termMonths
    const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0)
    const creditScore = borrower?.creditScore ?? null
    const monthlyIncome = borrower?.monthlyIncome ?? null

    let score = 48.0
    const factors: RiskAssessment['factors'] = []

    if (creditScore !== null) {
      if (creditScore >= 740) {
        score -= 18
        factors.push({ label: `Strong credit (${creditScore})`, impact: 'positive' })
      } else if (creditScore >= 670) {
        score -= 8
        factors.push({ label: `Prime credit (${creditScore})`, impact: 'positive' })
      } else if (creditScore >= 600) {
        score += 8
        factors.push({ label: `Fair credit (${creditScore})`, impact: 'neutral' })
      } else {
        score += 22
        factors.push({ label: `Subprime credit (${creditScore})`, impact: 'negative' })
      }
    } else {
      score += 10
      factors.push({ label: 'No credit score on file', impact: 'negative' })
    }

    if (monthlyIncome && monthlyIncome > 0) {
      const dtiPct = (installment / monthlyIncome) * 100
      if (dtiPct <= 20) {
        score -= 12
        factors.push({ label: `Low payment-to-income (${Math.round(dtiPct)}%)`, impact: 'positive' })
      } else if (dtiPct <= 35) {
        factors.push({ label: `Manageable DTI (${Math.round(dtiPct)}%)`, impact: 'neutral' })
      } else {
        score += 18
        factors.push({ label: `High payment-to-income (${Math.round(dtiPct)}%)`, impact: 'negative' })
      }
    } else {
      score += 6
      factors.push({ label: 'Unverified monthly income', impact: 'neutral' })
    }

    if (documents.length >= 2) {
      score -= 6
      factors.push({ label: `${documents.length} verification docs attached`, impact: 'positive' })
    } else if (documents.length === 0) {
      score += 6
      factors.push({ label: 'No supporting documents uploaded', impact: 'negative' })
    }

    if (loan.status === 'defaulted') {
      score += 28
      factors.push({ label: 'Loan currently in default', impact: 'negative' })
    } else if (payments.length > 0 && totalDue > 0) {
      const repaidPct = (totalPaid / totalDue) * 100
      if (repaidPct >= 50) {
        score -= 10
        factors.push({ label: `${Math.round(repaidPct)}% principal+interest repaid`, impact: 'positive' })
      } else {
        score -= 4
        factors.push({ label: `${payments.length} on-book payments`, impact: 'positive' })
      }
    }

    const clampedScore = Math.max(5, Math.min(95, Math.round(score)))
    let level: RiskAssessment['riskLevel']
    let recommendation: string
    if (clampedScore < 30) {
      level = 'low'
      recommendation = 'approve'
    } else if (clampedScore < 55) {
      level = 'moderate'
      recommendation = 'approve with standard terms'
    } else if (clampedScore < 75) {
      level = 'elevated'
      recommendation = 'review documents'
    } else {
      level = 'high'
      recommendation = 'decline or require collateral'
    }

    const suggestedRate = Math.round(Math.max(4.5, Math.min(29.9, 5.5 + clampedScore * 0.16)) * 100) / 100
    const summary =
      `Risk score ${clampedScore}/100 (${level}). ` +
      `Monthly EMI is ₹${inrPrecise.format(installment)} over ${loan.termMonths} months; ` +
      `recommended action: ${recommendation}.`

    return {
      riskScore: clampedScore,
      riskLevel: level,
      summary,
      factors: factors.slice(0, 5),
      recommendation,
      suggestedRate,
    }
  }

  portfolioInsights(): PortfolioInsights {
    const dashboard = this.getDashboardData()
    const { stats, loans } = dashboard
    const activeLoans = loans.filter((l) => l.status === 'active')
    const pendingLoans = loans.filter((l) => l.status === 'pending')
    const defaultedLoans = loans.filter((l) => l.status === 'defaulted')
    const missingDocs = loans.filter(
      (l) => (l.status === 'pending' || l.status === 'active') && l.documentsCount === 0,
    )

    const headline =
      `₹${inrWhole.format(Math.round(stats.outstanding))} outstanding across ${stats.activeCount} active loans ` +
      `with a ${stats.defaultRate.toFixed(1)}% default rate.`

    const insights = [
      `Collected ₹${inrPrecise.format(stats.collected)} to date against ₹${inrWhole.format(Math.round(stats.totalDisbursed))} disbursed at an average ${stats.avgRate.toFixed(2)}% annual interest.`,
      `${pendingLoans.length} pending application(s) await underwriting review and ${activeLoans.length} active loan(s) are generating repayments.`,
    ]

    if (loans.length > 0) {
      const largest = loans.reduce((best, cur) => (cur.principal > best.principal ? cur : best), loans[0])
      insights.push(
        `Largest exposure is Loan #${largest.id} (${largest.borrowerName}) at ₹${inrWhole.format(Math.round(largest.principal))}.`,
      )
    }

    const alerts = defaultedLoans.map(
      (loan) =>
        `Loan #${loan.id} (${loan.borrowerName}) is defaulted with ₹${inrPrecise.format(loan.outstanding)} remaining.`,
    )
    if (missingDocs.length > 0) {
      alerts.push(
        `${missingDocs.length} active/pending loan(s) have no verification documents attached yet.`,
      )
    }

    return {
      headline,
      insights,
      alerts,
    }
  }
}

const globalForStore = globalThis as unknown as {
  __ledgerlyStore?: LedgerStore
}

export function getStore(): LedgerStore {
  if (!globalForStore.__ledgerlyStore) {
    globalForStore.__ledgerlyStore = new LedgerStore()
  }
  return globalForStore.__ledgerlyStore
}

/** Test-only: drop the singleton so the next `getStore()` re-reads disk. */
export function __resetStoreForTests(): void {
  globalForStore.__ledgerlyStore = undefined
}

/**
 * Drops the in-memory snapshot so the next request re-reads the files that a
 * backup restore just replaced. Safe to call at runtime.
 */
export function reloadStore(): void {
  globalForStore.__ledgerlyStore = undefined
}
