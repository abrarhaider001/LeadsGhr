import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import robotsParser from 'robots-parser'
import {
  visibleZillowJobs,
  ZILLOW_REMOVED_FILE,
  ZILLOW_ARCHIVED_FILE,
  zillowArchiveInputSchema,
  zillowJobDetailInputSchema,
  zillowJobProfileModeSchema,
  readZillowJobs,
  US_STATE_NAMES,
  zillowRemovedJobsSchema,
  ZILLOW_EXT_FORMAT_VERSION,
  ZILLOW_JOBS_FILE,
  ZILLOW_MAX_JOBS,
  zillowAgentDirectoryUrl,
  zillowExtProgressSchema,
  zillowExtResultSchema,
  zillowJobTitle,
  zillowLocationLabel,
  zillowProgressFile,
  zillowReadFile,
  zillowScrapeStartSchema,
  type DesktopPreferences,
  type ZillowExtProgress,
  type ZillowJob,
  type ZillowJobList,
  type ZillowJobSummary,
  type ZillowJobDetail,
  type ZillowJobDetailLocation,
  type ZillowProfileWorkStatus,
  zillowProfileRunSchema,
  type ZillowScrapeProgress,
} from '@leadsghr/schemas'
import { desktopHttp } from './adapters'
import { leadsGhrExtensionsDirectory } from './paths'
import type { createZillowCoverageStore } from './zillow-coverage'
import { createZillowProfileWorkers } from './zillow-profiles'
import { findPython, PYTHON_MISSING_MESSAGE } from './python'
import { unzipInto } from './unzip'

/*
 * The desktop side of Zillow Scraper. The browsing happens in the LeadsGhr Zillow Chrome extension
 * (apps/zillow-extension), in the user's own Chrome profile: Zillow lets that through page after page, while a
 * Chrome controlled from this app was shown Zillow's Press & Hold page on page 2 (tested 2026-11-26).
 *
 * Start: the chosen locations are saved as a coverage run, and a job with each pending location's agent-directory
 * address is added to jobs.json in the extension's data folder (C:\LeadsGhr\extensions\leadsghr-zillow\data). The
 * user starts it in the extension. Sync: the folder is watched; each results/<jobId>/<n>.json the extension saves is
 * imported (agents saved once by profile link, with the location; the location marked completed or inaccessible),
 * and progress/<jobId>.json becomes the page's progress. Nothing is sent anywhere else.
 */

export const ZILLOW_URL = 'https://www.zillow.com/'
const AGENT = 'LeadsGhr/0.1 (public-data crawler)'
const BACKGROUND_SYNC_MS = 20_000

type CoverageStore = ReturnType<typeof createZillowCoverageStore>

/** open/visible/startedAt keep the page's shape; the browsing happens in the extension, not in a Chrome of this app. */
export type ZillowStatus = {
  /** Changes whenever saved agents or profiles change. */
  revision: number
  open: boolean
  visible: boolean
  startedAt: string | null
  progress: ZillowScrapeProgress | null
}

const zillowFolder = () => join(leadsGhrExtensionsDirectory(), 'leadsghr-zillow')
const dataFolder = () => join(zillowFolder(), 'data')

/** The LeadsGhr Zillow ZIP: bundled with the installed app, or built in the repository (or its install copy) in development. */
function bundledZillowZip() {
  if (app.isPackaged) return join(process.resourcesPath, 'leadsghr-zillow.zip')
  const built = join(app.getAppPath(), '../../apps/zillow-extension/leadsghr-zillow.zip')
  return existsSync(built) ? built : join(leadsGhrExtensionsDirectory(), 'leadsghr-zillow.zip')
}

