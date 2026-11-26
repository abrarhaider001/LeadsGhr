import { BrowserWindow, app, ipcMain } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import robotsParser from 'robots-parser'
import {
  classifyZillowResultsPage,
  parseZillowAgentCard,
  zillowAgentDirectoryUrl,
  zillowLocationLabel,
  zillowPauseMs,
  zillowScrapeStartSchema,
  ZILLOW_TIMING_LIMITS,
  type DesktopPreferences,
  type ZillowAgentCard,
  type ZillowScrapeProgress,
} from '@leadsghr/schemas'
import { desktopHttp } from './adapters'
import { Cdp, chromePath, wait } from './maps-scan'
import type { createZillowCoverageStore } from './zillow-coverage'

/*
 * Zillow Scraper (sidebar). Start opens its own Chrome, like the Google Maps search does: a fresh, signed-out Chrome
 * profile in a temporary folder, visible or running in the background as chosen in Preferences → Zillow
 * (zillowShowChrome). It then goes through the coverage run's pending locations one at a time:
 *   1. opens the location's public agent page by address (…/real-estate-agent-reviews/abbeville-al/ or …/35116/);
 *   2. "Sorry, we couldn't find anyone" → the location is checked with no agents, and it moves on;
 *   3. otherwise reads the agent cards on every results page (scrolling down each page until Zillow's page numbers
 *      are in view, then, after the pause from Preferences, opening the next page by its address, ?page=N, until
 *      Zillow's Next page button is disabled): name, brokerage, team, rating, reviews, price range, sales.
 *      Each page's agents are saved at once (each agent once, by profile link, with the location it was seen in).
 * Pages are opened with a polite pause between them, robots.txt is checked first, and the run stops at Zillow's
 * check page (press & hold, captcha) without trying to get past it, leaving the rest pending. Nothing is filled in or
 * submitted. One Chrome at a time; stopping (or quitting LeadsGhr) closes it and removes its temporary profile.
 */

export const ZILLOW_URL = 'https://www.zillow.com/'
const AGENT = 'LeadsGhr/0.1 (public-data crawler)'
/** How long a page may take to show agents or the no-results message. */
const PAGE_TIMEOUT_MS = 25000
/** After opening a page, wait this long before reading it, then read it once (checking again every few seconds only
 *  if it has not finished loading). */
const PAGE_SETTLE_MS = 8000
const PAGE_RECHECK_MS = 3000
/** Zillow lists 15 agents per results page; a safety limit on pages read per location. */
const AGENTS_PER_PAGE = 15
const MAX_RESULTS_PAGES = 100

type CoverageStore = ReturnType<typeof createZillowCoverageStore>

export type ZillowStatus = {
  open: boolean
  visible: boolean
  startedAt: string | null
  progress: ZillowScrapeProgress | null
}

let running: { child: ChildProcess; profile: string; visible: boolean; startedAt: string; stop: AbortController } | null =
  null
let progress: ZillowScrapeProgress | null = null
/** Set when the user selects Stop, so the run reports Stopped rather than an error. */
let stopRequested = false

const status = (): ZillowStatus => ({
  open: Boolean(running),
  visible: running?.visible ?? false,
  startedAt: running?.startedAt ?? null,
  progress,
})

function broadcast() {
  for (const window of BrowserWindow.getAllWindows())
    if (!window.isDestroyed()) window.webContents.send('leadsghr:zillow:status', status())
}

