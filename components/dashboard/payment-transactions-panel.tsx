'use client'

import {
  CheckCircle2,
  CircleSlash,
  Clock,
  CreditCard,
  ExternalLink,
  Loader2,
  Receipt,
  RefreshCcw,
  RotateCcw,
  Search,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import useSWR from 'swr'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatCurrency, formatDate } from '@/lib/finance'
import type {
  PaymentRefundRow,
  PaymentTransactionRow,
  PaymentTransactionStats,
  PaymentTransactionStatus,
} from '@/lib/types'
import { cn } from '@/lib/utils'

type TransactionsResponse = {
  transactions: PaymentTransactionRow[]
  refunds: PaymentRefundRow[]
  stats: PaymentTransactionStats | null
}

const fetcher = async (url: string): Promise<TransactionsResponse> => {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error('Failed to sync gateway transactions')
  return response.json()
}

const STATUSES: { value: PaymentTransactionStatus | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'paid', label: 'Successful' },
  { value: 'created', label: 'Pending' },
  { value: 'failed', label: 'Failed' },
  { value: 'refunded', label: 'Refunded' },
]

const statusStyle: Record<PaymentTransactionStatus, string> = {
  paid: 'bg-chart-1/12 text-chart-1 ring-chart-1/25',
  created: 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
  failed: 'bg-destructive/12 text-destructive ring-destructive/25',
  refunded: 'bg-muted text-muted-foreground ring-border',
}

const statusLabel: Record<PaymentTransactionStatus, string> = {
  paid: 'Successful',
  created: 'Pending',
  failed: 'Failed',
  refunded: 'Refunded',
}

