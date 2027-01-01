import {
  visibleZillowJobs,
  ZILLOW_EXT_FORMAT_VERSION,
  ZILLOW_JOBS_FILE,
  ZILLOW_ARCHIVED_FILE,
  ZILLOW_OWNERS_FILE,
  zillowJobStatsFromResults,
  zillowResultFile,
  type ZillowJobStats,
  ZILLOW_REMOVED_FILE,
  zillowJobOwnersSchema,
  zillowJobsForInstall,
  zillowRemovedJobsSchema,
  type ZillowJobOwners,
  type ZillowExtProgress,
  type ZillowJob,
} from '@leadsghr/schemas'
import { readDataFile, writeDataFile } from './data-folder'

/*
 * How the popup and the LeadsGhr Zillow page work together (as in LeadsGhr Scraper). The run lives on the page
 * (settings.html), which stays open while it works; a popup closes as soon as it loses focus. The popup sends
 * commands through chrome.storage.local (COMMAND_KEY); the page reports progress there (PROGRESS_KEY). Only
 * short-lived run state is kept in Chrome storage (the live run, each job's counts, and which job is picked); the
 * jobs and results are files in the data folder.
 */

export const COMMAND_KEY = 'zillow.command'
export type Command = { action: 'start' | 'pause' | 'stop'; jobId?: string; at: number }
/** agents: agents read in the job; profiles: agents' profiles read; withAgents / noAgents: finished locations;
 *  perLocation: agents per location. */
export type Counts = {
  agents: number
  profiles?: number
  withAgents: number
  noAgents: number
  perLocation: Record<number, number>
}
export type StoredProgress = ZillowExtProgress & { counts?: Counts; page?: number; startedAt?: number }

/** The live run (any job), written by the engine while it works. */
export const PROGRESS_KEY = 'zillow.progress'
/** The last status and counts of one job, so every job in the list shows its own. */
export const JOB_PROGRESS_KEY = (jobId: string) => `zillow.job.${jobId}`
/** The locations of a job that are finished (their indexes). */
export const DONE_KEY = (jobId: string) => `zillow.done.${jobId}`
/** The agents' profiles a job has read (their profile links), so each is opened once per job. */
export const PROFILES_KEY = (jobId: string) => `zillow.profiles.${jobId}`
/** The job picked in the popup or on the page. */
export const SELECTED_KEY = 'zillow.selectedJob'

/** This Chrome profile's random id, so jobs started here are not shown in other Chrome profiles. */
const INSTALL_KEY = 'zillow.installId'
export async function installId(): Promise<string> {
  const saved = (await chrome.storage.local.get(INSTALL_KEY))[INSTALL_KEY] as string | undefined
  if (saved) return saved
  const id = crypto.randomUUID()
  await chrome.storage.local.set({ [INSTALL_KEY]: id })
  return id
}

/**
 * The saved jobs sent from the desktop app, newest first (removed ones left out). Jobs started in another Chrome
 * profile that loads the same extension folder are left out, so each profile shows only its own jobs and the
 * ones not started yet.
 */
export async function readJobs(): Promise<ZillowJob[]> {
  const [list, removed, owners, install] = await Promise.all([
    readDataFile(ZILLOW_JOBS_FILE),
    readDataFile(ZILLOW_REMOVED_FILE),
    readDataFile(ZILLOW_OWNERS_FILE),
    installId(),
  ])
  return zillowJobsForInstall(visibleZillowJobs(list, removed), owners, install)
}

/** Marks a job as this Chrome profile's (on its first start). Returns false when another profile already runs it. */
export async function claimJob(jobId: string): Promise<boolean> {
  const install = await installId()
  const parsed = zillowJobOwnersSchema.safeParse(await readDataFile(ZILLOW_OWNERS_FILE))
  const owners = parsed.success ? parsed.data.owners : {}
  const owner = owners[jobId]
  if (owner) return owner.install === install
  owners[jobId] = { install, at: new Date().toISOString() }
  await writeDataFile(ZILLOW_OWNERS_FILE, { version: ZILLOW_EXT_FORMAT_VERSION, owners } satisfies ZillowJobOwners)
  return true
}

/** The picked job's id, or the newest job when none is picked (or the picked one is gone). */
export async function selectedJobId(jobs: ZillowJob[]): Promise<string> {
  const picked = (await chrome.storage.local.get(SELECTED_KEY))[SELECTED_KEY] as string | undefined
  return jobs.find((job) => job.id === picked)?.id ?? jobs[0]?.id ?? ''
}

