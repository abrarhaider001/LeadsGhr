import { z } from 'zod'

/*
 * Zillow Scraper geographic coverage. The inventory (packages/app/data/us-coverage.json, built from US Census
 * reference files by scripts/build-us-coverage.mjs) lists, for the 50 states and DC, every county and
 * county-equivalent, every incorporated place and CDP, every active town/township government that is not a place,
 * and every ZIP Code Tabulation Area. A coverage run tracks each selected location as pending, completed, or
 * inaccessible (with the reason), so coverage is always reported from what was actually checked.
 */

/**
 * Zillow Scraper pauses (Settings → Preferences → Zillow), in seconds: [lowest, highest] and the default. Each pause
 * varies at random by up to a quarter either way, never below the lowest value. Zillow shows its Press & Hold check
 * page quickly when pages are opened fast, so the defaults are slow.
 */
export const ZILLOW_TIMING_LIMITS = {
  pagePauseSec: [10, 120],
  locationPauseSec: [15, 300],
} as const
export const ZILLOW_TIMING_DEFAULTS = { pagePauseSec: 20, locationPauseSec: 30 } as const

/** A pause of about `seconds` (±25%, at least `lowest`), in milliseconds. */
export function zillowPauseMs(seconds: number, lowest: number): number {
  return Math.round(Math.max(lowest, seconds * (0.75 + Math.random() * 0.5)) * 1000)
}

export const ZILLOW_LOCATION_KINDS = ['county', 'place', 'subdivision', 'zip'] as const
export type ZillowLocationKind = (typeof ZILLOW_LOCATION_KINDS)[number]
export const ZILLOW_KIND_LABELS: Record<ZillowLocationKind, string> = {
  county: 'Counties',
  place: 'Cities, towns, villages, boroughs & CDPs',
  subdivision: 'Towns & townships',
  zip: 'ZIP codes',
}

export const ZILLOW_COVERAGE_STATUSES = ['pending', 'completed', 'inaccessible'] as const
export type ZillowCoverageStatus = (typeof ZILLOW_COVERAGE_STATUSES)[number]

/** One location as stored in a coverage run. The key is `<state abbreviation>|<kind>|<name>`. */
export const zillowLocationSchema = z.object({
  key: z.string().min(5).max(200),
  state: z.string().length(2),
  kind: z.enum(ZILLOW_LOCATION_KINDS),
  name: z.string().min(1).max(160),
})
export type ZillowLocation = z.infer<typeof zillowLocationSchema>

export const zillowLocationKey = (state: string, kind: ZillowLocationKind, name: string) => `${state}|${kind}|${name}`

export function parseZillowLocationKey(key: string): ZillowLocation | null {
  const [state, kind, ...rest] = key.split('|')
  const name = rest.join('|')
  const parsed = zillowLocationSchema.safeParse({ key, state, kind, name })
  return parsed.success ? parsed.data : null
}

/** Starting a coverage run: the selected locations (at most the whole inventory). */
export const zillowCoverageStartSchema = z.object({
  keys: z.array(z.string().min(5).max(200)).min(1).max(120_000),
})

export type ZillowCoverageCounts = { total: number; pending: number; completed: number; inaccessible: number }

export type ZillowCoverageSummary = ZillowCoverageCounts & {
  runId: string
  createdAt: string
  byState: (ZillowCoverageCounts & { state: string })[]
  byKind: (ZillowCoverageCounts & { kind: ZillowLocationKind })[]
  /** Inaccessible locations with their reasons (the first ones), so gaps are visible. */
  gaps: { key: string; reason: string }[]
}

/**
 * How much of a run has been checked, worded so it never claims full coverage unless every location in the run was
 * checked (completed or inaccessible), and never claims full success while any location is inaccessible.
 */
