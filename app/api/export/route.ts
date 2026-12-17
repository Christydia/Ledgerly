import { NextResponse } from 'next/server'
import { sanitizeFilename, toCsv, type CsvColumn } from '@/lib/csv'
import { PAYMENT_METHOD_LABELS } from '@/lib/finance'
import { requestFingerprint, requireApiSession } from '@/lib/session'
import { getStore } from '@/lib/store'
import type { DocumentRow, LoanRow, PaymentRow } from '@/lib/types'

export const dynamic = 'force-dynamic'

const EXPORT_TYPES = ['loans', 'payments', 'documents'] as const
type ExportType = (typeof EXPORT_TYPES)[number]

function isExportType(value: string | null): value is ExportType {
  return !!value && (EXPORT_TYPES as readonly string[]).includes(value)
}

const loanColumns: CsvColumn<LoanRow>[] = [
  { key: 'id', label: 'Loan ID', value: (loan) => loan.id },
  { key: 'borrower', label: 'Borrower', value: (loan) => loan.borrowerName },
  { key: 'email', label: 'Email', value: (loan) => loan.borrowerEmail },
  { key: 'credit', label: 'Credit score', value: (loan) => loan.creditScore ?? '' },
  { key: 'principal', label: 'Principal (INR)', value: (loan) => loan.principal },
  { key: 'rate', label: 'Interest rate (%)', value: (loan) => loan.interestRate },
  { key: 'term', label: 'Term (months)', value: (loan) => loan.termMonths },
  { key: 'emi', label: 'Monthly EMI (INR)', value: (loan) => loan.monthlyPayment },
  { key: 'due', label: 'Total due (INR)', value: (loan) => loan.totalDue },
  { key: 'paid', label: 'Total paid (INR)', value: (loan) => loan.totalPaid },
  { key: 'outstanding', label: 'Outstanding (INR)', value: (loan) => loan.outstanding },
  { key: 'status', label: 'Status', value: (loan) => loan.status },
  { key: 'purpose', label: 'Purpose', value: (loan) => loan.purpose ?? '' },
  { key: 'created', label: 'Created', value: (loan) => loan.createdAt },
]

const paymentColumns: CsvColumn<PaymentRow>[] = [
  { key: 'id', label: 'Payment ID', value: (payment) => payment.id },
  { key: 'loan', label: 'Loan ID', value: (payment) => payment.loanId },
  { key: 'borrower', label: 'Borrower', value: (payment) => payment.borrowerName },
  { key: 'amount', label: 'Amount (INR)', value: (payment) => payment.amount },
  { key: 'method', label: 'Method', value: (payment) => PAYMENT_METHOD_LABELS[payment.method] ?? payment.method },
  { key: 'paidAt', label: 'Paid at', value: (payment) => payment.paidAt },
  { key: 'note', label: 'Note', value: (payment) => payment.note ?? '' },
]

const documentColumns: CsvColumn<DocumentRow>[] = [
  { key: 'id', label: 'Document ID', value: (document) => document.id },
  { key: 'loan', label: 'Loan ID', value: (document) => document.loanId },
  { key: 'file', label: 'File name', value: (document) => document.fileName },
  { key: 'category', label: 'Category', value: (document) => document.category },
  { key: 'type', label: 'MIME type', value: (document) => document.mimeType },
  { key: 'size', label: 'Size (bytes)', value: (document) => document.sizeBytes },
  { key: 'uploaded', label: 'Uploaded at', value: (document) => document.uploadedAt },
]

export async function GET(request: Request) {
  const auth = await requireApiSession()
  if (auth.response) return auth.response

  const url = new URL(request.url)
  const type = url.searchParams.get('type') ?? 'loans'
  if (!isExportType(type)) {
    return NextResponse.json({ error: 'Unsupported export type.' }, { status: 400 })
  }

  const store = getStore()
  const data = store.getDashboardDataFor({
    role: auth.session.role,
    borrowerId: auth.session.borrowerId,
  })

  let csv: string
  if (type === 'payments') csv = toCsv(paymentColumns, data.payments)
  else if (type === 'documents') csv = toCsv(documentColumns, data.documents ?? [])
  else csv = toCsv(loanColumns, data.loans)

  store.audit({
    actorId: auth.session.id,
    actorEmail: auth.session.email,
    actorRole: auth.session.role,
    action: 'data.export',
    target: `export:${type}`,
    detail: `Exported ${type} as CSV.`,
    ipHash: requestFingerprint(request),
  })

  const stamp = new Date().toISOString().slice(0, 10)
  const filename = sanitizeFilename(`ledgerly-${type}-${stamp}.csv`)

  return new Response(`\uFEFF${csv}`, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
