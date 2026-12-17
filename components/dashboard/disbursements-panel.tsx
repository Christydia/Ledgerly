'use client'

import { Landmark, Loader2 } from 'lucide-react'
import { useState, useTransition } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { formatCurrency } from '@/lib/finance'
import type { DisbursementRow, LoanRow } from '@/lib/types'

type Payload = { disbursements: DisbursementRow[] }

async function fetcher(url: string): Promise<Payload> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Could not load disbursements')
  return response.json() as Promise<Payload>
}

export function DisbursementsPanel({
  loans,
  canDisburse,
}: {
  loans: LoanRow[]
  canDisburse: boolean
}) {
  const { data, error, isLoading, mutate } = useSWR<Payload>('/api/disbursements', fetcher, {
    revalidateOnFocus: true,
  })
  const eligibleLoans = loans.filter((loan) => loan.status === 'active')
  const [loanId, setLoanId] = useState('')
  const [reference, setReference] = useState('')
  const [amount, setAmount] = useState('')
  const [pending, startTransition] = useTransition()

  const chosen = eligibleLoans.find((loan) => String(loan.id) === loanId)

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!chosen) return

    startTransition(async () => {
      const response = await fetch('/api/disbursements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          loanId: chosen.id,
          referenceNumber: reference,
          disbursedAmount: amount === '' ? undefined : Number(amount),
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) {
        toast.error(body?.error ?? 'Could not record the disbursement.')
        return
      }
      toast.success(`Disbursement recorded as ${body.disbursement.loanAccountNumber}. No external transfer was made.`)
      setLoanId('')
      setReference('')
      setAmount('')
      await mutate()
    })
  }

  return (
    <div className="flex flex-col gap-6">
      {canDisburse && (
        <form onSubmit={submit} className="rounded-2xl border bg-card p-5">
          <div className="mb-4 flex items-center gap-2">
            <Landmark className="size-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Record a disbursement</h2>
          </div>
          <p className="mb-4 text-[11px] text-muted-foreground">
            Records an internal ledger event and generates a repayment schedule. It does not move money;
            fund transfer must be completed through an authorised banking system.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1.5 text-[11px] font-medium">
              Approved loan
              <select
                required
                value={loanId}
                onChange={(event) => setLoanId(event.target.value)}
                className="h-9 rounded-lg border border-input bg-transparent px-2 text-xs"
              >
                <option value="">Select a loan…</option>
                {eligibleLoans.map((loan) => (
                  <option key={loan.id} value={loan.id}>
                    #{loan.id} · {loan.borrowerName} · {formatCurrency(loan.principal)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-[11px] font-medium">
              Amount (INR)
              <input
                type="number"
                min={1}
                step="0.01"
                value={amount}
                placeholder={chosen ? String(chosen.principal) : 'Sanctioned amount'}
                onChange={(event) => setAmount(event.target.value)}
                className="h-9 rounded-lg border border-input bg-transparent px-2 font-mono text-xs"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[11px] font-medium">
              Reference / UTR
              <input
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="Optional internal reference"
                className="h-9 rounded-lg border border-input bg-transparent px-2 text-xs"
              />
            </label>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <Button type="submit" size="sm" disabled={pending || eligibleLoans.length === 0}>
              {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Record disbursement
            </Button>
            {eligibleLoans.length === 0 && (
              <span className="text-[11px] text-muted-foreground">No approved loans are waiting for disbursement.</span>
            )}
          </div>
        </form>
      )}

      <section className="rounded-2xl border bg-card p-5">
        <h2 className="mb-4 text-sm font-semibold">Disbursement register</h2>
        {error ? (
          <p className="text-xs text-destructive">Could not load disbursements.</p>
        ) : isLoading ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : !data?.disbursements.length ? (
          <p className="text-xs text-muted-foreground">No disbursements have been recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b text-[10px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 pr-3">Loan</th>
                  <th className="py-2 pr-3">Disbursed</th>
                  <th className="py-2 pr-3">EMI</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Approved by</th>
                  <th className="py-2">Schedule</th>
                </tr>
              </thead>
              <tbody>
                {data.disbursements.map((entry) => (
                  <tr key={entry.id} className="border-b last:border-0">
                    <td className="py-2.5 pr-3 font-mono text-[11px]">{entry.loanAccountNumber}</td>
                    <td className="py-2.5 pr-3">#{entry.loanId}</td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums">{formatCurrency(entry.disbursedAmount)}</td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums">{formatCurrency(entry.emi)}</td>
                    <td className="py-2.5 pr-3">{new Date(entry.disbursementDate).toLocaleDateString('en-IN')}</td>
                    <td className="py-2.5 pr-3">{entry.approvedBy}</td>
                    <td className="py-2.5">{entry.schedule.length} months</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