export function describeZillowCoverage(counts: ZillowCoverageCounts): string {
  const checked = counts.completed + counts.inaccessible
  if (!counts.total) return 'No locations selected.'
  const percent = Math.floor((checked / counts.total) * 1000) / 10
  if (checked < counts.total)
    return `${checked.toLocaleString()} of ${counts.total.toLocaleString()} locations checked (${percent}%). Coverage is not complete: ${counts.pending.toLocaleString()} pending${counts.inaccessible ? `, ${counts.inaccessible.toLocaleString()} inaccessible` : ''}.`
  if (counts.inaccessible)
    return `All ${counts.total.toLocaleString()} locations were checked, but ${counts.inaccessible.toLocaleString()} were inaccessible; they are coverage gaps.`
  return `All ${counts.total.toLocaleString()} selected locations were checked.`
}

/*
 * Zillow agent directory (Zillow Scraper steps 1–3). Each location has a public agent page,
 * https://www.zillow.com/professionals/real-estate-agent-reviews/<slug>/, where the slug is the place name and state
 * (`abbeville-al`) or the ZIP code (`35116`). Typing in Zillow's search box is not used: the page is opened by address.
 */

export const ZILLOW_AGENT_DIRECTORY = 'https://www.zillow.com/professionals/real-estate-agent-reviews/'

/**
 * The place name Zillow knows, without the Census type word: "Abbeville city" → "Abbeville", "Abanda CDP" →
 * "Abanda", "Adams township" → "Adams", "Nashville-Davidson metropolitan government (balance)" → "Nashville-Davidson".
 * Census names end with lowercase type words (and CDP); real names start each word with a capital.
 */
export function zillowPlaceName(name: string): string {
  const words = name.trim().split(/\s+/)
  while (words.length > 1 && /^(?:CDP|\(balance\)|[a-z()]+)$/.test(words[words.length - 1]!)) words.pop()
  return words.join(' ')
}

/** The agent-directory address of one location of the inventory. */
export function zillowAgentDirectoryUrl(location: Pick<ZillowLocation, 'state' | 'kind' | 'name'>): string {
  if (location.kind === 'zip') return `${ZILLOW_AGENT_DIRECTORY}${location.name}/`
  const slug = zillowPlaceName(location.name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `${ZILLOW_AGENT_DIRECTORY}${slug}-${location.state.toLowerCase()}/`
}

/** One agent (or team) card from a results page, as Zillow shows it in the list. */
export type ZillowAgentCard = {
  profileUrl: string
  name: string
  brokerage: string
  team: boolean
  /** 0–5, or null when the card says No reviews. */
  rating: number | null
  reviews: number
  priceRange: string
  /** Sales in the last 12 months (team sales for a team). */
  salesLast12Months: number
  /** Sales in the searched location. */
  salesInLocation: number
}

const leadingCount = (line: string | undefined) => {
  const match = line?.match(/^([\d,]+)/)
  return match ? Number(match[1]!.replace(/,/g, '')) : 0
}

/**
 * Reads one card's visible text (its lines, as Zillow shows them) into fields. Returns null when the text is not an
 * agent card (for example the "Connect with a local agent" advert, which has no profile link).
 */
export function parseZillowAgentCard(text: string, href: string): ZillowAgentCard | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.hostname !== 'www.zillow.com' || !url.pathname.startsWith('/profile/')) return null
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const team = lines[0] === 'Status:' && lines[1] === 'TEAM'
  let rating: number | null = null
  let reviews = 0
  const rest: string[] = []
  for (let index = team ? 2 : 0; index < lines.length; index++) {
    const line = lines[index]!
    if (/^\d(?:\.\d)?$/.test(line) && lines[index + 1] === 'stars') {
      rating = Number(line)
      const total = lines[index + 2]?.match(/^\(([\d,]+)\)$/)
      if (total) reviews = Number(total[1]!.replace(/,/g, ''))
      index += total ? 2 : 1
    } else if (line !== 'No reviews') rest.push(line)
  }
  const isMetric = (line: string) => /price range$|sales? last 12 months$|sales? in .+$/i.test(line)
  const [name = '', brokerage = ''] = rest.filter((line) => !isMetric(line))
  if (!name) return null
  const price = rest.find((line) => /price range$/i.test(line)) ?? ''
  return {
    profileUrl: `https://www.zillow.com${url.pathname.replace(/\/+$/, '')}`,
    name,
    brokerage,
    team,
    rating,
    reviews,
    priceRange: /^No recent/i.test(price) ? '' : price.replace(/\s*(?:team )?price range$/i, ''),
    salesLast12Months: leadingCount(rest.find((line) => /sales? last 12 months$/i.test(line))),
    salesInLocation: leadingCount(rest.find((line) => /sales? in .+$/i.test(line) && !/last 12 months/i.test(line))),
  }
}

