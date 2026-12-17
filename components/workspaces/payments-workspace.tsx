'use client'

import {
  Activity,
  ArrowDownLeft,
  CalendarDays,
  CreditCard,
  Download,
  Loader2,
  Printer,
  Receipt,
  Search,
  Wallet,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import type { ShellUser } from '@/components/layout/app-shell'
import { LoanDetailDialog } from '@/components/dashboard/loan-detail-dialog'
import { OnlinePaymentDialog } from '@/components/dashboard/online-payment-dialog'
import { PaymentTransactionsPanel } from '@/components/dashboard/payment-transactions-panel'
import { Button, buttonVariants } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatCurrency, formatDate, PAYMENT_METHOD_LABELS } from '@/lib/finance'
import type { DashboardData, PaymentReceipt, PaymentRow } from '@/lib/types'
import { cn } from '@/lib/utils'

const fetcher = async (url: string): Promise<DashboardData> => {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error('Failed to sync repayments')
  return response.json()
}

const methodStyle: Record<string, string> = {
  upi: 'bg-chart-1/12 text-chart-1 ring-chart-1/25',
  bank_transfer: 'bg-chart-3/12 text-chart-3 ring-chart-3/25',
  card: 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
  razorpay: 'bg-primary/12 text-primary ring-primary/25',
  cash: 'bg-muted text-muted-foreground ring-border',
  check: 'bg-muted text-muted-foreground ring-border',
}

const METHODS = ['all', 'upi', 'bank_transfer', 'card', 'razorpay', 'cash', 'check'] as const
type MethodFilter = (typeof METHODS)[number]

function methodLabel(method: string): string {
  return PAYMENT_METHOD_LABELS[method] ?? method
}

function isThisMonth(value: string): boolean {
  const date = new Date(value)
  const now = new Date()
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth()
}

