'use client'

import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  const navigatorWithStandalone = navigator as Navigator & { standalone?: boolean }
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    navigatorWithStandalone.standalone === true
  )
}

export function InstallAppButton({ className }: { className?: string }) {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    setInstalled(isStandalone())
    setReady(true)

    const onPrompt = (event: Event) => {
      event.preventDefault()
      setPrompt(event as InstallPromptEvent)
    }
    const onInstalled = () => {
      setInstalled(true)
      setPrompt(null)
    }

    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  if (!ready || installed) return null

  async function install() {
    if (!prompt) {
      toast('Install Ledgerly as a desktop app', {
        description:
          'Chrome or Edge: use the install icon in the address bar, or Menu → Apps → Install this site as an app. Safari: File → Add to Dock.',
        duration: 9000,
      })
      return
    }
    await prompt.prompt()
    const choice = await prompt.userChoice
    if (choice.outcome === 'accepted') setPrompt(null)
  }

  return (
    <button
      type="button"
      onClick={() => void install()}
      className={
        className ??
        'flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--app-accent)]/25 bg-[var(--app-accent)]/10 px-3 py-2 text-[11px] font-medium text-white transition hover:bg-[var(--app-accent)]/20'
      }
    >
      <Download className="size-3.5" aria-hidden="true" />
      Install desktop app
    </button>
  )
}
