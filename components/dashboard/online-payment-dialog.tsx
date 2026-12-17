'use client'

import { CreditCard, Loader2, Lock, ShieldCheck, Smartphone, Building2, Wallet } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { loadRazorpayCheckout } from '@/components/dashboard/razorpay-checkout'
import { formatCurrency } from '@/lib/finance'
import type { LoanRow } from '@/lib/types'
import { cn } from '@/lib/utils'

type GatewayConfig = {
  provider: string
  currency: string
  configured: boolean
  demoMode: boolean
  testMode: boolean
  liveMode?: boolean
  blocked?: boolean
  reason?: string | null
  methods: string[]
  cardTokenisation: boolean
}

type Method = 'upi' | 'card' | 'netbanking' | 'wallet'

const METHOD_META: { value: Method; label: string; hint: string; icon: typeof CreditCard }[] = [
  { value: 'upi', label: 'UPI', hint: 'GPay, PhonePe, Paytm', icon: Smartphone },
  { value: 'card', label: 'Card', hint: 'Credit or debit', icon: CreditCard },
  { value: 'netbanking', label: 'Netbanking', hint: 'All major banks', icon: Building2 },
  { value: 'wallet', label: 'Wallet', hint: 'Razorpay wallets', icon: Wallet },
]

function defaultAmount(loan: LoanRow | null): string {
  if (!loan) return ''
  const amount = Math.min(loan.monthlyPayment, loan.outstanding)
  return (amount > 0 ? amount : loan.outstanding).toFixed(2)
}

