'use client'

import { LoaderCircle, Save, ShieldCheck, UserRound } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { BorrowerProfile } from '@/lib/types'

export function ProfileForm({ profile }: { profile: BorrowerProfile }) {
  const router = useRouter()
  const [fullName, setFullName] = useState(profile.fullName)
  const [phone, setPhone] = useState(profile.phone ?? '')
  const [monthlyIncome, setMonthlyIncome] = useState(
    profile.monthlyIncome === null ? '' : String(profile.monthlyIncome),
  )
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()

  const dirty =
    fullName !== profile.fullName ||
    phone !== (profile.phone ?? '') ||
    monthlyIncome !== (profile.monthlyIncome === null ? '' : String(profile.monthlyIncome))

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    startTransition(async () => {
      try {
        const response = await fetch('/api/profile', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName,
            phone: phone.trim() || null,
            monthlyIncome: monthlyIncome.trim() === '' ? null : monthlyIncome,
          }),
        })
        const body = await response.json().catch(() => null)
        if (!response.ok) {
          setError(body?.error ?? 'Could not save your profile.')
          return
        }
        toast.success('Profile updated')
        router.refresh()
      } catch {
        setError('Unable to reach the profile service.')
      }
    })
  }

  return (
    <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <UserRound className="size-4 text-primary" aria-hidden="true" /> Customer profile
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        These details appear on applications, statements and receipts. Your email is the sign-in identity and
        cannot be changed here.
      </p>

      <form onSubmit={save} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground sm:col-span-2">
          Full name
          <Input value={fullName} onChange={(event) => setFullName(event.target.value)} required minLength={2} maxLength={200} />
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
          Email
          <Input value={profile.email} readOnly disabled />
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
          Phone
          <Input
            type="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            maxLength={40}
            placeholder="+91 98765 43210"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
          Monthly income (₹)
          <Input
            type="number"
            min={0}
            step="0.01"
            value={monthlyIncome}
            onChange={(event) => setMonthlyIncome(event.target.value)}
            placeholder="75000"
          />
        </label>
        <div className="flex flex-col justify-end">
          <dl className="rounded-xl bg-muted/50 px-3 py-2 text-[11px]">
            <dt className="text-muted-foreground">Credit score</dt>
            <dd className="mt-0.5 font-mono font-semibold text-foreground">
              {profile.creditScore ?? 'Not assessed'}
            </dd>
          </dl>
        </div>

        {error && (
          <p role="alert" className="sm:col-span-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="sm:col-span-2">
          <Button type="submit" disabled={pending || !dirty} className="rounded-xl">
            {pending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}
            {pending ? 'Saving…' : 'Save profile'}
          </Button>
        </div>
      </form>
    </section>
  )
}

export function PasswordForm() {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    startTransition(async () => {
      try {
        const response = await fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
        })
        const body = await response.json().catch(() => null)
        if (!response.ok) {
          setError(body?.error ?? 'Could not change your password.')
          return
        }
        toast.success('Password changed')
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
      } catch {
        setError('Unable to reach the authentication service.')
      }
    })
  }

  return (
    <section className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <ShieldCheck className="size-4 text-primary" aria-hidden="true" /> Change password
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Changing the password clears any temporary lock on this account. Other active sessions stay valid until
        they expire.
      </p>

      <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
          Current password
          <Input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            required
            maxLength={1024}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
          New password
          <Input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            required
            minLength={12}
            maxLength={1024}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
          Confirm new password
          <Input
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            required
            minLength={12}
            maxLength={1024}
          />
        </label>
        <p className="text-[11px] text-muted-foreground">
          At least 12 characters with upper case, lower case, a number and a symbol.
        </p>

        {error && (
          <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        <Button type="submit" disabled={pending} className="rounded-xl">
          {pending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}
          {pending ? 'Updating…' : 'Update password'}
        </Button>
      </form>
    </section>
  )
}
