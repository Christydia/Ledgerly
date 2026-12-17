'use client'

import { ArrowRight, Calculator, CheckCircle2, IndianRupee, Sparkles, Wallet } from 'lucide-react'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatCurrency } from '@/lib/finance'
import {
  amortizationSchedule,
  emiBreakdown,
  estimateAffordability,
  LOAN_PRODUCTS,
} from '@/lib/loan-products'
import { cn } from '@/lib/utils'

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

const selectClass =
  'h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

export function EmiCalculator() {
  const [productId, setProductId] = useState(LOAN_PRODUCTS[0]!.id)
  const product = LOAN_PRODUCTS.find((item) => item.id === productId) ?? LOAN_PRODUCTS[0]!
  const [amount, setAmount] = useState(Math.round((product.amountMin + product.amountMax) / 2))
  const [rate, setRate] = useState(product.rateMin)
  const [months, setMonths] = useState(36)
  const [income, setIncome] = useState(75_000)
  const [existingEmi, setExistingEmi] = useState(0)

  const breakdown = useMemo(() => emiBreakdown(amount, rate, months), [amount, rate, months])
  const schedule = useMemo(
    () => amortizationSchedule(amount, rate, months).slice(0, 12),
    [amount, rate, months],
  )
  const affordability = useMemo(
    () =>
      estimateAffordability({
        monthlyIncome: income,
        existingEmi,
        annualRate: rate,
        months,
        foir: 0.5,
      }),
    [income, existingEmi, rate, months],
  )

  const eligible = breakdown.principal > 0 && breakdown.principal <= affordability.maxPrincipal

  function chooseProduct(nextId: string) {
    const next = LOAN_PRODUCTS.find((item) => item.id === nextId)
    if (!next) return
    setProductId(next.id)
    setAmount(Math.round((next.amountMin + next.amountMax) / 2))
    setRate(next.rateMin)
    setMonths(clamp(months, next.tenureMin, next.tenureMax))
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex flex-col gap-4">
        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Calculator className="size-4 text-primary" aria-hidden="true" /> EMI calculator
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Reducing-balance estimate. Final pricing depends on underwriting.
              </p>
            </div>
            <select
              value={productId}
              onChange={(event) => chooseProduct(event.target.value)}
              className={cn(selectClass, 'w-auto min-w-44')}
              aria-label="Loan product"
            >
              {LOAN_PRODUCTS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="flex flex-col gap-2 text-[11px] font-medium text-muted-foreground">
              <span className="flex items-center justify-between">
                Loan amount <span className="font-mono text-foreground">{formatCurrency(amount, 'compact')}</span>
              </span>
              <input
                type="range"
                min={product.amountMin}
                max={product.amountMax}
                step={1000}
                value={amount}
                onChange={(event) => setAmount(clamp(Number(event.target.value), product.amountMin, product.amountMax))}
                className="w-full accent-[var(--primary)]"
                aria-label="Loan amount"
              />
              <Input
                type="number"
                min={product.amountMin}
                max={product.amountMax}
                step={1000}
                value={amount}
                onChange={(event) => setAmount(clamp(Number(event.target.value), product.amountMin, product.amountMax))}
                className="h-8 font-mono text-xs"
                aria-label="Loan amount in rupees"
              />
            </label>
            <label className="flex flex-col gap-2 text-[11px] font-medium text-muted-foreground">
              <span className="flex items-center justify-between">
                Interest rate <span className="font-mono text-foreground">{rate.toFixed(2)}%</span>
              </span>
              <input
                type="range"
                min={product.rateMin}
                max={product.rateMax}
                step={0.05}
                value={rate}
                onChange={(event) => setRate(clamp(Number(event.target.value), product.rateMin, product.rateMax))}
                className="w-full accent-[var(--primary)]"
                aria-label="Annual interest rate"
              />
              <Input
                type="number"
                min={product.rateMin}
                max={product.rateMax}
                step={0.05}
                value={rate}
                onChange={(event) => setRate(clamp(Number(event.target.value), product.rateMin, product.rateMax))}
                className="h-8 font-mono text-xs"
                aria-label="Annual interest rate percent"
              />
            </label>
            <label className="flex flex-col gap-2 text-[11px] font-medium text-muted-foreground">
              <span className="flex items-center justify-between">
                Tenure <span className="font-mono text-foreground">{months} mo</span>
              </span>
              <input
                type="range"
                min={product.tenureMin}
                max={product.tenureMax}
                step={1}
                value={months}
                onChange={(event) => setMonths(clamp(Number(event.target.value), product.tenureMin, product.tenureMax))}
                className="w-full accent-[var(--primary)]"
                aria-label="Loan tenure in months"
              />
              <Input
                type="number"
                min={product.tenureMin}
                max={product.tenureMax}
                step={1}
                value={months}
                onChange={(event) => setMonths(clamp(Number(event.target.value), product.tenureMin, product.tenureMax))}
                className="h-8 font-mono text-xs"
                aria-label="Loan tenure months"
              />
            </label>
          </div>

          <div className="mt-5 grid gap-3 rounded-2xl bg-[var(--app-hero)] p-4 text-white sm:grid-cols-[1.2fr_1fr_1fr] sm:items-center">
            <div>
              <p className="text-[10px] uppercase tracking-[0.16em] text-white/55">Monthly EMI</p>
              <p className="mt-1 font-mono text-2xl font-semibold tracking-tight">
                {formatCurrency(breakdown.emi, 'precise')}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.16em] text-white/55">Total interest</p>
              <p className="mt-1 font-mono text-sm font-semibold">{formatCurrency(breakdown.totalInterest, 'compact')}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.16em] text-white/55">Total payable</p>
              <p className="mt-1 font-mono text-sm font-semibold">{formatCurrency(breakdown.totalPayable, 'compact')}</p>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">First 12 instalments</h2>
              <p className="text-xs text-muted-foreground">Principal and interest split for the first year.</p>
            </div>
            <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
              {months} months
            </span>
          </div>
          <div className="mt-3 max-h-72 overflow-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="sticky top-0 bg-[var(--app-surface)]">
                <tr className="border-b border-[var(--app-border)] text-left text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                  <th scope="col" className="py-2 pr-3 font-medium">Month</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">EMI</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Interest</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Principal</th>
                  <th scope="col" className="py-2 pl-3 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--app-border)]">
                {schedule.map((row) => (
                  <tr key={row.month} className="text-xs">
                    <td className="py-2 pr-3 font-mono text-muted-foreground">{row.month}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatCurrency(row.emi, 'precise')}</td>
                    <td className="px-3 py-2 text-right font-mono text-muted-foreground tabular-nums">{formatCurrency(row.interest, 'precise')}</td>
                    <td className="px-3 py-2 text-right font-mono text-chart-1 tabular-nums">{formatCurrency(row.principal, 'precise')}</td>
                    <td className="py-2 pl-3 text-right font-mono tabular-nums">{formatCurrency(row.closingBalance, 'precise')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <aside className="flex flex-col gap-4">
        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Wallet className="size-4 text-primary" aria-hidden="true" /> Affordability check
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            A 50% FOIR guide, the common starting point for Indian retail lending.
          </p>
          <div className="mt-4 flex flex-col gap-3">
            <label className="flex flex-col gap-1.5 text-[11px] font-medium text-muted-foreground">
              Monthly income (₹)
              <Input
                type="number"
                min={0}
                step={1000}
                value={income}
                onChange={(event) => setIncome(Math.max(0, Number(event.target.value)))}
                className="h-8 font-mono text-xs"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[11px] font-medium text-muted-foreground">
              Existing EMIs (₹)
              <Input
                type="number"
                min={0}
                step={500}
                value={existingEmi}
                onChange={(event) => setExistingEmi(Math.max(0, Number(event.target.value)))}
                className="h-8 font-mono text-xs"
              />
            </label>
          </div>
          <dl className="mt-4 flex flex-col gap-2 rounded-xl bg-muted/50 p-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Max EMI at {affordability.foir.toFixed(0)}% FOIR</dt>
              <dd className="font-mono font-semibold">{formatCurrency(affordability.maxEmi, 'precise')}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Indicative eligibility</dt>
              <dd className="font-mono font-semibold">{formatCurrency(affordability.maxPrincipal, 'compact')}</dd>
            </div>
          </dl>
          <p
            className={cn(
              'mt-3 flex items-start gap-2 rounded-lg px-2.5 py-2 text-[10px] leading-relaxed',
              eligible ? 'bg-chart-1/8 text-muted-foreground' : 'bg-destructive/8 text-muted-foreground',
            )}
          >
            {eligible ? (
              <CheckCircle2 className="mt-0.5 size-3 shrink-0 text-chart-1" aria-hidden="true" />
            ) : (
              <IndianRupee className="mt-0.5 size-3 shrink-0 text-destructive" aria-hidden="true" />
            )}
            {eligible
              ? 'The requested amount fits this income and FOIR assumption. A full bureau and bank-statement check is still required.'
              : 'The requested amount is above the indicative limit. Try a longer tenure, a lower amount, or add a co-applicant.'}
          </p>
          <Link href="/loans?apply=1" className={cn(buttonVariants({ size: 'sm' }), 'mt-3 w-full rounded-xl')}>
            Start an application <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        </section>

        <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Sparkles className="size-4 text-primary" aria-hidden="true" /> About {product.name.toLowerCase()}
          </h2>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{product.description}</p>
          <dl className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg bg-muted/50 p-2.5">
              <dt className="text-muted-foreground">Rate</dt>
              <dd className="mt-0.5 font-mono font-semibold">{product.rateMin}–{product.rateMax}%</dd>
            </div>
            <div className="rounded-lg bg-muted/50 p-2.5">
              <dt className="text-muted-foreground">Processing fee</dt>
              <dd className="mt-0.5 font-mono font-semibold">{product.processingFeePct}%</dd>
            </div>
            <div className="rounded-lg bg-muted/50 p-2.5">
              <dt className="text-muted-foreground">Collateral</dt>
              <dd className="mt-0.5 font-medium">{product.collateral}</dd>
            </div>
            <div className="rounded-lg bg-muted/50 p-2.5">
              <dt className="text-muted-foreground">Turnaround</dt>
              <dd className="mt-0.5 font-medium">{product.turnaround}</dd>
            </div>
          </dl>
        </section>
      </aside>
    </div>
  )
}
