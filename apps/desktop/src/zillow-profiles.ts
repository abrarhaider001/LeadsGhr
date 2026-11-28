import { app } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  classifyZillowResultsPage,
  parseZillowProfile,
  ZILLOW_TIMING_LIMITS,
  zillowPauseMs,
  type ZillowAgentProfile,
  type ZillowProfilePage,
  type ZillowProfileWorkStatus,
} from '@leadsghr/schemas'
import { Cdp, chromePath } from './maps-scan'
import { leadsGhrDataDirectory, leadsGhrExtensionsDirectory } from './paths'

/*
 * Zillow agent profiles read by the desktop app (profile mode "desktop"). As LeadsGhr Zillow saves each results page,
 * its agents are queued here. Profiles are read in batches of N (Preferences → Zillow → Profile worker tabs): the app
 * starts Chrome (shown, or in the background, Preferences → Zillow) with the batch's profile addresses on its command
 * line, so Chrome itself opens one tab per profile, with a kept profile in C:\LeadsGhr\data\zillow-chrome. Each tab is
 * read once it has loaded (parseZillowProfile), the profiles are saved, Chrome is closed, and after the pause between
 * profiles the next batch starts in a new Chrome. At Zillow's Press & Hold page the reading stops, that Chrome stays
 * open so the page can be seen, and the rest stay queued; nothing tries to get past the check. Nothing is filled in.
 */

type QueueItem = { runId: string; profileUrl: string; name: string; brokerage: string }
export type ProfileWorkerOptions = {
  workers: number
  showChrome: boolean
  showTerminal: boolean
  pauseSec: number
  /** python: the LeadsGhr Zillow Python script reads the profiles; desktop: the app's own batches. */
  mode: 'python' | 'desktop'
}

/** After Chrome has opened a batch's tabs, wait this long before connecting to read them (they load undisturbed);
 *  a tab still loading is read again RECHECK_MS later, up to READ_ATTEMPTS times. */
const LOAD_WAIT_MS = 14_000
const RECHECK_MS = 3000
const READ_ATTEMPTS = 4

/** Runs in the profile tab: the visible text and the contact links outside the footer. */
const READ_PROFILE = `(() => ({
  text: document.title + '\\n' + (document.body ? document.body.innerText.slice(0, 80000) : ''),
  links: [...document.querySelectorAll('a[href]')]
    .filter((link) => !link.closest('footer'))
    .map((link) => ({ href: link.href, text: link.innerText }))
    .filter((link) => /^(tel|mailto):/i.test(link.href) || /google\\.[a-z.]+\\/(maps)?\\/?\\?q=/i.test(link.href)),
}))()`

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error('Stopped'))
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Stopped'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })

export function createZillowProfileWorkers({
  options,
  isRead,
  save,
  onStatus,
}: {
  /** The current settings (read when the workers start). */
  options: () => Promise<ProfileWorkerOptions>
  /** Whether a profile has been read already (it is then not queued again). */
  isRead: (profileUrl: string) => boolean
  save: (runId: string, profile: ZillowAgentProfile) => void
  onStatus: () => void
}) {
  const queue: QueueItem[] = []
  const queued = new Set<string>()
  let active = 0
  let read = 0
  let state: ZillowProfileWorkStatus['state'] = 'idle'
  let message = ''
  let workers = 0
  let chrome: { port: number; stop: AbortController } | null = null
  let starting: Promise<void> | null = null

  const status = (): ZillowProfileWorkStatus => ({ state, queued: queue.length, active, read, workers, message })
  const update = (next: Partial<{ state: ZillowProfileWorkStatus['state']; message: string }>) => {
    if (next.state) state = next.state
    if (next.message !== undefined) message = next.message
    onStatus()
  }

  /**
   * Starts Chrome for a batch from a PowerShell terminal, with the owner's command (2026-11-27):
   *   & "<chrome.exe>" --user-data-dir="C:\LeadsGhr\data\chrome-manual" --no-first-run --new-window "<profile>" ...
   * plus a local reading connection (--remote-debugging-port), so the app can read the tabs once they have loaded.
   * Chrome itself opens one tab per profile. The terminal window is shown or hidden as chosen in Preferences → Zillow
   * (zillowProfileShowTerminal); it shows the command and stays open until that Chrome closes.
   */
  async function launch(settings: ProfileWorkerOptions, urls: string[]) {
    const profile = join(leadsGhrDataDirectory(), 'chrome-manual')
    await mkdir(profile, { recursive: true })
    await rm(join(profile, 'DevToolsActivePort'), { force: true })
    const quote = (value: string) => `"${value.replace(/"/g, '`"')}"`
    const command = [
      `& ${quote(chromePath())}`,
      `--user-data-dir=${quote(profile)}`,
      '--no-first-run',
      '--new-window',
      ...(settings.showChrome ? [] : ['--headless=new', '--disable-gpu']),
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      ...urls.map(quote),
    ].join(' ')
    // The batch's command goes into a small PowerShell script (no quoting through cmd), which a terminal runs. The
    // terminal shows the command, starts Chrome, and stays open until that Chrome closes.
    const scriptPath = join(app.getPath('temp'), 'leadsghr-zillow-profiles.ps1')
    const watchProfile = profile.replace(/'/g, "''")
    await writeFile(
      scriptPath,
      [
        "$Host.UI.RawUI.WindowTitle = 'LeadsGhr Zillow'",
        `Write-Host 'LeadsGhr Zillow: opening ${urls.length} agent profiles in Chrome' -ForegroundColor Green`,
        `Write-Host ${quote(command).replace(/\$/g, '`$')}`,
        command,
        "Write-Host 'Chrome is open. This window closes when LeadsGhr has read the profiles and closed Chrome.'",
        `while (Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${watchProfile}*' }) { Start-Sleep -Seconds 2 }`,
      ].join('\r\n'),
      'utf8',
    )
    if (settings.showTerminal) {
      // A visible PowerShell window of its own: "start" opens a new console, like opening a terminal yourself.
      const child = spawn('cmd.exe', [`/c start "LeadsGhr Zillow" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${scriptPath}"`], {
        windowsHide: true,
        windowsVerbatimArguments: true,
        detached: true,
        stdio: 'ignore',
      })
      child.unref()
    } else
      spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath], {
        windowsHide: true,
        detached: true,
        stdio: 'ignore',
      }).unref()
    const stop = new AbortController()
    let port = 0
    for (let attempt = 0; attempt < 120 && !port; attempt++) {
      try {
        port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0])
      } catch {
        /* Chrome is starting. */
      }
      if (!port) await new Promise((resolve) => setTimeout(resolve, 250))
    }
    if (!port) throw new Error('Chrome did not start from the terminal (no local reading connection).')
    chrome = { port, stop }
  }

  /** Closes the batch's Chrome (Chrome's own Close command) and waits until it has gone. */
  async function closeChrome() {
    const current = chrome
    if (!current) return
    chrome = null
    current.stop.abort()
    const base = `http://127.0.0.1:${current.port}`
    try {
      const version = (await fetch(`${base}/json/version`).then((response) => response.json())) as { webSocketDebuggerUrl: string }
      const socket = new WebSocket(version.webSocketDebuggerUrl)
      await new Promise<void>((resolve, reject) => {
        socket.addEventListener('open', () => resolve(), { once: true })
        socket.addEventListener('error', () => reject(new Error('closed')), { once: true })
      })
      socket.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
    } catch {
      /* Already closed. */
    }
    for (let attempt = 0; attempt < 40; attempt++) {
      const alive = await fetch(`${base}/json/version`).then(() => true, () => false)
      if (!alive) return
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
  }

  /**
   * Reads one profile tab that Chrome opened, once it has loaded: the app connects to the tab only now, reads it once
   * (again a few seconds later if it is still loading), and disconnects. 'check' at Zillow's check page.
   */
  async function readTab(item: QueueItem, page: { webSocketDebuggerUrl: string }, signal: AbortSignal): Promise<ZillowAgentProfile | 'check'> {
    for (let attempt = 0; ; attempt++) {
      const socket = new WebSocket(page.webSocketDebuggerUrl)
      await new Promise<void>((resolve, reject) => {
        socket.addEventListener('open', () => resolve(), { once: true })
        socket.addEventListener('error', () => reject(new Error('Could not connect to the profile tab')), { once: true })
      })
      const cdp = new Cdp(socket)
      try {
        const ready = await cdp.evaluate<string>('document.readyState').catch(() => 'loading')
        if (ready === 'complete' || attempt >= READ_ATTEMPTS) {
          const text = await cdp.evaluate<ZillowProfilePage>(READ_PROFILE).catch(() => ({ text: '', links: [] }))
          return classifyZillowResultsPage(text.text, 0) === 'check' ? 'check' : parseZillowProfile(item.profileUrl, text, item)
        }
      } finally {
        cdp.close()
      }
      await wait(RECHECK_MS, signal)
    }
  }

  /** The tab Chrome opened for a profile address (the address may gain or lose a trailing slash or encoding). */
  const sameProfile = (a: string, b: string) => {
    const norm = (value: string) => {
      try {
        return decodeURIComponent(new URL(value).pathname).replace(/\/+$/, '').trim().toLowerCase()
      } catch {
        return value
      }
    }
    return norm(a) === norm(b)
  }

  /** Set while the Python script runs: asks it to stop after its current batch. */
  let stopPython: (() => Promise<void>) | null = null

  /**
   * Profile mode "python": the queued profiles are handed to the Python script installed with LeadsGhr Zillow
   * (C:\LeadsGhr\extensions\leadsghr-zillow\python\leadsghr_zillow_profiles.py), which the app runs in a terminal
   * (shown or hidden, Preferences → Zillow). The script opens Chrome with a batch of profiles at a time (the profile
   * worker tabs setting), reads each tab once it has loaded, and writes one JSON line per profile; the app follows that
   * file and saves each profile with parseZillowProfile. At Zillow's check page the script stops and the rest stay
   * queued.
   */
  async function runPython(settings: ProfileWorkerOptions) {
    const script = join(leadsGhrExtensionsDirectory(), 'leadsghr-zillow', 'python', 'leadsghr_zillow_profiles.py')
    if (!existsSync(script))
      throw new Error('The LeadsGhr Zillow Python script is not installed. Build LeadsGhr Zillow (pnpm build:zillow-extension) and try again.')
    const items = queue.splice(0)
    for (const item of items) queued.delete(item.profileUrl)
    const folder = join(app.getPath('temp'), 'leadsghr-zillow-python')
    await mkdir(folder, { recursive: true })
    const output = join(folder, 'results.jsonl')
    const stopFile = join(folder, 'stop')
    const jobFile = join(folder, 'job.json')
    await rm(output, { force: true })
    await rm(stopFile, { force: true })
    const profileFolder = join(leadsGhrDataDirectory(), 'chrome-python')
    await mkdir(profileFolder, { recursive: true })
    await writeFile(
      jobFile,
      JSON.stringify({
        profiles: items.map((item) => ({ profileUrl: item.profileUrl, name: item.name })),
        batch: workers,
        pause: settings.pauseSec,
        loadWait: 14,
        showChrome: settings.showChrome,
        chrome: chromePath(),
        chromeProfile: profileFolder,
        output,
        stopFile,
      }),
      'utf8',
    )
    await writeFile(output, '', 'utf8')
    if (settings.showTerminal) {
      // Its own visible terminal window, like running the script yourself.
      spawn('cmd.exe', [`/c start "LeadsGhr Zillow" python -u "${script}" "${jobFile}"`], {
        windowsHide: true,
        windowsVerbatimArguments: true,
        detached: true,
        stdio: 'ignore',
      }).unref()
    } else spawn('python', ['-u', script, jobFile], { windowsHide: true, detached: true, stdio: 'ignore' }).unref()
    stopPython = () => writeFile(stopFile, 'stop', 'utf8')
    update({ message: `The Python script is reading ${items.length} profiles in batches of ${workers}…` })

    // Follow the script's output: one JSON line per profile, then a "done" line.
    const byUrl = new Map(items.map((item) => [item.profileUrl, item]))
    const handled = new Set<string>()
    let lines = 0
    let lastChange = Date.now()
    let finished: { reason: string; message?: string } | null = null
    let checkedOn: QueueItem | null = null
    while (!finished) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
      const all = (await readFile(output, 'utf8').catch(() => '')).split('\n').filter(Boolean)
      if (all.length > lines) lastChange = Date.now()
      for (const line of all.slice(lines)) {
        let row: { profileUrl?: string; text?: string; links?: ZillowProfilePage['links']; check?: boolean; done?: boolean; reason?: string; message?: string }
        try {
          row = JSON.parse(line)
        } catch {
          continue
        }
        if (row.done) {
          finished = { reason: row.reason ?? 'finished', message: row.message }
          continue
        }
        const item = row.profileUrl ? byUrl.get(row.profileUrl) : undefined
        if (!item) continue
        if (row.check) {
          checkedOn = item
          continue
        }
        handled.add(item.profileUrl)
        save(item.runId, parseZillowProfile(item.profileUrl, { text: row.text ?? '', links: row.links ?? [] }, item))
        read++
        update({ message: `The Python script has read ${handled.size} of ${items.length} profiles (batches of ${workers})…` })
      }
      lines = all.length
      // A script that has written nothing for 10 minutes has stopped without saying so.
      if (!finished && Date.now() - lastChange > 10 * 60_000) finished = { reason: 'error', message: 'The Python script stopped answering.' }
    }
    stopPython = null
    // Profiles the script did not read go back to the queue (the first one first).
    const unread = items.filter((item) => !handled.has(item.profileUrl))
    queue.unshift(...unread)
    for (const item of unread) queued.add(item.profileUrl)
    if (checkedOn || finished.reason === 'check')
      update({
        state: 'blocked',
        message: `Zillow showed its Press & Hold check page on ${checkedOn?.name ?? 'a'} profile. Profile reading stopped; ${queue.length} profiles stay queued. Read profiles later to continue.`,
      })
    else if (finished.reason === 'error')
      update({ state: 'stopped', message: `The Python script stopped: ${finished.message ?? 'unknown error'}. ${queue.length} profiles stay queued.` })
    else if (finished.reason === 'stopped') update({ state: 'stopped', message: `Stopped. ${queue.length} profiles stay queued.` })
    else update({ state: 'idle', message: `All queued profiles read (${read} this session).` })
  }

  /**
   * Reads the queue in batches of N (Preferences → Zillow → Profile worker tabs): start Chrome with the batch's
   * profiles as tabs, read each tab, save, close Chrome, wait the pause between profiles, and start the next batch.
   */
  async function run() {
    const settings = await options()
    workers = Math.max(1, Math.min(ZILLOW_TIMING_LIMITS.profileWorkers[1], settings.workers))
    if (settings.mode === 'python') {
      update({ state: 'running' })
      await runPython(settings)
      return
    }
    update({ state: 'running', message: `Reading profiles in batches of ${workers}…` })
    let batchNumber = 0
    while (queue.length && state === 'running') {
      const batch = queue.splice(0, workers)
      for (const item of batch) queued.delete(item.profileUrl)
      batchNumber++
      active = batch.length
      update({ message: `Batch ${batchNumber}: opening ${batch.map((item) => item.name).join(', ')}…` })
      let blocked: QueueItem | null = null
      try {
        await launch(settings, batch.map((item) => item.profileUrl))
        const signal = chrome!.stop.signal
        // Wait for Chrome to list the batch's tabs.
        let pages: { type: string; url: string; webSocketDebuggerUrl: string }[] = []
        for (let attempt = 0; attempt < 40; attempt++) {
          pages = ((await fetch(`http://127.0.0.1:${chrome!.port}/json/list`).then((response) => response.json()).catch(() => [])) as typeof pages).filter(
            (page) => page.type === 'page',
          )
          if (batch.every((item) => pages.some((page) => sameProfile(page.url, item.profileUrl)))) break
          await wait(500, signal)
        }
        // Let the tabs load undisturbed before connecting to read them.
        update({ message: `Batch ${batchNumber}: ${batch.length} profiles open; reading them once they have loaded…` })
        await wait(LOAD_WAIT_MS, signal)
        const results = await Promise.all(
          batch.map(async (item) => {
            const page = pages.find((candidate) => sameProfile(candidate.url, item.profileUrl))
            if (!page) return { item, result: null }
            return { item, result: await readTab(item, page, signal).catch(() => null) }
          }),
        )
        for (const { item, result } of results) {
          if (result === 'check') blocked ??= item
          else if (result) {
            save(item.runId, result)
            read++
          }
          // A profile that could not be read is skipped this time; it is queued again the next time profiles are read.
        }
        if (blocked) {
          // The check page stays open in this Chrome so it can be seen; profiles not read in this batch go back first.
          const unread = results.filter(({ result }) => result === 'check' || result === null).map(({ item }) => item)
          queue.unshift(...unread)
          for (const item of unread) queued.add(item.profileUrl)
          active = 0
          update({
            state: 'blocked',
            message: `Zillow showed its Press & Hold check page on ${blocked.name}'s profile. Profile reading stopped; ${queue.length} profiles stay queued. Read profiles later to continue.`,
          })
          return
        }
        await closeChrome()
      } catch (error) {
        await closeChrome()
        if ((state as ZillowProfileWorkStatus['state']) === 'stopped') {
          queue.unshift(...batch)
          for (const item of batch) queued.add(item.profileUrl)
          return
        }
        throw error
      } finally {
        active = 0
        onStatus()
      }
      if (queue.length && state === 'running') {
        const pause = zillowPauseMs(settings.pauseSec, ZILLOW_TIMING_LIMITS.profilePauseSec[0])
        update({ message: `Batch ${batchNumber} read. Waiting about ${Math.round(pause / 1000)} seconds before the next ${Math.min(workers, queue.length)}…` })
        await new Promise((resolve) => setTimeout(resolve, pause))
      }
    }
    if (state === 'running') update({ state: 'idle', message: `All queued profiles read (${read} this session).` })
  }

  /** Starts the workers when they are not running (and not stopped at Zillow's check page). */
  function kick() {
    if (starting || state === 'blocked' || state === 'stopped' || !queue.length) return
    state = 'running'
    starting = run()
      .catch((error) => update({ state: 'stopped', message: String(error).replace(/^Error:\s*/, '') }))
      .finally(() => {
        starting = null
        // Profiles queued while the last workers were finishing.
        if (queue.length && state === 'idle') kick()
      })
  }

  return {
    status,
    /** Queues profiles not read yet (each once) and starts the workers. */
    enqueue(runId: string, items: { profileUrl: string; name: string; brokerage: string }[]) {
      let added = 0
      for (const item of items) {
        if (queued.has(item.profileUrl) || isRead(item.profileUrl)) continue
        queued.add(item.profileUrl)
        queue.push({ runId, ...item })
        added++
      }
      if (added) onStatus()
      kick()
    },
    /** Read profiles again after a stop or a check page (the queue is kept). */
    resume() {
      if (state === 'blocked' || state === 'stopped') state = 'idle'
      kick()
    },
    /** Stops the workers and closes their Chrome; the remaining profiles stay queued. */
    stop() {
      if (state === 'running' || state === 'blocked') update({ state: 'stopped', message: `Stopped. ${queue.length} profiles stay queued.` })
      // The Python script stops after its current batch.
      void stopPython?.()
      chrome?.stop.abort()
      void closeChrome()
    },
    close() {
      void closeChrome()
    },
  }
}