export function OnlinePaymentDialog({
  open,
  onOpenChange,
  loans,
  onPaid,
  initialLoanId = null,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  loans: LoanRow[]
  onPaid: (paymentId?: number) => void
  initialLoanId?: number | null
}) {
  const payable = useMemo(
    () => loans.filter((loan) => (loan.status === 'active' || loan.status === 'defaulted') && loan.outstanding > 0.009),
    [loans],
  )
  const [loanId, setLoanId] = useState<number | null>(payable[0]?.id ?? null)
  const [amount, setAmount] = useState(() => defaultAmount(payable[0] ?? null))
  const [method, setMethod] = useState<Method>('upi')
  const [config, setConfig] = useState<GatewayConfig | null>(null)
  const [configError, setConfigError] = useState<string | null>(null)
  const [paying, setPaying] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loan = payable.find((entry) => entry.id === loanId) ?? null

  useEffect(() => {
    if (!open) return
    setError(null)
    setPaying(false)
  }, [open])

  useEffect(() => {
    setLoanId((current) => {
      if (initialLoanId !== null && payable.some((entry) => entry.id === initialLoanId)) {
        return initialLoanId
      }
      return payable.some((entry) => entry.id === current) ? current : payable[0]?.id ?? null
    })
  }, [payable, initialLoanId])

  useEffect(() => {
    if (!loan) {
      setAmount('')
      return
    }
    setAmount(defaultAmount(loan))
  }, [loan?.id, loan?.monthlyPayment, loan?.outstanding])

  useEffect(() => {
    if (!open || config) return
    let active = true
    fetch('/api/payments/razorpay/config', { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json().catch(() => null)
        if (!response.ok) throw new Error(body?.error ?? 'Could not reach the payment gateway.')
        if (active) setConfig(body as GatewayConfig)
      })
      .catch((reason) => {
        if (active) setConfigError(reason instanceof Error ? reason.message : 'Could not reach the payment gateway.')
      })
    return () => {
      active = false
    }
  }, [open, config])

  function selectLoan(nextId: number) {
    const next = payable.find((entry) => entry.id === nextId) ?? null
    setLoanId(nextId)
    setAmount(defaultAmount(next))
    setError(null)
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (paying || !loan) return
    const value = Number(amount)
    if (!Number.isFinite(value) || value < 1) {
      setError('Enter a payment amount of at least ₹1.00.')
      return
    }
    if (value > loan.outstanding + 0.01) {
      setError(`Amount cannot exceed the outstanding balance of ${formatCurrency(loan.outstanding, 'precise')}.`)
      return
    }

    setError(null)
    setPaying(true)
    try {
      const orderResponse = await fetch('/api/payments/razorpay/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loanId: loan.id, amount: value }),
      })
      const order = await orderResponse.json().catch(() => null)
      if (!orderResponse.ok) throw new Error(order?.error ?? 'Could not start the payment.')

      if (order.demo) {
        const confirmed = window.confirm(
          `Demo checkout — no real money moves.\n\nConfirm a demo payment of ${formatCurrency(value, 'precise')} for loan #${loan.id}?`,
        )
        if (!confirmed) {
          setPaying(false)
          return
        }
        const verifyResponse = await fetch('/api/payments/razorpay/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            demo: true,
            demoOrderId: order.orderId,
            loanId: loan.id,
            amount: value,
          }),
        })
        const result = await verifyResponse.json().catch(() => null)
        if (!verifyResponse.ok) throw new Error(result?.error ?? 'Could not record the demo payment.')
        toast.success(result?.paidOff ? 'Loan paid off in full. Receipt ready.' : 'Demo payment recorded. Receipt ready.')
        onPaid(result?.paymentId)
        setPaying(false)
        onOpenChange(false)
        return
      }

      await loadRazorpayCheckout()
      if (!window.Razorpay) throw new Error('Razorpay Checkout did not initialize.')

      let verifying = false
      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: 'Ledgerly',
        description: `Loan #${loan.id} repayment`,
        order_id: order.orderId,
        prefill: { name: order.borrowerName, email: order.borrowerEmail, method },
        theme: { color: '#0f766e' },
        remember_customer: true,
        handler: async (response) => {
          if (verifying) return
          verifying = true
          try {
            const verifyResponse = await fetch('/api/payments/razorpay/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(response),
            })
            const result = await verifyResponse.json().catch(() => null)
            if (!verifyResponse.ok) throw new Error(result?.error ?? 'Could not verify the payment.')
            toast.success(result?.paidOff ? 'Loan paid off in full. Receipt ready.' : 'Payment received. Receipt ready.')
            onPaid(result?.paymentId)
            onOpenChange(false)
          } catch (paymentError) {
            setError(paymentError instanceof Error ? paymentError.message : 'Could not verify the payment.')
          } finally {
            setPaying(false)
          }
        },
        modal: { ondismiss: () => setPaying(false) },
      })
      checkout.on('payment.failed', (response) => {
        setError(response.error?.description ?? 'The payment failed. Please try again.')
        setPaying(false)
      })
      checkout.open()
    } catch (paymentError) {
      setError(paymentError instanceof Error ? paymentError.message : 'Could not start the payment.')
      setPaying(false)
    }
  }

  const gatewayLabel = !config
    ? configError
      ? 'Gateway unavailable'
      : 'Checking gateway…'
    : config.blocked
      ? 'Live payments blocked'
      : config.configured
        ? config.testMode
          ? 'Razorpay test mode'
          : 'Razorpay live'
        : config.demoMode
          ? 'Demo checkout · no real money'
          : 'Gateway not configured'

  const gatewayReady = Boolean(config && (config.configured || config.demoMode))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CreditCard className="size-4 text-primary" aria-hidden="true" /> Pay online
          </DialogTitle>
          <DialogDescription>
            UPI, cards, netbanking and wallets via Razorpay. Card details are entered on Razorpay&apos;s secure
            checkout and never touch Ledgerly.
          </DialogDescription>
        </DialogHeader>

        {payable.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--app-border)] px-4 py-8 text-center">
            <p className="text-sm font-medium text-foreground">Nothing to pay right now</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Online repayments are available for active or overdue loans with an outstanding balance.
            </p>
          </div>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={submit}>
            <div className="flex items-center justify-between rounded-xl border border-[var(--app-border)] bg-muted/30 px-3 py-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
                {gatewayLabel}
              </span>
              <span className="text-[10px] font-semibold tracking-wide text-primary">PCI-DSS · Razorpay</span>
            </div>

            {loan && (
              <div className="rounded-xl border border-[var(--app-border)] bg-muted/30 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">Paying as</p>
                    <p className="truncate text-sm font-semibold text-foreground">{loan.borrowerName}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{loan.borrowerEmail}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {loan.borrowerPhone ?? 'Phone not on file'}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                    Borrower #{loan.borrowerId}
                  </span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                  <div>
                    <dt className="text-muted-foreground">Loan</dt>
                    <dd className="truncate text-foreground">
                      #{loan.id} · {loan.purpose || 'Loan'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Outstanding</dt>
                    <dd className="font-mono text-foreground">{formatCurrency(loan.outstanding, 'precise')}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Monthly EMI</dt>
                    <dd className="font-mono text-foreground">{formatCurrency(loan.monthlyPayment, 'precise')}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Credit score</dt>
                    <dd className="text-foreground">{loan.creditScore ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Monthly income</dt>
                    <dd className="font-mono text-foreground">
                      {loan.monthlyIncome ? formatCurrency(loan.monthlyIncome, 'precise') : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Loan status</dt>
                    <dd className="text-foreground capitalize">{loan.status}</dd>
                  </div>
                </dl>
              </div>
            )}

            <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
              Loan
              <select
                value={loanId ?? ''}
                onChange={(event) => selectLoan(Number(event.target.value))}
                aria-label="Loan to pay"
                className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {payable.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    #{entry.id} · {entry.purpose || 'Loan'} · {formatCurrency(entry.outstanding, 'precise')} due
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="online-payment-amount" className="text-xs font-medium text-foreground">
                Amount
              </label>
              <Input
                id="online-payment-amount"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="1"
                max={loan?.outstanding ?? undefined}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                aria-label="Payment amount"
                className="font-mono"
                required
              />
              {loan && (
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setAmount(Math.min(loan.monthlyPayment, loan.outstanding).toFixed(2))}
                  >
                    Monthly · {formatCurrency(Math.min(loan.monthlyPayment, loan.outstanding), 'precise')}
                  </Button>
                  <Button type="button" variant="outline" size="xs" onClick={() => setAmount(loan.outstanding.toFixed(2))}>
                    Full balance · {formatCurrency(loan.outstanding, 'precise')}
                  </Button>
                </div>
              )}
            </div>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="text-xs font-medium text-foreground">Payment method</legend>
              <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Payment method">
                {METHOD_META.map((item) => {
                  const Icon = item.icon
                  const active = method === item.value
                  return (
                    <button
                      key={item.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setMethod(item.value)}
                      className={cn(
                        'flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active
                          ? 'border-primary/40 bg-primary/[0.06] text-foreground'
                          : 'border-[var(--app-border)] text-muted-foreground hover:bg-accent/40',
                      )}
                    >
                      <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium">{item.label}</span>
                        <span className="block truncate text-[10px] text-muted-foreground">{item.hint}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </fieldset>

            {error && (
              <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}

            {!gatewayReady && config && config.blocked && (
              <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {config.reason ?? 'Live Razorpay payments are blocked by default.'}
              </p>
            )}

            {!gatewayReady && config && !config.demoMode && !config.blocked && (
              <p className="rounded-xl border border-chart-2/25 bg-chart-2/8 px-3 py-2 text-xs text-chart-2">
                Online payments are disabled until <code>RAZORPAY_KEY_ID</code> and{' '}
                <code>RAZORPAY_KEY_SECRET</code> are configured on the server.
              </p>
            )}

            {config?.demoMode && (
              <p className="rounded-xl border border-chart-2/25 bg-chart-2/8 px-3 py-2 text-xs text-chart-2">
                Demo checkout: recording this payment updates Ledgerly only. No real money moves and no card
                or UPI details are collected.
              </p>
            )}

            <div className="flex items-start gap-2 rounded-xl bg-muted/30 px-3 py-2 text-[10px] text-muted-foreground">
              <Lock className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
              <span>
                You will be redirected to Razorpay to authorise the payment. New cards can be saved for faster
                checkout under RBI tokenisation rules. Ledgerly only stores the resulting payment reference.
              </span>
            </div>

            <Button type="submit" disabled={paying || !gatewayReady} className="h-10 rounded-xl">
              {paying ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <CreditCard className="size-4" aria-hidden="true" />}
              {paying ? 'Starting checkout…' : `Pay ${formatCurrency(Number(amount) || 0, 'precise')} securely`}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
