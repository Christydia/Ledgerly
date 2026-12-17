export function getBackendUrl() {
  return (process.env.BACKEND_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')
}

export async function backendFetch(path: string, init?: RequestInit): Promise<Response> {
  const url = `${getBackendUrl()}${path.startsWith('/') ? path : `/${path}`}`
  const headers = new Headers(init?.headers)
  const serviceToken = process.env.BACKEND_API_TOKEN
  if (serviceToken) headers.set('Authorization', `Bearer ${serviceToken}`)
  return fetch(url, {
    ...init,
    headers,
    cache: 'no-store',
  })
}

export async function parseBackendError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json()
    if (typeof data?.error === 'string' && data.error) return data.error
    if (typeof data?.detail === 'string' && data.detail) return data.detail
    if (Array.isArray(data?.detail) && data.detail[0]?.msg) return String(data.detail[0].msg)
  } catch {
    // ignore JSON parse errors
  }
  return fallback
}