export async function selectJob(jobId: string) {
  await chrome.storage.local.set({ [SELECTED_KEY]: jobId })
}

export async function readJobProgress(jobId: string): Promise<StoredProgress | null> {
  return ((await chrome.storage.local.get(JOB_PROGRESS_KEY(jobId)))[JOB_PROGRESS_KEY(jobId)] as StoredProgress | undefined) ?? null
}

export async function finishedLocations(jobId: string): Promise<Set<number>> {
  const saved = (await chrome.storage.local.get(DONE_KEY(jobId)))[DONE_KEY(jobId)]
  return new Set(Array.isArray(saved) ? (saved as number[]) : [])
}

export async function readProfilesDone(jobId: string): Promise<Set<string>> {
  const saved = (await chrome.storage.local.get(PROFILES_KEY(jobId)))[PROFILES_KEY(jobId)]
  return new Set(Array.isArray(saved) ? (saved as string[]) : [])
}

/** Ids of archived jobs (hidden from the job list; their results stay). */
export async function readArchivedIds(): Promise<Set<string>> {
  const parsed = zillowRemovedJobsSchema.safeParse(await readDataFile(ZILLOW_ARCHIVED_FILE))
  return new Set(parsed.success ? parsed.data.ids : [])
}

/** Archives jobs, or restores them to the job list. Needs the data folder. */
export async function setArchived(jobIds: string[], archived: boolean) {
  const ids = await readArchivedIds()
  for (const id of jobIds) {
    if (archived) ids.add(id)
    else ids.delete(id)
  }
  await writeDataFile(ZILLOW_ARCHIVED_FILE, { version: ZILLOW_EXT_FORMAT_VERSION, ids: [...ids].slice(-500) })
}

/**
 * A job's numbers counted from its own results files, so they stay right while the desktop app is closed. A location's
 * file is read again only while it is not complete (a finished location does not change).
 */
const finishedFiles = new Map<string, unknown>()
export async function readJobStats(job: ZillowJob): Promise<ZillowJobStats> {
  const files = await Promise.all(
    job.locations.map(async (location) => {
      const path = `results/${job.id}/${zillowResultFile(location.index)}`
      if (finishedFiles.has(path)) return finishedFiles.get(path)
      const file = await readDataFile<{ complete?: boolean }>(path)
      if (file?.complete) finishedFiles.set(path, file)
      return file
    }),
  )
  return zillowJobStatsFromResults(files.filter((file) => file !== null))
}

/** Hides a job from the list (the desktop app keeps its run and the agents already saved). Needs the data folder. */
export async function removeJob(jobId: string) {
  const parsed = zillowRemovedJobsSchema.safeParse(await readDataFile(ZILLOW_REMOVED_FILE))
  const ids = parsed.success ? parsed.data.ids : []
  if (!ids.includes(jobId)) await writeDataFile(ZILLOW_REMOVED_FILE, { version: ZILLOW_EXT_FORMAT_VERSION, ids: [...ids, jobId] })
  await chrome.storage.local.remove([JOB_PROGRESS_KEY(jobId), DONE_KEY(jobId), PROFILES_KEY(jobId)])
}

export async function sendCommand(action: Command['action'], jobId?: string) {
  await chrome.storage.local.set({ [COMMAND_KEY]: { action, jobId, at: Date.now() } satisfies Command })
}

/** The LeadsGhr Zillow page tab, if it is open. */
export async function settingsTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ url: chrome.runtime.getURL('settings.html') + '*' })
  return tab
}

/** Starts a run: tells an open page, or opens one in the background that starts by itself. */
export async function startRun(jobId: string) {
  await selectJob(jobId)
  await sendCommand('start', jobId)
  if (!(await settingsTab()))
    await chrome.tabs.create({ url: chrome.runtime.getURL('settings.html?autostart=1'), active: false })
}

export const elapsedClock = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const mm = String(Math.floor(seconds / 60) % 60).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  return hours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

/** True while a run is really going: running or waiting, and updated in the last 90 seconds. A run whose page was
 *  closed stops updating and then counts as paused (it can be resumed). */
export const isLive = (progress: StoredProgress | null | undefined) =>
  !!progress &&
  (progress.state === 'running' || progress.state === 'waiting') &&
  Date.now() - Date.parse(progress.updatedAt) < 90_000
