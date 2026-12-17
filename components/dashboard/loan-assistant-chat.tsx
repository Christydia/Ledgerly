'use client'

import {
  Bot,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { AssistantRole, ChatTurn } from '@/app/api/ai/chat/route'
import { Button } from '@/components/ui/button'
import { roleLabel } from '@/lib/auth'
import type { BorrowerOption } from '@/lib/types'
import { cn } from '@/lib/utils'

const QUICK_PROMPTS: Record<AssistantRole, string[]> = {
  customer: [
    'Calculate EMI for ₹5,00,000 at 10.5% for 36 months',
    'What documents do I need to apply for a loan?',
    'Check my loan status and remaining balance',
  ],
  loan_officer: [
    'Summarize all pending loan applications',
    'Which active or pending loans are missing documents?',
    'Show overdue accounts and repayment history',
  ],
  manager: [
    'Summarize applications awaiting my approval',
    'Which accounts are overdue this month?',
    'Compare collection trends across loan products',
  ],
  auditor: [
    'Show recent audit activity across the loan book',
    'List applications with compliance flags',
    'Summarize payment history for the last quarter',
  ],
  admin: [
    'Give me a full loan portfolio summary',
    'What is our total disbursed, outstanding, and default rate?',
    'Summarize 6-month collections and pending volume',
  ],
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>
      )
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code key={idx} className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">
          {token.slice(1, -1)}
        </code>
      )
    }
    return <Fragment key={idx}>{token}</Fragment>
  })
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('|')) return false
  const cleaned = trimmed.replace(/^\||\|$/g, '')
  return cleaned
    .split('|')
    .every((cell) => /^:?-{2,}:?$/.test(cell.trim()))
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim())
}

function MarkdownMessage({ content }: { content: string }) {
  const lines = content.split('\n')
  const blocks: React.ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i++
      continue
    }

    // Markdown table detection
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = parseTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(parseTableRow(lines[i]))
        i++
      }
      blocks.push(
        <div key={`table-${i}`} className="my-2 overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-left text-[11px]">
            <thead className="bg-muted/60">
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} className="border-b border-border px-2.5 py-1.5 font-semibold text-foreground">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="bg-card/50">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 text-foreground/90">
                      {renderInline(row[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)
    if (headingMatch) {
      blocks.push(
        <p key={`h-${i}`} className="mt-2 mb-1 text-xs font-semibold text-foreground">
          {renderInline(headingMatch[2])}
        </p>,
      )
      i++
      continue
    }

    // Unordered list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''))
        i++
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-1.5 list-disc space-y-1 pl-4 text-xs leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>,
      )
      continue
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''))
        i++
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-1.5 list-decimal space-y-1 pl-4 text-xs leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ol>,
      )
      continue
    }

    // Paragraph
    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !(
        lines[i].trim().includes('|') &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      )
    ) {
      paraLines.push(lines[i].trim())
      i++
    }
    blocks.push(
      <p key={`p-${i}`} className="my-1 text-xs leading-relaxed text-pretty">
        {renderInline(paraLines.join(' '))}
      </p>,
    )
  }

  return <div className="space-y-1">{blocks}</div>
}

