'use client'

import {
  Activity,
  BarChart3,
  FileText,
  Landmark,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  Sparkles,
  UserCog,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import { roleLabel, type UserRole } from '@/lib/auth'
import { InstallAppButton } from '@/components/pwa/install-app-button'
import { ThemeProvider, ThemeSelector } from './theme-provider'

export type ShellUser = {
  id: number
  email: string
  name: string
  role: UserRole
  borrowerId: number | null
  expiresAt: string | null
}

type NavItem = {
  href: string
  label: string
  icon: LucideIcon
  staffOnly?: boolean
  adminOnly?: boolean
  badge?: number
}

const workspaceLabel: Record<UserRole, string> = {
  admin: 'Administration',
  manager: 'Loan management',
  loan_officer: 'Credit operations',
  auditor: 'Audit & compliance',
  customer: 'Customer portal',
}

function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

export function AppShell({
  user,
  pendingCount = 0,
  children,
}: {
  user: ShellUser
  pendingCount?: number
  children: ReactNode
}) {
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)

  const isStaff = user.role !== 'customer'

  const groups: { label: string; items: NavItem[] }[] = [
    {
      label: 'Workspace',
      items: [
        { href: '/', label: 'Overview', icon: LayoutDashboard },
        {
          href: '/loans',
          label: user.role === 'customer' ? 'My loans' : 'Loan book',
          icon: Wallet,
          badge: pendingCount,
        },
        { href: '/customers', label: 'Customers', icon: Users, staffOnly: true },
        { href: '/disbursements', label: 'Disbursements', icon: Landmark, staffOnly: true },
        { href: '/payments', label: 'Payments & gateway', icon: Activity },
        { href: '/documents', label: 'Documents', icon: FileText },
      ],
    },
    {
      label: 'Intelligence',
      items: [
        { href: '/analytics', label: 'Analytics', icon: BarChart3, staffOnly: true },
        { href: '/compliance', label: 'Compliance', icon: ShieldCheck, staffOnly: true },
        { href: '/team', label: 'Team & access', icon: UserCog, adminOnly: true },
      ],
    },
    {
      label: 'Configure',
      items: [
        { href: '/products', label: 'Loan products', icon: Layers },
        { href: '/settings', label: 'Settings', icon: Settings },
      ],
    },
  ]

  const visibleGroups = groups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => (!item.staffOnly || isStaff) && (!item.adminOnly || user.role === 'admin'),
      ),
    }))
    .filter((group) => group.items.length > 0)

  useEffect(() => {
    setMenuOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!menuOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  async function signOut() {
    setSigningOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } catch {
      // The cookie expires server-side regardless of the network result.
    } finally {
      window.location.assign('/login')
    }
  }

  function navLink(item: NavItem, onNavigate?: () => void) {
    const active = isActive(pathname, item.href)
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}
        className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] transition-colors ${
          active
            ? 'bg-white/12 text-white shadow-inner'
            : 'text-white/70 hover:bg-white/[0.08] hover:text-white'
        }`}
      >
        <item.icon
          className={`size-[17px] ${active ? 'text-[var(--app-accent)]' : 'text-white/55 group-hover:text-[var(--app-accent)]'}`}
          aria-hidden="true"
        />
        <span className="flex-1">{item.label}</span>
        {item.badge !== undefined && item.badge > 0 && (
          <span className="rounded-md bg-[var(--app-accent)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--app-nav)]">
            {item.badge}
          </span>
        )}
      </Link>
    )
  }

  const userCard = (
    <div className="rounded-2xl border border-white/10 bg-white/[0.045] p-3.5">
      <div className="flex items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[var(--app-accent)] text-[11px] font-semibold text-[var(--app-nav)]">
          {user.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium text-white">{user.name}</span>
          <span className="block truncate text-[10px] text-white/55">{roleLabel(user.role)}</span>
        </span>
      </div>
      <button
        type="button"
        onClick={signOut}
        disabled={signingOut}
        className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] text-white/75 transition hover:bg-white/[0.09] hover:text-white disabled:opacity-50"
      >
        <LogOut className="size-3" aria-hidden="true" />
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
    </div>
  )

  return (
    <ThemeProvider>
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[80] focus:rounded-lg focus:bg-[var(--app-accent)] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-[var(--app-nav)]"
      >
        Skip to content
      </a>

      <div className="min-h-dvh bg-[var(--app-page)] text-[var(--app-ink)] transition-colors duration-300 lg:flex">
        <aside className="sticky top-0 hidden h-dvh w-[258px] shrink-0 flex-col bg-[var(--app-nav)] px-4 py-6 text-white transition-colors duration-300 lg:flex">
          <Link href="/" className="group flex items-center gap-3 px-2">
            <span className="flex size-10 items-center justify-center rounded-xl bg-[var(--app-accent)] text-[var(--app-nav)] shadow-sm">
              <Landmark className="size-5" aria-hidden="true" />
            </span>
            <span className="flex flex-col leading-tight">
              <span className="text-[15px] font-semibold tracking-tight">Ledgerly</span>
              <span className="mt-1 text-[10px] uppercase tracking-[0.19em] text-white/60">
                {workspaceLabel[user.role]}
              </span>
            </span>
          </Link>

          <div className="mt-8 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-0.5">
            {visibleGroups.map((group) => (
              <div key={group.label}>
                <div className="mx-2 mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">
                  {group.label}
                </div>
                <nav aria-label={group.label} className="flex flex-col gap-1">
                  {group.items.map((item) => navLink(item))}
                </nav>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-col gap-3">
            {pendingCount > 0 && isStaff && (
              <Link
                href="/loans"
                className="flex items-start gap-2.5 rounded-2xl border border-[var(--app-accent)]/25 bg-[var(--app-accent)]/10 p-3.5 transition hover:bg-[var(--app-accent)]/15"
              >
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-[var(--app-accent)]" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-[11px] font-semibold text-white">Review queue</span>
                  <span className="mt-0.5 block text-[10px] leading-relaxed text-white/60">
                    {pendingCount} application{pendingCount === 1 ? '' : 's'} awaiting a decision.
                  </span>
                </span>
              </Link>
            )}

            <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-3">
              <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/40">
                Appearance
              </div>
              <ThemeSelector variant="dark" />
            </div>

            <InstallAppButton />

            {userCard}

            <p className="px-1 text-[10px] leading-relaxed text-white/35">
              Session secured with signed cookies, role-based access and a full audit trail.
            </p>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-[var(--app-border)] bg-[var(--app-page)]/95 px-4 py-3 backdrop-blur lg:hidden">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-[var(--app-nav)] text-[var(--app-accent)]">
                <Landmark className="size-4" aria-hidden="true" />
              </span>
              <span className="flex flex-col leading-tight">
                <span className="text-sm font-semibold tracking-tight text-foreground">Ledgerly</span>
                <span className="text-[9px] uppercase tracking-[0.16em] text-[var(--app-muted)]">
                  {workspaceLabel[user.role]}
                </span>
              </span>
            </Link>
            <button
              type="button"
              aria-label="Open navigation"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
              className="flex size-10 items-center justify-center rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] text-foreground"
            >
              <Menu className="size-4" aria-hidden="true" />
            </button>
          </header>

          <main id="content" className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-5 sm:px-6 lg:px-9 lg:py-8">
            {children}
          </main>
        </div>
      </div>

      {menuOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label="Main navigation">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMenuOpen(false)}
            className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
          />
          <div className="absolute inset-y-0 right-0 flex w-[86%] max-w-sm flex-col bg-[var(--app-nav)] px-5 py-5 text-white shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 items-center justify-center rounded-xl bg-[var(--app-accent)] text-[var(--app-nav)]">
                  <Landmark className="size-4" aria-hidden="true" />
                </span>
                <div className="leading-tight">
                  <div className="text-sm font-semibold">Ledgerly</div>
                  <div className="text-[10px] uppercase tracking-[0.16em] text-white/50">
                    {workspaceLabel[user.role]}
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMenuOpen(false)}
                className="flex size-9 items-center justify-center rounded-lg border border-white/10 text-white/70 hover:bg-white/10"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-7 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-0.5">
              {visibleGroups.map((group) => (
                <div key={group.label}>
                  <div className="mx-2 mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">
                    {group.label}
                  </div>
                  <nav aria-label={group.label} className="flex flex-col gap-1">
                    {group.items.map((item) => navLink(item, () => setMenuOpen(false)))}
                  </nav>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-col gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-3">
                <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/40">
                  Appearance
                </div>
                <ThemeSelector variant="dark" />
              </div>
              <InstallAppButton />
              {userCard}
            </div>
          </div>
        </div>
      )}
    </ThemeProvider>
  )
}
