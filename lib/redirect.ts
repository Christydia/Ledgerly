/**
 * Redirect helpers shared by the login UI and tests.
 *
 * Only same-origin, absolute-path redirects are allowed. Anything else
 * (protocol-relative URLs, backslash tricks, full URLs, control characters)
 * collapses to `/` so an attacker cannot turn `?next=` into an open redirect.
 */
export function safeRedirectPath(value: string | null | undefined): string {
  if (typeof value !== 'string') return '/'
  const trimmed = value.trim()
  if (!trimmed || !trimmed.startsWith('/')) return '/'
  if (trimmed.startsWith('//')) return '/'
  if (trimmed.includes('\\')) return '/'
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return '/'
  // Reject encoded path separators/control characters: some proxies decode
  // these before routing, which reintroduces the protocol-relative trick.
  if (/%2f|%5c|%00|%0[0-9a-f]|%1[0-9a-f]|%7f/i.test(trimmed)) return '/'

  try {
    const base = 'http://ledgerly.invalid'
    const url = new URL(trimmed, base)
    if (url.origin !== base) return '/'
    return `${url.pathname}${url.search}${url.hash}` || '/'
  } catch {
    return '/'
  }
}
