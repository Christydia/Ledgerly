/**
 * Reset the local JSON store to a complete, presentation-ready demo dataset.
 *
 * This is intentionally a CLI script, not an API endpoint: it replaces every
 * collection and therefore must be run deliberately, while the server is
 * stopped, and only after the current store has been backed up.
 *
 * Usage:
 *   npm run demo:seed -- --force
 *
 * Credentials created (local demo only):
 *   admin@ledgerly.app    / Admin@123456
 *   manager@ledgerly.app  / Manager@123456
 *   officer@ledgerly.app  / Officer@123456
 *   officer2@ledgerly.app / Officer2@123456
 *   auditor@ledgerly.app  / Auditor@123456
 *   maya.lin@example.com  / Customer@123456   (customer, borrower 1)
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getDataDir, writeJsonAtomic } from '../lib/persistence.ts'
import { hashPassword } from '../lib/password.ts'
import { monthlyPayment } from '../lib/finance.ts'

if (!process.argv.includes('--force')) {
  console.error(
    'Refusing to replace the store without --force.\n' +
      'Stop the server, then run: npm run demo:seed -- --force',
  )
  process.exit(1)
}

const dataDir = getDataDir()
const statePath = join(dataDir, 'ledgerly-store.json')
const now = new Date()

if (existsSync(statePath)) {
  const backupDir = join(dataDir, 'backups')
  mkdirSync(backupDir, { recursive: true })
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  const backupPath = join(backupDir, `pre-demo-reset-${stamp}.json`)
  copyFileSync(statePath, backupPath)
  console.log(`Backed up current store to ${backupPath}`)
}

function daysAgo(days: number): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
}

const round2 = (value: number) => Math.round(value * 100) / 100

/* ------------------------------------------------------------------ */
/* 20 borrowers                                                        */
/* ------------------------------------------------------------------ */

const borrowerSeed = [
  ['Maya Lin', 'maya.lin@example.com', '+91 98200 11001', 762, 8200],
  ['Carlos Rivera', 'carlos.rivera@example.com', '+91 98200 11002', 694, 5900],
  ['Elena Rostova', 'elena.rostova@example.com', '+91 98200 11003', 715, 7300],
  ['Jordan Vance', 'jordan.vance@example.com', '+91 98200 11004', 735, 9500],
  ['Aisha Khan', 'aisha.khan@example.com', '+91 98200 11005', 681, 6100],
  ['Rahul Verma', 'rahul.verma@example.com', '+91 98200 11006', 748, 8800],
  ['Sofia Mendes', 'sofia.mendes@example.com', '+91 98200 11007', 602, 4100],
  ['Daniel Okafor', 'daniel.okafor@example.com', '+91 98200 11008', 776, 11200],
  ['Priya Nair', 'priya.nair@example.com', '+91 98200 11009', 690, 6600],
  ['Lucas Meyer', 'lucas.meyer@example.com', '+91 98200 11010', 585, 3900],
  ['Hannah Cole', 'hannah.cole@example.com', '+91 98200 11011', 712, 7800],
  ['Omar Haddad', 'omar.haddad@example.com', '+91 98200 11012', 758, 10100],
  ['Grace Kim', 'grace.kim@example.com', '+91 98200 11013', 667, 5400],
  ['Noah Bennett', 'noah.bennett@example.com', '+91 98200 11014', 729, 8600],
  ['Ishita Bose', 'ishita.bose@example.com', '+91 98200 11015', 701, 6900],
  ['Mateo Silva', 'mateo.silva@example.com', '+91 98200 11016', 645, 4700],
  ['Zara Ali', 'zara.ali@example.com', '+91 98200 11017', 781, 12400],
  ['Ethan Park', 'ethan.park@example.com', '+91 98200 11018', 706, 7200],
  ['Chloe Dubois', 'chloe.dubois@example.com', '+91 98200 11019', 673, 5800],
  ['Arjun Desai', 'arjun.desai@example.com', '+91 98200 11020', 742, 9300],
] as const

const borrowers = borrowerSeed.map(([fullName, email, phone, creditScore, monthlyIncome], index) => ({
  id: index + 1,
  fullName,
  email,
  phone,
  creditScore,
  monthlyIncome,
  createdAt: daysAgo(180 - index * 6),
}))

/* ------------------------------------------------------------------ */
/* 5 employees + 1 customer login                                      */
/* ------------------------------------------------------------------ */

