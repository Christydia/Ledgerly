import type { Metadata } from 'next'
import { AppShell } from '@/components/layout/app-shell'
import { PageHeader } from '@/components/layout/page-header'
import { DocumentsWorkspace } from '@/components/workspaces/documents-workspace'
import { getDashboardData } from '@/lib/data'
import { requirePageSession } from '@/lib/guards'
import { publicSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Documents',
}

export default async function DocumentsPage() {
  const session = await requirePageSession()
  const user = publicSession(session)
  const data = await getDashboardData({ role: session.role, borrowerId: session.borrowerId })

  return (
    <AppShell user={user} pendingCount={data.stats.pendingCount}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow="Vault"
          title="Documents"
          description="KYC, income proofs and signed contracts in one access-controlled vault. Every download is recorded in the audit trail."
          meta={
            <>
              <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                {(data.documents ?? []).length} files
              </span>
              <span>PDF, image and DOCX support</span>
              <span className="text-muted-foreground/50" aria-hidden="true">·</span>
              <span>10 MB per file</span>
            </>
          }
        />
        <DocumentsWorkspace initialData={data} user={user} />
      </div>
    </AppShell>
  )
}
