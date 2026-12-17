'use strict'

/**
 * Ledgerly desktop shell (Windows / Electron).
 *
 * This file does not implement any business logic. It starts the same Next.js
 * server that powers the web app, on a loopback-only port, and points a native
 * window at it. Everything under app/, lib/ and components/ is unchanged, so
 * the web deployment and the desktop build run identical code.
 *
 * Runtime layout (per Windows user):
 *   %APPDATA%\Ledgerly\desktop-config.json   session secret + admin hash
 *   %APPDATA%\Ledgerly\desktop.env           optional GEMINI/RAZORPAY overrides
 *   %APPDATA%\Ledgerly\data\                 ledger store + uploaded documents
 *   %APPDATA%\Ledgerly\logs\desktop.log      server output
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron')
const { execFileSync, spawn } = require('node:child_process')
const { createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { randomBytes, scryptSync } = require('node:crypto')

const APP_ID = 'app.ledgerly.desktop'
const PRODUCT_NAME = 'Ledgerly'
const isDev = !app.isPackaged
const appRoot = isDev ? path.join(__dirname, '..') : app.getAppPath()

let serverChild = null
let serverOrigin = ''
let mainWindow = null
let logStream = null
let setupWindow = null
let resolveSetup = null
const logTail = []

/* ------------------------------------------------------------------ */
/* Paths                                                              */
/* ------------------------------------------------------------------ */

function userDir() {
  return app.getPath('userData')
}
function dataDir() {
  return path.join(userDir(), 'data')
}
function configPath() {
  return path.join(userDir(), 'desktop-config.json')
}
function envPath() {
  return path.join(userDir(), 'desktop.env')
}
function logPath() {
  return path.join(userDir(), 'logs', 'desktop.log')
}

/* ------------------------------------------------------------------ */
/* Config                                                             */
/* ------------------------------------------------------------------ */

function readConfig() {
  try {
    const parsed = JSON.parse(readFileSync(configPath(), 'utf8'))
    if (!parsed || typeof parsed !== 'object') return null
    if (typeof parsed.sessionSecret !== 'string' || parsed.sessionSecret.length < 32) return null
    if (typeof parsed.adminEmail !== 'string' || !parsed.adminEmail) return null
    if (typeof parsed.adminPasswordHash !== 'string' || !parsed.adminPasswordHash.startsWith('scrypt$')) return null
    return parsed
  } catch {
    return null
  }
}

function writeConfig(config) {
  mkdirSync(userDir(), { recursive: true })
  writeFileSync(configPath(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
}

/** Minimal KEY=VALUE reader for optional provider keys; never expanded. */
function readExtraEnv() {
  const values = {}
  try {
    for (const rawLine of readFileSync(envPath(), 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const separator = line.indexOf('=')
      if (separator < 1) continue
      const key = line.slice(0, separator).trim()
      let value = line.slice(separator + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      values[key] = value
    }
  } catch {
    // No desktop.env is a perfectly valid state.
  }
  return values
}

/* ------------------------------------------------------------------ */
/* Logging                                                            */
/* ------------------------------------------------------------------ */

function log(line) {
  const text = `[${new Date().toISOString()}] ${line}`
  logTail.push(text)
  if (logTail.length > 400) logTail.shift()
  if (logStream) logStream.write(`${text}\n`)
}

function openLog() {
  try {
    mkdirSync(path.dirname(logPath()), { recursive: true })
    logStream = createWriteStream(logPath(), { flags: 'a' })
  } catch {
    logStream = null
  }
}

/* ------------------------------------------------------------------ */
/* Server lifecycle                                                   */
/* ------------------------------------------------------------------ */

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer()
    probe.unref()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

function probeHealth(port) {
  return new Promise((resolve) => {
    const request = http.get(
      { host: '127.0.0.1', port, path: '/api/health', timeout: 1500 },
      (response) => {
        response.resume()
        resolve(response.statusCode === 200)
      },
    )
    request.on('error', () => resolve(false))
    request.on('timeout', () => {
      request.destroy()
      resolve(false)
    })
  })
}

async function waitForServer(port, child) {
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (child.exitCode !== null) return false
    if (await probeHealth(port)) return true
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}

async function startServer(config) {
  const port = await freePort()
  const nextBin = require.resolve('next/dist/bin/next', { paths: [appRoot] })
  const extraEnv = readExtraEnv()

  mkdirSync(dataDir(), { recursive: true })
  const env = {
    ...process.env,
    ...extraEnv,
    // The packaged executable is Electron itself; this flag makes it behave as
    // a plain Node runtime so it can run `next start` without a window.
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    APP_ENV: 'production',
    HOSTNAME: '127.0.0.1',
    PORT: String(port),
    SESSION_SECRET: config.sessionSecret,
    BACKEND_API_TOKEN: config.backendToken,
    ADMIN_EMAIL: config.adminEmail,
    ADMIN_PASSWORD_HASH: config.adminPasswordHash,
    LEDGERLY_DATA_DIR: dataDir(),
  }

  log(`starting server on 127.0.0.1:${port}`)
  const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: appRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })

  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk) => log(chunk.trimEnd()))
  child.stderr.on('data', (chunk) => log(chunk.trimEnd()))
  child.on('exit', (code, signal) => log(`server exited (code=${code} signal=${signal})`))

  serverChild = child
  const healthy = await waitForServer(port, child)
  if (!healthy) {
    log('server did not become healthy in time')
    stopServer()
    throw new Error(
      `Ledgerly's local server did not start.\n\nLast log lines:\n\n${logTail.slice(-12).join('\n')}`,
    )
  }
  serverOrigin = `http://127.0.0.1:${port}`
  log(`server ready at ${serverOrigin}`)
  return serverOrigin
}

