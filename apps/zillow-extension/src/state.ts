import { readZillowJobs, ZILLOW_JOBS_FILE, type ZillowExtProgress, type ZillowJob } from '@leadsghr/schemas'
import { readDataFile } from './data-folder'

/*
 * How the popup and the LeadsGhr Zillow page work together (as in LeadsGhr Scraper). The run lives on the page
 * (settings.html), which stays open while it works; a popup closes as soon as it loses focus. The popup sends
 * commands through chrome.storage.local (COMMAND_KEY); the page reports progress there (PROGRESS_KEY). Only
 * short-lived run state is kept in Chrome storage; the jobs and results are files in the data folder.
 */

export const COMMAND_KEY = 'zillow.command'
export type Command = { action: 'start' | 'stop'; jobId?: string; at: number }
export type Counts = { agents: number; locationsDone: number; noAgents: number }
export type StoredProgress = ZillowExtProgress & { counts?: Counts; page?: number; startedAt?: number }

/** The live run, written by the engine while it works. */
export const PROGRESS_KEY = 'zillow.progress'
/** The last status of one job, so every job in the list shows its own. */
export const JOB_PROGRESS_KEY = (jobId: string) => `zillow.job.${jobId}`
/** The locations of a job that are finished (their indexes). */
export const DONE_KEY = (jobId: string) => `zillow.done.${jobId}`

/** The saved jobs sent from the desktop app, newest first. */
export async function readJobs(): Promise<ZillowJob[]> {
  return readZillowJobs(await readDataFile(ZILLOW_JOBS_FILE))
}

export async function readJobProgress(jobId: string): Promise<StoredProgress | null> {
  return ((await chrome.storage.local.get(JOB_PROGRESS_KEY(jobId)))[JOB_PROGRESS_KEY(jobId)] as StoredProgress | undefined) ?? null
}

export async function finishedLocations(jobId: string): Promise<Set<number>> {
  const saved = (await chrome.storage.local.get(DONE_KEY(jobId)))[DONE_KEY(jobId)]
  return new Set(Array.isArray(saved) ? (saved as number[]) : [])
}

export async function sendCommand(action: Command['action'], jobId?: string) {
  await chrome.storage.local.set({ [COMMAND_KEY]: { action, jobId, at: Date.now() } satisfies Command })
}

/** The LeadsGhr Zillow page tab, if it is open. */
export async function pageTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ url: chrome.runtime.getURL('settings.html') + '*' })
  return tab
}

/** Starts a run: tells an open page, or opens one that starts by itself. */
export async function startRun(jobId: string) {
  await sendCommand('start', jobId)
  if (!(await pageTab())) await chrome.tabs.create({ url: chrome.runtime.getURL(`settings.html?autostart=${jobId}`) })
}

/** True while a run is really going: running or waiting, and updated in the last 90 seconds (a closed page stops
 *  updating, and its run then counts as stopped). */
export const isLive = (progress: StoredProgress | null | undefined) =>
  !!progress &&
  (progress.state === 'running' || progress.state === 'waiting') &&
  Date.now() - Date.parse(progress.updatedAt) < 90_000
