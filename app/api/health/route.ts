import { NextResponse } from 'next/server'
import { getStore } from '@/lib/store'

export const dynamic = 'force-dynamic'

/**
 * Public liveness/readiness probe for uptime monitors and load balancers.
 * Reports storage health without exposing borrower data or filesystem paths.
 */
export async function GET() {
  try {
    const storage = getStore().getStorageStatus()
    const healthy = storage.writable && storage.lastError === null
    return NextResponse.json(
      {
        status: healthy ? 'ok' : 'degraded',
        version: process.env.npm_package_version || '0.1.0',
        uptimeSeconds: Math.round(process.uptime()),
        storage: {
          mode: storage.mode,
          writable: storage.writable,
          lastSavedAt: storage.lastSavedAt,
          // Never expose raw filesystem errors (they can contain absolute paths).
          lastError: storage.lastError ? 'Storage write failed; check server logs.' : null,
          stateBytes: storage.stateBytes,
        },
      },
      { status: healthy ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
    )
  } catch {
    return NextResponse.json(
      { status: 'error', error: 'Health check failed.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}
