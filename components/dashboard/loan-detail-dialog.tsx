'use client'

import {
  CalendarClock,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Printer,
  Receipt,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import useSWRMutation from 'swr/mutation'
import { recordPayment, updateLoanStatus } from '@/app/actions'
import type { RiskAssessment } from '@/app/api/ai/assess/route'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { roleLabel, type UserRole } from '@/lib/auth'
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  formatBytes,
  formatCurrency,
  formatDate,
  formatRelative,
  PAYMENT_METHOD_LABELS,
  type DocumentCategory,
} from '@/lib/finance'
import { buildAmortizationSchedule, summarizeSchedule } from '@/lib/amortization'
import type { ActionResult, DocumentRow, LoanRow, PaymentReceipt, PaymentRow } from '@/lib/types'
import { cn } from '@/lib/utils'
import { StatusBadge } from './status-badge'
const selectClass =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

async function runRiskAssessment(url: string, { arg }: { arg: number }): Promise<RiskAssessment> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loanId: arg }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? 'AI assessment failed')
  }
  return res.json()
}

const riskColor: Record<RiskAssessment['riskLevel'], string> = {
  low: 'text-chart-1',
  moderate: 'text-chart-3',
  elevated: 'text-chart-2',
  high: 'text-chart-4',
}

function defaultPaymentAmount(loan: LoanRow): string {
  const suggested = loan.outstanding > 0 ? Math.min(loan.monthlyPayment, loan.outstanding) : loan.monthlyPayment
  return suggested.toFixed(2)
}

