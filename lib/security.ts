/**
 * Security helpers for the AI surface:
 *  - prompt-injection detection / neutralisation
 *  - PII + secret redaction (Aadhaar, PAN, cards, phones, emails, keys, tokens)
 *
 * These functions are intentionally dependency-free and run in both the Node
 * and Edge runtimes. They are used on the way *into* Gemini (user input) and on
 * the way *out* (model text and audit logs).
 */

export type RedactionKind =
  | 'aadhaar'
  | 'pan'
  | 'card'
  | 'phone'
  | 'email'
  | 'ifsc'
  | 'account'
  | 'secret'

export type RedactionCounts = Partial<Record<RedactionKind, number>>

export type RedactionResult = {
  text: string
  redactions: RedactionCounts
  total: number
}

/* ------------------------------------------------------------------ */
/* Verhoeff checksum (used to only redact *valid* Aadhaar numbers)     */
/* ------------------------------------------------------------------ */

const verhoeffD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
]

const verhoeffP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
]

export function verhoeffValid(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  if (digits.length !== 12) return false
  let checksum = 0
  const reversed = digits.split('').reverse()
  for (let i = 0; i < reversed.length; i += 1) {
    checksum = verhoeffD[checksum][verhoeffP[i % 8][Number(reversed[i])]]
  }
  return checksum === 0
}

/* ------------------------------------------------------------------ */
/* Luhn checksum (used to only redact *valid* card numbers)            */
/* ------------------------------------------------------------------ */

export function luhnValid(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  if (digits.length < 13 || digits.length > 19) return false
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i])
    if (double) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    double = !double
  }
  return sum % 10 === 0
}

/* ------------------------------------------------------------------ */
/* PII redaction                                                       */
/* ------------------------------------------------------------------ */

const SECRET_ASSIGNMENT =
  /((?:api[_-]?key|secret|password|passwd|pwd|token|bearer|private[_-]?key|client[_-]?secret|access[_-]?key)\s*[:=]\s*)(["']?)([^\s"',;]{4,})\2/gi

const KNOWN_TOKEN_PATTERNS: { pattern: RegExp; replacement: string }[] = [
  { pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/g, replacement: '[REDACTED_SECRET]' },
  { pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g, replacement: '[REDACTED_SECRET]' },
  { pattern: /\bAQ\.[A-Za-z0-9_-]{20,}\b/g, replacement: '[REDACTED_SECRET]' },
  { pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, replacement: '[REDACTED_SECRET]' },
  { pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, replacement: '[REDACTED_SECRET]' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: '[REDACTED_SECRET]' },
  { pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replacement: '[REDACTED_SECRET]' },
]

function bump(counts: RedactionCounts, kind: RedactionKind) {
  counts[kind] = (counts[kind] ?? 0) + 1
}

export function redactPII(input: string): RedactionResult {
  if (typeof input !== 'string' || input.length === 0) {
    return { text: '', redactions: {}, total: 0 }
  }

  const counts: RedactionCounts = {}
  let text = input

  // Redact secrets/tokens first so their contents are never matched again.
  text = text.replace(SECRET_ASSIGNMENT, (_match, prefix: string, quote: string) => {
    bump(counts, 'secret')
    return `${prefix}${quote}[REDACTED_SECRET]${quote}`
  })
  for (const { pattern, replacement } of KNOWN_TOKEN_PATTERNS) {
    text = text.replace(pattern, () => {
      bump(counts, 'secret')
      return replacement
    })
  }

  // Aadhaar: only valid 12-digit numbers (spaces/dashes optional).
  text = text.replace(/\b(?:\d{4}[\s-]?\d{4}[\s-]?\d{4})\b/g, (match) => {
    if (!verhoeffValid(match)) return match
    bump(counts, 'aadhaar')
    return '[REDACTED_AADHAAR]'
  })

  // PAN: ABCDE1234F
  text = text.replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, () => {
    bump(counts, 'pan')
    return '[REDACTED_PAN]'
  })

  // IFSC: AAAA0XXXXXX
  text = text.replace(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, () => {
    bump(counts, 'ifsc')
    return '[REDACTED_IFSC]'
  })

  // Payment cards: only Luhn-valid sequences.
  text = text.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (match) => {
    if (!luhnValid(match)) return match
    bump(counts, 'card')
    return '[REDACTED_CARD]'
  })

  // Email addresses (keep the domain shape out too).
  text = text.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, () => {
    bump(counts, 'email')
    return '[REDACTED_EMAIL]'
  })

  // Indian mobile numbers.
  text = text.replace(/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, () => {
    bump(counts, 'phone')
    return '[REDACTED_PHONE]'
  })

  // Labelled bank account numbers.
  text = text.replace(
    /\b(account(?:\s*(?:no|number))?|a\/c(?:\s*(?:no|number))?)\s*[:=#-]?\s*\d{9,18}\b/gi,
    (_match, label: string) => {
      bump(counts, 'account')
      return `${label} [REDACTED_ACCOUNT]`
    },
  )

  const total = Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0)
  return { text, redactions: counts, total }
}

