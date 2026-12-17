import type { Metadata, Viewport } from 'next'
import { ServiceWorkerRegistration } from '@/components/pwa/service-worker-registration'
import { Toaster } from '@/components/ui/sonner'
import { themeInitScript } from '@/lib/theme'
import './globals.css'

export const metadata: Metadata = {
  title: {
    default: 'Ledgerly',
    template: '%s | Ledgerly',
  },
  description:
    'Premium, audited loan management for Indian lenders: EMI servicing, UPI repayments, KYC documents, fraud signals and role-based access.',
  applicationName: 'Ledgerly',
  manifest: '/manifest.webmanifest',
  generator: 'v0.app',
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    title: 'Ledgerly',
    statusBarStyle: 'black-translucent',
  },
}

export const viewport: Viewport = {
  colorScheme: 'light',
  themeColor: '#14231f',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="antialiased">
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        {children}
        <ServiceWorkerRegistration />
        <Toaster theme="light" position="bottom-right" />
      </body>
    </html>
  )
}
