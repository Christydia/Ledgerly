'use client'

import { ArrowRight, Eye, EyeOff, Landmark, LoaderCircle, ShieldCheck, UserRoundPlus } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export default function RegisterPage() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')

    if (password !== confirmPassword) {
      setError('The two passwords do not match.')
      return
    }

    startTransition(async () => {
      try {
        const response = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, phone, password, confirmPassword }),
        })
        const body = await response.json().catch(() => null)
        if (!response.ok) {
          setError(body?.error ?? 'Could not create your account.')
          return
        }
        router.replace('/')
        router.refresh()
      } catch {
        setError('Unable to reach the registration service.')
      }
    })
  }

  return (
    <main className="grid min-h-dvh bg-[var(--app-page)] lg:grid-cols-[1.05fr_0.95fr]">
      <section className="relative hidden overflow-hidden bg-[var(--app-nav)] px-12 py-14 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -top-24 -left-16 size-96 rounded-full border border-white/[0.06]" />
        <div className="pointer-events-none absolute top-24 right-0 size-64 rounded-full border border-white/[0.06]" />
        <div className="relative">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-[var(--app-accent)] text-[var(--app-nav)]">
              <Landmark className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-lg font-semibold tracking-tight">Ledgerly</p>
              <p className="text-[10px] uppercase tracking-[0.22em] text-white/55">Credit operations</p>
            </div>
          </div>

          <h1 className="mt-16 max-w-md text-4xl leading-[1.05] font-semibold tracking-[-0.04em]">
            Your loan, your ledger — all in one place.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/65">
            Create a customer account to apply for a loan, upload documents, follow your application and
            repay online. You only ever see your own records.
          </p>

          <ul className="mt-10 flex flex-col gap-3 text-sm text-white/75">
            {[
              'Track every application stage in real time',
              'Upload KYC documents securely',
              'Download statements and payment receipts',
            ].map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <ShieldCheck className="size-4 text-[var(--app-accent)]" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-[11px] text-white/45">
          Staff accounts are created by an administrator. Never share passwords, OTPs, Aadhaar or PAN numbers.
        </p>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Landmark className="size-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-base font-semibold tracking-tight text-foreground">Ledgerly</p>
              <p className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Credit operations</p>
            </div>
          </div>

          <div className="rounded-[26px] border border-[var(--app-border)] bg-[var(--app-surface)] p-6 shadow-xl shadow-black/5 sm:p-8">
            <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
              Customer registration
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">Create your account</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Already registered?{' '}
              <Link href="/login" className="font-medium text-primary hover:underline">
                Sign in instead
              </Link>
              .
            </p>

            <form onSubmit={submit} className="mt-7 flex flex-col gap-4">
              <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                Full name
                <Input
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  minLength={2}
                  maxLength={200}
                  placeholder="Maya Lin"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                Email
                <Input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  maxLength={254}
                  placeholder="you@example.com"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                Phone <span className="font-normal text-muted-foreground">(optional)</span>
                <Input
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  maxLength={40}
                  placeholder="+91 98765 43210"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                Password
                <span className="relative">
                  <Input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    minLength={12}
                    maxLength={1024}
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
                  </button>
                </span>
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                Confirm password
                <Input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                  minLength={12}
                  maxLength={1024}
                />
              </label>

              <p className="text-xs text-muted-foreground">
                At least 12 characters with upper case, lower case, a number and a symbol. Only a salted scrypt
                hash is stored.
              </p>

              {error && (
                <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  {error}
                </p>
              )}

              <Button type="submit" disabled={pending} className="mt-1 h-10 rounded-xl">
                {pending ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <UserRoundPlus aria-hidden="true" />}
                Create account
                {!pending && <ArrowRight className="ml-1" aria-hidden="true" />}
              </Button>
            </form>
          </div>

          <p className="mt-6 text-center text-[11px] text-muted-foreground">
            By creating an account you agree to audited access and the ledger&apos;s fair-use policy.
          </p>
        </div>
      </section>
    </main>
  )
}
