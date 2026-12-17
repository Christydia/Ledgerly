'use client'

import { useEffect, useState, useTransition } from 'react'
import {
  ArrowRight,
  Eye,
  EyeOff,
  Landmark,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  UserRoundPlus,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { safeRedirectPath } from '@/lib/redirect'
import Link from 'next/link'

type Screen = 'setup' | 'login' | 'unavailable'

type DemoAccount = {
  role: string
  email: string
  password: string
  note: string
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  { role: 'Administrator', email: 'admin@ledgerly.app', password: 'Admin@123456', note: 'Full portfolio + audit' },
  { role: 'Loan Officer', email: 'officer@ledgerly.app', password: 'Officer@123456', note: 'Reviews + fraud alerts' },
  { role: 'Customer', email: 'maya.lin@example.com', password: 'Customer@123456', note: 'Own loans only' },
]

export default function LoginPage() {
  const [screen, setScreen] = useState<Screen>('login')
  const [nextPath, setNextPath] = useState('/')
  const [demoEnabled, setDemoEnabled] = useState(false)
  const [demoAdminEnabled, setDemoAdminEnabled] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    let active = true
    const requested = safeRedirectPath(new URLSearchParams(window.location.search).get('next'))
    if (requested !== '/') setNextPath(requested)
    fetch('/api/auth/bootstrap', { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok) throw new Error(data?.error ?? 'Authentication setup is unavailable.')
        if (!active) return
        setDemoEnabled(Boolean(data.demoEnabled))
        setDemoAdminEnabled(Boolean(data.demoAdminEnabled))
        if (data.needsSetup && data.bootstrapAllowed) setScreen('setup')
      })
      .catch((reason) => {
        if (!active) return
        setError(reason instanceof Error ? reason.message : 'Authentication service unavailable.')
        setScreen('unavailable')
      })
    return () => {
      active = false
    }
  }, [])

  function destination() {
    return nextPath
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    startTransition(async () => {
      try {
        const response = await fetch(
          screen === 'setup' ? '/api/auth/bootstrap' : '/api/auth/login',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ displayName, email, password }),
          },
        )
        const body = await response.json().catch(() => null)
        if (!response.ok) {
          setError(body?.error ?? 'Request failed.')
          return
        }
        setNotice('Signed in. Loading your workspace…')
        window.location.assign(destination())
      } catch {
        setError('Unable to reach the authentication service.')
      }
    })
  }

  function useDemo(account: DemoAccount) {
    setEmail(account.email)
    setPassword(account.password)
    setError('')
    setNotice(`Demo ${account.role} credentials filled in. Press continue to sign in.`)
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

          <p className="mt-16 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11px] text-white/75">
            <Sparkles className="size-3.5 text-[var(--app-accent)]" aria-hidden="true" />
            AI-assisted servicing with audited access
          </p>
          <h1 className="mt-6 max-w-md text-4xl leading-[1.05] font-semibold tracking-[-0.04em]">
            A calm, secure workspace for every loan decision.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/65">
            Role-scoped portfolios, fraud signals routed to officers, and a Gemini assistant that only
            sees what you are allowed to see.
          </p>

          <ul className="mt-10 flex flex-col gap-3 text-sm text-white/75">
            {[
              'Customers see only their own accounts',
              'Officers review applications and repayment history',
              'Admins get portfolio analytics and a full audit trail',
            ].map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <ShieldCheck className="size-4 text-[var(--app-accent)]" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-[11px] text-white/45">
          Never share passwords, OTPs, Aadhaar or PAN numbers in chat. Ledgerly redacts sensitive data.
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
              Ledgerly secure workspace
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
              {screen === 'setup' ? 'Create the administrator account' : 'Sign in'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {screen === 'setup'
                ? 'First-run setup creates one administrator. Additional officers and customers can be provisioned from the admin workspace.'
                : 'Use your Ledgerly account. Access is limited by role and every action is audited.'}
            </p>

            {screen === 'login' && (
              <p className="mt-2 text-sm text-muted-foreground">
                New customer?{' '}
                <Link href="/register" className="font-medium text-primary hover:underline">
                  Create an account
                </Link>
                .
              </p>
            )}

            {screen === 'unavailable' && (
              <p role="alert" className="mt-6 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            {(screen === 'setup' || screen === 'login') && (
              <form onSubmit={submit} className="mt-7 flex flex-col gap-4">
                {screen === 'setup' && (
                  <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                    Your name
                    <Input
                      autoComplete="name"
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      required
                      maxLength={200}
                    />
                  </label>
                )}
                <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                  Email
                  <Input
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    maxLength={254}
                    placeholder="you@company.com"
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-xs font-medium text-foreground">
                  Password
                  <span className="relative">
                    <Input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={screen === 'setup' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      required
                      minLength={screen === 'setup' ? 12 : 1}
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

                {screen === 'setup' && (
                  <p className="text-xs text-muted-foreground">
                    Use at least 12 characters with upper case, lower case, a number and a symbol. Only a
                    salted scrypt hash is stored.
                  </p>
                )}

                {error && (
                  <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                    {error}
                  </p>
                )}
                {notice && (
                  <p role="status" className="rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-foreground">
                    {notice}
                  </p>
                )}

                <Button type="submit" disabled={pending} className="mt-1 h-10 rounded-xl">
                  {pending ? (
                    <LoaderCircle className="animate-spin" aria-hidden="true" />
                  ) : screen === 'setup' ? (
                    <UserRoundPlus aria-hidden="true" />
                  ) : (
                    <LockKeyhole aria-hidden="true" />
                  )}
                  {screen === 'setup' ? 'Create administrator' : 'Continue securely'}
                  {!pending && <ArrowRight className="ml-1" aria-hidden="true" />}
                </Button>
              </form>
            )}
          </div>

          {screen === 'login' && demoEnabled && (
            <div className="mt-5 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]/70 p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  Demo accounts
                </p>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                  Development only
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {DEMO_ACCOUNTS.filter(
                  (account) => account.role !== 'Administrator' || demoAdminEnabled,
                ).map((account) => (
                  <button
                    key={account.email}
                    type="button"
                    onClick={() => useDemo(account)}
                    className="flex items-center justify-between gap-3 rounded-xl border border-transparent px-3 py-2 text-left transition hover:border-[var(--app-border)] hover:bg-muted/40"
                  >
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-foreground">{account.role}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{account.email}</span>
                    </span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{account.note}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="mt-6 text-center text-[11px] text-muted-foreground">
            Protected by role-based access control, signed sessions and audited admin oversight.
          </p>
        </div>
      </section>
    </main>
  )
}