/** Copies the bundled ZIP to C:\LeadsGhr\extensions and unpacks it into leadsghr-zillow, keeping its data folder. */
async function installZillowExtension() {
  const source = bundledZillowZip()
  if (!existsSync(source))
    throw new Error('The LeadsGhr Zillow extension is not included in this copy. Build it with "pnpm build:zillow-extension".')
  const directory = leadsGhrExtensionsDirectory()
  await mkdir(directory, { recursive: true })
  const zipCopy = join(directory, 'leadsghr-zillow.zip')
  if (source.toLowerCase() !== zipCopy.toLowerCase()) await copyFile(source, zipCopy)
  const folder = zillowFolder()
  await mkdir(folder, { recursive: true })
  // Empty the folder except data\ (jobs, progress, results), so files removed from the extension do not linger.
  for (const name of await readdir(folder))
    if (name.toLowerCase() !== 'data') await rm(join(folder, name), { recursive: true, force: true })
  await unzipInto(zipCopy, folder)
  await mkdir(dataFolder(), { recursive: true })
  return folder
}

let progress: ZillowScrapeProgress | null = null
let profileStatus: (() => ZillowProfileWorkStatus) | null = null
/** Goes up whenever agents or profiles are saved (from the extension's files or the Python script), so an open
 *  results table reloads at once, whichever job it shows. */
let revision = 0
const status = (): ZillowStatus => ({
  open: false,
  visible: false,
  startedAt: null,
  revision,
  progress: progress ? { ...progress, profiles: profileStatus?.() } : null,
})