/** Opens Chrome with a local control connection and returns the connection to its page. */
async function launch(showChrome: boolean): Promise<{ cdp: Cdp; signal: AbortSignal }> {
  if (running) throw new Error('Zillow is already running. Select Stop first.')
  const profile = await mkdtemp(join(app.getPath('temp'), 'leadsghr-zillow-'))
  const child = spawn(
    chromePath(),
    [
      ...(showChrome ? ['--new-window', '--start-maximized'] : ['--headless=new', '--disable-gpu']),
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      // A blank tab: the run then goes straight to each location's agent page (not the home page first).
      'about:blank',
    ],
    { windowsHide: !showChrome, stdio: 'ignore' },
  )
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  const stop = new AbortController()
  running = { child, profile, visible: showChrome, startedAt: new Date().toISOString(), stop }
  child.once('exit', () => {
    stop.abort()
    if (running?.child === child) running = null
    void rm(profile, { recursive: true, force: true }).catch(() => undefined)
    broadcast()
  })
  broadcast()

  let port = 0
  for (let i = 0; i < 60 && !port; i++) {
    try {
      port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0])
    } catch {
      /* Chrome is starting. */
    }
    if (!port) await wait(250, stop.signal)
  }
  if (!port) throw new Error('Chrome did not start its local browser connection')
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      const pages = (await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())) as {
        type: string
        webSocketDebuggerUrl: string
      }[]
      const page = pages.find((item) => item.type === 'page')
      if (!page) throw new Error('Chrome page not ready')
      const socket = new WebSocket(page.webSocketDebuggerUrl)
      await new Promise<void>((resolve, reject) => {
        socket.addEventListener('open', () => resolve(), { once: true })
        socket.addEventListener('error', () => reject(new Error('Could not connect to Chrome')), { once: true })
      })
      const cdp = new Cdp(socket)
      if (showChrome) await cdp.call('Page.bringToFront')
      return { cdp, signal: stop.signal }
    } catch {
      await wait(400, stop.signal)
    }
  }
  throw new Error('Chrome did not open a controllable page')
}

function close(byUser = false): ZillowStatus {
  if (byUser) stopRequested = true
  running?.stop.abort()
  running?.child.kill()
  return status()
}

/**
 * Zillow's robots.txt, read once and reused for a day (it changes rarely), so starting a run does not wait for it.
 * Every location page is still checked against these rules before it is opened (in memory, no request).
 */
const ROBOTS_MAX_AGE_MS = 24 * 60 * 60 * 1000
let robotsCache: { at: number; rules: ReturnType<typeof robotsParser> } | null = null
async function robotsRules() {
  if (robotsCache && Date.now() - robotsCache.at < ROBOTS_MAX_AGE_MS) return robotsCache.rules
  const robotsUrl = `${ZILLOW_URL}robots.txt`
  const robots = await desktopHttp.get(robotsUrl, { maxBytes: 500_000, timeoutMs: 15000 })
  if (robots.status !== 200) {
    // Keep using the last rules read if Zillow does not answer now.
    if (robotsCache) return robotsCache.rules
    throw new Error('Zillow robots.txt is unavailable; the run was not started.')
  }
  robotsCache = { at: Date.now(), rules: robotsParser(robotsUrl, robots.body) }
  return robotsCache.rules
}

type PageRead ={ text: string; found: string; cards: { href: string; text: string }[] }

const READ_PAGE = `(() => ({
  text: document.body ? document.body.innerText.slice(0, 20000) : '',
  found: ((document.body && document.body.innerText.match(/[\\d,]+ agents? found/i)) || [''])[0],
  cards: [...document.querySelectorAll('a[href*="/profile/"]')].map((a) => ({ href: a.href, text: a.innerText })),
}))()`

const PAGER = `document.querySelector('nav[aria-label="Agent pages"]')`

/**
 * Scrolls down the results list in steps, the way a person reads it, and stops as soon as Zillow's page numbers
 * (the "Agent pages" pager under the list) are in view, not at the end of the page. Without a pager (one page of
 * results) it stops when the last agent card is in view.
 */
async function scrollToPager(cdp: Cdp, signal: AbortSignal) {
  for (let step = 0; step < 20; step++) {
    const reached = await cdp
      .evaluate<boolean>(
        `(() => {
          const target = ${PAGER} || [...document.querySelectorAll('a[href*="/profile/"]')].pop();
          if (!target) return true;
          const top = target.getBoundingClientRect().top;
          if (top < window.innerHeight * 0.85) return true;
          window.scrollBy(0, Math.min(Math.round(window.innerHeight * 0.6), Math.round(top - window.innerHeight * 0.6)));
          return window.innerHeight + window.scrollY >= document.body.scrollHeight - 4;
        })()`,
      )
      .catch(() => true)
    await wait(600, signal)
    if (reached) break
  }
}

/** Whether the results page has a next page: Zillow's Next page button is there and not disabled. */
const HAS_NEXT_PAGE = `(() => { const next = document.querySelector('nav[aria-label="Agent pages"] button[title="Next page"]'); return Boolean(next && !next.disabled) })()`