function passwordUser(
  id: number,
  email: string,
  name: string,
  role: 'admin' | 'manager' | 'loan_officer' | 'auditor' | 'customer',
  password: string,
  borrowerId: number | null,
) {
  return {
    id,
    email,
    name,
    role,
    borrowerId,
    passwordHash: hashPassword(password),
    createdAt: daysAgo(200 - id * 4),
    lastLoginAt: daysAgo(Math.max(0, 3 - id)),
    lastLoginFingerprint: `fp_demo_${id}`,
    failedAttempts: 0,
    lockedUntil: null,
  }
}

const users = [
  passwordUser(1, 'admin@ledgerly.app', 'Priya Sharma', 'admin', 'Admin@123456', null),
  passwordUser(2, 'manager@ledgerly.app', 'Rohan Gupta', 'manager', 'Manager@123456', null),
  passwordUser(3, 'officer@ledgerly.app', 'Ananya Rao', 'loan_officer', 'Officer@123456', null),
  passwordUser(4, 'officer2@ledgerly.app', 'Vikram Singh', 'loan_officer', 'Officer2@123456', null),
  passwordUser(5, 'auditor@ledgerly.app', 'Neha Kapoor', 'auditor', 'Auditor@123456', null),
  passwordUser(6, 'maya.lin@example.com', 'Maya Lin', 'customer', 'Customer@123456', 1),
]

/* ------------------------------------------------------------------ */
/* 15 loan applications                                                */
/* ------------------------------------------------------------------ */

type LoanSeed = {
  borrowerId: number
  productId: string
  principal: number
  interestRate: number
  termMonths: number
  purpose: string
  status: 'pending' | 'active' | 'paid' | 'defaulted' | 'rejected'
  startDaysAgo: number | null
  createdDaysAgo: number
  manualReview?: boolean
  riskFlags?: string[]
  installmentsPaid?: number
  partialPayment?: boolean
}

const loanSeed: LoanSeed[] = [
  { borrowerId: 1, productId: 'personal', principal: 25000, interestRate: 10.5, termMonths: 24, purpose: 'Home renovation', status: 'active', startDaysAgo: 170, createdDaysAgo: 174, installmentsPaid: 3 },
  { borrowerId: 2, productId: 'home', principal: 45000, interestRate: 8.9, termMonths: 60, purpose: 'Home purchase', status: 'active', startDaysAgo: 150, createdDaysAgo: 156, installmentsPaid: 2 },
  { borrowerId: 3, productId: 'business', principal: 18000, interestRate: 12, termMonths: 36, purpose: 'Working capital', status: 'active', startDaysAgo: 130, createdDaysAgo: 134, installmentsPaid: 2 },
  { borrowerId: 4, productId: 'vehicle', principal: 22000, interestRate: 9.4, termMonths: 48, purpose: 'Fleet upgrade', status: 'active', startDaysAgo: 110, createdDaysAgo: 115, installmentsPaid: 1 },
  { borrowerId: 5, productId: 'education', principal: 15000, interestRate: 7.5, termMonths: 36, purpose: 'Postgraduate tuition', status: 'pending', startDaysAgo: null, createdDaysAgo: 3 },
  { borrowerId: 6, productId: 'gold', principal: 12000, interestRate: 11.2, termMonths: 24, purpose: 'Inventory bridge', status: 'active', startDaysAgo: 95, createdDaysAgo: 99, installmentsPaid: 2 },
  { borrowerId: 7, productId: 'salary', principal: 9000, interestRate: 13, termMonths: 18, purpose: 'Emergency expenses', status: 'defaulted', startDaysAgo: 80, createdDaysAgo: 84, installmentsPaid: 0, partialPayment: true, riskFlags: ['Two consecutive installments missed'] },
  { borrowerId: 8, productId: 'property', principal: 60000, interestRate: 9.8, termMonths: 84, purpose: 'Rental property acquisition', status: 'active', startDaysAgo: 70, createdDaysAgo: 76, installmentsPaid: 1 },
  { borrowerId: 9, productId: 'emergency', principal: 5000, interestRate: 16.5, termMonths: 12, purpose: 'Medical bills', status: 'pending', startDaysAgo: null, createdDaysAgo: 2, manualReview: true, riskFlags: ['Rapid repeat application'] },
  { borrowerId: 10, productId: 'personal', principal: 14000, interestRate: 11.5, termMonths: 30, purpose: 'Debt consolidation', status: 'rejected', startDaysAgo: null, createdDaysAgo: 25, riskFlags: ['Affordability below policy'] },
  { borrowerId: 11, productId: 'business', principal: 30000, interestRate: 10.8, termMonths: 48, purpose: 'Equipment purchase', status: 'active', startDaysAgo: 55, createdDaysAgo: 61, installmentsPaid: 2 },
  { borrowerId: 12, productId: 'personal', principal: 8000, interestRate: 12.5, termMonths: 12, purpose: 'Debt consolidation', status: 'paid', startDaysAgo: 300, createdDaysAgo: 304, installmentsPaid: 0 },
  { borrowerId: 13, productId: 'vehicle', principal: 16000, interestRate: 9.9, termMonths: 36, purpose: 'Family car', status: 'pending', startDaysAgo: null, createdDaysAgo: 1 },
  { borrowerId: 14, productId: 'emergency', principal: 3000, interestRate: 15.5, termMonths: 9, purpose: 'Short-term cash flow', status: 'active', startDaysAgo: 20, createdDaysAgo: 22, installmentsPaid: 1 },
  { borrowerId: 15, productId: 'home', principal: 75000, interestRate: 8.4, termMonths: 120, purpose: 'Home construction', status: 'active', startDaysAgo: 10, createdDaysAgo: 16, installmentsPaid: 0 },
]

