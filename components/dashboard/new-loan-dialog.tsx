'use client'

import { FileUp, Loader2 } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { createLoan } from '@/app/actions'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  formatCurrency,
  monthlyPayment,
  type DocumentCategory,
} from '@/lib/finance'
import { getLoanProduct, LOAN_PRODUCTS } from '@/lib/loan-products'
import type { BorrowerOption } from '@/lib/types'
import { cn } from '@/lib/utils'

const selectClass =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  )
}

export function NewLoanDialog({
  open,
  onOpenChange,
  borrowers,
  onCreated,
  lockedBorrowerId = null,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  borrowers: BorrowerOption[]
  onCreated: () => void
  lockedBorrowerId?: number | null
}) {
  const isLocked = lockedBorrowerId !== null
  const [borrowerMode, setBorrowerMode] = useState<'existing' | 'new'>(
    isLocked || borrowers.length ? 'existing' : 'new',
  )
  const [productId, setProductId] = useState('personal')
  const [principal, setPrincipal] = useState('100000')
  const [rate, setRate] = useState('14.5')
  const [term, setTerm] = useState('12')
  const [docCategory, setDocCategory] = useState<DocumentCategory>('id_proof')
  const [docFile, setDocFile] = useState<File | null>(null)
  const [pending, startTransition] = useTransition()

  const monthly = monthlyPayment(Number(principal) || 0, Number(rate) || 0, Number(term) || 0)
  const totalInterest = monthly * (Number(term) || 0) - (Number(principal) || 0)

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const readField = (key: string) => {
      const value = formData.get(key)
      return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
    }

    const payload = {
      borrowerId: isLocked
        ? String(lockedBorrowerId)
        : borrowerMode === 'existing'
          ? readField('borrowerId')
          : undefined,
      newBorrower:
        !isLocked && borrowerMode === 'new'
          ? {
              fullName: readField('fullName'),
              email: readField('email'),
              phone: readField('phone'),
              creditScore: readField('creditScore'),
              monthlyIncome: readField('monthlyIncome'),
            }
          : undefined,
      productId,
      principal,
      interestRate: rate,
      termMonths: term,
      purpose: readField('purpose'),
    }

    startTransition(async () => {
      const result = await createLoan(payload)
      if (!result.ok) {
        toast.error(result.error)
        return
      }

      if (docFile && result.loanId) {
        const uploadData = new FormData()
        uploadData.append('file', docFile)
        uploadData.append('category', docCategory)
        const uploadRes = await fetch(`/api/loans/${result.loanId}/documents`, {
          method: 'POST',
          body: uploadData,
        })
        if (!uploadRes.ok) {
          const errorBody = await uploadRes.json().catch(() => null)
          toast.warning(`Loan created, but document upload failed: ${errorBody?.error ?? 'Unknown error'}`)
        } else {
          toast.success('Application and supporting document submitted')
        }
      } else {
        toast.success('Application submitted for review')
      }

      setDocFile(null)
      onCreated()
      onOpenChange(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New loan application</DialogTitle>
          <DialogDescription>Applications start as pending until approved.</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {!isLocked && (
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="Borrower type">
              {(['existing', 'new'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="tab"
                  aria-selected={borrowerMode === option}
                  onClick={() => setBorrowerMode(option)}
                  disabled={option === 'existing' && borrowers.length === 0}
                  className={cn(
                    'rounded-md py-1.5 text-xs font-medium transition-colors disabled:opacity-40',
                    borrowerMode === option ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground',
                  )}
                >
                  {option === 'existing' ? 'Existing borrower' : 'New borrower'}
                </button>
              ))}
            </div>
          )}

          {borrowerMode === 'existing' || isLocked ? (
            <Field id="borrowerId" label="Borrower">
              <select
                id="borrowerId"
                name="borrowerId"
                className={selectClass}
                required
                disabled={isLocked}
                defaultValue={isLocked ? String(lockedBorrowerId) : undefined}
              >
                {borrowers
                  .filter((borrower) => !isLocked || borrower.id === lockedBorrowerId)
                  .map((borrower) => (
                    <option key={borrower.id} value={borrower.id}>
                      {borrower.fullName} {borrower.creditScore ? `· ${borrower.creditScore}` : ''}
                    </option>
                  ))}
              </select>
              {isLocked && (
                <p className="text-[11px] text-muted-foreground">
                  Customer applications are always filed under your own verified borrower profile.
                </p>
              )}
            </Field>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field id="fullName" label="Full name">
                <Input id="fullName" name="fullName" required autoComplete="name" />
              </Field>
              <Field id="email" label="Email">
                <Input id="email" name="email" type="email" required autoComplete="email" />
              </Field>
              <Field id="phone" label="Phone">
                <Input id="phone" name="phone" type="tel" autoComplete="tel" />
              </Field>
              <Field id="creditScore" label="CIBIL score (300–900)">
                <Input id="creditScore" name="creditScore" type="number" min={300} max={900} />
              </Field>
              <Field id="monthlyIncome" label="Monthly income (INR)">
                <Input id="monthlyIncome" name="monthlyIncome" type="number" min={0} step="0.01" />
              </Field>
            </div>
          )}

          <Field id="productId" label="Loan product">
            <select
              id="productId"
              value={productId}
              onChange={(event) => {
                const next = event.target.value
                const product = getLoanProduct(next)
                setProductId(next)
                if (product) {
                  setRate(String(Math.round(((product.rateMin + product.rateMax) / 2) * 100) / 100))
                  setTerm(String(Math.min(Math.max(Number(term) || product.tenureMin, product.tenureMin), product.tenureMax)))
                  setPrincipal(
                    String(Math.min(Math.max(Number(principal) || product.amountMin, product.amountMin), product.amountMax)),
                  )
                }
              }}
              className={selectClass}
            >
              {LOAN_PRODUCTS.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name} · {product.rateMin}–{product.rateMax}% · up to ₹
                  {product.amountMax.toLocaleString('en-IN')}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-muted-foreground">
              Rates, limits and tenure come from the configured product. Final pricing is set after approval.
            </p>
          </Field>

          <div className="grid grid-cols-3 gap-3">
            <Field id="principal" label="Loan amount (INR)">
              <Input
                id="principal"
                type="number"
                min={1000}
                step="0.01"
                value={principal}
                onChange={(e) => setPrincipal(e.target.value)}
                className="font-mono"
                required
              />
            </Field>
            <Field id="rate" label="Annual interest %">
              <Input
                id="rate"
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                className="font-mono"
                required
              />
            </Field>
            <Field id="term" label="Term (months)">
              <Input
                id="term"
                type="number"
                min={1}
                max={360}
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                className="font-mono"
                required
              />
            </Field>
          </div>

          <Field id="purpose" label="Purpose">
            <Input id="purpose" name="purpose" placeholder="e.g. Equipment financing" />
          </Field>

          <div className="rounded-xl border border-dashed bg-muted/25 p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <FileUp className="size-3.5" aria-hidden="true" />
              Supporting document (optional · PDF, image, DOCX up to 10 MB)
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                aria-label="Document category"
                value={docCategory}
                onChange={(e) => setDocCategory(e.target.value as DocumentCategory)}
                className={cn(selectClass, 'sm:w-40')}
              >
                {DOCUMENT_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {DOCUMENT_CATEGORY_LABELS[category]}
                  </option>
                ))}
              </select>
              <Input
                type="file"
                aria-label="Attach supporting document"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.docx"
                onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                className="text-xs file:mr-2 file:rounded file:border-0 file:bg-secondary file:px-2 file:py-0.5 file:text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border bg-muted/40 p-3">
            <div>
              <div className="text-[11px] text-muted-foreground">Monthly payment</div>
              <div className="font-mono text-lg font-semibold tabular-nums text-primary">
                {formatCurrency(monthly, 'precise')}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-muted-foreground">Total interest</div>
              <div className="font-mono text-sm tabular-nums">
                {formatCurrency(Math.max(0, totalInterest), 'precise')}
              </div>
            </div>
          </div>

          <Button type="submit" disabled={pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Submit application
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
