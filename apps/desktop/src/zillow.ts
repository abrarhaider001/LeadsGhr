import { BrowserWindow, app, ipcMain } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { DesktopPreferences } from '@leadsghr/schemas'
import { chromePath } from './maps-scan'

/*
 * Zillow Scraper (sidebar): opens zillow.com in its own Chrome, like the Google Maps search does: a fresh, signed-out
 * Chrome profile in a temporary folder, visible or running in the background as chosen in Preferences → Zillow
 * (zillowShowChrome). It only opens the page; nothing is read from Zillow. One Chrome at a time; closing it (or
 * LeadsGhr) removes its temporary profile.
 */

export const ZILLOW_URL = 'https://www.zillow.com/'

export type ZillowStatus = { open: boolean; visible: boolean; startedAt: string | null }

let running: { child: ChildProcess; profile: string; visible: boolean; startedAt: string } | null = null

const status = (): ZillowStatus => ({
  open: Boolean(running),
  visible: running?.visible ?? false,
  startedAt: running?.startedAt ?? null,
})

function broadcast() {
  for (const window of BrowserWindow.getAllWindows())
    if (!window.isDestroyed()) window.webContents.send('leadsghr:zillow:status', status())
}

async function launch(showChrome: boolean): Promise<ZillowStatus> {
  if (running) return status()
  const profile = await mkdtemp(join(app.getPath('temp'), 'leadsghr-zillow-'))
  const child = spawn(
    chromePath(),
    [
      ...(showChrome ? ['--new-window', '--start-maximized'] : ['--headless=new', '--disable-gpu']),
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profile}`,
      ZILLOW_URL,
    ],
    { windowsHide: !showChrome, stdio: 'ignore' },
  )
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  running = { child, profile, visible: showChrome, startedAt: new Date().toISOString() }
  child.once('exit', () => {
    if (running?.child === child) running = null
    void rm(profile, { recursive: true, force: true }).catch(() => undefined)
    broadcast()
  })
  broadcast()
  return status()
}

function close(): ZillowStatus {
  running?.child.kill()
  return status()
}

export function registerZillowIpc(readPreferences: () => Promise<DesktopPreferences>) {
  const owner = (event: Electron.IpcMainInvokeEvent) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
  }
  ipcMain.handle('leadsghr:zillow:launch', async (event) => {
    owner(event)
    const preferences = await readPreferences()
    return launch(preferences.zillowShowChrome)
  })
  ipcMain.handle('leadsghr:zillow:close', (event) => {
    owner(event)
    return close()
  })
  ipcMain.handle('leadsghr:zillow:status', (event) => {
    owner(event)
    return status()
  })
  // Do not leave a Zillow Chrome (or its temporary profile) behind when LeadsGhr quits.
  app.on('before-quit', () => {
    running?.child.kill()
  })
}