const loans = loanSeed.map((seed, index) => ({
  id: index + 1,
  borrowerId: seed.borrowerId,
  productId: seed.productId,
  principal: seed.principal,
  interestRate: seed.interestRate,
  termMonths: seed.termMonths,
  purpose: seed.purpose,
  status: seed.status,
  startDate: seed.startDaysAgo === null ? null : daysAgo(seed.startDaysAgo),
  createdAt: daysAgo(seed.createdDaysAgo),
  manualReview: seed.manualReview ?? false,
  riskFlags: seed.riskFlags ?? [],
}))

/* ------------------------------------------------------------------ */
/* Repayments (+ gateway transactions for receipts)                    */
/* ------------------------------------------------------------------ */

const methods = ['upi', 'card', 'bank_transfer', 'cash', 'razorpay'] as const
const payments: Array<{
  id: number
  loanId: number
  amount: number
  method: (typeof methods)[number]
  note: string
  paidAt: string
}> = []

function addPayment(loanIndex: number, count: number) {
  const loan = loans[loanIndex]
  const emi = round2(monthlyPayment(loan.principal, loan.interestRate, loan.termMonths))
  const start = loan.startDate ? new Date(loan.startDate) : now
  for (let i = 0; i < count; i += 1) {
    const paidAt = new Date(start.getTime() + (i + 1) * 30 * 24 * 60 * 60 * 1000)
    payments.push({
      id: payments.length + 1,
      loanId: loan.id,
      amount: emi,
      method: methods[(loan.id + i) % methods.length],
      note: `Installment #${i + 1}`,
      paidAt: (paidAt > now ? now : paidAt).toISOString(),
    })
  }
}

for (const [index, seed] of loanSeed.entries()) {
  if (seed.installmentsPaid) addPayment(index, seed.installmentsPaid)
}

// Part payment on the defaulted salary loan.
{
  const loan = loans[6]
  const emi = round2(monthlyPayment(loan.principal, loan.interestRate, loan.termMonths))
  payments.push({
    id: payments.length + 1,
    loanId: loan.id,
    amount: round2(emi / 2),
    method: 'cash',
    note: 'Partial recovery payment',
    paidAt: daysAgo(26),
  })
}

// Full payoff for the closed loan.
{
  const loan = loans[11]
  const emi = round2(monthlyPayment(loan.principal, loan.interestRate, loan.termMonths))
  payments.push({
    id: payments.length + 1,
    loanId: loan.id,
    amount: round2(emi * loan.termMonths),
    method: 'razorpay',
    note: 'Full and final settlement',
    paidAt: daysAgo(210),
  })
}

const transactions: Array<{
  id: number
  loanId: number
  borrowerId: number
  orderId: string
  gatewayPaymentId: string
  paymentId: number | null
  amount: number
  currency: string
  status: 'created' | 'paid' | 'failed' | 'refunded'
  method: string | null
  failureReason: string | null
  refundId: string | null
  refundedAmount: number
  createdAt: string
  updatedAt: string
  paidAt: string | null
}> = []

