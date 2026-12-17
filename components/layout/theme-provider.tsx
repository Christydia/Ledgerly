'use client'

import { Check } from 'lucide-react'
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'
import { THEME_STORAGE_KEY, type ThemeId } from '@/lib/theme'

export const THEME_OPTIONS = [
  { id: 'grove', label: 'Cedar', color: '#d9f078' },
  { id: 'ocean', label: 'Lagoon', color: '#7bd5d0' },
  { id: 'plum', label: 'Orchid', color: '#e9b9d4' },
  { id: 'sunset', label: 'Saffron', color: '#f0c36f' },
] as const

type ThemeContextValue = {
  theme: ThemeId
  setTheme: (theme: ThemeId) => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

function isThemeId(value: string | null): value is ThemeId {
  return !!value && THEME_OPTIONS.some((option) => option.id === value)
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeId>('grove')
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(THEME_STORAGE_KEY)
      if (isThemeId(saved)) setTheme(saved)
    } catch {
      // Private browsing can block storage; the default theme still works.
    }
    setHydrated(true)
  }, [])

  useEffect(() => {
    if (!hydrated) return
    document.documentElement.dataset.theme = theme
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme)
    } catch {
      // Ignore storage failures.
    }
  }, [theme, hydrated])

  const value = useMemo(() => ({ theme, setTheme }), [theme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme must be used inside ThemeProvider')
  return value
}

export function ThemeSelector({
  variant = 'light',
  className,
  showLabels = true,
}: {
  variant?: 'light' | 'dark'
  className?: string
  showLabels?: boolean
}) {
  const { theme, setTheme } = useTheme()
  const dark = variant === 'dark'

  return (
    <div
      role="radiogroup"
      aria-label="Colour theme"
      className={cn('grid grid-cols-2 gap-1.5', className)}
    >
      {THEME_OPTIONS.map((option) => {
        const active = theme === option.id
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={`${option.label} theme`}
            onClick={() => setTheme(option.id)}
            className={cn(
              'flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2',
              dark
                ? active
                  ? 'bg-white/12 text-white ring-white/20'
                  : 'text-white/65 hover:bg-white/[0.07] hover:text-white ring-transparent'
                : active
                  ? 'bg-secondary text-foreground ring-border'
                  : 'text-muted-foreground hover:bg-secondary/60 ring-transparent',
              'ring-1 ring-inset',
            )}
          >
            <span
              className="size-3.5 shrink-0 rounded-full ring-1 ring-black/10"
              style={{ backgroundColor: option.color }}
              aria-hidden="true"
            />
            {showLabels && <span className="flex-1 truncate">{option.label}</span>}
            {showLabels && active && <Check className="size-3 shrink-0" aria-hidden="true" />}
          </button>
        )
      })}
    </div>
  )
}