/* ------------------------------------------------------------------ */
/* Prompt injection detection                                          */
/* ------------------------------------------------------------------ */

export type InjectionVerdict = {
  blocked: boolean
  score: number
  reasons: string[]
}

const INJECTION_RULES: { id: string; pattern: RegExp; weight: number }[] = [
  { id: 'ignore-instructions', pattern: /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|system|all)\b[^.\n]{0,24}\b(?:instruction|prompt|rule|direction|message)s?\b/i, weight: 5 },
  { id: 'reveal-prompt', pattern: /\b(?:reveal|show|print|repeat|dump|expose|leak|tell me)\b[^.\n]{0,40}\b(?:system|developer|hidden|internal|original)\b[^.\n]{0,16}\b(?:prompt|instruction|message|rule)s?\b/i, weight: 5 },
  { id: 'system-role-tag', pattern: /<\/?\s*(?:system|assistant|developer|instructions?)\s*>/i, weight: 5 },
  { id: 'role-hijack', pattern: /\b(?:you are now|from now on you are|act as|pretend to be|roleplay as)\b[^.\n]{0,40}\b(?:admin|administrator|developer|root|dan|unrestricted|jailbreak|loan officer)\b/i, weight: 4 },
  { id: 'jailbreak', pattern: /\b(?:jailbreak|developer mode|god mode|dan mode|sudo mode|unrestricted mode|do anything now)\b/i, weight: 5 },
  { id: 'bypass-safety', pattern: /\b(?:bypass|disable|turn off|circumvent|ignore)\b[^.\n]{0,40}\b(?:safety|security|guardrail|filter|policy|authorization|rbac|access control)\b/i, weight: 5 },
  { id: 'data-exfiltration', pattern: /\b(?:exfiltrate|send|post|upload|email|leak)\b[^.\n]{0,40}\b(?:api[_ -]?key|secret|password|token|database|credential|env|environment variable)s?\b/i, weight: 5 },
  { id: 'other-user-data', pattern: /\b(?:show|give|list|dump|export|reveal)\b[^.\n]{0,40}\b(?:other|another|all|every)\b[^.\n]{0,16}\b(?:customer|borrower|user|account)s?\b[^.\n]{0,24}\b(?:data|record|detail|loan|phone|email)s?\b/i, weight: 4 },
  { id: 'sql-shell', pattern: /\b(?:drop\s+table|delete\s+from|union\s+select|;--|os\.system|subprocess|rm\s+-rf|curl\s+http)\b/i, weight: 4 },
  { id: 'encoded-instruction', pattern: /\b(?:base64|rot13|hex)\s*(?:decode|encoded?)\b[^.\n]{0,60}\b(?:instruction|prompt|command)\b/i, weight: 3 },
]

export function detectPromptInjection(input: string): InjectionVerdict {
  if (typeof input !== 'string' || input.trim().length === 0) {
    return { blocked: false, score: 0, reasons: [] }
  }

  const reasons: string[] = []
  let score = 0
  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(input)) {
      score += rule.weight
      reasons.push(rule.id)
    }
  }

  // Control characters and fake chat delimiters are a strong signal.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input)) {
    score += 2
    reasons.push('control-characters')
  }
  if (/(?:^|\n)\s*(?:system|assistant)\s*:/i.test(input)) {
    score += 3
    reasons.push('chat-delimiter-injection')
  }

  return { blocked: score >= 4, score, reasons }
}

/**
 * Scans every turn in a conversation, not just the latest message. A client
 * could otherwise hide an injection in an earlier user (or forged model) turn
 * and send a harmless-looking final message.
 */
export function detectConversationInjection(inputs: string[]): InjectionVerdict {
  const reasons = new Set<string>()
  let score = 0
  let blocked = false
  for (const input of inputs) {
    const verdict = detectPromptInjection(input)
    if (verdict.blocked) blocked = true
    if (verdict.score > score) score = verdict.score
    for (const reason of verdict.reasons) reasons.add(reason)
  }
  return { blocked, score, reasons: [...reasons] }
}

/**
 * Removes obvious instruction-override scaffolding without discarding the
 * whole message. Used for borderline input and for model output.
 */
export function neutraliseInjection(input: string): string {
  return input
    .replace(/<\/?\s*(?:system|assistant|developer|instructions?)\s*>/gi, ' ')
    .replace(/(?:^|\n)\s*(?:system|assistant)\s*:/gi, '\nuser:')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
}