/** The address of one results page of a location: page 1 is the location's address, later pages add ?page=N. */
const resultsPageUrl = (locationUrl: string, page: number) => (page === 1 ? locationUrl : `${locationUrl}?page=${page}`)

/**
 * Opens a later results page by its address (…/abbeville-al/?page=2), not with Zillow's Next page button. Returns the
 * page once its cards differ from the previous page's, or the check page.
 */
async function openResultsPage(cdp: Cdp, url: string, previousFirst: string, signal: AbortSignal) {
  await cdp.call('Page.navigate', { url })
  const started = Date.now()
  await wait(PAGE_SETTLE_MS, signal)
  while (Date.now() - started < PAGE_TIMEOUT_MS) {
    const page = await cdp.evaluate<PageRead>(READ_PAGE).catch(() => null)
    if (page) {
      const kind = classifyZillowResultsPage(page.text, page.cards.length)
      if (kind === 'check') return { kind, page }
      if (kind === 'agents' && page.cards[0]?.href !== previousFirst) return { kind, page }
    }
    await wait(PAGE_RECHECK_MS, signal)
  }
  return { kind: 'unknown' as const, page: null }
}

/** Waits for a location page to show agents, the no-results message, or Zillow's check page. */
async function readLocationPage(cdp: Cdp, url: string, signal: AbortSignal) {
  await cdp.call('Page.navigate', { url })
  const started = Date.now()
  let last: PageRead = { text: '', found: '', cards: [] }
  await wait(PAGE_SETTLE_MS, signal)
  while (Date.now() - started < PAGE_TIMEOUT_MS) {
    try {
      last = await cdp.evaluate<PageRead>(READ_PAGE)
    } catch {
      /* The page is still loading. */
    }
    const kind = classifyZillowResultsPage(last.text, last.cards.length)
    if (kind !== 'unknown') return { kind, page: last }
    await wait(PAGE_RECHECK_MS, signal)
  }
  return { kind: 'unknown' as const, page: last }
}

type ZillowTiming = { pagePauseSec: number; locationPauseSec: number }

