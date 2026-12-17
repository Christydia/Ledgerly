'use client'

import { Bell, Check, CheckCheck } from 'lucide-react'
import { useState } from 'react'
import useSWR from 'swr'
import type { NotificationRow } from '@/lib/types'

type Payload = { notifications: NotificationRow[]; unread: number }

async function fetcher(url: string): Promise<Payload> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Could not load notifications')
  return response.json() as Promise<Payload>
}

const severityDot: Record<NotificationRow['severity'], string> = {
  info: 'bg-chart-3',
  success: 'bg-primary',
  warning: 'bg-chart-4',
  critical: 'bg-destructive',
}

export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const { data, mutate } = useSWR<Payload>('/api/notifications', fetcher, {
    refreshInterval: 60_000,
    revalidateOnFocus: true,
  })

  const notifications = data?.notifications ?? []
  const unread = data?.unread ?? 0

  async function patch(body: Record<string, unknown>) {
    await fetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    await mutate()
  }

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="relative flex size-10 items-center justify-center rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] text-foreground transition hover:bg-accent"
      >
        <Bell className="size-4" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full bg-primary font-mono text-[9px] font-bold text-primary-foreground">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute top-12 right-0 z-50 w-80 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 shadow-xl"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">Notifications</span>
            {unread > 0 && (
              <button
                type="button"
                onClick={() => void patch({ all: true })}
                className="flex items-center gap-1 text-[11px] text-primary hover:underline"
              >
                <CheckCheck className="size-3" aria-hidden="true" /> Mark all read
              </button>
            )}
          </div>

          {notifications.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">You are all caught up.</p>
          ) : (
            <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
              {notifications.map((notification) => (
                <li key={notification.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!notification.read) void patch({ id: notification.id })
                      if (notification.link) window.location.assign(notification.link)
                      setOpen(false)
                    }}
                    className={`flex w-full gap-2 rounded-xl px-2.5 py-2 text-left transition hover:bg-accent ${notification.read ? 'opacity-65' : ''}`}
                  >
                    <span
                      className={`mt-1.5 size-1.5 shrink-0 rounded-full ${severityDot[notification.severity]}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-foreground">
                        {notification.title}
                      </span>
                      <span className="block text-[11px] leading-snug text-muted-foreground">
                        {notification.message}
                      </span>
                      <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">
                        {new Date(notification.createdAt).toLocaleString('en-IN')}
                      </span>
                    </span>
                    {!notification.read && <Check className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