// Link the first payment of a handful of loans to a captured gateway order so
// the Payments page demonstrates payer names, statuses and receipt links.
for (const loanId of [1, 2, 6, 12, 14]) {
  const payment = payments.find((row) => row.loanId === loanId)
  if (!payment) continue
  const loan = loans[loanId - 1]
  const orderId = `order_demo_${String(loanId).padStart(4, '0')}`
  transactions.push({
    id: transactions.length + 1,
    loanId,
    borrowerId: loan.borrowerId,
    orderId,
    gatewayPaymentId: `pay_demo_${String(loanId).padStart(4, '0')}`,
    paymentId: payment.id,
    amount: payment.amount,
    currency: 'INR',
    status: 'paid',
    method: payment.method,
    failureReason: null,
    refundId: null,
    refundedAmount: 0,
    createdAt: payment.paidAt,
    updatedAt: payment.paidAt,
    paidAt: payment.paidAt,
  })
}

// One failed gateway attempt for the ledger's failed/retry state.
{
  const loan = loans[2]
  const emi = round2(monthlyPayment(loan.principal, loan.interestRate, loan.termMonths))
  transactions.push({
    id: transactions.length + 1,
    loanId: loan.id,
    borrowerId: loan.borrowerId,
    orderId: 'order_demo_failed_003',
    gatewayPaymentId: 'pay_demo_failed_003',
    paymentId: null,
    amount: emi,
    currency: 'INR',
    status: 'failed',
    method: 'card',
    failureReason: 'Payment declined by issuing bank',
    refundId: null,
    refundedAmount: 0,
    createdAt: daysAgo(4),
    updatedAt: daysAgo(4),
    paidAt: null,
  })
}

/* ------------------------------------------------------------------ */
/* Notifications + audit                                               */
/* ------------------------------------------------------------------ */

const notifications = [
  {
    id: 1,
    userId: null,
    borrowerId: 1,
    title: 'Payment received',
    message: 'Your installment was received. Open Payments to view or print the receipt.',
    category: 'payment' as const,
    severity: 'success' as const,
    read: false,
    createdAt: daysAgo(2),
    readAt: null,
    link: '/payments',
  },
  {
    id: 2,
    userId: null,
    borrowerId: 1,
    title: 'Loan application approved',
    message: 'Your personal loan application was approved and is now active.',
    category: 'approval' as const,
    severity: 'info' as const,
    read: true,
    createdAt: daysAgo(170),
    readAt: daysAgo(169),
    link: '/loans',
  },
  {
    id: 3,
    userId: 1,
    borrowerId: null,
    title: 'Demo dataset loaded',
    message: '20 customers, 5 employees and 15 applications are ready for presentation.',
    category: 'system' as const,
    severity: 'info' as const,
    read: false,
    createdAt: now.toISOString(),
    readAt: null,
    link: '/',
  },
]

const auditLogs = [
  {
    id: 1,
    actorId: 1,
    actorEmail: 'admin@ledgerly.app',
    actorRole: 'admin' as const,
    action: 'demo.seed',
    target: 'store',
    detail: 'Reset local store to the presentation demo dataset.',
    ipHash: 'fp_demo_seed',
    at: now.toISOString(),
  },
]

/* ------------------------------------------------------------------ */
/* Write the versioned state                                           */
/* ------------------------------------------------------------------ */

const state = {
  version: 2,
  savedAt: now.toISOString(),
  borrowers,
  loans,
  payments,
  documents: [],
  users,
  auditLogs,
  fraudAlerts: [],
  paymentTransactions: transactions,
  paymentRefunds: [],
  paymentWebhookEvents: [],
  disbursements: [],
  notifications,
  counters: {
    borrower: borrowers.length + 1,
    loan: loans.length + 1,
    payment: payments.length + 1,
    document: 1,
    user: users.length + 1,
    audit: auditLogs.length + 1,
    alert: 1,
    transaction: transactions.length + 1,
    refund: 1,
    webhookEvent: 1,
    disbursement: 1,
    notification: notifications.length + 1,
  },
}

writeJsonAtomic(statePath, state)

// Read it back so a malformed write fails here rather than at server startup.
const check = JSON.parse(readFileSync(statePath, 'utf8')) as typeof state
console.log(
  [
    `Demo store written to ${statePath}`,
    `borrowers=${check.borrowers.length}`,
    `loans=${check.loans.length}`,
    `payments=${check.payments.length}`,
    `employees=${check.users.filter((user) => user.role !== 'customer').length}`,
    `gatewayTransactions=${check.paymentTransactions.length}`,
  ].join(' '),
)
console.log('Start the server with: npm run start -- -p 3000 -H 127.0.0.1')
