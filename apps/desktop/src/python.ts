import { app, BrowserWindow, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { PythonInstallEvent, PythonStatus } from '@leadsghr/schemas'

/**
 * Finds Python 3 for the Zillow profile script (profile mode "python"). On Linux it uses the system's `python3`
 * (then `python`), and Install Python is not offered: Python comes from the package manager. On Windows LeadsGhr ships its own portable Python
 * (python.org's embeddable package, put in place by scripts/fetch-python-embed.mjs and installed as
 * resources\python), so it is used first and users install nothing. Then a Python installed for this Windows user by
 * **Install Python** on the Zillow Scraper page (its default folder, which works before PATH is reloaded), then
 * `python`, then the Windows launcher `py -3`. The Microsoft Store placeholder `python.exe` (installed with Windows)
 * prints nothing and fails, so it counts as missing. A found Python is remembered until an install.
 */
export type PythonCommand = { command: string; args: string[]; version: string; bundled: boolean }

const WINDOWS = process.platform === 'win32'

export const PYTHON_MISSING_MESSAGE = !WINDOWS
  ? 'Python 3 is needed to read Zillow agent profiles with the Python script, and it was not found on this computer. ' +
    'Install it with your package manager (for example: sudo apt install python3), then try again. ' +
    'Or choose Preferences → Zillow → Read agent profiles → In the extension, after each page.'
  : "LeadsGhr's own Python for reading Zillow agent profiles is missing, and no other Python 3 was found on this PC. " +
  'Select Install Python on the Zillow Scraper page (or reinstall LeadsGhr), then try again. ' +
  'Or choose Preferences → Zillow → Read agent profiles → In the extension, after each page.'

/**
 * The Python that **Install Python** installs: python.org's Windows installer (64-bit), pinned with the SHA-256
 * python.org publishes on https://www.python.org/downloads/release/python-31410/ (same version as the bundled one in
 * scripts/fetch-python-embed.mjs; change both together).
 */
const INSTALLER_VERSION = '3.14.10'
const INSTALLER_URL = `https://www.python.org/ftp/python/${INSTALLER_VERSION}/python-${INSTALLER_VERSION}-amd64.exe`
const INSTALLER_SHA256 = '92480239264744fe0386a1bd8275786fefa126e3129e56a68e22b52c73329965'

/** LeadsGhr's own python.exe: in the installed app's resources, or apps/desktop/resources/python in development. */
export function bundledPythonPath() {
  return app.isPackaged
    ? join(process.resourcesPath, 'python', 'python.exe')
    : join(app.getAppPath(), 'resources', 'python', 'python.exe')
}

/** Where python.org's installer puts a per-user Python 3.14 (the folder Install Python uses). */
function userPythonPath() {
  const minor = INSTALLER_VERSION.split('.').slice(0, 2).join('')
  return join(process.env.LOCALAPPDATA ?? join(app.getPath('home'), 'AppData', 'Local'), 'Programs', 'Python', `Python${minor}`, 'python.exe')
}

let found: PythonCommand | null = null

function versionOf(command: string, args: string[]) {
  return new Promise<string | null>((resolve) => {
    execFile(command, [...args, '--version'], { timeout: 8000, windowsHide: true }, (error, stdout, stderr) => {
      const match = /Python (3\.\d+(?:\.\d+)?)/.exec(`${stdout}${stderr}`)
      resolve(!error && match ? match[1]! : null)
    })
  })
}

/** Python 3's command and version (LeadsGhr's own first), or null when none is found. */
export async function findPython(): Promise<PythonCommand | null> {
  if (found) return found
  const candidates: Omit<PythonCommand, 'version'>[] = []
  if (WINDOWS) {
    for (const [path, bundled] of [
      [bundledPythonPath(), true],
      [userPythonPath(), false],
    ] as const)
      if (existsSync(path)) candidates.push({ command: path, args: [], bundled })
    candidates.push({ command: 'python', args: [], bundled: false }, { command: 'py', args: ['-3'], bundled: false })
  } else {
    // Linux: the system's Python 3 (installed on almost every distribution); LeadsGhr does not bring one.
    candidates.push({ command: 'python3', args: [], bundled: false }, { command: 'python', args: [], bundled: false })
  }
  for (const candidate of candidates) {
    const version = await versionOf(candidate.command, candidate.args)
    if (version) return (found = { ...candidate, version })
  }
  return null
}

async function status(): Promise<PythonStatus> {
  const python = await findPython()
  return python
    ? { version: python.version, source: python.bundled ? 'bundled' : 'system', installing, canInstall: WINDOWS }
    : { version: null, source: null, installing, canInstall: WINDOWS }
}

let installing = false

/** Downloads python.org's installer, checks its SHA-256, and installs Python for this Windows user (no admin). */
async function install(send: (event: PythonInstallEvent) => void) {
  const folder = join(app.getPath('temp'), 'leadsghr-python-install')
  const file = join(folder, `python-${INSTALLER_VERSION}-amd64.exe`)
  await mkdir(folder, { recursive: true })
  try {
    send({ stage: 'downloading', percent: 0, message: `Downloading Python ${INSTALLER_VERSION} from python.org…` })
    const response = await fetch(INSTALLER_URL)
    if (!response.ok || !response.body) throw new Error(`The download from python.org failed (HTTP ${response.status}).`)
    const total = Number(response.headers.get('content-length')) || 0
    const hash = createHash('sha256')
    const out = createWriteStream(file)
    let received = 0
    let lastPercent = -1
    const reader = response.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      hash.update(value)
      received += value.length
      if (!out.write(value)) await new Promise<void>((resolve) => out.once('drain', () => resolve()))
      const percent = total ? Math.floor((received / total) * 100) : 0
      if (percent !== lastPercent) {
        lastPercent = percent
        send({ stage: 'downloading', percent, message: `Downloading Python ${INSTALLER_VERSION}: ${(received / 1048576).toFixed(1)} of ${(total / 1048576).toFixed(1)} MB` })
      }
    }
    await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())))

    send({ stage: 'checking', percent: 100, message: 'Checking the download against python.org’s published fingerprint…' })
    if (hash.digest('hex') !== INSTALLER_SHA256)
      throw new Error('The downloaded installer does not match python.org’s published fingerprint, so it was not run. Try again later.')

    send({ stage: 'installing', message: `Installing Python ${INSTALLER_VERSION} for your Windows account (about a minute)…` })
    const code = await new Promise<number>((resolve) => {
      execFile(
        file,
        ['/quiet', 'InstallAllUsers=0', 'PrependPath=1', 'Include_launcher=1', 'InstallLauncherAllUsers=0', 'Include_test=0'],
        { windowsHide: true, timeout: 15 * 60_000 },
        (error) => resolve(error ? Number((error as NodeJS.ErrnoException & { code?: number }).code ?? 1) || 1 : 0),
      )
    })
    found = null
    const python = await findPython()
    if (!python)
      throw new Error(
        code === 1602 ? 'The Python installation was cancelled.' : `Python's installer finished with code ${code}, and Python could not be found afterwards.`,
      )
    send({ stage: 'done', percent: 100, version: python.version, message: `Python ${python.version} is installed.` })
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Python status for the Zillow Scraper page, and Install Python with its progress events. */
export function registerPythonIpc() {
  const owner = (event: Electron.IpcMainInvokeEvent) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) throw new Error('Unexpected caller')
    return window
  }
  ipcMain.handle('leadsghr:python:status', (event) => {
    owner(event)
    return status()
  })
  ipcMain.handle('leadsghr:python:install', async (event) => {
    const window = owner(event)
    // Install Python downloads python.org's Windows installer; on Linux Python comes from the package manager.
    if (installing || !WINDOWS) return status()
    installing = true
    const send = (message: PythonInstallEvent) => {
      if (!window.isDestroyed()) window.webContents.send('leadsghr:python:install:event', message)
    }
    try {
      await install(send)
    } catch (error) {
      send({ stage: 'error', message: String(error).replace(/^Error:\s*/, '') })
    } finally {
      installing = false
    }
    return status()
  })
}
