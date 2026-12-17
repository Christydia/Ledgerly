'use client'

import {
  Check,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import type { ShellUser } from '@/components/layout/app-shell'
import { LoanDetailDialog } from '@/components/dashboard/loan-detail-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_CATEGORY_LABELS,
  formatBytes,
  formatDate,
  type DocumentCategory,
} from '@/lib/finance'
import type { DashboardData, DocumentRow } from '@/lib/types'
import { cn } from '@/lib/utils'

const fetcher = async (url: string): Promise<DashboardData> => {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error('Failed to sync documents')
  return response.json()
}

const categoryStyle: Record<DocumentCategory, string> = {
  id_proof: 'bg-chart-1/12 text-chart-1 ring-chart-1/25',
  income_proof: 'bg-chart-3/12 text-chart-3 ring-chart-3/25',
  bank_statement: 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
  contract: 'bg-primary/12 text-primary ring-primary/25',
  other: 'bg-muted text-muted-foreground ring-border',
}

const selectClass =
  'h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

export function DocumentsWorkspace({
  initialData,
  user,
}: {
  initialData: DashboardData
  user: ShellUser
}) {
  const { data = initialData, mutate, error } = useSWR('/api/dashboard', fetcher, {
    fallbackData: initialData,
    refreshInterval: 10000,
    revalidateOnFocus: true,
  })
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<'all' | DocumentCategory>('all')
  const [selectedLoanId, setSelectedLoanId] = useState<number | null>(null)
  const [loanId, setLoanId] = useState(String(data.loans[0]?.id ?? ''))
  const [uploadCategory, setUploadCategory] = useState<DocumentCategory>('other')
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [reviewingId, setReviewingId] = useState<number | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const loanById = useMemo(() => new Map(data.loans.map((loan) => [loan.id, loan])), [data.loans])
  const documents = data.documents ?? []

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return documents.filter((document) => {
      if (category !== 'all' && document.category !== category) return false
      if (!q) return true
      const loan = loanById.get(document.loanId)
      return [
        document.fileName,
        document.category,
        DOCUMENT_CATEGORY_LABELS[document.category],
        String(document.loanId),
        loan?.borrowerName ?? '',
        loan?.borrowerEmail ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [documents, category, loanById, query])

  const totalBytes = documents.reduce((sum, document) => sum + document.sizeBytes, 0)
  const loansWithDocs = new Set(documents.map((document) => document.loanId)).size
  const selectedLoan = selectedLoanId !== null ? loanById.get(selectedLoanId) ?? null : null
  const isCustomer = user.role === 'customer'

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!loanId) {
      toast.error('Choose a loan first.')
      return
    }
    if (!file) {
      toast.error('Choose a file to upload.')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Files must be 10 MB or smaller.')
      return
    }
    setUploading(true)
    try {
      const body = new FormData()
      body.set('file', file)
      body.set('category', uploadCategory)
      const response = await fetch(`/api/loans/${loanId}/documents`, { method: 'POST', body })
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        throw new Error(payload?.error ?? 'Upload failed')
      }
      toast.success('Document added to the vault')
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      await mutate()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  function download(document: DocumentRow) {
    window.open(`/api/documents/${document.id}`, '_blank', 'noopener,noreferrer')
  }

  async function remove(document: DocumentRow) {
    if (!window.confirm(`Delete ${document.fileName}? This cannot be undone.`)) return
    try {
      const response = await fetch(`/api/documents/${document.id}`, { method: 'DELETE' })
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        throw new Error(payload?.error ?? 'Delete failed')
      }
      toast.success('Document removed')
      await mutate()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed')
    }
  }

  async function review(document: DocumentRow, status: 'verified' | 'rejected') {
    let note: string | null = null
    if (status === 'rejected') {
      const reason = window.prompt(`Why is "${document.fileName}" being rejected?`, '')
      if (reason === null) return
      note = reason.trim()
      if (!note) {
        toast.error('Please give a reason for rejection.')
        return
      }
    }
    setReviewingId(document.id)
    try {
      const response = await fetch(`/api/documents/${document.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, note }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        throw new Error(payload?.error ?? 'Review failed')
      }
      toast.success(status === 'verified' ? 'Document verified' : 'Document rejected')
      await mutate()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Review failed')
    } finally {
      setReviewingId(null)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="text-[11px] text-muted-foreground">Documents</p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{documents.length}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">In the secure vault</p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="text-[11px] text-muted-foreground">Storage used</p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{formatBytes(totalBytes)}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">10 MB per file limit</p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="text-[11px] text-muted-foreground">Loans covered</p>
          <p className="mt-2 font-mono text-xl font-semibold tabular-nums">{loansWithDocs}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">KYC and contracts</p>
        </div>
        <div className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
          <p className="text-[11px] text-muted-foreground">Access</p>
          <p className="mt-2 text-sm font-semibold text-foreground">{isCustomer ? 'Your loans' : 'Role-scoped'}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Every download is audited</p>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section className="flex min-w-0 flex-col rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]">
          <div className="flex flex-col gap-3 border-b border-[var(--app-border)] p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <FolderOpen className="size-4 text-primary" aria-hidden="true" /> Document vault
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground" aria-live="polite">
                  {error ? 'Live sync paused — retrying.' : `${visible.length} of ${documents.length} files`}
                </p>
              </div>
              <div className="relative sm:w-60">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search file or borrower…"
                  aria-label="Search documents"
                  className="pl-9"
                />
              </div>
            </div>
            <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Filter by document category">
              <button
                type="button"
                role="tab"
                aria-selected={category === 'all'}
                onClick={() => setCategory('all')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  category === 'all' ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                All
              </button>
              {DOCUMENT_CATEGORIES.map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={category === item}
                  onClick={() => setCategory(item)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                    category === item ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {DOCUMENT_CATEGORY_LABELS[item]}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-sm">
              <thead>
                <tr className="border-b border-[var(--app-border)] text-left text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                  <th scope="col" className="px-4 py-3 font-medium">File</th>
                  <th scope="col" className="px-4 py-3 font-medium">Category</th>
                  <th scope="col" className="px-4 py-3 font-medium">Loan</th>
                  <th scope="col" className="px-4 py-3 font-medium">Size</th>
                  <th scope="col" className="px-4 py-3 font-medium">Review</th>
                  <th scope="col" className="px-4 py-3 font-medium">Uploaded</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--app-border)]">
                {visible.map((document) => {
                  const loan = loanById.get(document.loanId)
                  return (
                    <tr key={document.id} className="transition hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <FileText className="size-3.5" aria-hidden="true" />
                          </span>
                          <span className="min-w-0">
                            <span className="block max-w-52 truncate text-xs font-medium text-foreground">{document.fileName}</span>
                            <span className="block text-[10px] text-muted-foreground">{document.mimeType}</span>
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset', categoryStyle[document.category])}>
                          {DOCUMENT_CATEGORY_LABELS[document.category]}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setSelectedLoanId(document.loanId)}
                          className="text-left"
                        >
                          <span className="block font-mono text-[11px] text-foreground">#{document.loanId}</span>
                          <span className="block max-w-36 truncate text-[10px] text-muted-foreground">{loan?.borrowerName ?? '—'}</span>
                        </button>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{formatBytes(document.sizeBytes)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset',
                            document.verificationStatus === 'verified'
                              ? 'bg-chart-1/12 text-chart-1 ring-chart-1/25'
                              : document.verificationStatus === 'rejected'
                                ? 'bg-destructive/12 text-destructive ring-destructive/25'
                                : 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
                          )}
                          title={document.reviewNote ?? undefined}
                        >
                          {document.verificationStatus === 'verified'
                            ? 'Verified'
                            : document.verificationStatus === 'rejected'
                              ? 'Rejected'
                              : 'Pending'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{formatDate(document.uploadedAt)}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {!isCustomer && document.verificationStatus !== 'verified' && (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={reviewingId === document.id}
                              onClick={() => void review(document, 'verified')}
                              className="rounded-lg text-chart-1"
                            >
                              {reviewingId === document.id ? (
                                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Check className="size-3" aria-hidden="true" />
                              )}
                              Verify
                            </Button>
                          )}
                          {!isCustomer && document.verificationStatus !== 'rejected' && (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={reviewingId === document.id}
                              onClick={() => void review(document, 'rejected')}
                              className="rounded-lg text-destructive"
                            >
                              <X className="size-3" aria-hidden="true" />
                              Reject
                            </Button>
                          )}
                          <Button type="button" variant="outline" size="xs" onClick={() => download(document)} className="rounded-lg">
                            <Download className="size-3" aria-hidden="true" /> Open
                          </Button>
                          {!isCustomer && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => void remove(document)}
                              className="rounded-lg text-muted-foreground hover:text-destructive"
                              aria-label={`Delete ${document.fileName}`}
                            >
                              <Trash2 className="size-3" aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-12 text-center text-sm text-muted-foreground">
                      No documents match this view. Upload the first file to get started.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="flex flex-col gap-4">
          <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Upload className="size-4 text-primary" aria-hidden="true" /> Upload a document
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              PDF, PNG, JPG, WEBP or DOCX up to 10 MB. Files are access-checked and audited.
            </p>
            <form onSubmit={upload} className="mt-4 flex flex-col gap-3">
              <label className="flex flex-col gap-1.5 text-[11px] font-medium text-muted-foreground">
                Loan
                <select
                  value={loanId}
                  onChange={(event) => setLoanId(event.target.value)}
                  className={selectClass}
                  disabled={data.loans.length === 0}
                  required
                >
                  {data.loans.length === 0 && <option value="">No loans available</option>}
                  {data.loans.map((loan) => (
                    <option key={loan.id} value={loan.id}>
                      #{loan.id} · {loan.borrowerName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-[11px] font-medium text-muted-foreground">
                Category
                <select
                  value={uploadCategory}
                  onChange={(event) => setUploadCategory(event.target.value as DocumentCategory)}
                  className={selectClass}
                >
                  {DOCUMENT_CATEGORIES.map((item) => (
                    <option key={item} value={item}>
                      {DOCUMENT_CATEGORY_LABELS[item]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-[11px] font-medium text-muted-foreground">
                File
                <input
                  ref={fileInput}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.docx"
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  className="block w-full cursor-pointer rounded-lg border border-input bg-transparent px-2.5 py-2 text-xs text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-2.5 file:py-1 file:text-[11px] file:font-medium file:text-secondary-foreground"
                />
              </label>
              <Button type="submit" disabled={uploading || data.loans.length === 0} className="rounded-xl">
                {uploading ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Upload className="size-3.5" aria-hidden="true" />}
                {uploading ? 'Uploading…' : 'Upload to vault'}
              </Button>
            </form>
          </section>

          <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
            <h2 className="text-sm font-semibold text-foreground">Document checklist</h2>
            <ul className="mt-3 flex flex-col gap-2 text-[11px] text-muted-foreground">
              {[
                'PAN or Aadhaar for identity verification',
                'Latest salary slips or GST returns',
                '6-month bank statement',
                'Signed loan agreement',
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                  {item}
                </li>
              ))}
            </ul>
            <a
              href="/api/export?type=documents"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-4 w-full rounded-xl')}
            >
              <Download className="size-3.5" aria-hidden="true" /> Export index
            </a>
          </section>
        </aside>
      </div>

      <LoanDetailDialog
        loan={selectedLoan}
        payments={data.payments}
        documents={documents}
        onClose={() => setSelectedLoanId(null)}
        onChanged={() => {
          void mutate()
          router.refresh()
        }}
        role={user.role}
        currentBorrowerId={user.borrowerId}
      />
    </div>
  )
}