function stopServer() {
  const child = serverChild
  serverChild = null
  if (!child || child.exitCode !== null) return
  log('stopping server')
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    } catch {
      // Already gone.
    }
  } else {
    try {
      child.kill('SIGTERM')
    } catch {
      // Already gone.
    }
  }
}

/* ------------------------------------------------------------------ */
/* First-run setup                                                    */
/* ------------------------------------------------------------------ */

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function passwordError(password) {
  if (typeof password !== 'string' || password.length < 12) {
    return 'Password must be at least 12 characters long.'
  }
  if (password.length > 1024) return 'Password is too long.'
  if (!/[a-z]/.test(password)) return 'Password must include a lowercase letter.'
  if (!/[A-Z]/.test(password)) return 'Password must include an uppercase letter.'
  if (!/[0-9]/.test(password)) return 'Password must include a number.'
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must include a symbol.'
  return null
}

function openSetupWindow() {
  return new Promise((resolve) => {
    resolveSetup = resolve
    setupWindow = new BrowserWindow({
      width: 560,
      height: 720,
      resizable: false,
      minimizable: false,
      maximizable: false,
      title: `${PRODUCT_NAME} setup`,
      backgroundColor: '#14231f',
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    setupWindow.loadFile(path.join(__dirname, 'setup.html'))
    setupWindow.once('ready-to-show', () => setupWindow.show())
    setupWindow.on('closed', () => {
      setupWindow = null
      const pending = resolveSetup
      resolveSetup = null
      if (pending) pending(null)
    })
  })
}

ipcMain.handle('desktop:setup', (_event, payload) => {
  if (readConfig()) {
    return { ok: false, error: 'Ledgerly is already set up on this PC.' }
  }
  if (!setupWindow) {
    return { ok: false, error: 'The setup window is not open.' }
  }

  const email = String(payload?.email ?? '').trim().toLowerCase()
  const password = String(payload?.password ?? '')
  const confirm = String(payload?.confirm ?? '')

  if (!EMAIL_PATTERN.test(email)) return { ok: false, error: 'Enter a valid email address.' }
  const policyError = passwordError(password)
  if (policyError) return { ok: false, error: policyError }
  if (password !== confirm) return { ok: false, error: 'The two passwords do not match.' }

  const salt = randomBytes(16)
  const derived = scryptSync(password, salt, 64)
  const config = {
    createdAt: new Date().toISOString(),
    sessionSecret: randomBytes(48).toString('base64url'),
    backendToken: randomBytes(48).toString('base64url'),
    adminEmail: email,
    adminName: 'Administrator',
    adminPasswordHash: `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`,
  }

  try {
    writeConfig(config)
  } catch (error) {
    return { ok: false, error: `Could not save the configuration: ${error.message}` }
  }

  const pending = resolveSetup
  resolveSetup = null
  if (setupWindow) setupWindow.close()
  if (pending) pending(config)
  return { ok: true }
})

ipcMain.handle('desktop:cancel-setup', () => {
  const pending = resolveSetup
  resolveSetup = null
  if (setupWindow) setupWindow.close()
  if (pending) pending(null)
  return { ok: true }
})

ipcMain.handle('desktop:info', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  dataDir: dataDir(),
}))

ipcMain.handle('desktop:open-data-folder', async () => {
  mkdirSync(dataDir(), { recursive: true })
  await shell.openPath(dataDir())
  return { ok: true }
})

ipcMain.handle('desktop:open-logs', async () => {
  mkdirSync(path.dirname(logPath()), { recursive: true })
  await shell.openPath(path.dirname(logPath()))
  return { ok: true }
})

