'use client'

import { Loader2, Plus, ShieldCheck, UserRoundPlus, Users, X } from 'lucide-react'
import { useState, useTransition } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { createTeamMember } from '@/app/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { roleLabel } from '@/lib/auth'
import { formatRelative } from '@/lib/finance'
import type { BorrowerOption, UserRole, UserSummary } from '@/lib/types'

const fetcher = async (url: string): Promise<{ users: UserSummary[] }> => {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? 'Could not load team accounts')
  }
  return response.json()
}

const roleStyles: Record<UserRole, string> = {
  admin: 'bg-primary/12 text-primary ring-primary/25',
  manager: 'bg-chart-3/12 text-chart-3 ring-chart-3/25',
  loan_officer: 'bg-chart-2/12 text-chart-2 ring-chart-2/25',
  auditor: 'bg-chart-4/12 text-chart-4 ring-chart-4/25',
  customer: 'bg-muted text-muted-foreground ring-border',
}

export function TeamPanel({ borrowers }: { borrowers: BorrowerOption[] }) {
  const { data, error, mutate, isLoading } = useSWR('/api/auth/users', fetcher, {
    revalidateOnFocus: true,
  })
  const [formOpen, setFormOpen] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<UserRole>('loan_officer')
  const [borrowerId, setBorrowerId] = useState<string>('')
  const [pending, startTransition] = useTransition()

  function reset() {
    setName('')
    setEmail('')
    setPassword('')
    setRole('loan_officer')
    setBorrowerId('')
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    startTransition(async () => {
      const result = await createTeamMember({
        name,
        email,
        password,
        role,
        borrowerId: role === 'customer' && borrowerId ? Number(borrowerId) : null,
      })
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success('Account provisioned')
      reset()
      setFormOpen(false)
      void mutate()
    })
  }

  return (
    <section
      id="team"
      aria-busy={isLoading}
      className="relative scroll-mt-6 overflow-hidden rounded-2xl border bg-card p-5 xl:col-span-2"
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-medium">
              <Users className="size-4 text-primary" aria-hidden="true" />
              Team & access
            </h2>
            <p className="text-xs text-muted-foreground">
              Provision officers and customer accounts. Every account is role-scoped and audited.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant={formOpen ? 'outline' : 'secondary'}
            onClick={() => setFormOpen((open) => !open)}
          >
            {formOpen ? <X aria-hidden="true" /> : <UserRoundPlus aria-hidden="true" />}
            {formOpen ? 'Cancel' : 'Add account'}
          </Button>
        </div>

        {error && <p className="text-sm text-destructive">{error.message}</p>}

        {formOpen && (
          <form onSubmit={submit} className="grid gap-3 rounded-xl border bg-muted/25 p-3.5 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-[11px] font-medium text-foreground">
              Full name
              <Input value={name} onChange={(event) => setName(event.target.value)} required maxLength={200} />
            </label>
            <label className="flex flex-col gap-1.5 text-[11px] font-medium text-foreground">
              Email
              <Input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                maxLength={254}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[11px] font-medium text-foreground">
              Temporary password
              <Input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={12}
                maxLength={1024}
                autoComplete="new-password"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-[11px] font-medium text-foreground">
              Role
              <select
                value={role}
                onChange={(event) => setRole(event.target.value as UserRole)}
                className="h-8 rounded-lg border border-input bg-transparent px-2 text-xs"
              >
                <option value="loan_officer">Loan Officer</option>
                <option value="manager">Loan Manager</option>
                <option value="auditor">Auditor (read-only)</option>
                <option value="customer">Customer</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            {role === 'customer' && (
              <label className="flex flex-col gap-1.5 text-[11px] font-medium text-foreground sm:col-span-2">
                Linked borrower profile
                <select
                  value={borrowerId}
                  onChange={(event) => setBorrowerId(event.target.value)}
                  required
                  className="h-8 rounded-lg border border-input bg-transparent px-2 text-xs"
                >
                  <option value="">Select a borrower…</option>
                  {borrowers.map((borrower) => (
                    <option key={borrower.id} value={borrower.id}>
                      {borrower.fullName} · {borrower.email}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p className="text-[10px] text-muted-foreground sm:col-span-2">
              {role === 'admin'
                ? 'Administrators can view the full audit trail and clear compliance flags.'
                : role === 'manager'
                  ? 'Managers can review and approve within the standard workflow, but cannot clear compliance flags.'
                  : role === 'auditor'
                    ? 'Auditors can read every loan and payment record but cannot modify any data.'
                    : role === 'loan_officer'
                      ? 'Officers can review applications and fraud signals but cannot clear high-risk accounts.'
                      : 'Customers can only see and apply for their own linked loans.'}
            </p>
            <div className="sm:col-span-2">
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />}
                Create account
              </Button>
            </div>
          </form>
        )}

        {data && data.users.length > 0 && (
          <ul className="grid gap-2 sm:grid-cols-2">
            {data.users.map((user) => (
              <li key={user.id} className="rounded-xl border bg-muted/20 p-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{user.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">{user.email}</p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset ${roleStyles[user.role]}`}
                  >
                    {roleLabel(user.role)}
                  </span>
                </div>
                <p className="mt-1.5 text-[10px] text-muted-foreground">
                  {user.locked ? (
                    <span className="font-medium text-destructive">Temporarily locked</span>
                  ) : user.lastLoginAt ? (
                    `Last sign-in ${formatRelative(user.lastLoginAt)}`
                  ) : (
                    'Has not signed in yet'
                  )}
                  {user.borrowerId !== null && ` · Borrower #${user.borrowerId}`}
                </p>
              </li>
            ))}
          </ul>
        )}

        <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <ShieldCheck className="size-3 text-primary" aria-hidden="true" />
          Passwords are stored as salted scrypt hashes. Account creation is written to the audit trail.
        </p>
      </div>
    </section>
  )
}
