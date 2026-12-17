import { GoogleGenAI } from '@google/genai'
import { redactPII } from './security.ts'

export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest'

export function getGeminiApiKey(): string {
  const raw = process.env.GEMINI_API_KEY || ''
  const trimmed = raw.trim()
  // Tolerate accidentally quoted values in .env files. Never log the value.
  return trimmed.replace(/^(["'])(.*)\1$/, '$2').trim()
}

export function isGeminiConfigured(): boolean {
  return getGeminiApiKey().length > 0
}

export function getGeminiModel(): string {
  return (process.env.GEMINI_MODEL || '').trim() || DEFAULT_GEMINI_MODEL
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey()
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add a server-side key to .env or Settings > Secrets to enable live Gemini responses.',
    )
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'ledgerly-app',
      },
    },
  })
}

function sanitizeGeminiMessage(raw: string): string {
  let safe = raw
  const apiKey = getGeminiApiKey()
  if (apiKey) safe = safe.split(apiKey).join('[REDACTED_SECRET]')
  return redactPII(safe).text || 'Unknown Gemini API error'
}

export function formatGeminiError(err: unknown): { message: string; status: number } {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown Gemini API error')
  const safeRaw = sanitizeGeminiMessage(raw)
  console.error('[Gemini API error]', safeRaw)

  if (raw.includes('GEMINI_API_KEY is not configured')) {
    return { message: safeRaw, status: 500 }
  }
  if (
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('403') ||
    raw.includes('401')
  ) {
    return {
      message:
        'Gemini authorization failed. Check that GEMINI_API_KEY is valid and enabled for the Generative Language API.',
      status: 403,
    }
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return { message: 'Gemini rate limit or quota exceeded. Please try again shortly.', status: 429 }
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      message:
        'The configured Gemini model was not found. Set GEMINI_MODEL (for example gemini-flash-latest).',
      status: 404,
    }
  }

  return { message: safeRaw || 'Failed to generate AI response.', status: 500 }
}
