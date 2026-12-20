import {
  classifyZillowResultsPage,
  parseZillowAgentCard,
  parseZillowProfile,
  ZILLOW_DIRECTORY_PAGE_CAP,
  ZILLOW_EXT_FORMAT_VERSION,
  ZILLOW_MAX_FOLLOW_UPS,
  ZILLOW_RESULT_CARD_MAX,
  ZILLOW_SEARCH_CAP,
  zillowDirectoryPageUrl,
  zillowDirectorySliceKey,
  zillowDirectorySliceLabel,
  zillowFollowUpUrls,
  zillowListedAgents,
  zillowPauseMs,
  zillowProgressFile,
  zillowResultFile,
  zillowSearchHitCap,
  ZILLOW_TIMING_LIMITS,
  type ZillowAgentCard,
  type ZillowProfilePage,
  type ZillowExtProgress,
  type ZillowExtResult,
  type ZillowJob,
} from '@leadsghr/schemas'
import { writeDataFile } from './data-folder'
import {
  DONE_KEY,
  finishedLocations,
  PROFILES_KEY,
  readProfilesDone,
  JOB_PROGRESS_KEY,
  PROGRESS_KEY,
  readJobProgress,
  type Counts,
  type StoredProgress,
} from './state'

/*
 * Runs one job, the way the test that Zillow let through worked (2026-11-26): one location at a time in a tab of this
 * Chrome window, opened by its address. On each results page it waits for the page to settle, reads the agent cards
 * once, scrolls down until Zillow's page numbers are in view, waits the job's pause, and opens the next page by its
 * address (?page=N) until Zillow's Next page button is disabled or page 25 (Zillow repeats that page after it, so one
 * search holds 375 agents). When the page says more agents were found, the same location continues in narrower public
 * searches (name, price, specialty, language) and the new agents are merged into the same result. It saves
 * results/<jobId>/<n>.json after every page.
 * At Zillow's Press & Hold page it saves what it has and stops; it never tries to get past the check. Nothing is
 * signed in to, filled in, or submitted.
 */

export type Control = { action: 'run' | 'pause' | 'stop' }
export type EngineUpdate = { progress: ZillowExtProgress; counts: Counts; page: number; startedAt: number }

const SETTLE_MS = 8000
const RECHECK_MS = 3000
const READ_ATTEMPTS = 4
/** After opening an agent's profile, wait this long before reading it. */
const PROFILE_SETTLE_MS = 6000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Waits up to `ms`, ending early when the user stops. */
async function pause(ms: number, control: Control) {
  const end = Date.now() + ms
  while (Date.now() < end && control.action === 'run') await sleep(Math.min(500, end - Date.now()))
}

function waitForTab(tabId: number, timeoutMs = 30_000): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs)
    function done() {
      clearTimeout(timer)
      chrome.tabs.onUpdated.removeListener(listener)
      resolve()
    }
    function listener(id: number, info: chrome.tabs.TabChangeInfo) {
      if (id === tabId && info.status === 'complete') done()
    }
    chrome.tabs.onUpdated.addListener(listener)
  })
}

type PageRead = { text: string; found: string; cards: { href: string; text: string }[]; hasNext: boolean }

/** Runs in the Zillow tab: the page text, the agent cards (profile links and their text), and whether there is a next page. */
function readAgentsPage(): PageRead {
  const body = document.body ? document.body.innerText : ''
  const next = document.querySelector('nav[aria-label="Agent pages"] button[title="Next page"]') as HTMLButtonElement | null
  return {
    text: `${document.title}\n${body.slice(0, 20000)}`,
    found: (body.match(/[\d,]+ agents? found/i) || [''])[0],
    cards: [...document.querySelectorAll('a[href*="/profile/"]')].map((link) => ({
      href: (link as HTMLAnchorElement).href,
      text: (link as HTMLElement).innerText,
    })),
    hasNext: Boolean(next && !next.disabled),
  }
}

/** Runs in the Zillow tab: scrolls down in steps until Zillow's page numbers are in view (or the end of the list). */
async function scrollToPager(): Promise<boolean> {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  for (let step = 0; step < 20; step++) {
    const pager = document.querySelector('nav[aria-label="Agent pages"]')
    if (pager && pager.getBoundingClientRect().top < window.innerHeight * 0.85) return true
    window.scrollBy({ top: Math.round(window.innerHeight * 0.6), behavior: 'smooth' })
    await wait(700)
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) return Boolean(pager)
  }
  return false
}

