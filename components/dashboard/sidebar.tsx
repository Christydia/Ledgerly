import { Activity, ArrowUpRight, Landmark, LayoutDashboard, LogOut, Server, Sparkles, Wallet } from 'lucide-react'
import { roleLabel, type UserRole } from '@/lib/auth'

const nav = [
  { href: '#overview', label: 'Overview', icon: LayoutDashboard, staffOnly: false },
  { href: '#loans', label: 'Loan book', icon: Wallet, staffOnly: false },
  { href: '#ai', label: 'Portfolio intelligence', icon: Sparkles, staffOnly: true },
  { href: '#activity', label: 'Repayments', icon: Activity, staffOnly: false },
  { href: '#stack', label: 'System status', icon: Server, staffOnly: false },
]

export function Sidebar({
  pendingCount,
  user,
  onSignOut,
  signingOut,
}: {
  pendingCount: number
  user: { name: string; email: string; role: UserRole }
  onSignOut: () => void
  signingOut: boolean
}) {
  const isStaff = user.role !== 'customer'

  return (
    <aside className="sticky top-0 hidden h-dvh w-[258px] shrink-0 flex-col bg-[var(--app-nav)] px-4 py-6 text-white transition-colors duration-300 lg:flex">
      <a href="#overview" className="group flex items-center gap-3 px-2">
        <span className="flex size-10 items-center justify-center rounded-xl bg-[var(--app-accent)] text-[var(--app-nav)] shadow-sm">
          <Landmark className="size-5" aria-hidden="true" />
        </span>
        <span className="flex flex-col leading-tight">
          <span className="text-[15px] font-semibold tracking-tight">Ledgerly</span>
          <span className="mt-1 text-[10px] uppercase tracking-[0.19em] text-white/60">Credit operations</span>
        </span>
      </a>

      <div className="mx-2 mt-10 mb-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/45">Workspace</div>
      <nav aria-label="Main" className="flex flex-col gap-1">
        {nav
          .filter((item) => !item.staffOnly || isStaff)
          .map((item, index) => (
            <a
              key={item.href}
              href={item.href}
              className={`group flex items-center gap-3 rounded-xl px-3 py-3 text-[13px] transition-colors ${index === 0 ? 'bg-white/10 text-white shadow-inner' : 'text-white/70 hover:bg-white/[0.08] hover:text-white'}`}
            >
              <item.icon className={`size-[17px] ${index === 0 ? 'text-[var(--app-accent)]' : 'text-white/55 group-hover:text-[var(--app-accent)]'}`} aria-hidden="true" />
              <span className="flex-1">{item.label}</span>
              {item.label === 'Loan book' && pendingCount > 0 && (
                <span className="rounded-md bg-[var(--app-accent)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--app-nav)]">{pendingCount}</span>
              )}
            </a>
          ))}
      </nav>

      <div className="mt-auto flex flex-col gap-3">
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
            onClick={onSignOut}
            disabled={signingOut}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px] text-white/75 transition hover:bg-white/[0.09] hover:text-white disabled:opacity-50"
          >
            <LogOut className="size-3" aria-hidden="true" />
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.045] p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-medium"><span className="size-1.5 rounded-full bg-[var(--app-accent)]" />Workspace status</span>
            <ArrowUpRight className="size-3.5 text-white/45" aria-hidden="true" />
          </div>
          <p className="mt-2.5 text-[11px] leading-relaxed text-white/60">Review loan signals and repayment activity from one clear workspace.</p>
        </div>
      </div>
    </aside>
  )
}
