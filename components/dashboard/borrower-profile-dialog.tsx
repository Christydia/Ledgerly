'use client'

import { Loader2, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { BorrowerProfile } from '@/lib/types'

/**
 * Staff-side customer profile editor. Uses the shared /api/profile endpoint,
 * which restricts customers to their own record and lets staff target any
 * borrower by id.
 */
export function BorrowerProfileDialog({
  borrowerId,
  borrowerName,
  open,
  onOpenChange,
  onSaved,
}: {
  borrowerId: number | null
  borrowerName?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}) {
  const [profile, setProfile] = useState<BorrowerProfile | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || borrowerId === null) return
    let active = true
    setLoading(true)
    setError('')
    fetch(`/api/profile?borrowerId=${borrowerId}`, { cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json().catch(() => null)
        if (!response.ok) throw new Error(body?.error ?? 'Could not load the profile')
        return body.profile as BorrowerProfile
      })
      .then((value) => {
        if (active) setProfile(value)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load the profile')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, borrowerId])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (borrowerId === null || !profile) return
    setSaving(true)
    setError('')
    try {
      const response = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          borrowerId,
          fullName: profile.fullName,
          phone: profile.phone ?? '',
          monthlyIncome: profile.monthlyIncome,
        }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error ?? 'Could not save the profile')
      toast.success('Customer profile updated')
      setProfile(body.profile as BorrowerProfile)
      onSaved?.()
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the profile')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit customer profile</DialogTitle>
          <DialogDescription>
            {borrowerName ?? `Borrower #${borrowerId ?? '—'}`} · changes are recorded in the audit log.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading profile…
          </p>
        )}

        {!loading && profile && (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
              Full name
              <Input
                value={profile.fullName}
                onChange={(event) => setProfile({ ...profile, fullName: event.target.value })}
                maxLength={120}
                required
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
              Email
              <Input value={profile.email} readOnly disabled className="font-mono text-xs" />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
              Phone
              <Input
                value={profile.phone ?? ''}
                onChange={(event) => setProfile({ ...profile, phone: event.target.value })}
                placeholder="+91…"
                maxLength={20}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
              Monthly income (₹)
              <Input
                type="number"
                min="0"
                step="1"
                value={profile.monthlyIncome ?? ''}
                onChange={(event) =>
                  setProfile({
                    ...profile,
                    monthlyIncome: event.target.value === '' ? null : Number(event.target.value),
                  })
                }
                className="font-mono"
              />
            </label>
            {error && (
              <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Save className="size-3.5" aria-hidden="true" />}
                {saving ? 'Saving…' : 'Save profile'}
              </Button>
            </div>
          </form>
        )}

        {!loading && !profile && error && (
          <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}
