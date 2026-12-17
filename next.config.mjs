import { realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = dirname(fileURLToPath(import.meta.url))

/**
 * In this workspace `node_modules` may be a junction to a sibling checkout. If
 * so, Turbopack's root must be the shared parent, otherwise it refuses to
 * resolve Next.js. Normal installs (and Docker) keep the project root.
 */
const turbopackRoot = (() => {
  try {
    const resolved = realpathSync(join(rootDir, 'node_modules')).toLowerCase()
    const project = rootDir.toLowerCase()
    return resolved.startsWith(`${project}\\`) || resolved.startsWith(`${project}/`)
      ? rootDir
      : dirname(rootDir)
  } catch {
    return rootDir
  }
})()

const appOriginHosts = (() => {
  try {
    return process.env.APP_URL ? [new URL(process.env.APP_URL).hostname] : []
  } catch {
    return []
  }
})()

/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: [
    'localhost',
    '127.0.0.1',
    '*.run.app',
    'ais-dev-fos77ktooq3r2wy6zirlza-941227509872.asia-northeast1.run.app',
    'ais-pre-fos77ktooq3r2wy6zirlza-941227509872.asia-northeast1.run.app',
    ...appOriginHosts,
  ],
  turbopack: {
    root: turbopackRoot,
  },
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/manifest.webmanifest',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }],
      },
    ]
  },
}

export default nextConfig
