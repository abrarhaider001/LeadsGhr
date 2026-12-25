import { app } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import {
  parseZillowProfile,
  ZILLOW_TIMING_LIMITS,
  type ZillowAgentProfile,
  type ZillowProfilePage,
  type ZillowProfileWorkStatus,
} from '@leadsghr/schemas'
import { chromePath } from './maps-scan'
import { leadsGhrDataDirectory, leadsGhrExtensionsDirectory } from './paths'
import { findPython, PYTHON_MISSING_MESSAGE } from './python'

/*
 * Zillow agent profiles read with the Python script (profile mode "python"). As LeadsGhr Zillow saves each results
 * page, its agents are queued here (and Read profiles in the results view queues a run's unread profiles). The queue
 * is handed to the Python script installed with LeadsGhr Zillow, which opens Chrome with a batch of profiles at a
 * time (Preferences → Zillow → Profile worker tabs), reads them, closes Chrome, and opens the next batch; the app saves
 * each profile it reports. At Zillow's Press & Hold page the script stops and the rest stay queued; nothing tries to
 * get past the check, and nothing is filled in or submitted.
 */

type QueueItem = { runId: string; profileUrl: string; name: string; brokerage: string }
export type ProfileWorkerOptions = {
  workers: number
  showChrome: boolean
  showTerminal: boolean
  pauseSec: number
}

/**
 * Linux: a terminal program to show the Python script in (Show the terminal that starts Chrome), with the arguments
 * that come before the command it runs. The desktop's default (x-terminal-emulator on Debian and Ubuntu) first, then
 * common ones. None found: the script runs hidden.
 */
function linuxTerminal(): { command: string; args: string[] } | null {
  const options: { command: string; args: string[] }[] = [
    { command: 'x-terminal-emulator', args: ['-T', 'LeadsGhr Zillow', '-e'] },
    { command: 'gnome-terminal', args: ['--title=LeadsGhr Zillow', '--'] },
    { command: 'konsole', args: ['-p', 'tabtitle=LeadsGhr Zillow', '-e'] },
    { command: 'xfce4-terminal', args: ['--title=LeadsGhr Zillow', '-x'] },
    { command: 'xterm', args: ['-T', 'LeadsGhr Zillow', '-e'] },
  ]
  const folders = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  return options.find((option) => folders.some((folder) => existsSync(join(folder, option.command)))) ?? null
}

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
  // The Python script receives the whole queue, while Chrome opens a small batch at a time.
  // Keep handed-off work visible so Stop does not say “0 profiles stay queued” prematurely.
  let inFlight = 0
  let read = 0
  let state: ZillowProfileWorkStatus['state'] = 'idle'
  let message = ''
  let workers = 0
  let starting: Promise<void> | null = null

  const status = (): ZillowProfileWorkStatus => ({
    state,
    queued: queue.length + Math.max(0, inFlight - active),
    active,
    read,
    workers,
    message,
  })
  const update = (next: Partial<{ state: ZillowProfileWorkStatus['state']; message: string }>) => {
    if (next.state) state = next.state
    if (next.message !== undefined) message = next.message
    onStatus()
  }

  /** Set while the Python script runs: asks it to stop after its current batch. */
  let stopPython: (() => Promise<void>) | null = null
  /** The stop file of the last script started: a new run asks a script that is still finishing to stop. */
  let lastStopFile: string | null = null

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
      throw new Error('The LeadsGhr Zillow Python script is not installed. Select Install LeadsGhr Zillow on the Zillow Scraper page and try again.')
    // Checked before taking profiles off the queue, so they stay queued until Python is installed.
    const python = await findPython()
    if (!python) throw new Error(PYTHON_MISSING_MESSAGE)
    // Quoted: LeadsGhr's own python.exe sits under the install folder, whose path may contain spaces.
    const launch = [`"${python.command}"`, ...python.args].join(' ')
    const items = queue.splice(0)
    for (const item of items) queued.delete(item.profileUrl)
    inFlight = items.length
    active = Math.min(workers, inFlight)
    const folder = join(app.getPath('temp'), 'leadsghr-zillow-python')
    await mkdir(folder, { recursive: true })
    // Each run has its own files: a script from an earlier run that is still finishing keeps its file open, and on
    // Windows an open file cannot be deleted (EBUSY). Files of earlier runs are removed when no longer in use.
    const stamp = `${Date.now()}`
    const output = join(folder, `results-${stamp}.jsonl`)
    const stopFile = join(folder, `stop-${stamp}`)
    const jobFile = join(folder, `job-${stamp}.json`)
    for (const name of await readdir(folder).catch(() => [] as string[]))
      // A stop file is kept for a day, so a script still finishing an earlier run still sees its stop request.
      if (
        /^(results|job)(-\d+)?\.jsonl?$|^stop$/.test(name) ||
        (/^stop-\d+$/.test(name) && Date.now() - Number(name.slice(5)) > 24 * 60 * 60_000)
      )
        await rm(join(folder, name), { force: true }).catch(() => undefined)
    // Only one script may use the Chrome profile folder: an earlier script still finishing is asked to stop.
    if (lastStopFile) await writeFile(lastStopFile, 'stop', 'utf8').catch(() => undefined)
    lastStopFile = stopFile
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
    const terminal = settings.showTerminal && process.platform !== 'win32' ? linuxTerminal() : null
    if (settings.showTerminal && process.platform === 'win32') {
      // Its own visible terminal window, like running the script yourself.
      spawn('cmd.exe', [`/c start "LeadsGhr Zillow" ${launch} -u "${script}" "${jobFile}"`], {
        windowsHide: true,
        windowsVerbatimArguments: true,
        detached: true,
        stdio: 'ignore',
      }).unref()
    } else if (terminal) {
      // Linux: the first terminal program found opens the script in its own window.
      spawn(terminal.command, [...terminal.args, python.command, ...python.args, '-u', script, jobFile], {
        detached: true,
        stdio: 'ignore',
      }).unref()
    } else spawn(python.command, [...python.args, '-u', script, jobFile], { windowsHide: true, detached: true, stdio: 'ignore' }).unref()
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
        inFlight = Math.max(0, inFlight - 1)
        active = Math.min(workers, inFlight)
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
    inFlight = 0
    active = 0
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

  /** Reads the queued profiles with the Python script. */
  async function run() {
    const settings = await options()
    workers = Math.max(1, Math.min(ZILLOW_TIMING_LIMITS.profileWorkers[1], settings.workers))
    update({ state: 'running' })
    await runPython(settings)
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
      if (state === 'running' || state === 'blocked') {
        const remaining = queue.length + inFlight
        update({
          state: 'stopped',
          message: `Stopping after the current batch. ${remaining} ${remaining === 1 ? 'profile stays' : 'profiles stay'} queued.`,
        })
      }
      // The Python script stops after its current batch.
      void stopPython?.()
    },
    close() {
      void stopPython?.()
    },
  }
}

