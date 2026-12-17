import { redirect } from 'next/navigation'
import { Dashboard } from '@/components/dashboard/dashboard'
import { getDashboardData } from '@/lib/data'
import { getSession, publicSession } from '@/lib/session'

export const dynamic = 'force-dynamic'

export default async function Page() {
  const session = await getSession()
  if (!session) redirect('/login')

  const initialData = await getDashboardData({
    role: session.role,
    borrowerId: session.borrowerId,
  })

  return <Dashboard initialData={initialData} user={publicSession(session)} />
}