export function LoanAssistantChat({
  borrowers,
  open,
  onOpenChange,
  role,
  borrowerId,
}: {
  borrowers: BorrowerOption[]
  open: boolean
  onOpenChange: (open: boolean) => void
  role: AssistantRole
  borrowerId: number | null
}) {
  const [messages, setMessages] = useState<ChatTurn[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (open) {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: 'smooth',
      })
    }
  }, [messages, open, streaming])

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 80)
    }
  }, [open])

  const activeBorrower = useMemo(
    () => borrowers.find((b) => b.id === borrowerId) ?? null,
    [borrowers, borrowerId],
  )

  async function sendMessage(overrideText?: string) {
    const trimmed = (overrideText ?? input).trim()
    if (!trimmed || streaming) return

    setError(null)
    if (!overrideText) setInput('')

    const nextMessages: ChatTurn[] = [...messages, { role: 'user', text: trimmed }]
    setMessages([...nextMessages, { role: 'model', text: '' }])
    setStreaming(true)

    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextMessages,
          role,
          customerBorrowerId: role === 'customer' ? borrowerId : null,
        }),
      })

      const contentType = response.headers.get('content-type') || ''
      if (!response.ok || !contentType.includes('text/event-stream')) {
        const body = await response.json().catch(() => null)
        throw new Error(body?.error ?? 'Failed to reach AI Loan Assistant.')
      }

      const reader = response.body?.getReader()
      if (!reader) {
        throw new Error('Streaming response unavailable.')
      }

      const decoder = new TextDecoder()
      let buffer = ''
      let assembled = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''

        for (const event of events) {
          const dataLines = event
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())

          for (const rawData of dataLines) {
            if (!rawData || rawData === '[DONE]') continue
            let parsed: { text?: string; error?: string } | null = null
            try {
              parsed = JSON.parse(rawData) as { text?: string; error?: string }
            } catch {
              continue
            }
            if (parsed.error) {
              throw new Error(parsed.error)
            }
            if (parsed.text) {
              assembled += parsed.text
              setMessages([...nextMessages, { role: 'model', text: assembled }])
            }
          }
        }
      }

      if (!assembled) {
        setMessages(nextMessages)
        setError('Assistant returned an empty response. Please try again.')
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not complete chat request.'
      setError(message)
      setMessages(nextMessages)
    } finally {
      setStreaming(false)
    }
  }

  function handleClear() {
    if (streaming) return
    setMessages([])
    setError(null)
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          aria-label="Open AI Loan Assistant"
          className="fixed right-5 bottom-5 z-40 flex items-center gap-2.5 rounded-2xl border border-[var(--app-border)] bg-[var(--app-nav)] px-4 py-3 text-xs font-semibold text-white shadow-xl transition hover:opacity-95"
        >
          <span className="flex size-7 items-center justify-center rounded-xl bg-[var(--app-accent)] text-[var(--app-nav)]">
            <MessageSquare className="size-4" aria-hidden="true" />
          </span>
          <span>AI Loan Assistant</span>
        </button>
      )}

      {open && (
        <aside
          role="dialog"
          aria-label="AI Loan Management Assistant"
          className="fixed right-4 bottom-4 z-50 flex h-[min(84dvh,680px)] w-[min(calc(100vw-2rem),440px)] flex-col overflow-hidden rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)] shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 bg-[var(--app-nav)] px-4 py-3.5 text-white">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-xl bg-[var(--app-accent)] text-[var(--app-nav)]">
                <Bot className="size-4" aria-hidden="true" />
              </span>
              <div>
                <div className="flex items-center gap-1.5 text-sm font-semibold">
                  <span>Loan Assistant</span>
                  <Sparkles className="size-3.5 text-[var(--app-accent)]" aria-hidden="true" />
                </div>
                <p className="text-[11px] text-white/70">
                  EMI, applications, status & portfolio guidance
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleClear}
                disabled={streaming || messages.length === 0}
                title="New conversation"
                aria-label="Clear conversation"
                className="flex size-8 items-center justify-center rounded-lg text-white/75 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                title="Close assistant"
                aria-label="Close AI Loan Assistant"
                className="flex size-8 items-center justify-center rounded-lg text-white/75 transition hover:bg-white/10 hover:text-white"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Verified role & account context */}
          <div className="border-b border-[var(--app-border)] bg-muted/35 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary">
                <ShieldCheck className="size-3" aria-hidden="true" />
                {roleLabel(role)}
              </span>
              <span className="text-[10px] text-muted-foreground">
                {role === 'customer'
                  ? activeBorrower
                    ? `Scoped to ${activeBorrower.fullName}`
                    : 'No borrower profile linked'
                  : role === 'admin'
                    ? 'Portfolio-wide access'
                    : 'Portfolio review access'}
              </span>
            </div>
            <p className="mt-1.5 text-[10px] text-muted-foreground">
              Role and data access are verified server-side. Aadhaar, PAN, card numbers, credentials and keys
              are redacted before processing.
            </p>
          </div>

          {/* Scrollable Message Thread */}
          <div
            ref={scrollRef}
            className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
            aria-live="polite"
          >
            {messages.length === 0 ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-border bg-muted/35 p-3 text-xs leading-relaxed text-muted-foreground">
                  <p className="font-medium text-foreground">
                    Hello! I&apos;m your Ledgerly Loan Management Assistant.
                  </p>
                  <p className="mt-1">
                    Ask me to calculate EMIs with repayment schedules, guide you through loan applications, check live account status, or analyze portfolio metrics.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Suggested questions
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {QUICK_PROMPTS[role].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void sendMessage(prompt)}
                        className="rounded-xl border border-border bg-card px-3 py-2 text-left text-xs text-foreground transition hover:border-primary/40 hover:bg-accent/50"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isUser = msg.role === 'user'
                const isLastStreaming = streaming && idx === messages.length - 1 && !isUser
                return (
                  <div
                    key={idx}
                    className={cn('flex items-start gap-2.5', isUser && 'flex-row-reverse')}
                  >
                    <span
                      className={cn(
                        'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg',
                        isUser
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-secondary text-secondary-foreground',
                      )}
                    >
                      {isUser ? (
                        <User className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Bot className="size-3.5" aria-hidden="true" />
                      )}
                    </span>
                    <div
                      className={cn(
                        'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs',
                        isUser
                          ? 'bg-primary text-primary-foreground'
                          : 'border border-border bg-card text-card-foreground',
                      )}
                    >
                      {isUser ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                      ) : msg.text ? (
                        <MarkdownMessage content={msg.text} />
                      ) : isLastStreaming ? (
                        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          Reviewing live loan data...
                        </span>
                      ) : null}
                    </div>
                  </div>
                )
              })
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}
          </div>

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void sendMessage()
            }}
            className="border-t border-[var(--app-border)] bg-card p-3"
          >
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void sendMessage()
                  }
                }}
                placeholder="Ask about EMI, loan status, eligibility, repayments..."
                aria-label="Message AI Loan Assistant"
                disabled={streaming}
                className="max-h-28 min-h-9 flex-1 resize-none rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
              />
              <Button
                type="submit"
                size="icon"
                disabled={streaming || !input.trim()}
                aria-label="Send message"
                className="size-9 shrink-0 rounded-xl"
              >
                {streaming ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="size-4" aria-hidden="true" />
                )}
              </Button>
            </div>
            <p className="mt-1.5 text-[10px] text-muted-foreground">
              Never share passwords, OTPs, PINs, or full card numbers.
            </p>
          </form>
        </aside>
      )}
    </>
  )
}
