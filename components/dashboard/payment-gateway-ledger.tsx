'use client'

import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, CreditCard, ExternalLink, Loader2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatCurrency, formatDate, PAYMENT_METHOD_LABELS } from '@/lib/finance'
import type { LoanRow, PaymentRow } from '@/lib/types'

type GatewayConfig = {
  configured: boolean
  testMode: boolean
  demoMode?: boolean
  liveMode?: boolean
  blocked?: boolean
  reason?: string | null
  provider: string
  currency: string
  methods: string[]
}

export function PaymentGatewayLedger({
  loans,
  payments,
  onOpenLoan,
}: {
  loans: LoanRow[]
  payments: PaymentRow[]
  onOpenLoan: (loanId: number) => void
}) {
  const [config, setConfig] = useState<GatewayConfig | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    fetch('/api/payments/razorpay/config', { cache: 'no-store' })
      .then((response) => response.json())
      .then((body: GatewayConfig) => {
        if (active) setConfig(body)
      })
      .catch(() => {
        if (active) setConfig(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const repayableLoans = useMemo(
    () =>
      loans.filter(
        (loan) =>
          (loan.status === 'active' || loan.status === 'defaulted') &&
          loan.outstanding > 0,
      ),
    [loans],
  )
  const onlinePayments = useMemo(
    () => payments.filter((payment) => payment.method === 'razorpay'),
    [payments],
  )

  const methodLabels: Record<string, string> = {
    upi: 'UPI',
    card: 'Cards',
    netbanking: 'Netbanking',
    wallet: 'Wallets',
  }

  return (
    <section id="payments" className="scroll-mt-6 rounded-2xl border bg-card xl:col-span-3">
      <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-medium">Payment gateway</h2>
          <p className="text-xs text-muted-foreground">Razorpay checkout and online payment ledger</p>
        </div>
        {loading ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading gateway status" />
        ) : config?.blocked ? (
          <span
            title={config.reason ?? undefined}
            className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive"
          >
            Live payments blocked
          </span>
        ) : config?.configured ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-chart-1/10 px-2.5 py-1 text-xs font-medium text-chart-1">
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
            {config.testMode ? 'Test mode enabled' : 'Live mode enabled'}
          </span>
        ) : config?.demoMode ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-chart-2/10 px-2.5 py-1 text-xs font-medium text-chart-2">
            Demo mode · no real money
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-chart-2/10 px-2.5 py-1 text-xs font-medium text-chart-2">
            Configuration required
          </span>
        )}
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-[280px_1fr]">
        <div className="rounded-xl border bg-muted/30 p-4">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <CreditCard className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-semibold">Razorpay</p>
              <p className="text-xs text-muted-foreground">India · INR</p>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-1.5">
            {(config?.methods ?? ['upi', 'card', 'netbanking', 'wallet']).map((method) => (
              <span key={method} className="rounded-md border bg-background px-2 py-1 text-[11px] text-foreground">
                {methodLabels[method] ?? method}
              </span>
            ))}
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-lg border border-chart-1/20 bg-chart-1/5 p-2.5">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-chart-1" aria-hidden="true" />
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Signature and payment capture are verified by Ledgerly before recording a payment.
            </p>
          </div>
        </div>

        <div className="min-w-0">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium">Repayments available</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {repayableLoans.length} loan{repayableLoans.length === 1 ? '' : 's'} with an outstanding balance
              </p>
            </div>
          </div>

          {repayableLoans.length > 0 ? (
            <div className="mt-3 max-h-48 overflow-y-auto rounded-xl border">
              {repayableLoans.map((loan) => (
                <div key={loan.id} className="flex items-center gap-3 border-b px-3 py-2.5 last:border-b-0">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{loan.borrowerName}</p>
                    <p className="text-[11px] text-muted-foreground">
                      Loan #{loan.id} · Outstanding {formatCurrency(loan.outstanding, 'precise')}
                    </p>
                  </div>
                  <Button type="button" size="sm" variant="secondary" onClick={() => onOpenLoan(loan.id)}>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    Open payment
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 rounded-xl border px-3 py-8 text-center text-xs text-muted-foreground">
              No outstanding loan repayments.
            </p>
          )}
        </div>
      </div>

      <div className="border-t">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div>
            <h3 className="text-sm font-medium">Online payment ledger</h3>
            <p className="text-xs text-muted-foreground">Verified Razorpay transactions only</p>
          </div>
          <span className="rounded-full bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
            {onlinePayments.length}
          </span>
        </div>

        {onlinePayments.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">Borrower</th>
                  <th className="px-4 py-2.5 font-medium">Loan</th>
                  <th className="px-4 py-2.5 font-medium">Method</th>
                  <th className="px-4 py-2.5 font-medium">Date</th>
                  <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody>
                {onlinePayments.map((payment) => (
                  <tr key={payment.id} className="border-t">
                    <td className="px-4 py-3">{payment.borrowerName}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">#{payment.loanId}</td>
                    <td className="px-4 py-3 text-xs">{PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{formatDate(payment.paidAt)}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {formatCurrency(payment.amount, 'precise')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            No verified Razorpay payments have been recorded yet.
          </p>
        )}
      </div>
    </section>
  )
}