export function PaymentTransactionsPanel({
  onRetry,
  isAdmin,
  isCustomer,
}: {
  onRetry: (loanId: number) => void
  isAdmin: boolean
  isCustomer: boolean
}) {
  const [status, setStatus] = useState<PaymentTransactionStatus | 'all'>('all')
  const [query, setQuery] = useState('')
  const [refundTarget, setRefundTarget] = useState<PaymentTransactionRow | null>(null)

  const key = useMemo(() => {
    const params = new URLSearchParams()
    if (status !== 'all') params.set('status', status)
    if (query.trim()) params.set('q', query.trim())
    const suffix = params.toString()
    return `/api/payments/transactions${suffix ? `?${suffix}` : ''}`
  }, [status, query])

  const { data, mutate, error } = useSWR(key, fetcher, {
    refreshInterval: 10000,
    revalidateOnFocus: true,
    keepPreviousData: true,
  })

  const transactions = data?.transactions ?? []
  const stats = data?.stats ?? null

  return (
    <section className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          icon={CheckCircle2}
          label="Successful"
          value={stats ? String(stats.paid) : '—'}
          hint={stats ? formatCurrency(stats.successfulAmount, 'compact') : 'Verified captures'}
          tone="text-chart-1"
        />
        <StatCard
          icon={Clock}
          label="Pending"
          value={stats ? String(stats.created) : '—'}
          hint="Awaiting confirmation"
          tone="text-chart-2"
        />
        <StatCard
          icon={CircleSlash}
          label="Failed"
          value={stats ? String(stats.failed) : '—'}
          hint={stats ? formatCurrency(stats.failedAmount, 'compact') : 'No money captured'}
          tone="text-destructive"
        />
        <StatCard
          icon={RotateCcw}
          label="Refunded"
          value={stats ? String(stats.refunded) : '—'}
          hint={stats ? formatCurrency(stats.refundedAmount, 'compact') : 'Returned to customers'}
          tone="text-muted-foreground"
        />
      </div>

      <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search order, payment or loan #"
              aria-label="Search gateway transactions"
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-1 overflow-x-auto" role="tablist" aria-label="Filter transactions by status">
            {STATUSES.map((item) => (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={status === item.value}
                onClick={() => setStatus(item.value)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  status === item.value ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground" aria-live="polite">
          {error ? 'Live sync paused — retrying.' : `${transactions.length} gateway transaction${transactions.length === 1 ? '' : 's'}`}
          {stats ? ` · ${formatCurrency(stats.todayAmount, 'compact')} today · ${formatCurrency(stats.monthAmount, 'compact')} this month` : ''}
        </p>
      </div>

      <div className="overflow-hidden rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-[var(--app-border)] text-left text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                <th scope="col" className="px-4 py-3 font-medium">Created</th>
                <th scope="col" className="px-4 py-3 font-medium">Paid by</th>
                <th scope="col" className="px-4 py-3 font-medium">Loan</th>
                <th scope="col" className="px-4 py-3 font-medium">Reference</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--app-border)]">
              {transactions.map((txn) => (
                <tr key={txn.id} className="transition hover:bg-muted/30">
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    <span className="block text-foreground">{formatDate(txn.createdAt)}</span>
                    <span className="font-mono text-[10px]">txn #{txn.id}</span>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="block font-medium text-foreground">{txn.borrowerName}</span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {txn.borrowerEmail || `borrower #${txn.borrowerId}`}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => onRetry(txn.loanId)}
                      className="rounded-lg border border-[var(--app-border)] px-2 py-1 font-mono text-[10px] text-muted-foreground transition hover:bg-accent hover:text-foreground"
                    >
                      #{txn.loanId}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-[11px] text-muted-foreground">
                    <span className="block truncate font-mono">{txn.gatewayPaymentId ?? txn.orderId ?? '—'}</span>
                    {txn.failureReason && (
                      <span className="mt-0.5 block max-w-56 truncate text-[10px] text-destructive">{txn.failureReason}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                    {formatCurrency(txn.amount, 'precise')}
                    {txn.status === 'refunded' && txn.refundedAmount > 0 && (
                      <span className="block text-[10px] font-normal text-muted-foreground">
                        −{formatCurrency(txn.refundedAmount, 'precise')}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset', statusStyle[txn.status])}>
                      {statusLabel[txn.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {txn.status === 'failed' && (
                        <Button type="button" variant="outline" size="xs" onClick={() => onRetry(txn.loanId)} className="rounded-lg">
                          <RefreshCcw className="size-3" aria-hidden="true" /> Retry
                        </Button>
                      )}
                      {txn.status === 'paid' && txn.paymentId !== null && (
                        <a
                          href={`/api/payments/${txn.paymentId}/receipt?format=html`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--app-border)] px-2 text-[11px] font-medium text-foreground transition hover:bg-accent"
                        >
                          <Receipt className="size-3" aria-hidden="true" /> Receipt
                          <ExternalLink className="size-2.5 opacity-60" aria-hidden="true" />
                        </a>
                      )}
                      {isAdmin && txn.status === 'paid' && txn.paymentId !== null && (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => setRefundTarget(txn)}
                          className="rounded-lg"
                        >
                          <RotateCcw className="size-3" aria-hidden="true" /> Refund
                        </Button>
                      )}
                      {txn.status === 'created' && (
                        <span className="inline-flex h-7 items-center gap-1 rounded-lg bg-muted px-2 text-[10px] text-muted-foreground">
                          <Loader2 className="size-3 animate-spin" aria-hidden="true" /> Verifying
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {transactions.length === 0 && !error && (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-sm text-muted-foreground">
                    No gateway transactions match this view. Start an online repayment to see the full lifecycle here.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--app-border)] px-4 py-3 text-[11px] text-muted-foreground">
          <span>Every order, capture, failure and refund is recorded and reconciled with Razorpay.</span>
          <span className="inline-flex items-center gap-1">
            <CreditCard className="size-3" aria-hidden="true" /> PCI-DSS checkout
          </span>
        </div>
      </div>

      {isAdmin && (
        <RefundDialog
          target={refundTarget}
          onClose={() => setRefundTarget(null)}
          onDone={() => {
            void mutate()
            setRefundTarget(null)
          }}
        />
      )}
    </section>
  )
}

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: typeof CreditCard
  label: string
  value: string
  hint: string
  tone: string
}) {
  return (
    <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
      <p className={cn('flex items-center gap-1.5 text-[11px] text-muted-foreground', tone)}>
        <Icon className="size-3" aria-hidden="true" /> {label}
      </p>
      <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
    </div>
  )
}

function RefundDialog({
  target,
  onClose,
  onDone,
}: {
  target: PaymentTransactionRow | null
  onClose: () => void
  onDone: () => void
}) {
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  const max = target?.amount ?? 0

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!target || target.paymentId === null) return
    setError('')
    const value = amount.trim() === '' ? max : Number(amount)
    if (!Number.isFinite(value) || value <= 0) {
      setError('Enter a refund amount greater than zero.')
      return
    }
    if (value > max + 0.001) {
      setError(`The maximum refund is ${formatCurrency(max, 'precise')}.`)
      return
    }
    setPending(true)
    try {
      const response = await fetch(`/api/payments/${target.paymentId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: value, reason }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) {
        setError(body?.error ?? 'Could not process the refund.')
        return
      }
      toast.success(`Refund ${body?.refund?.id ?? ''} submitted to Razorpay`)
      setAmount('')
      setReason('')
      onDone()
    } catch {
      setError('Unable to reach the refund service.')
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) {
          setAmount('')
          setReason('')
          setError('')
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <RotateCcw className="size-4 text-primary" aria-hidden="true" /> Refund payment
          </DialogTitle>
          <DialogDescription>
            Refund a captured Razorpay payment. The customer receives the money through the original payment
            method. This action is audited.
          </DialogDescription>
        </DialogHeader>
        {target && (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <div className="rounded-xl bg-muted/50 p-3 text-xs">
              <p className="text-muted-foreground">Original repayment</p>
              <p className="mt-1 font-mono text-lg font-semibold text-foreground">
                {formatCurrency(target.amount, 'precise')}
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {target.borrowerName} · loan #{target.loanId} · {target.gatewayPaymentId ?? 'gateway payment'}
              </p>
            </div>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
              Refund amount (₹)
              <Input
                type="number"
                min="0.01"
                step="0.01"
                max={max}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder={max.toFixed(2)}
                className="font-mono"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
              Reason
              <Input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                placeholder="Duplicate payment, customer request…"
              />
            </label>
            {error && (
              <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <RotateCcw className="size-3.5" aria-hidden="true" />}
                {pending ? 'Refunding…' : 'Issue refund'}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
