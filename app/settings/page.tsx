import type { Metadata } from 'next'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { SettingsPanel } from '@/components/workspaces/settings-panel'
import { getDashboardData } from '@/lib/data'
import { requirePageSession } from '@/lib/guards'
import { publicSession } from '@/lib/session'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Settings',
}

export default async function SettingsPage() {
  const session = await requirePageSession()
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })
  const profile =
    session.borrowerId !== null ? getStore().getBorrowerProfile(session.borrowerId) : null

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Account"
          title="Settings"
          description="Your profile, appearance, security posture and data controls. Everything here applies to this signed-in session."
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                {user.email}
              </span>
              <span>Session secured</span>
            </>
          }
        />
        <SettingsPanel user={user} data={data} profile={profile} />
      </div>
    </AppShell>
  )
}