async function scrape(store: CoverageStore, runId: string, showChrome: boolean, timing: ZillowTiming) {
  stopRequested = false
  const locations = store.pending(runId)
  const summary = store.summary(runId)
  progress = {
    runId,
    state: 'running',
    total: summary?.total ?? locations.length,
    checked: (summary?.completed ?? 0) + (summary?.inaccessible ?? 0),
    withAgents: 0,
    noAgents: 0,
    inaccessible: summary?.inaccessible ?? 0,
    cardsRead: 0,
    agents: store.agentCount(runId),
    current: '',
    message: 'Opening Zillow…',
  }
  broadcast()
  const update = (next: Partial<ZillowScrapeProgress>) => {
    progress = { ...progress!, ...next }
    broadcast()
  }

  let connection: Awaited<ReturnType<typeof launch>> | null = null
  try {
    const rules = await robotsRules()

    connection = await launch(showChrome)
    const { cdp, signal } = connection

    for (const [index, location] of locations.entries()) {
      const label = zillowLocationLabel(location)
      const url = zillowAgentDirectoryUrl(location)
      update({ current: label })
      if (!rules.isAllowed(url, AGENT)) {
        store.mark(runId, location.key, 'inaccessible', 'Zillow robots.txt disallows this page')
        update({ checked: progress!.checked + 1, inaccessible: progress!.inaccessible + 1 })
        continue
      }
      if (index > 0) {
        update({ message: `Waiting about ${timing.locationPauseSec} seconds before ${label}…` })
        await wait(zillowPauseMs(timing.locationPauseSec, ZILLOW_TIMING_LIMITS.locationPauseSec[0]), signal)
      }
      update({ message: `Checking ${label}…` })
      const { kind, page } = await readLocationPage(cdp, url, signal)
      if (kind === 'check') {
        update({
          state: 'blocked',
          message: `Zillow showed a check page at ${label}. The run stopped there; ${(progress!.total - progress!.checked).toLocaleString()} locations are still pending.`,
        })
        return
      }
      if (kind === 'none') {
        store.mark(runId, location.key, 'completed', 'No agents listed')
        update({ checked: progress!.checked + 1, noAgents: progress!.noAgents + 1 })
        continue
      }
      if (kind === 'unknown') {
        store.mark(runId, location.key, 'inaccessible', 'The page showed neither agents nor a no-results message')
        update({ checked: progress!.checked + 1, inaccessible: progress!.inaccessible + 1 })
        continue
      }
      // Read every results page: scroll down the list, save its agents, then Next page until the last one.
      const found = Number(page.found.replace(/[^\d]/g, '')) || 0
      const pages = Math.min(MAX_RESULTS_PAGES, Math.max(1, Math.ceil(found / AGENTS_PER_PAGE)))
      const seen = new Set<string>()
      let current: PageRead = page
      let pageNumber = 1
      let blocked = false
      let incomplete = ''
      for (;;) {
        update({ current: label, message: `Reading ${label}, results page ${pageNumber} of ${pages}…` })
        await scrollToPager(cdp, signal)
        const cards = new Map<string, ZillowAgentCard>()
        for (const item of current.cards) {
          const card = parseZillowAgentCard(item.text, item.href)
          if (card && !seen.has(card.profileUrl) && !cards.has(card.profileUrl)) cards.set(card.profileUrl, card)
        }
        for (const key of cards.keys()) seen.add(key)
        store.saveCards(runId, location.key, [...cards.values()])
        update({ cardsRead: progress!.cardsRead + cards.size, agents: store.agentCount(runId) })
        if (pageNumber >= MAX_RESULTS_PAGES) {
          incomplete = `stopped at the ${MAX_RESULTS_PAGES}-page limit`
          break
        }
        // Last page: Zillow's Next page button is disabled, or there is no pager.
        const hasNext = await cdp.evaluate<boolean>(HAS_NEXT_PAGE).catch(() => false)
        if (!hasNext) break
        update({ message: `Read ${label} results page ${pageNumber} of ${pages}; waiting about ${timing.pagePauseSec} seconds before the next page…` })
        await wait(zillowPauseMs(timing.pagePauseSec, ZILLOW_TIMING_LIMITS.pagePauseSec[0]), signal)
        const next = await openResultsPage(cdp, resultsPageUrl(url, pageNumber + 1), current.cards[0]?.href ?? '', signal)
        if (next.kind === 'check') {
          blocked = true
          break
        }
        if (next.kind === 'unknown' || !next.page) {
          incomplete = `results page ${pageNumber + 1} did not load`
          break
        }
        current = next.page
        pageNumber++
      }
      if (blocked) {
        update({
          state: 'blocked',
          message: `Zillow showed a check page at ${label} (results page ${pageNumber + 1}). The run stopped there; the agents read so far are saved, and ${(progress!.total - progress!.checked).toLocaleString()} locations are still pending.`,
        })
        return
      }
      store.mark(
        runId,
        location.key,
        'completed',
        `${page.found || 'Agents found'}; ${seen.size} agents read from ${pageNumber} results ${pageNumber === 1 ? 'page' : 'pages'}${incomplete ? ` (${incomplete})` : ''}`,
      )
      update({ checked: progress!.checked + 1, withAgents: progress!.withAgents + 1 })
    }
    update({ state: 'done', current: '', message: 'Every selected location was checked.' })
    close()
  } catch (error) {
    const stopped = stopRequested
    update({
      state: stopped ? 'stopped' : 'failed',
      current: '',
      message: stopped ? 'Stopped. The locations not checked yet stay pending.' : String(error).replace(/^Error:\s*/, ''),
    })
    if (!stopped) close()
  } finally {
    connection?.cdp.close()
  }
}

export function registerZillowIpc(readPreferences: () => Promise<DesktopPreferences>, store: CoverageStore) {
  const owner = (event: Electron.IpcMainInvokeEvent) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
  }
  ipcMain.handle('leadsghr:zillow:launch', async (event, input: unknown) => {
    owner(event)
    const { runId } = zillowScrapeStartSchema.parse(input)
    if (running) throw new Error('Zillow is already running. Select Stop first.')
    if (!store.summary(runId)) throw new Error('That coverage run was not found.')
    const preferences = await readPreferences()
    void scrape(store, runId, preferences.zillowShowChrome, {
      pagePauseSec: preferences.zillowPagePauseSec,
      locationPauseSec: preferences.zillowLocationPauseSec,
    })
    return status()
  })
  ipcMain.handle('leadsghr:zillow:close', (event) => {
    owner(event)
    return close(true)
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