/* ------------------------------------------------------------------ */
/* Main window                                                        */
/* ------------------------------------------------------------------ */

/** True only for pages served by our own loopback server. */
function isAppUrl(rawUrl) {
  if (!serverOrigin) return false
  try {
    return new URL(rawUrl).origin === serverOrigin
  } catch {
    return false
  }
}

function createMainWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 700,
    title: PRODUCT_NAME,
    backgroundColor: '#14231f',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  window.once('ready-to-show', () => window.show())
  window.loadURL(serverOrigin)
  mainWindow = window

  const contents = window.webContents

  contents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return
    event.preventDefault()
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
  })

  contents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          backgroundColor: '#14231f',
          webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      }
    }
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  contents.on('will-attach-webview', (event) => event.preventDefault())

  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return // -3 is an aborted navigation.
    log(`failed to load ${url}: ${description} (${code})`)
    if (!window.isDestroyed()) {
      dialog.showMessageBox(window, {
        type: 'error',
        title: PRODUCT_NAME,
        message: 'Ledgerly could not load this page.',
        detail:
          `${description} (${code})\n\n` +
          'The local server may still be starting. Choose View → Reload to try again.',
        buttons: ['OK'],
      })
    }
  })

  window.on('closed', () => {
    mainWindow = null
  })

  window.webContents.on('render-process-gone', (_event, details) => {
    log(`renderer gone: ${details.reason}`)
  })
}

/* ------------------------------------------------------------------ */
/* Menu                                                               */
/* ------------------------------------------------------------------ */

function openDataFolder() {
  mkdirSync(dataDir(), { recursive: true })
  shell.openPath(dataDir())
}

function confirmReset() {
  const choice = dialog.showMessageBoxSync(mainWindow ?? setupWindow, {
    type: 'warning',
    buttons: ['Cancel', 'Delete and restart'],
    defaultId: 0,
    cancelId: 0,
    title: 'Reset local data',
    message: 'Delete all local Ledgerly data?',
    detail:
      'This removes the loan store, uploaded documents and backups from this PC. ' +
      'The application restarts with fresh sample data. This cannot be undone.',
  })
  if (choice !== 1) return
  stopServer()
  try {
    rmSync(dataDir(), { recursive: true, force: true })
    log('local data reset by user')
  } catch (error) {
    dialog.showErrorBox('Reset failed', String(error?.message ?? error))
    return
  }
  app.relaunch()
  app.exit(0)
}

function buildMenu() {
  return Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'Open data folder', click: openDataFolder },
        {
          label: 'Open logs',
          click: () => {
            mkdirSync(path.dirname(logPath()), { recursive: true })
            shell.openPath(path.dirname(logPath()))
          },
        },
        { type: 'separator' },
        { label: 'Reset local data…', click: confirmReset },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        ...(isDev ? [{ role: 'toggleDevTools' }] : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: `About ${PRODUCT_NAME}`,
          click: () => {
            dialog.showMessageBox(mainWindow ?? setupWindow, {
              type: 'info',
              title: `About ${PRODUCT_NAME}`,
              message: `${PRODUCT_NAME} ${app.getVersion()}`,
              detail:
                `Local desktop build.\n\nData: ${dataDir()}\n` +
                `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
              buttons: ['OK'],
            })
          },
        },
        {
          label: 'Open data folder',
          click: openDataFolder,
        },
      ],
    },
  ])
}

/* ------------------------------------------------------------------ */
/* Boot                                                               */
/* ------------------------------------------------------------------ */

app.setAppUserModelId(APP_ID)

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    openLog()
    log(`app ${app.getVersion()} starting (packaged=${app.isPackaged})`)
    Menu.setApplicationMenu(buildMenu())

    // Ledgerly needs no device permissions. Clipboard write is the only one the
    // UI uses (the Settings "Copy email" button); everything else is denied.
    const allowedPermissions = new Set(['clipboard-sanitized-write'])
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(allowedPermissions.has(permission)),
    )
    session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
      allowedPermissions.has(permission),
    )

    try {
      let config = readConfig()
      if (!config) {
        log('no configuration found; opening first-run setup')
        config = await openSetupWindow()
        if (!config) {
          log('setup cancelled')
          app.quit()
          return
        }
        log('configuration created')
      }

      await startServer(config)
      createMainWindow()
    } catch (error) {
      const message = String(error?.message ?? error)
      log(`fatal: ${message}`)
      dialog.showErrorBox(`${PRODUCT_NAME} could not start`, message)
      app.quit()
    }
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && serverOrigin) createMainWindow()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', stopServer)
  app.on('will-quit', () => {
    stopServer()
    logStream?.end()
  })

  process.on('exit', stopServer)
}
