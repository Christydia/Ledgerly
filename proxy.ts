import { NextResponse, type NextRequest } from 'next/server'
import { SESSION_COOKIE, verifySessionToken } from './lib/auth'

const openPaths = new Set([
  '/login',
  '/register',
  '/api/health',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/logout',
  '/api/auth/bootstrap',
  '/api/auth/session',
  // Razorpay calls this server-to-server; requests are HMAC-verified in the route.
  '/api/payments/razorpay/webhook',
])

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname

  const origin = request.headers.get('origin')
  if (origin) {
    try {
      const originHost = new URL(origin).host
      const allowedHosts = new Set(
        [
          request.nextUrl.host,
          request.headers.get('host'),
          request.headers.get('x-forwarded-host'),
        ].filter((value): value is string => Boolean(value)),
      )
      if (!allowedHosts.has(originHost)) {
        return secure(
          NextResponse.json({ error: 'Request origin rejected.' }, { status: 403 }),
          path,
        )
      }
    } catch {
      return secure(NextResponse.json({ error: 'Request origin rejected.' }, { status: 403 }), path)
    }
  }

  const session = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value)
  const isPublicAsset =
    openPaths.has(path) ||
    path.startsWith('/icons/') ||
    path === '/manifest.webmanifest' ||
    path === '/sw.js' ||
    path === '/offline.html'

  if ((path === '/login' || path === '/register') && session) {
    return secure(NextResponse.redirect(new URL('/', request.url)), path)
  }

  if (!isPublicAsset && !session) {
    if (path.startsWith('/api/')) {
      return secure(
        NextResponse.json({ error: 'Authentication required.' }, { status: 401 }),
        path,
      )
    }
    const loginUrl = new URL('/login', request.url)
    if (path !== '/') loginUrl.searchParams.set('next', path)
    return secure(NextResponse.redirect(loginUrl), path)
  }

  // Audited admin-only surfaces. Route handlers still re-check every request.
  if (path.startsWith('/admin') && session?.role !== 'admin') {
    return secure(NextResponse.json({ error: 'Administrator access required.' }, { status: 403 }), path)
  }

  return secure(NextResponse.next(), path)
}

function secure(response: NextResponse, path: string) {
  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('Referrer-Policy', 'no-referrer')
  response.headers.set('X-Frame-Options', 'DENY')
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  // Next.js needs inline bootstrap scripts; everything else stays first-party.
  // `unsafe-eval` and WebSockets are only relaxed for the dev server.
  const dev = process.env.NODE_ENV !== 'production'
  response.headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      `script-src 'self' 'unsafe-inline' https://checkout.razorpay.com${dev ? " 'unsafe-eval'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://cdn.razorpay.com",
      "font-src 'self' data:",
      "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com",
      `connect-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://lumberjack.razorpay.com${dev ? ' ws: wss:' : ''}`,
    ].join('; '),
  )
  if (process.env.NODE_ENV === 'production') {
    response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  if (path.startsWith('/api/')) response.headers.set('Cache-Control', 'no-store')
  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|icons/|manifest.webmanifest|sw.js|offline.html|robots.txt|sitemap.xml).*)',
  ],
}