function broadcast() {
  for (const window of BrowserWindow.getAllWindows())
    if (!window.isDestroyed()) window.webContents.send('leadsghr:zillow:status', status())
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/** Write then rename, so the extension never reads a half-written file. */
async function writeJson(name: string, value: unknown) {
  const temporary = join(dataFolder(), `${name}.tmp`)
  await writeFile(temporary, JSON.stringify(value, null, 2), 'utf8')
  await rename(temporary, join(dataFolder(), name))
}

/** The jobs in jobs.json, minus the ones removed in the extension (their runs and agents stay). */
const savedJobs = async (): Promise<ZillowJob[]> =>
  visibleZillowJobs(await readJson(join(dataFolder(), ZILLOW_JOBS_FILE)), await readJson(join(dataFolder(), ZILLOW_REMOVED_FILE)))

/** Ids of archived jobs (jobs-archived.json, shared with the extension: archived in either place counts in both). */
async function archivedIds(): Promise<Set<string>> {
  const parsed = zillowRemovedJobsSchema.safeParse(await readJson(join(dataFolder(), ZILLOW_ARCHIVED_FILE)))
  return new Set(parsed.success ? parsed.data.ids : [])
}

/**
 * Zillow's robots.txt, read once and reused for a day (it changes rarely). Each location's address is checked against
 * it before it is added to a job.
 */
const ROBOTS_MAX_AGE_MS = 24 * 60 * 60 * 1000
let robotsCache: { at: number; rules: ReturnType<typeof robotsParser> } | null = null
async function robotsRules() {
  if (robotsCache && Date.now() - robotsCache.at < ROBOTS_MAX_AGE_MS) return robotsCache.rules
  const robotsUrl = `${ZILLOW_URL}robots.txt`
  const robots = await desktopHttp.get(robotsUrl, { maxBytes: 500_000, timeoutMs: 15000 })
  if (robots.status !== 200) {
    if (robotsCache) return robotsCache.rules
    throw new Error('Zillow robots.txt is unavailable; the job was not sent.')
  }
  robotsCache = { at: Date.now(), rules: robotsParser(robotsUrl, robots.body) }
  return robotsCache.rules
}

/** "AL, GA · 12 locations" from the locations' states. */

const STATE_MAP: Record<ZillowExtProgress['state'], ZillowScrapeProgress['state']> = {
  running: 'running',
  waiting: 'running',
  paused: 'stopped',
  stopped: 'stopped',
  blocked: 'blocked',
  finished: 'done',
}

export function registerZillowIpc(readPreferences: () => Promise<DesktopPreferences>, store: CoverageStore) {
  const owner = (event: Electron.IpcMainInvokeEvent) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
  }
  // Profile mode "python": agents' profiles are read by the Python script installed with LeadsGhr Zillow.
  const profiles = createZillowProfileWorkers({
    options: async () => {
      const preferences = await readPreferences()
      return {
        workers: preferences.zillowProfileWorkers,
        showChrome: preferences.zillowProfileShowChrome,
        showTerminal: preferences.zillowProfileShowTerminal,
        pauseSec: preferences.zillowProfilePauseSec,
      }
    },
    isRead: (profileUrl) => store.hasProfile(profileUrl),
    save: (runId, profile) => {
      store.saveProfiles([profile])
      revision++
      void publishReadStats(runId)
    },
    onStatus: () => broadcast(),
  })
  profileStatus = profiles.status
  app.on('before-quit', () => profiles.close())

  /** Result files already imported (path → updatedAt), so a file is imported again only when it changed. */
  const imported = new Map<string, string>()
  /** When this app session started; result pages written earlier never start profile reading by themselves. */
  const sessionStart = Date.now()

  /**
   * Writes results/<jobId>/read.json from the agents already saved. The extension shows these numbers;
   * Python mode never counts profiles in the extension itself.
   * Writes are queued so two profile saves cannot leave a half-written file.
   */
  let publishing: Promise<void> = Promise.resolve()
  function publishReadStats(runId: string) {
    publishing = publishing
      .then(async () => {
        const job = (await savedJobs()).find((item) => item.runId === runId)
        if (!job) return
        const stats = store.profileStats(runId)
        await mkdir(join(dataFolder(), 'results', job.id), { recursive: true })
        await writeJson(zillowReadFile(job.id), { version: 1, ...stats })
      })
      .catch((failure: unknown) => {
        console.error('Could not publish Zillow profile counts', failure)
      })
    return publishing
  }

  /** Imports a job's results and returns its progress for the page. */
  async function sync(job: ZillowJob): Promise<ZillowScrapeProgress | null> {
    if (!store.summary(job.runId)) return null
    const keys = new Set(job.locations.map((location) => location.key))
    const folder = join(dataFolder(), 'results', job.id)
    const files = existsSync(folder) ? (await readdir(folder)).filter((name) => /^\d+\.json$/.test(name)).sort() : []
    let withAgents = 0
    let noAgents = 0
    let cardsRead = 0
    for (const name of files) {
      const path = join(folder, name)
      const parsed = zillowExtResultSchema.safeParse(await readJson(path))
      // Only a location of this job's run is accepted.
      if (!parsed.success || parsed.data.jobId !== job.id || !keys.has(parsed.data.key)) continue
      const result = parsed.data
      cardsRead += result.cards.length
      if (result.complete && result.outcome === 'agents') withAgents++
      if (result.complete && result.outcome === 'none') noAgents++
      if (imported.get(path) === result.updatedAt) continue
      if (result.cards.length) store.saveCards(job.runId, result.key, result.cards)
      if (result.profiles.length) store.saveProfiles(result.profiles)
      // Profile mode "python": the agents of each saved page are queued at once for the Python script.
      // Only pages written while this app session runs: files from before a restart are imported again
      // on start, and must not start profile reading until the user selects Read profiles.
      if (job.pacing.profileMode === 'python' && result.cards.length && Date.parse(result.updatedAt) >= sessionStart)
        profiles.enqueue(job.runId, store.pendingProfiles(job.runId))
      if (result.complete) {
        if (result.outcome === 'agents')
          store.mark(
            job.runId,
            result.key,
            'completed',
            `${result.found || 'Agents found'}; ${result.cards.length} agents read from ${result.pages} results ${result.pages === 1 ? 'page' : 'pages'}`,
          )
        else if (result.outcome === 'none') store.mark(job.runId, result.key, 'completed', 'No agents listed')
        else store.mark(job.runId, result.key, 'inaccessible', 'The page showed neither agents nor a no-results message')
      }
      imported.set(path, result.updatedAt)
      revision++
    }
    await publishReadStats(job.runId)
    const ext = zillowExtProgressSchema.safeParse(await readJson(join(dataFolder(), zillowProgressFile(job.id))))
    const after = store.summary(job.runId)!
    const current = ext.success ? job.locations.find((location) => location.index === ext.data.current) : undefined
    return {
      runId: job.runId,
      state: ext.success ? STATE_MAP[ext.data.state] : 'waiting',
      total: after.total,
      checked: after.completed + after.inaccessible,
      withAgents,
      noAgents,
      inaccessible: after.inaccessible,
      cardsRead,
      agents: store.agentCount(job.runId),
      current: ext.success && ext.data.state !== 'finished' ? (current?.label ?? '') : '',
      message: ext.success ? ext.data.message : 'Sent to LeadsGhr Zillow. In Chrome, open LeadsGhr Zillow and select Start.',
    }
  }

  /** Imports every saved job (unchanged files are skipped), keeps the newest job's progress, and tells the page. */
  let syncing: Promise<void> | null = null
  const syncLatest = () => {
    syncing ??= (async () => {
      const jobs = await savedJobs()
      for (const [index, job] of jobs.entries()) {
        const next = await sync(job).catch(() => null)
        if (index === 0 && next) progress = next
      }
      if (jobs.length) broadcast()
    })().finally(() => {
      syncing = null
    })
    return syncing
  }

  ipcMain.handle('leadsghr:zillow:launch', async (event, input: unknown) => {
    owner(event)
    const { runId } = zillowScrapeStartSchema.parse(input)
    if (!existsSync(zillowFolder()))
      throw new Error(
        `LeadsGhr Zillow is not installed yet. Select Install LeadsGhr Zillow on this page, then in Chrome choose Load unpacked and select ${zillowFolder()}.`,
      )
    if (!store.summary(runId)) throw new Error('That coverage run was not found.')
    const preferences = await readPreferences()
    // The default profile mode runs a Python script: say so before the job starts, not after its first page.
    if (preferences.zillowProfileMode === 'python' && !(await findPython())) throw new Error(PYTHON_MISSING_MESSAGE)
    const rules = await robotsRules()
    const locations: ZillowJob['locations'] = []
    for (const location of store.pending(runId)) {
      const url = zillowAgentDirectoryUrl(location)
      if (!rules.isAllowed(url, AGENT)) {
        store.mark(runId, location.key, 'inaccessible', 'Zillow robots.txt disallows this page')
        continue
      }
      locations.push({ index: locations.length, key: location.key, label: zillowLocationLabel(location), url })
    }
    if (!locations.length) throw new Error('None of the chosen locations can be opened on Zillow.')
    const job: ZillowJob = {
      version: ZILLOW_EXT_FORMAT_VERSION,
      id: randomUUID(),
      runId,
      createdAt: new Date().toISOString(),
      title: zillowJobTitle({ locations }),
      locations,
      // The pauses chosen in Preferences → Zillow → Zillow timing, kept with the job.
      pacing: {
        pagePauseSec: preferences.zillowPagePauseSec,
        locationPauseSec: preferences.zillowLocationPauseSec,
        profileMode: preferences.zillowProfileMode,
        profilePauseSec: preferences.zillowProfilePauseSec,
      },
    }
    await mkdir(dataFolder(), { recursive: true })
    const list: ZillowJobList = {
      version: ZILLOW_EXT_FORMAT_VERSION,
      jobs: [job, ...(await savedJobs())].slice(0, ZILLOW_MAX_JOBS),
    }
    await writeJson(ZILLOW_JOBS_FILE, list)
    startWatching()
    await syncLatest()
    return status()
  })
  // Kept for older pages: there is no Chrome of this app to close; the extension's Stop ends a run.
  ipcMain.handle('leadsghr:zillow:close', (event) => {
    owner(event)
    return status()
  })
  /** Every saved job with its status, for the Zillow Scraper page's Jobs table (reads files and the database only). */
  ipcMain.handle('leadsghr:zillow:list-jobs', async (event): Promise<ZillowJobSummary[]> => {
    owner(event)
    const summaries: ZillowJobSummary[] = []
    const archived = await archivedIds()
    for (const job of await savedJobs()) {
      const run = store.summary(job.runId)
      if (!run) continue
      const ext = zillowExtProgressSchema.safeParse(await readJson(join(dataFolder(), zillowProgressFile(job.id))))
      summaries.push({
        jobId: job.id,
        runId: job.runId,
        title: job.title,
        createdAt: job.createdAt,
        locations: job.locations.length,
        locationsDone: Math.min(job.locations.length, run.completed + run.inaccessible),
        state: ext.success ? ext.data.state : 'not-started',
        message: ext.success ? ext.data.message : 'Sent to LeadsGhr Zillow. Start it there.',
        agents: store.agentCount(job.runId),
        archived: archived.has(job.id),
      })
    }
    return summaries
  })
  /** One job's details and every location with its status and agents, for the job details panel. */
  ipcMain.handle('leadsghr:zillow:job-detail', async (event, input: unknown): Promise<ZillowJobDetail | null> => {
    owner(event)
    const { jobId } = zillowJobDetailInputSchema.parse(input)
    const job = (await savedJobs()).find((item) => item.id === jobId)
    if (!job) return null
    const ext = zillowExtProgressSchema.safeParse(await readJson(join(dataFolder(), zillowProgressFile(job.id))))
    const progress = ext.success ? ext.data : null
    const folder = join(dataFolder(), 'results', job.id)
    const files = existsSync(folder) ? (await readdir(folder)).filter((name) => /^\d+\.json$/.test(name)) : []
    const found = new Map<number, { agents: number; complete: boolean; none: boolean }>()
    for (const name of files) {
      const parsed = zillowExtResultSchema.safeParse(await readJson(join(folder, name)))
      if (!parsed.success || parsed.data.jobId !== job.id) continue
      found.set(Number.parseInt(name, 10), {
        agents: parsed.data.cards.length,
        complete: parsed.data.complete,
        none: parsed.data.outcome === 'none',
      })
    }
    const live = progress?.state === 'running' || progress?.state === 'waiting'
    return {
      jobId: job.id,
      title: job.title,
      createdAt: job.createdAt,
      states: [...new Set(job.locations.map((location) => location.key.split('|')[0]!))].map(
        (code) => US_STATE_NAMES[code] ?? code,
      ),
      state: progress?.state ?? 'not-started',
      message: progress?.message ?? 'Sent to LeadsGhr Zillow. Start it there.',
      profileMode: job.pacing.profileMode,
      locations: job.locations.map((location) => {
        const result = found.get(location.index)
        const here = progress?.current === location.index
        const status: ZillowJobDetailLocation['status'] = result?.complete
          ? result.none
            ? 'no-agents'
            : 'done'
          : here && progress?.state === 'blocked'
            ? 'blocked'
            : here && live
              ? 'reading'
              : here && progress && progress.state !== 'finished'
                ? 'paused'
                : 'waiting'
        return { index: location.index, label: location.label, url: location.url, agents: result?.agents ?? 0, status }
      }),
    }
  })
  /**
   * Changes how a job reads agent profiles: the Python script (batches) or LeadsGhr Zillow after each page. Only that
   * job's entry in jobs.json changes (removed jobs stay in the file); a running job uses the new mode from its next start.
   */
  ipcMain.handle('leadsghr:zillow:profile-mode', async (event, input: unknown) => {
    owner(event)
    const { jobId, mode } = zillowJobProfileModeSchema.parse(input)
    const jobs = readZillowJobs(await readJson(join(dataFolder(), ZILLOW_JOBS_FILE)))
    const job = jobs.find((item) => item.id === jobId)
    if (!job) throw new Error('This job is no longer in the job list.')
    job.pacing = { ...job.pacing, profileMode: mode }
    const list: ZillowJobList = { version: ZILLOW_EXT_FORMAT_VERSION, jobs }
    await writeJson(ZILLOW_JOBS_FILE, list)
    return true
  })
  /** Archives or restores jobs: hidden from the job list here and in the extension; their results stay. */
  ipcMain.handle('leadsghr:zillow:archive', async (event, input: unknown) => {
    owner(event)
    const { jobIds, archived } = zillowArchiveInputSchema.parse(input)
    const ids = await archivedIds()
    for (const id of jobIds) {
      if (archived) ids.add(id)
      else ids.delete(id)
    }
    await mkdir(dataFolder(), { recursive: true })
    await writeJson(ZILLOW_ARCHIVED_FILE, { version: ZILLOW_EXT_FORMAT_VERSION, ids: [...ids].slice(-500) })
    return true
  })
  /** Reads the profiles of a run's agents that have none yet (also after a stop or Zillow's check page). */
  ipcMain.handle('leadsghr:zillow:profiles:start', (event, input: unknown) => {
    owner(event)
    const { runId } = zillowProfileRunSchema.parse(input)
    profiles.resume()
    profiles.enqueue(runId, store.pendingProfiles(runId))
    return status()
  })
  /**
   * Installs (or updates) LeadsGhr Zillow from the ZIP bundled with the app: copies it to
   * C:\LeadsGhr\extensions\leadsghr-zillow.zip and unpacks it into C:\LeadsGhr\extensions\leadsghr-zillow, the folder
   * Chrome loads and where the app finds the jobs data folder and the Python script. The data folder is kept.
   */
  ipcMain.handle('leadsghr:zillow:install-extension', async (event) => {
    owner(event)
    const window = BrowserWindow.fromWebContents(event.sender)
    const folder = await installZillowExtension()
    const options = {
      type: 'info' as const,
      title: 'LeadsGhr Zillow installed',
      message: 'LeadsGhr Zillow is ready to load in Chrome',
      detail: `Installed in ${folder}

First time: open chrome://extensions in a Chrome profile kept for Zillow, turn on Developer mode, select Load unpacked, and choose that folder.
After an update: select Reload on LeadsGhr Zillow in chrome://extensions.`,
      buttons: ['Show in folder', 'OK'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    }
    const answer = window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
    if (answer.response === 0) void shell.openPath(folder)
    return folder
  })
  ipcMain.handle('leadsghr:zillow:profiles:stop', (event) => {
    owner(event)
    profiles.stop()
    return status()
  })
  ipcMain.handle('leadsghr:zillow:status', async (event) => {
    owner(event)
    if (!progress) await syncLatest()
    return status()
  })

  // Instant import: the data folder is watched, so what the extension saves is imported within a moment.
  let watcher: FSWatcher | undefined
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  function startWatching() {
    if (watcher || !existsSync(dataFolder())) return
    try {
      watcher = watch(dataFolder(), { recursive: true }, (_event, file) => {
        if (!/^(?:results|progress)[\\/]/i.test(String(file ?? ''))) return
        clearTimeout(flushTimer)
        flushTimer = setTimeout(() => void syncLatest(), 300)
      })
      watcher.on('error', () => {
        watcher?.close()
        watcher = undefined
      })
    } catch {
      watcher = undefined
    }
  }
  startWatching()
  // Fallback: sync every 20 seconds (and keep trying to watch a folder created later).
  setInterval(() => {
    startWatching()
    if (existsSync(dataFolder())) void syncLatest()
  }, BACKGROUND_SYNC_MS)
}

