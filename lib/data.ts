import { getStore } from './store'
import type { DashboardData, UserRole } from './types'

export async function getDashboardData(scope?: {
  role: UserRole
  borrowerId: number | null
}): Promise<DashboardData> {
  if (scope) return getStore().getDashboardDataFor(scope)
  return getStore().getDashboardData()
}