/**
 * Runs in the Zillow tab on an agent's profile: the visible text and the contact links outside the footer (phone,
 * email, and the Google Maps link of the office address). Zillow's own links are in the footer and are left out.
 */
function readProfilePage(): ZillowProfilePage {
  return {
    text: `${document.title}\n${document.body ? document.body.innerText.slice(0, 80000) : ''}`,
    links: [...document.querySelectorAll('a[href]')]
      .filter((link) => !link.closest('footer'))
      .map((link) => ({ href: (link as HTMLAnchorElement).href, text: (link as HTMLElement).innerText }))
      .filter((link) => /^(tel|mailto):/i.test(link.href) || /google\.[a-z.]+\/(maps)?\/?\?q=/i.test(link.href)),
  }
}

async function inject<T>(tabId: number, func: () => T | Promise<T>): Promise<T | undefined> {
  const [injection] = await chrome.scripting.executeScript({ target: { tabId }, func })
  return injection?.result as T | undefined
}

export async function runJob(job: ZillowJob, control: Control, onUpdate: (update: EngineUpdate) => void): Promise<ZillowExtProgress['state']> {
  const done = await finishedLocations(job.id)
  const earlier = await readJobProgress(job.id)
  // Continue the counts of an earlier run of this job (after Resume), so the totals stay right.
  const counts: Counts = earlier?.counts?.perLocation
    ? { ...earlier.counts, perLocation: { ...earlier.counts.perLocation } }
    : { agents: 0, withAgents: 0, noAgents: 0, perLocation: {} }
  const startedAt = Date.now()
  const ownTab = await chrome.tabs.getCurrent()
  let tabId: number | undefined
  let page = 0
  let current = 0
  let opened = 0

  const report = async (state: ZillowExtProgress['state'], message: string) => {
    const progress: ZillowExtProgress = {
      version: ZILLOW_EXT_FORMAT_VERSION,
      jobId: job.id,
      state,
      current,
      total: job.locations.length,
      message,
      updatedAt: new Date().toISOString(),
    }
    onUpdate({ progress, counts, page, startedAt })
    const stored: StoredProgress = { ...progress, counts, page, startedAt }
    await chrome.storage.local.set({ [PROGRESS_KEY]: stored, [JOB_PROGRESS_KEY(job.id)]: stored })
    await writeDataFile(zillowProgressFile(job.id), progress).catch(() => undefined)
  }
  const closeTab = async () => {
    if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => undefined)
    tabId = undefined
  }
  const stopped = async () => {
    const paused = control.action === 'pause'
    await report(
      paused ? 'paused' : 'stopped',
      paused ? 'Paused. Resume to continue from this location.' : 'Stopped. Start again to continue from this location.',
    )
    return paused ? ('paused' as const) : ('stopped' as const)
  }

  // Profiles already read in this job (an agent listed in several locations is read once).
  const profilesDone = await readProfilesDone(job.id)
  // "python": the LeadsGhr desktop app reads the profiles with its Python script; this extension reads only the list.
  const profileMode = job.pacing.profileMode ?? 'after-each-page'
  const profilePause = job.pacing.profilePauseSec ?? 10

  /**
   * Opens each agent's profile in the location's tab, one by one, reads its summary, and saves it with the location's
   * result. Returns 'blocked' at Zillow's check page, 'stopped' when the user stops or pauses, otherwise 'ok'.
   */
  async function readProfiles(
    cards: ZillowAgentCard[],
    result: ZillowExtResult,
    save: () => Promise<void>,
    where: string,
  ): Promise<'ok' | 'blocked' | 'stopped'> {
    const todo = cards.filter((card) => !profilesDone.has(card.profileUrl))
    for (const [index, card] of todo.entries()) {
      if (control.action !== 'run') return 'stopped'
      const wait = zillowPauseMs(profilePause, ZILLOW_TIMING_LIMITS.profilePauseSec[0])
      await report('running', `${where}: waiting about ${Math.round(wait / 1000)} seconds, then profile ${index + 1} of ${todo.length} (${card.name})…`)
      await pause(wait, control)
      if (control.action !== 'run') return 'stopped'
      await report('running', `${where}: reading profile ${index + 1} of ${todo.length}, ${card.name}…`)
      await chrome.tabs.update(tabId!, { url: card.profileUrl })
      await waitForTab(tabId!)
      await pause(PROFILE_SETTLE_MS, control)
      if (control.action !== 'run') return 'stopped'
      const page = await inject(tabId!, readProfilePage).catch(() => undefined)
      if (page && classifyZillowResultsPage(page.text, 0) === 'check') {
        await save()
        await report('blocked', `Zillow showed its Press & Hold check page on ${card.name}'s profile (${where}). Stopped there; start again later to continue.`)
        return 'blocked'
      }
      result.profiles.push(parseZillowProfile(card.profileUrl, page ?? { text: '', links: [] }, card))
      profilesDone.add(card.profileUrl)
      counts.profiles = (counts.profiles ?? 0) + 1
      await save()
      await chrome.storage.local.set({ [PROFILES_KEY(job.id)]: [...profilesDone] })
    }
    return 'ok'
  }

  try {
    for (const location of job.locations) {
      current = location.index
      if (done.has(location.index)) continue
      if (control.action !== 'run') return await stopped()
      if (opened > 0) {
        const wait = zillowPauseMs(job.pacing.locationPauseSec, ZILLOW_TIMING_LIMITS.locationPauseSec[0])
        await report('waiting', `Waiting about ${Math.round(wait / 1000)} seconds before ${location.label}…`)
        await pause(wait, control)
        if (control.action !== 'run') return await stopped()
      }
      opened++
      const result: ZillowExtResult = {
        version: ZILLOW_EXT_FORMAT_VERSION,
        jobId: job.id,
        index: location.index,
        key: location.key,
        outcome: 'agents',
        found: '',
        pages: 0,
        complete: false,
        updatedAt: new Date().toISOString(),
        cards: [],
        profiles: [],
      }
      // A location that was cut short earlier starts again from its first page: drop its earlier count.
      counts.agents = Math.max(0, counts.agents - (counts.perLocation[location.index] ?? 0))
      counts.perLocation[location.index] = 0
      const seen = new Set<string>()
      const save = async (final = false) => {
        result.updatedAt = new Date().toISOString()
        try {
          await writeDataFile(`results/${job.id}/${zillowResultFile(location.index)}`, result)
        } catch (failure) {
          if (final) throw failure
        }
      }

      await closeTab()
      const baseKey = zillowDirectorySliceKey(location.url)
      const queue = [baseKey]
      const queued = new Set(queue)
      let baseCapped = false
      let locationListed: number | null = null
      let needsPause = false
      while (queue.length > 0 && result.cards.length < ZILLOW_RESULT_CARD_MAX) {
        const slice = queue.shift()!
        if (slice !== baseKey && locationListed != null && result.cards.length >= locationListed) break
        const sliceNames: string[] = []
        let sliceListed: number | null = null
        let slicePages = 0
        const sliceLabel = zillowDirectorySliceLabel(slice)
        for (page = 1; page <= ZILLOW_DIRECTORY_PAGE_CAP; page++) {
          const where = sliceLabel === 'the full list' ? `${location.label}, page ${page}` : `${location.label}, ${sliceLabel}, page ${page}`
          if (needsPause) {
            const wait = zillowPauseMs(job.pacing.pagePauseSec, ZILLOW_TIMING_LIMITS.pagePauseSec[0])
            await report('running', `Waiting about ${Math.round(wait / 1000)} seconds before ${where}…`)
            await pause(wait, control)
            if (control.action !== 'run') {
              await save()
              return await stopped()
            }
          }
          needsPause = true
          const pageUrl = zillowDirectoryPageUrl(slice, page)
          if (tabId === undefined) {
            const created = await chrome.tabs.create({ url: pageUrl, windowId: ownTab?.windowId, active: true })
            tabId = created.id
            if (tabId === undefined) throw new Error('Chrome did not open a tab for the location.')
          } else await chrome.tabs.update(tabId, { url: pageUrl })
          await report('running', `Reading ${where}…`)
          await waitForTab(tabId)
          await pause(SETTLE_MS, control)
          if (control.action !== 'run') return await stopped()
          let read: PageRead | undefined
          let kind: ReturnType<typeof classifyZillowResultsPage> = 'unknown'
          for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
            read = await inject(tabId, readAgentsPage).catch(() => undefined)
            kind = read ? classifyZillowResultsPage(read.text, read.cards.length) : 'unknown'
            if (kind !== 'unknown') break
            await pause(RECHECK_MS, control)
          }
          if (kind === 'check') {
            result.outcome = 'blocked'
            await save()
            await report('blocked', `Zillow showed its Press & Hold check page at ${where}. Stopped there; start again later to continue.`)
            return 'blocked'
          }
          // A narrower search with nobody new does not change the location. Only the full list can be empty or unreadable.
          if (kind === 'none' || kind === 'unknown' || !read) {
            if (slice === baseKey) {
              result.outcome = kind === 'none' ? 'none' : 'unknown'
              if (kind === 'none') counts.noAgents++
              queue.length = 0
            }
            break
          }
          const listed = zillowListedAgents(read.found)
          if (listed != null) sliceListed = listed
          // Read this page's agents (each once, by profile link) and save at once.
          const fresh: ZillowAgentCard[] = []
          for (const item of read.cards) {
            const card = parseZillowAgentCard(item.text, item.href)
            if (card && !seen.has(card.profileUrl)) {
              seen.add(card.profileUrl)
              fresh.push(card)
            }
          }
          const room = ZILLOW_RESULT_CARD_MAX - result.cards.length
          const accepted = room < fresh.length ? fresh.slice(0, room) : fresh
          for (const card of accepted) sliceNames.push(card.name)
          result.cards.push(...accepted)
          if (slice === baseKey && read.found) result.found = read.found
          slicePages = page
          result.pages += 1
          counts.agents += accepted.length
          counts.perLocation[location.index] = result.cards.length
          await save()
          await report('running', `Reading ${where}: ${result.cards.length} agents so far. Scrolling to the page numbers…`)
          await inject(tabId, scrollToPager).catch(() => false)
          const after = await inject(tabId, readAgentsPage).catch(() => undefined)
          const lastPage = !(after?.hasNext ?? read.hasNext) || page >= ZILLOW_DIRECTORY_PAGE_CAP
          if (profileMode === 'after-each-page') {
            const outcome = await readProfiles(accepted, result, save, where)
            if (outcome === 'blocked') return 'blocked'
            if (outcome === 'stopped') {
              await save()
              return await stopped()
            }
          }
          if (lastPage || result.cards.length >= ZILLOW_RESULT_CARD_MAX) break
        }
        if (slice === baseKey && sliceListed != null) locationListed = sliceListed
        const capped = zillowSearchHitCap(slicePages, sliceListed)
        if (slice === baseKey) baseCapped = capped
        if (!baseCapped || result.outcome !== 'agents') continue
        if (locationListed != null && result.cards.length >= locationListed) {
          queue.length = 0
          break
        }
        if (result.cards.length >= ZILLOW_RESULT_CARD_MAX) break
        const more = zillowFollowUpUrls(location.url, slice, capped, sliceNames, queued)
        for (const url of more) {
          if (queued.size >= ZILLOW_MAX_FOLLOW_UPS) break
          queued.add(url)
          queue.push(url)
        }
        if (capped && slice === baseKey && locationListed != null && locationListed > result.cards.length)
          await report(
            'running',
            `Zillow lists ${locationListed.toLocaleString()} agents in ${location.label} and one search stops at ${ZILLOW_SEARCH_CAP}, so the next searches are narrower.`,
          )
      }
      result.complete = result.outcome !== 'blocked'
      await save(true)
      done.add(location.index)
      if (result.outcome === 'agents') counts.withAgents++
      await chrome.storage.local.set({ [DONE_KEY(job.id)]: [...done] })
      await closeTab()
    }
    current = job.locations.length
    await report('finished', `All ${job.locations.length} locations finished.`)
    return 'finished'
  } catch (failure) {
    const reason = String(failure).replace(/^\w*Error:\s*/, '')
    await report('stopped', `Stopped: could not save to the data folder (${reason}). Start again to continue from this location.`).catch(
      () => undefined,
    )
    throw failure
  } finally {
    await closeTab()
    if (ownTab?.id !== undefined) await chrome.tabs.update(ownTab.id, { active: true }).catch(() => undefined)
  }
}