export function PaymentsWorkspace({
  initialData,
  user,
}: {
  initialData: DashboardData
  user: ShellUser
}) {
  const { data = initialData, mutate, error } = useSWR('/api/dashboard', fetcher, {
    fallbackData: initialData,
    refreshInterval: 6000,
    revalidateOnFocus: true,
  })
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [method, setMethod] = useState<MethodFilter>('all')
  const [selectedLoanId, setSelectedLoanId] = useState<number | null>(null)
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null)
  const [loadingReceipt, setLoadingReceipt] = useState<number | null>(null)
  const [payOnlineOpen, setPayOnlineOpen] = useState(false)
  const [payOnlineLoanId, setPayOnlineLoanId] = useState<number | null>(null)

  const loanById = useMemo(() => new Map(data.loans.map((loan) => [loan.id, loan])), [data.loans])

  const visible = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    const idQuery = /^(?:loan\s*)?#\s*(\d+)$/.exec(trimmed) ?? /^loan\s+(\d+)$/.exec(trimmed)
    const idValue = idQuery ? Number(idQuery[1] ?? idQuery[2]) : null
    const q = trimmed
    const compact = q.replace(/[₹,\s]/g, '')
    const terms = compact && compact !== q ? [q, compact] : [q]
    return data.payments.filter((payment) => {
      if (method !== 'all' && payment.method !== method) return false
      if (idValue !== null) return payment.id === idValue || payment.loanId === idValue
      if (!q) return true
      const loan = loanById.get(payment.loanId)
      const searchable = [
        payment.borrowerName,
        String(payment.id),
        String(payment.loanId),
        payment.method,
        payment.note ?? '',
        String(payment.amount),
        loan?.borrowerEmail ?? '',
      ]
        .join(' ')
        .toLowerCase()
      return terms.some((term) => searchable.includes(term))
    })
  }, [data.payments, loanById, method, query])

  const total = data.payments.reduce((sum, payment) => sum + payment.amount, 0)
  const thisMonth = data.payments.filter((payment) => isThisMonth(payment.paidAt)).reduce((sum, payment) => sum + payment.amount, 0)
  const upiShare =
    data.payments.length > 0
      ? (data.payments.filter((payment) => payment.method === 'upi').length / data.payments.length) * 100
      : 0
  const average = data.payments.length > 0 ? total / data.payments.length : 0

  const selectedLoan = selectedLoanId !== null ? loanById.get(selectedLoanId) ?? null : null
  const isCustomer = user.role === 'customer'

  async function openReceiptById(paymentId: number) {
    setLoadingReceipt(paymentId)
    try {
      const response = await fetch(`/api/payments/${paymentId}/receipt`)
      if (!response.ok) throw new Error('Could not load this receipt')
      setReceipt((await response.json()) as PaymentReceipt)
    } catch {
      setReceipt(null)
    } finally {
      setLoadingReceipt(null)
    }
  }

  async function openReceipt(payment: PaymentRow) {
    await openReceiptById(payment.id)
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <ArrowDownLeft className="size-3 text-primary" aria-hidden="true" /> Collected
          </p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{formatCurrency(total, 'compact')}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{data.payments.length} repayments</p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <CalendarDays className="size-3 text-primary" aria-hidden="true" /> This month
          </p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{formatCurrency(thisMonth, 'compact')}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Month-to-date receipts</p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Activity className="size-3 text-primary" aria-hidden="true" /> UPI share
          </p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{upiShare.toFixed(0)}%</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Of repayment volume</p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Wallet className="size-3 text-primary" aria-hidden="true" /> Average ticket
          </p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{formatCurrency(average, 'compact')}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Per repayment</p>
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search borrower, loan #, UPI ref…"
              aria-label="Search repayments"
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setPayOnlineLoanId(null)
                setPayOnlineOpen(true)
              }}
              className="rounded-xl"
            >
              <CreditCard className="size-3.5" aria-hidden="true" /> Pay online
            </Button>
            <a
              href="/api/export?type=payments"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}
            >
              <Download className="size-3.5" aria-hidden="true" /> Export CSV
            </a>
            <Button type="button" variant="outline" size="sm" onClick={() => void mutate()} className="rounded-xl">
              Refresh
            </Button>
          </div>
        </div>
        <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Filter by payment method">
          {METHODS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={method === item}
              onClick={() => setMethod(item)}
              className={cn(
                'rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                method === item ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {item === 'all' ? 'All methods' : methodLabel(item)}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {error ? 'Live sync paused — retrying.' : `${visible.length} of ${data.payments.length} repayments`}
        </p>
      </section>

      <section className="overflow-hidden rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-[var(--app-border)] text-left text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                <th scope="col" className="px-4 py-3 font-medium">Paid</th>
                <th scope="col" className="px-4 py-3 font-medium">Borrower</th>
                <th scope="col" className="px-4 py-3 font-medium">Loan</th>
                <th scope="col" className="px-4 py-3 font-medium">Method</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
                <th scope="col" className="px-4 py-3 font-medium">Note</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--app-border)]">
              {visible.map((payment) => (
                <tr key={payment.id} className="transition hover:bg-muted/30">
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    <span className="block text-foreground">{formatDate(payment.paidAt)}</span>
                    <span className="font-mono text-[10px]">#{payment.id}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="block text-xs font-medium text-foreground">{payment.borrowerName}</span>
                    <span className="block text-[10px] text-muted-foreground">
                      {loanById.get(payment.loanId)?.borrowerEmail ?? '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => setSelectedLoanId(payment.loanId)}
                      className="rounded-lg border border-[var(--app-border)] px-2 py-1 font-mono text-[10px] text-muted-foreground transition hover:bg-accent hover:text-foreground"
                    >
                      #{payment.loanId}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        'inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset',
                        methodStyle[payment.method] ?? methodStyle.cash,
                      )}
                    >
                      {methodLabel(payment.method)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-chart-1 tabular-nums">
                    +{formatCurrency(payment.amount, 'precise')}
                  </td>
                  <td className="max-w-48 truncate px-4 py-3 text-xs text-muted-foreground">{payment.note ?? '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => void openReceipt(payment)}
                      disabled={loadingReceipt === payment.id}
                      className="rounded-lg"
                    >
                      {loadingReceipt === payment.id ? (
                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Receipt className="size-3" aria-hidden="true" />
                      )}
                      View
                    </Button>
                  </td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-sm text-muted-foreground">
                    No repayments match this view.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--app-border)] px-4 py-3 text-[11px] text-muted-foreground">
          <span>
            {isCustomer
              ? 'Receipts are available for every repayment on your loans.'
              : 'Every receipt is generated from the audited repayment ledger.'}
          </span>
          <span>Showing {visible.length} records</span>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Online gateway transactions</h2>
          <p className="text-xs text-muted-foreground">
            Order, capture, failure and refund lifecycle for Razorpay payments. Retry a failed attempt or open the
            printable receipt.
          </p>
        </div>
        <PaymentTransactionsPanel
          isAdmin={user.role === 'admin'}
          isCustomer={isCustomer}
          onRetry={(loanId) => {
            setPayOnlineLoanId(loanId)
            setPayOnlineOpen(true)
          }}
        />
      </section>

      <OnlinePaymentDialog
        open={payOnlineOpen}
        onOpenChange={(open) => {
          setPayOnlineOpen(open)
          if (!open) setPayOnlineLoanId(null)
        }}
        loans={data.loans}
        initialLoanId={payOnlineLoanId}
        onPaid={(paymentId) => {
          void mutate()
          router.refresh()
          if (typeof paymentId === 'number') void openReceiptById(paymentId)
        }}
      />

      <LoanDetailDialog
        loan={selectedLoan}
        payments={data.payments}
        documents={data.documents ?? []}
        onClose={() => setSelectedLoanId(null)}
        onChanged={() => {
          void mutate()
          router.refresh()
        }}
        role={user.role}
        currentBorrowerId={user.borrowerId}
      />

      <Dialog open={receipt !== null} onOpenChange={(open) => !open && setReceipt(null)}>
        <DialogContent className="sm:max-w-md">
          {receipt && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Receipt className="size-4 text-primary" aria-hidden="true" /> Repayment receipt
                </DialogTitle>
                <DialogDescription>
                  {receipt.receiptNumber} · {formatDate(receipt.paidAt)}
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-xl border border-[var(--app-border)] bg-muted/30 p-4 text-xs">
                <div className="flex items-center justify-between border-b border-[var(--app-border)] pb-2">
                  <span className="font-semibold text-foreground">Ledgerly</span>
                  <span className="font-mono text-muted-foreground">{receipt.receiptNumber}</span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2">
                  <div>
                    <dt className="text-muted-foreground">Paid by</dt>
                    <dd className="font-medium text-foreground">{receipt.borrowerName}</dd>
                    <dd className="truncate text-[10px] text-muted-foreground">{receipt.borrowerEmail}</dd>
                    <dd className="truncate text-[10px] text-muted-foreground">
                      {receipt.borrowerPhone ?? 'Phone not on file'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Loan</dt>
                    <dd className="font-mono text-foreground">#{receipt.loanId}</dd>
                    <dd className="truncate text-[10px] text-muted-foreground">
                      {receipt.loanPurpose ?? 'Loan account'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Method</dt>
                    <dd className="text-foreground">{methodLabel(receipt.method)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Paid on</dt>
                    <dd className="text-foreground">{formatDate(receipt.paidAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Amount</dt>
                    <dd className="font-mono font-semibold text-primary">{formatCurrency(receipt.amount, 'precise')}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Total repaid</dt>
                    <dd className="font-mono text-foreground">{formatCurrency(receipt.totalPaid, 'precise')}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Remaining</dt>
                    <dd className="font-mono text-foreground">{formatCurrency(receipt.remainingBalance, 'precise')}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Loan principal</dt>
                    <dd className="font-mono text-foreground">{formatCurrency(receipt.loanPrincipal, 'precise')}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Interest / term</dt>
                    <dd className="text-foreground">
                      {receipt.interestRate.toFixed(2)}% · {receipt.termMonths} months
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Monthly EMI</dt>
                    <dd className="font-mono text-foreground">{formatCurrency(receipt.monthlyPayment, 'precise')}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Gateway reference</dt>
                    <dd className="truncate font-mono text-[10px] text-foreground">
                      {receipt.gatewayReference ?? '—'}
                    </dd>
                  </div>
                </dl>
                {receipt.note && <p className="mt-3 text-muted-foreground">Note: {receipt.note}</p>}
                <p className="mt-3 text-[10px] text-muted-foreground">
                  System-generated receipt. Retain for your records.
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <a
                  href={`/api/payments/${receipt.paymentId}/receipt?format=html`}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'rounded-xl')}
                >
                  <Download className="size-3.5" aria-hidden="true" /> Print / save PDF
                </a>
                <Button type="button" variant="outline" onClick={() => window.print()}>
                  <Printer className="size-3.5" aria-hidden="true" /> Print
                </Button>
                <Button type="button" onClick={() => setReceipt(null)}>Done</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