/** What one results page shows (read in Chrome, then classified here). */
export type ZillowResultsPage = 'agents' | 'none' | 'check' | 'unknown'

/**
 * Classifies a page from its visible text: Zillow's check page (press & hold, captcha, access denied), the
 * "Sorry, we couldn't find anyone" page (no agents in that location), or a page of agents.
 */
export function classifyZillowResultsPage(text: string, cards: number): ZillowResultsPage {
  if (/press\s*&\s*hold|captcha|access to this page has been denied|unusual (?:traffic|activity)/i.test(text))
    return 'check'
  if (/couldn[’']t find anyone/i.test(text)) return 'none'
  if (cards > 0) return 'agents'
  return 'unknown'
}

/** Progress of the running Zillow Scraper, sent to the page while it runs. */
export type ZillowScrapeProgress = {
  runId: string
  /** waiting: sent to LeadsGhr Zillow, not started there yet. */
  state: 'waiting' | 'running' | 'done' | 'stopped' | 'blocked' | 'failed'
  total: number
  checked: number
  withAgents: number
  noAgents: number
  inaccessible: number
  /** Agent cards read in this run (an agent seen in two locations counts twice). */
  cardsRead: number
  /** Different agents saved so far in this run. */
  agents: number
  current: string
  message: string
}

/** One saved agent as shown in the Zillow results table and the CSV export. */
export type ZillowAgentRow = ZillowAgentCard & {
  id: string
  /** The locations of the run the agent was listed in ("Abbeville, AL", "ZIP 35116, AL"). */
  locations: string[]
  seenAt: string
}

/** How a location is named on the page: "Abbeville, AL" or "ZIP 35116, AL". */
export const zillowLocationLabel = (location: Pick<ZillowLocation, 'state' | 'kind' | 'name'>) =>
  location.kind === 'zip' ? `ZIP ${location.name}, ${location.state}` : `${zillowPlaceName(location.name)}, ${location.state}`

/** Starting the scraper for a coverage run. */
export const zillowScrapeStartSchema = z.object({ runId: z.string().uuid() })

/*
 * LeadsGhr Zillow (apps/zillow-extension) and the desktop app exchange files in the extension's data folder,
 * C:\LeadsGhr\extensions\leadsghr-zillow\data, like LeadsGhr Scraper:
 *   jobs.json                      desktop  the saved jobs, newest first (each one a coverage run's locations)
 *   progress/<jobId>.json          extension  where the job is and why it stopped
 *   results/<jobId>/<index>.json   extension  one location: its outcome and the agent cards read, page by page
 */
export const ZILLOW_EXT_FORMAT_VERSION = 1
export const ZILLOW_JOBS_FILE = 'jobs.json'
export const ZILLOW_MAX_JOBS = 50
export const zillowProgressFile = (jobId: string) => `progress/${jobId}.json`
export const zillowResultFile = (index: number) => `${String(index).padStart(6, '0')}.json`

const zillowTimingSchema = z.object({
  pagePauseSec: z.number().min(ZILLOW_TIMING_LIMITS.pagePauseSec[0]).max(ZILLOW_TIMING_LIMITS.pagePauseSec[1]),
  locationPauseSec: z
    .number()
    .min(ZILLOW_TIMING_LIMITS.locationPauseSec[0])
    .max(ZILLOW_TIMING_LIMITS.locationPauseSec[1]),
})

export const zillowJobSchema = z.object({
  version: z.literal(ZILLOW_EXT_FORMAT_VERSION),
  id: z.string().uuid(),
  runId: z.string().uuid(),
  createdAt: z.string(),
  title: z.string().max(200),
  locations: z
    .array(
      z.object({
        index: z.number().int().min(0),
        key: z.string().min(5).max(200),
        label: z.string().max(200),
        url: z.string().url().startsWith(ZILLOW_AGENT_DIRECTORY),
      }),
    )
    .min(1)
    .max(120_000),
  pacing: zillowTimingSchema,
})
export type ZillowJob = z.infer<typeof zillowJobSchema>

export const zillowJobListSchema = z.object({
  version: z.literal(ZILLOW_EXT_FORMAT_VERSION),
  jobs: z.array(zillowJobSchema).max(ZILLOW_MAX_JOBS),
})
export type ZillowJobList = z.infer<typeof zillowJobListSchema>

/** The jobs in a jobs.json file (anything unreadable is left out). */
export function readZillowJobs(value: unknown): ZillowJob[] {
  const list = z.object({ jobs: z.array(z.unknown()) }).safeParse(value)
  if (!list.success) return []
  return list.data.jobs.flatMap((item) => {
    const job = zillowJobSchema.safeParse(item)
    return job.success ? [job.data] : []
  })
}

export const ZILLOW_EXT_STATES = ['running', 'waiting', 'paused', 'stopped', 'blocked', 'finished'] as const
export const zillowExtProgressSchema = z.object({
  version: z.literal(ZILLOW_EXT_FORMAT_VERSION),
  jobId: z.string().uuid(),
  state: z.enum(ZILLOW_EXT_STATES),
  /** Index of the location being read (or next), and how many locations the job has. */
  current: z.number().int().min(0),
  total: z.number().int().min(0),
  message: z.string().max(500),
  updatedAt: z.string(),
})
export type ZillowExtProgress = z.infer<typeof zillowExtProgressSchema>

export const zillowAgentCardSchema = z.object({
  profileUrl: z.string().url().startsWith('https://www.zillow.com/profile/'),
  name: z.string().min(1).max(200),
  brokerage: z.string().max(200),
  team: z.boolean(),
  rating: z.number().min(0).max(5).nullable(),
  reviews: z.number().int().min(0),
  priceRange: z.string().max(80),
  salesLast12Months: z.number().int().min(0),
  salesInLocation: z.number().int().min(0),
})

/**
 * One location's result. outcome: agents (cards read), none ("Sorry, we couldn't find anyone"), blocked (Zillow's
 * check page; the location stays pending), unknown (the page showed neither). complete: every results page was read
 * (or the location had none).
 */
export const zillowExtResultSchema = z.object({
  version: z.literal(ZILLOW_EXT_FORMAT_VERSION),
  jobId: z.string().uuid(),
  index: z.number().int().min(0),
  key: z.string().min(5).max(200),
  outcome: z.enum(['agents', 'none', 'blocked', 'unknown']),
  found: z.string().max(80),
  pages: z.number().int().min(0),
  complete: z.boolean(),
  updatedAt: z.string(),
  cards: z.array(zillowAgentCardSchema).max(5000),
})
export type ZillowExtResult = z.infer<typeof zillowExtResultSchema>

/** Jobs removed from LeadsGhr Zillow's list (written by the extension); the desktop keeps their runs and agents. */
export const ZILLOW_REMOVED_FILE = 'jobs-removed.json'
export const zillowRemovedJobsSchema = z.object({ version: z.literal(ZILLOW_EXT_FORMAT_VERSION), ids: z.array(z.string().uuid()).max(500) })

/** The jobs of jobs.json that were not removed in the extension. */
export function visibleZillowJobs(list: unknown, removed: unknown): ZillowJob[] {
  const parsed = zillowRemovedJobsSchema.safeParse(removed)
  const gone = new Set(parsed.success ? parsed.data.ids : [])
  return readZillowJobs(list).filter((job) => !gone.has(job.id))
}

/** One Zillow job for the Zillow Scraper page's Jobs table. */
export type ZillowJobSummary = {
  jobId: string
  runId: string
  title: string
  createdAt: string
  locations: number
  /** Locations checked (completed or inaccessible). */
  locationsDone: number
  state: ZillowExtProgress['state'] | 'not-started'
  message: string
  /** Different agents saved for the job's run. */
  agents: number
}