export function LoanDetailDialog({
  loan,
  payments,
  documents,
  onClose,
  onChanged,
  role,
  currentBorrowerId,
}: {
  loan: LoanRow | null
  payments: PaymentRow[]
  documents: DocumentRow[]
  onClose: () => void
  onChanged: () => void
  role: UserRole
  currentBorrowerId: number | null
}) {
  return (
    <Dialog open={loan !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {loan && (
          <LoanDetail
            key={loan.id}
            loan={loan}
            payments={payments}
            documents={documents}
            onChanged={onChanged}
            role={role}
            currentBorrowerId={currentBorrowerId}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function LoanDetail({
  loan,
  payments,
  documents,
  onChanged,
  role,
  currentBorrowerId,
}: {
  loan: LoanRow
  payments: PaymentRow[]
  documents: DocumentRow[]
  onChanged: () => void
  role: UserRole
  currentBorrowerId: number | null
}) {
  const isStaff = role !== 'customer'
  const [pending, startTransition] = useTransition()
  const { trigger, data: risk, isMutating, error, reset } = useSWRMutation('/api/ai/assess', runRiskAssessment)

  const loanPayments = payments.filter((payment) => payment.loanId === loan.id)
  const loanDocs = documents.filter((doc) => doc.loanId === loan.id)
  const repaidPercent = loan.totalDue ? Math.min(100, (loan.totalPaid / loan.totalDue) * 100) : 0
  const canAcceptPayments = loan.status === 'active' || loan.status === 'defaulted'

  function runAction(actionFn: () => Promise<ActionResult>, successMessage: string, onSuccess?: () => void) {
    startTransition(async () => {
      const result = await actionFn()
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success(result.paidOff ? 'Loan paid off in full!' : successMessage)
      onSuccess?.()
      reset()
      onChanged()
    })
  }

  const summaryItems = [
    ['Principal', formatCurrency(loan.principal)],
    ['APR / term', `${loan.interestRate.toFixed(2)}% · ${loan.termMonths}mo`],
    ['Monthly', formatCurrency(loan.monthlyPayment, 'precise')],
    ['Outstanding', formatCurrency(loan.outstanding, 'precise')],
    ['Credit score', loan.creditScore?.toString() ?? '—'],
    ['Income / mo', loan.monthlyIncome ? formatCurrency(loan.monthlyIncome) : '—'],
    ['Started', formatDate(loan.startDate)],
    ['Payments / Docs', `${loan.paymentsCount} / ${loanDocs.length}`],
  ]

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-2">
          <DialogTitle className="text-lg">{loan.borrowerName}</DialogTitle>
          <StatusBadge status={loan.status} />
        </div>
        <DialogDescription>
          Loan #{loan.id} · {loan.purpose ?? 'General purpose'} · {loan.borrowerEmail}
        </DialogDescription>
      </DialogHeader>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {summaryItems.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-muted/50 p-2.5">
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 font-mono text-sm tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <div>
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>Repayment progress</span>
          <span className="font-mono tabular-nums">
            {formatCurrency(loan.totalPaid)} / {formatCurrency(loan.totalDue)}
          </span>
        </div>
        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-500"
            style={{ width: `${repaidPercent}%` }}
          />
        </div>
      </div>

      {isStaff && loan.manualReview && (
        <div className="rounded-xl border border-chart-2/30 bg-chart-2/10 p-3 text-xs">
          <p className="flex items-center gap-1.5 font-semibold text-chart-2">
            <ShieldAlert className="size-3.5" aria-hidden="true" /> Manual compliance review required
          </p>
          <p className="mt-1 text-muted-foreground">
            This account triggered silent fraud signals. {roleLabel(role)} approval is restricted until an
            administrator reviews the flags.
          </p>
          {loan.riskFlags.length > 0 && (
            <ul className="mt-1.5 list-disc pl-4 text-[11px] text-muted-foreground">
              {loan.riskFlags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {isStaff && (
        <section className="rounded-xl border bg-card p-4" aria-busy={isMutating}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Sparkles className="size-4 text-primary" aria-hidden="true" />
              AI risk assessment
            </h3>
            <Button size="sm" variant="secondary" onClick={() => trigger(loan.id)} disabled={isMutating}>
              {isMutating && <Loader2 className="animate-spin" aria-hidden="true" />}
              {risk ? 'Re-run' : 'Run assessment'}
            </Button>
          </div>
          {error && <p className="mt-3 text-sm text-destructive">{error.message}</p>}
          {risk && (
            <div className="mt-4 flex flex-col gap-4 animate-in fade-in sm:flex-row">
              <div className="flex shrink-0 flex-col items-center justify-center rounded-lg bg-muted/50 px-5 py-3">
                <span className={cn('font-mono text-3xl font-semibold tabular-nums', riskColor[risk.riskLevel])}>
                  {Math.round(risk.riskScore)}
                </span>
                <span className="text-[11px] uppercase tracking-wider text-muted-foreground">{risk.riskLevel} risk</span>
              </div>
              <div className="flex flex-1 flex-col gap-2">
                <p className="text-sm text-pretty">{risk.summary}</p>
                <div className="flex flex-wrap gap-1.5">
                  {risk.factors.map((factor) => (
                    <span
                      key={factor.label}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-xs ring-1 ring-inset',
                        factor.impact === 'positive' && 'bg-chart-1/10 text-chart-1 ring-chart-1/20',
                        factor.impact === 'negative' && 'bg-chart-4/10 text-chart-4 ring-chart-4/20',
                        factor.impact === 'neutral' && 'bg-muted text-muted-foreground ring-border',
                      )}
                    >
                      {factor.label}
                    </span>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Recommendation: <span className="font-medium capitalize text-foreground">{risk.recommendation}</span> ·
                  Suggested APR <span className="font-mono text-foreground">{risk.suggestedRate.toFixed(2)}%</span>
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      <LoanDocumentsSection
        isStaff={isStaff}
        loanId={loan.id}
        documents={loanDocs}
        onChanged={() => {
          reset()
          onChanged()
        }}
      />

      <LoanScheduleSection loan={loan} payments={loanPayments} />

      {isStaff && loan.status === 'pending' && (
        <div className="flex gap-2">
          <Button
            className="flex-1"
            disabled={pending}
            onClick={() => runAction(() => updateLoanStatus(loan.id, 'approve'), 'Loan approved and disbursed')}
          >
            <Check aria-hidden="true" /> Approve & disburse
          </Button>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => runAction(() => updateLoanStatus(loan.id, 'reject'), 'Application rejected')}
          >
            <X aria-hidden="true" /> Reject
          </Button>
        </div>
      )}

      {isStaff && canAcceptPayments && (
        <LoanPaymentSection loan={loan} pending={pending} runAction={runAction} />
      )}

      <PaymentHistorySection payments={loanPayments} />
    </>
  )
}

function LoanDocumentsSection({
  loanId,
  documents,
  onChanged,
  isStaff,
}: {
  loanId: number
  documents: DocumentRow[]
  onChanged: () => void
  isStaff: boolean
}) {
  const [category, setCategory] = useState<DocumentCategory>('id_proof')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [deletingDocId, setDeletingDocId] = useState<number | null>(null)
  const [reviewingDocId, setReviewingDocId] = useState<number | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  async function reviewDocument(doc: DocumentRow, status: 'verified' | 'rejected') {
    let note: string | null = null
    if (status === 'rejected') {
      const reason = window.prompt(`Why is "${doc.fileName}" being rejected?`, '')
      if (reason === null) return
      note = reason.trim()
      if (!note) {
        toast.error('Please give a reason for rejection.')
        return
      }
    }
    setReviewingDocId(doc.id)
    try {
      const response = await fetch(`/api/documents/${doc.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, note }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        throw new Error(body?.error ?? 'Could not update the document')
      }
      toast.success(status === 'verified' ? 'Document verified' : 'Document rejected')
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the document')
    } finally {
      setReviewingDocId(null)
    }
  }

  async function handleUpload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedFile) {
      toast.error('Please select a file to upload.')
      return
    }

    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', selectedFile)
      formData.append('category', category)

      const response = await fetch(`/api/loans/${loanId}/documents`, { method: 'POST', body: formData })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        throw new Error(body?.error ?? 'Failed to upload document')
      }

      toast.success(`Uploaded ${selectedFile.name}`)
      setSelectedFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Document upload failed')
    } finally {
      setUploading(false)
    }
  }

  async function handleDelete(docId: number, fileName: string) {
    setDeletingDocId(docId)
    try {
      const response = await fetch(`/api/documents/${docId}`, { method: 'DELETE' })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        throw new Error(body?.error ?? 'Could not delete document')
      }
      toast.success(`Deleted ${fileName}`)
      onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not delete document')
    } finally {
      setDeletingDocId(null)
    }
  }

  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <FileText className="size-4 text-primary" aria-hidden="true" />
          Loan documents
        </h3>
        <span className="text-xs text-muted-foreground">{documents.length} uploaded</span>
      </div>

      <form onSubmit={handleUpload} className="mt-3 flex flex-col gap-2 sm:flex-row">
        <select
          aria-label="Document category"
          value={category}
          onChange={(e) => setCategory(e.target.value as DocumentCategory)}
          className={cn(selectClass, 'sm:w-36')}
        >
          {DOCUMENT_CATEGORIES.map((cat) => (
            <option key={cat} value={cat}>
              {DOCUMENT_CATEGORY_LABELS[cat]}
            </option>
          ))}
        </select>
        <Input
          ref={fileInputRef}
          type="file"
          aria-label="Upload loan document"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.docx"
          onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
          className="text-xs sm:flex-1 file:mr-2 file:rounded file:border-0 file:bg-secondary file:px-2 file:py-0.5 file:text-xs"
        />
        <Button type="submit" size="sm" disabled={uploading || !selectedFile}>
          {uploading ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload className="size-3.5" aria-hidden="true" />}
          Upload
        </Button>
      </form>

      {documents.length > 0 ? (
        <ul className="mt-3 flex max-h-40 flex-col divide-y overflow-y-auto rounded-lg border">
          {documents.map((doc) => (
            <li key={doc.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium text-foreground">{doc.fileName}</span>
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                    {DOCUMENT_CATEGORY_LABELS[doc.category] ?? doc.category}
                  </span>
                  <DocumentStatusBadge status={doc.verificationStatus} />
                </div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">
                  {formatBytes(doc.sizeBytes)} · {formatRelative(doc.uploadedAt)}
                  {doc.verificationStatus === 'rejected' && doc.reviewNote
                    ? ` · ${doc.reviewNote}`
                    : null}
                </div>
              </div>
              <div className="flex items-center gap-1">
                {isStaff && doc.verificationStatus !== 'verified' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={reviewingDocId === doc.id}
                    onClick={() => void reviewDocument(doc, 'verified')}
                    className="rounded-md text-chart-1"
                  >
                    {reviewingDocId === doc.id ? (
                      <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Check className="size-3" aria-hidden="true" />
                    )}
                    Verify
                  </Button>
                )}
                {isStaff && doc.verificationStatus !== 'rejected' && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={reviewingDocId === doc.id}
                    onClick={() => void reviewDocument(doc, 'rejected')}
                    className="rounded-md text-destructive"
                  >
                    <X className="size-3" aria-hidden="true" />
                    Reject
                  </Button>
                )}
                <a
                  href={`/api/documents/${doc.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-primary hover:bg-muted"
                  title="Download or view document"
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  View
                </a>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={deletingDocId === doc.id}
                  onClick={() => handleDelete(doc.id, doc.fileName)}
                  aria-label={`Delete ${doc.fileName}`}
                  className="text-destructive hover:text-destructive"
                >
                  {deletingDocId === doc.id ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  )}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2.5 text-xs text-muted-foreground">
          No documents attached yet. Upload borrower ID, income proof, or signed contracts (PDF, images, DOCX).
        </p>
      )}
    </section>
  )
}

function LoanPaymentSection({
  loan,
  pending,
  runAction,
}: {
  loan: LoanRow
  pending: boolean
  runAction: (actionFn: () => Promise<ActionResult>, successMessage: string, onSuccess?: () => void) => void
}) {
  const [amount, setAmount] = useState(() => defaultPaymentAmount(loan))
  const [method, setMethod] = useState('bank_transfer')
  const [note, setNote] = useState('')

  // Keep the suggested amount synced whenever remaining balance changes after a payment
  useEffect(() => {
    setAmount(defaultPaymentAmount(loan))
  }, [loan.outstanding, loan.monthlyPayment])

  const monthlyInstallment = Math.min(loan.monthlyPayment, loan.outstanding)

  return (
    <form
      className="flex flex-col gap-2 rounded-xl border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault()
        runAction(
          () => recordPayment({ loanId: loan.id, amount: Number(amount), method, note: note.trim() || undefined }),
          'Payment recorded',
          () => setNote(''),
        )
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Record a payment</h3>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="outline" size="xs" onClick={() => setAmount(monthlyInstallment.toFixed(2))}>
            Monthly ({formatCurrency(monthlyInstallment, 'precise')})
          </Button>
          <Button type="button" variant="outline" size="xs" onClick={() => setAmount(loan.outstanding.toFixed(2))}>
            Full balance ({formatCurrency(loan.outstanding, 'precise')})
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="pay-amount">
          Amount
        </label>
        <Input
          id="pay-amount"
          type="number"
          step="0.01"
          min="0.01"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="font-mono sm:flex-1"
          required
        />
        <label className="sr-only" htmlFor="pay-method">
          Method
        </label>
        <select
          id="pay-method"
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          className={cn(selectClass, 'sm:w-40')}
        >
          <option value="upi">UPI</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="card">Card</option>
          <option value="cash">Cash</option>
          <option value="check">Check</option>
        </select>
        <Button type="submit" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
          Pay & record
        </Button>
      </div>

      <Input
        id="pay-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Payment note or reference ID (optional)"
        aria-label="Payment note or reference ID"
      />

      <div className="flex justify-end">
        {loan.status === 'active' ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive"
            disabled={pending}
            onClick={() => runAction(() => updateLoanStatus(loan.id, 'default'), 'Loan marked as defaulted')}
          >
            Mark as defaulted
          </Button>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pending}
            onClick={() => runAction(() => updateLoanStatus(loan.id, 'reactivate'), 'Loan reactivated')}
          >
            Reactivate loan
          </Button>
        )}
      </div>
    </form>
  )
}

function LoanScheduleSection({ loan, payments }: { loan: LoanRow; payments: PaymentRow[] }) {
  const [open, setOpen] = useState(false)
  const schedule = buildAmortizationSchedule(loan, payments)
  const summary = summarizeSchedule(schedule)

  if (schedule.length === 0) return null

  const statusStyle = {
    paid: 'text-chart-1',
    partially_paid: 'text-chart-2',
    due: 'text-destructive',
    upcoming: 'text-muted-foreground',
  } as const

  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <CalendarClock className="size-4 text-primary" aria-hidden="true" />
            Repayment schedule
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {summary.paidInstallments} of {schedule.length} installments paid
            {summary.overdueInstallments > 0 && (
              <span className="text-destructive"> · {summary.overdueInstallments} overdue</span>
            )}
            {summary.nextDue && (
              <>
                {' '}· next due {formatDate(summary.nextDue.dueDate)} ({formatCurrency(summary.nextDue.emi)})
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/api/loans/${loan.id}/statement?format=html`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-2.5 text-xs font-medium text-foreground transition hover:bg-accent"
          >
            <Download className="size-3.5" aria-hidden="true" /> Statement PDF
            <ExternalLink className="size-2.5 opacity-60" aria-hidden="true" />
          </a>
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen((value) => !value)}>
            <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden="true" />
            {open ? 'Hide' : 'View'} schedule
          </Button>
        </div>
      </div>

      {open && (
        <div className="mt-3 max-h-64 overflow-auto rounded-lg border">
          <table className="w-full min-w-[560px] text-xs">
            <thead className="sticky top-0 bg-muted/80 backdrop-blur">
              <tr className="text-left text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                <th className="px-2.5 py-2 font-medium">#</th>
                <th className="px-2.5 py-2 font-medium">Due</th>
                <th className="px-2.5 py-2 text-right font-medium">EMI</th>
                <th className="px-2.5 py-2 text-right font-medium">Interest</th>
                <th className="px-2.5 py-2 text-right font-medium">Principal</th>
                <th className="px-2.5 py-2 text-right font-medium">Balance</th>
                <th className="px-2.5 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {schedule.map((row) => (
                <tr key={row.period}>
                  <td className="px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">{row.period}</td>
                  <td className="px-2.5 py-1.5 text-muted-foreground">{formatDate(row.dueDate)}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{formatCurrency(row.emi, 'precise')}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-muted-foreground">
                    {formatCurrency(row.interest, 'precise')}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-muted-foreground">
                    {formatCurrency(row.principal, 'precise')}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{formatCurrency(row.closingBalance, 'precise')}</td>
                  <td className={cn('px-2.5 py-1.5 font-medium capitalize', statusStyle[row.status])}>
                    {row.status.replace('_', ' ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function DocumentStatusBadge({ status }: { status: DocumentRow['verificationStatus'] }) {
  const styles: Record<DocumentRow['verificationStatus'], string> = {
    pending: 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
    verified: 'bg-chart-1/12 text-chart-1 ring-chart-1/25',
    rejected: 'bg-destructive/12 text-destructive ring-destructive/25',
  }
  const labels: Record<DocumentRow['verificationStatus'], string> = {
    pending: 'Pending review',
    verified: 'Verified',
    rejected: 'Rejected',
  }
  return (
    <span
      className={cn(
        'inline-flex shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset',
        styles[status],
      )}
    >
      {labels[status]}
    </span>
  )
}

function PaymentHistorySection({ payments }: { payments: PaymentRow[] }) {
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null)
  const [loadingReceiptId, setLoadingReceiptId] = useState<number | null>(null)

  if (payments.length === 0) return null

  async function toggleReceipt(paymentId: number) {
    if (receipt?.paymentId === paymentId) {
      setReceipt(null)
      return
    }

    setLoadingReceiptId(paymentId)
    try {
      const response = await fetch(`/api/payments/${paymentId}/receipt`)
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        throw new Error(body?.error ?? 'Could not load receipt')
      }
      setReceipt(body)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load receipt')
    } finally {
      setLoadingReceiptId(null)
    }
  }

  return (
    <section>
      <h3 className="text-sm font-medium">Payment history</h3>
      <ul className="mt-2 flex max-h-44 flex-col divide-y overflow-y-auto rounded-lg border">
        {payments.map((payment) => (
          <li key={payment.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <div className="text-xs text-muted-foreground">
                {PAYMENT_METHOD_LABELS[payment.method] ?? payment.method} · {formatDate(payment.paidAt)} ·{' '}
                {formatRelative(payment.paidAt)}
              </div>
              {payment.note && <div className="truncate text-xs text-foreground/80">{payment.note}</div>}
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono tabular-nums">{formatCurrency(payment.amount, 'precise')}</span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={loadingReceiptId === payment.id}
                onClick={() => toggleReceipt(payment.id)}
              >
                {loadingReceiptId === payment.id ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Receipt className="size-3" aria-hidden="true" />
                )}
                Receipt
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {receipt && (
        <div className="mt-3 rounded-xl border border-primary/30 bg-muted/40 p-3 text-xs">
          <div className="flex items-center justify-between border-b pb-2">
            <div>
              <div className="font-mono font-semibold text-primary">{receipt.receiptNumber}</div>
              <div className="text-muted-foreground">Paid on {formatDate(receipt.paidAt)}</div>
            </div>
            <Button type="button" variant="outline" size="xs" onClick={() => window.print()}>
              <Printer className="size-3" aria-hidden="true" />
              Print
            </Button>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-1.5">
            <div>
              <dt className="text-muted-foreground">Borrower</dt>
              <dd className="font-medium">{receipt.borrowerName}</dd>
              <dd className="text-[10px] text-muted-foreground">{receipt.borrowerEmail}</dd>
              <dd className="text-[10px] text-muted-foreground">{receipt.borrowerPhone ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Method</dt>
              <dd className="font-medium">{PAYMENT_METHOD_LABELS[receipt.method] ?? receipt.method}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Amount paid</dt>
              <dd className="font-mono font-semibold text-primary">{formatCurrency(receipt.amount, 'precise')}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Remaining balance</dt>
              <dd className="font-mono">{formatCurrency(receipt.remainingBalance, 'precise')}</dd>
            </div>
          </dl>
          {receipt.note && <p className="mt-2 text-muted-foreground">Note: {receipt.note}</p>}
        </div>
      )}
    </section>
  )
}
