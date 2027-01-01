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
  profilePauseSec: [5, 120],
  /** Profile tabs the desktop app reads at the same time (its own Chrome). Above 4, Zillow's check page appears after a few batches. */
  profileWorkers: [1, 4],
} as const
export const ZILLOW_TIMING_DEFAULTS = { pagePauseSec: 20, locationPauseSec: 30, profilePauseSec: 10, profileWorkers: 2 } as const

/** Saved settings from when 8 tabs were allowed: 5–8 become 4, the new highest. Values already in range stay. */
export function clampZillowProfileWorkers(value: unknown): unknown {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value
  const [low, high] = ZILLOW_TIMING_LIMITS.profileWorkers
  return Math.min(high, Math.max(low, Math.round(value)))
}

/**
 * Who opens agents' profiles (owner's choice, 2026-11-29: these two only). python: the Python script installed with
 * LeadsGhr Zillow, run by the desktop app in a terminal, opens Chrome with a batch of profiles at a time and reads
 * them once loaded. after-each-page: the extension, in its own tab, after each results page.
 */
export const ZILLOW_PROFILE_MODES = ['python', 'after-each-page'] as const
export type ZillowProfileMode = (typeof ZILLOW_PROFILE_MODES)[number]
export const ZILLOW_PROFILE_MODE_LABELS: Record<ZillowProfileMode, string> = {
  python: 'With the Python script (batches)',
  'after-each-page': 'In the extension, after each page',
}
/**
 * Earlier versions also had "desktop" (the app's own worker tabs), "after-location", and "off". Saved preferences,
 * settings files, and jobs that still hold them are read as their nearest current option.
 */
export function upgradeZillowProfileMode(value: unknown): ZillowProfileMode {
  if (value === 'after-each-page' || value === 'after-location') return 'after-each-page'
  return 'python'
}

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

/**
 * Zillow's agent directory lists 15 agents a page and only 25 pages of one search. Page 26 is page 25 again, so one
 * search stops at 375 agents even when the page says more were found (Montgomery, AL: 1,942 found, page 26 repeated
 * page 25, checked 2026-12-20). A location past that is searched again with Zillow's own public filters: agent name,
 * price range, specialty, and language. Those are the same filters the directory page puts in the address
 * (`name`, `priceRange`, `specialties`, `languages`).
 */
export const ZILLOW_DIRECTORY_PAGE_CAP = 25
export const ZILLOW_AGENTS_PER_PAGE = 15
export const ZILLOW_SEARCH_CAP = ZILLOW_DIRECTORY_PAGE_CAP * ZILLOW_AGENTS_PER_PAGE
/** One location stops queuing further narrower searches after this many, so a bug cannot run forever. */
export const ZILLOW_MAX_FOLLOW_UPS = 8_000
/** Cards and profiles kept for one location. Past this, the location is saved as finished with what was read. */
export const ZILLOW_RESULT_CARD_MAX = 80_000

/** Specialty keys from Zillow's directory filter (an agent must list the specialty). */
export const ZILLOW_SPECIALTIES = [
  'first-time-home-buyers',
  'investment-properties',
  'rentals',
  'military-or-veterans',
  'luxury-homes',
  'new-construction',
  'property-management',
  'senior-communities',
  'relocation',
  'foreclosure',
  'lot-or-land',
  'vacation-short-term-rentals',
] as const

/** Language keys from Zillow's directory filter. */
export const ZILLOW_LANGUAGES = [
  'american-sign-language',
  'arabic',
  'bengali',
  'cantonese',
  'farsi',
  'french',
  'german',
  'greek',
  'haitian-creole',
  'hebrew',
  'hindi',
  'hungarian',
  'italian',
  'japanese',
  'korean',
  'mandarin',
  'polish',
  'portuguese',
  'russian',
  'spanish',
  'filipino',
  'thai',
  'turkish',
  'ukrainian',
  'vietnamese',
] as const

/**
 * Price bands on Zillow's slider. The directory keeps an agent whose price range overlaps the band, so a wide range
 * still appears in several bands. The high band is the one that stays small enough to read in full.
 */
export const ZILLOW_PRICE_BANDS = [
  [0, 100_000],
  [100_000, 300_000],
  [300_000, 600_000],
  [600_000, 1_000_000],
  [1_000_000, 500_000_000],
] as const

const ZILLOW_NAME_STOP = new Set([
  'the', 'and', 'for', 'real', 'estate', 'group', 'team', 'teams', 'realty', 'properties', 'property', 'company',
  'companies', 'inc', 'llc', 'llp', 'plc', 'associates', 'association', 'homes', 'home', 'broker', 'brokers',
  'brokerage', 'agency', 'agents', 'agent', 'services', 'service', 'residential', 'commercial', 'international',
  'realtors', 'realtor', 'partners', 'partner', 'consulting', 'homeservices', 'iii',
])

/** The "1,942 agents found" count Zillow prints on a directory page, or null when that line is not in the text. */
export function zillowListedAgents(text: string): number | null {
  const match = text.match(/([\d,]+)\s+agents?\s+found/i)
  if (!match?.[1]) return null
  const value = Number(match[1].replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

/**
 * True when this one directory search reached Zillow's last page and Zillow says more agents match than that page
 * can show. A search that ends earlier, or whose own count fits in 25 pages, is not capped.
 */
export function zillowSearchHitCap(pagesRead: number, listed: number | null): boolean {
  if (pagesRead < ZILLOW_DIRECTORY_PAGE_CAP) return false
  if (listed != null && listed <= ZILLOW_SEARCH_CAP) return false
  return true
}

/** Name words worth searching. Initials and brokerage words ("Team", "Realty") are left out. */
export function zillowNameTokens(name: string): string[] {
  const tokens = name
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z]+/)
    .filter((token) => token.length >= 3 && !ZILLOW_NAME_STOP.has(token))
  return [...new Set(tokens)]
}

/** The directory address without `page`, so two pages of one search count as one search. */
export function zillowDirectorySliceKey(url: string): string {
  const parsed = new URL(url)
  parsed.searchParams.delete('page')
  parsed.searchParams.sort()
  return parsed.toString()
}

/** Page 1 is the slice address itself. Later pages add `page`. */
export function zillowDirectoryPageUrl(sliceUrl: string, page: number): string {
  const parsed = new URL(zillowDirectorySliceKey(sliceUrl))
  if (page > 1) parsed.searchParams.set('page', String(page))
  return parsed.toString()
}

/** Short label for a narrower search, for the status line. The full list has no filter. */
export function zillowDirectorySliceLabel(sliceUrl: string): string {
  const query = new URL(sliceUrl).searchParams
  const parts: string[] = []
  const name = query.get('name')
  const specialty = query.get('specialties')
  const language = query.get('languages')
  const price = query.get('priceRange')
  if (name) parts.push(`name "${name}"`)
  if (specialty) parts.push(specialty)
  if (language) parts.push(language)
  if (price) parts.push(`price ${price.replace(',', '–')}`)
  return parts.join(', ') || 'the full list'
}

type ZillowDirectoryFilter = {
  name?: string
  specialty?: string
  language?: string
  priceMin?: number
  priceMax?: number
}

function zillowFilterUrl(locationUrl: string, filter: ZillowDirectoryFilter): string {
  const parsed = new URL(locationUrl)
  parsed.search = ''
  if (filter.name) parsed.searchParams.set('name', filter.name)
  if (filter.specialty) parsed.searchParams.set('specialties', filter.specialty)
  if (filter.language) parsed.searchParams.set('languages', filter.language)
  if (filter.priceMin != null && filter.priceMax != null)
    parsed.searchParams.set('priceRange', `${filter.priceMin},${filter.priceMax}`)
  parsed.searchParams.sort()
  return parsed.toString()
}

function zillowSliceFilter(sliceUrl: string): ZillowDirectoryFilter {
  const query = new URL(sliceUrl).searchParams
  const [min, max] = query.get('priceRange')?.split(',') ?? []
  const priceMin = min ? Number(min) : undefined
  const priceMax = max ? Number(max) : undefined
  return {
    name: query.get('name') || undefined,
    specialty: query.get('specialties') || undefined,
    language: query.get('languages') || undefined,
    priceMin: priceMin != null && Number.isFinite(priceMin) ? priceMin : undefined,
    priceMax: priceMax != null && Number.isFinite(priceMax) ? priceMax : undefined,
  }
}

/**
 * The next public searches for a location whose full list does not fit in one Zillow search. Name words from agents
 * already read come first (a new agent adds new names). The full list, once it hits the cap, also adds price,
 * specialty, and language searches. A name search that itself hits the cap is split by price and specialty. Searches
 * already queued are left out.
 */
export function zillowFollowUpUrls(
  locationUrl: string,
  sliceUrl: string,
  sliceCapped: boolean,
  names: string[],
  already: ReadonlySet<string>,
): string[] {
  const filter = zillowSliceFilter(sliceUrl)
  const narrowed = Boolean(filter.specialty || filter.language || filter.priceMin != null)
  const fullList = !filter.name && !narrowed
  const urls: string[] = []
  const add = (next: ZillowDirectoryFilter) => {
    const url = zillowFilterUrl(locationUrl, next)
    if (already.has(url) || urls.includes(url)) return
    urls.push(url)
  }
  for (const name of names) for (const token of zillowNameTokens(name)) add({ name: token })
  if (sliceCapped && fullList) {
    for (const [priceMin, priceMax] of ZILLOW_PRICE_BANDS) add({ priceMin, priceMax })
    for (const specialty of ZILLOW_SPECIALTIES) add({ specialty })
    for (const language of ZILLOW_LANGUAGES) add({ language })
  }
  if (sliceCapped && filter.name && !narrowed) {
    for (const [priceMin, priceMax] of ZILLOW_PRICE_BANDS) add({ name: filter.name, priceMin, priceMax })
    for (const specialty of ZILLOW_SPECIALTIES) add({ name: filter.name, specialty })
  }
  return urls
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
  /** Profile reading in the desktop app's worker tabs (profile mode "desktop"). */
  profiles?: ZillowProfileWorkStatus
  current: string
  message: string
}

/** One saved agent as shown in the Zillow results table and the CSV export. */
export type ZillowAgentRow = ZillowAgentCard & {
  /** The profile's summary, once LeadsGhr Zillow has read the agent's profile (null until then). */
  profile: Omit<ZillowAgentProfile, 'profileUrl'> | null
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
 *   results/<jobId>/read.json      desktop    profiles the app has saved, and how many of those have no email
 */
export const ZILLOW_EXT_FORMAT_VERSION = 1
export const ZILLOW_JOBS_FILE = 'jobs.json'
export const ZILLOW_MAX_JOBS = 50
export const zillowProgressFile = (jobId: string) => `progress/${jobId}.json`
export const zillowResultFile = (index: number) => `${String(index).padStart(6, '0')}.json`
/** Written by the desktop app so the extension can show profiles it did not read itself (Python mode). */
export const zillowReadFile = (jobId: string) => `results/${jobId}/read.json`
export const zillowReadStatsSchema = z.object({
  version: z.literal(ZILLOW_EXT_FORMAT_VERSION),
  /** Every saved listing occurrence; the same agent may be listed in more than one location. */
  listings: z.number().int().min(0).optional(),
  /** Different Zillow profile links in this run. */
  agents: z.number().int().min(0).optional(),
  /** Listing occurrences beyond the first occurrence of each agent. */
  duplicates: z.number().int().min(0).optional(),
  profiles: z.number().int().min(0),
  /** A profile was read and its public profile contains an email address. */
  withEmail: z.number().int().min(0).optional(),
  withoutEmail: z.number().int().min(0),
  /** Agents whose public profile has not been read yet. They are not counted as having no email. */
  queued: z.number().int().min(0).optional(),
})
export type ZillowReadStats = z.infer<typeof zillowReadStatsSchema>

const zillowTimingSchema = z.object({
  pagePauseSec: z.number().min(ZILLOW_TIMING_LIMITS.pagePauseSec[0]).max(ZILLOW_TIMING_LIMITS.pagePauseSec[1]),
  locationPauseSec: z
    .number()
    .min(ZILLOW_TIMING_LIMITS.locationPauseSec[0])
    .max(ZILLOW_TIMING_LIMITS.locationPauseSec[1]),
  // Jobs sent before agent profiles existed have neither: they read profiles after each page, 10 seconds apart.
  profileMode: z.preprocess((value) => (value === undefined ? value : upgradeZillowProfileMode(value)), z.enum(ZILLOW_PROFILE_MODES)).default('after-each-page'),
  profilePauseSec: z
    .number()
    .min(ZILLOW_TIMING_LIMITS.profilePauseSec[0])
    .max(ZILLOW_TIMING_LIMITS.profilePauseSec[1])
    .default(ZILLOW_TIMING_DEFAULTS.profilePauseSec),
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
/** U.S. state abbreviations (Zillow locations) to the names New Search uses, so both count toward one state. */
export const US_STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}

/**
 * A Zillow job's name: the full state names and the location count, "Florida · 72 locations" (at most two state
 * names, then "+n"). Built from the job's locations, so older jobs get the same name.
 */
export function zillowJobTitle(job: Pick<ZillowJob, 'locations'>): string {
  const states = [...new Set(job.locations.map((location) => location.key.split('|')[0]!))].map(
    (code) => US_STATE_NAMES[code] ?? code,
  )
  const shown = states.length > 2 ? `${states.slice(0, 2).join(', ')} +${states.length - 2}` : states.join(', ')
  const count = job.locations.length
  return [shown, `${count.toLocaleString()} ${count === 1 ? 'location' : 'locations'}`]
    .filter(Boolean)
    .join(' · ')
}

export function readZillowJobs(value: unknown): ZillowJob[] {
  const list = z.object({ jobs: z.array(z.unknown()) }).safeParse(value)
  if (!list.success) return []
  return list.data.jobs.flatMap((item) => {
    const job = zillowJobSchema.safeParse(item)
    return job.success ? [{ ...job.data, title: zillowJobTitle(job.data) }] : []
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
 * check page; the location stays pending), unknown (the page showed neither). complete: the location's searches
 * finished (every page of the full list, and of the narrower searches when Zillow's 375-agent cap applied) or the
 * location had none.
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
  cards: z.array(zillowAgentCardSchema).max(ZILLOW_RESULT_CARD_MAX),
  /** The agents' profiles read for this location (results files written before profiles existed have none). */
  profiles: z.array(z.lazy(() => zillowAgentProfileSchema)).max(ZILLOW_RESULT_CARD_MAX).default([]),
})
export type ZillowExtResult = z.infer<typeof zillowExtResultSchema>

/** A job's numbers, counted by LeadsGhr Zillow itself from its own results files (no desktop app needed). */
export type ZillowJobStats = {
  /** Every agent card saved, location by location (the same agent may be listed in several locations). */
  listings: number
  /** Different Zillow profile links. */
  agents: number
  duplicates: number
  /** Different agents whose profile was read in this job. */
  profiles: number
  withEmail: number
  withoutEmail: number
  /** Agents whose profile has not been read yet. */
  queued: number
  /** Agents saved per location index. */
  perLocation: Record<number, number>
  /** Finished locations that listed agents, and that listed none. */
  withAgents: number
  noAgents: number
  /** Location indexes whose results file says it is complete. */
  completed: number[]
}

/** Counts a job's numbers from its results files (one per location; unreadable files are skipped). */
export function zillowJobStatsFromResults(files: unknown[]): ZillowJobStats {
  const agents = new Set<string>()
  const profiles = new Map<string, string>()
  const perLocation: Record<number, number> = {}
  const completed: number[] = []
  let listings = 0
  let withAgents = 0
  let noAgents = 0
  for (const file of files) {
    const parsed = zillowExtResultSchema.safeParse(file)
    if (!parsed.success) continue
    const result = parsed.data
    listings += result.cards.length
    perLocation[result.index] = result.cards.length
    for (const card of result.cards) agents.add(card.profileUrl)
    for (const profile of result.profiles) profiles.set(profile.profileUrl, profile.email.trim())
    if (result.complete) {
      completed.push(result.index)
      if (result.outcome === 'agents') withAgents++
      if (result.outcome === 'none') noAgents++
    }
  }
  const read = [...profiles.entries()].filter(([url]) => agents.has(url))
  const withEmail = read.filter(([, email]) => email !== '').length
  return {
    listings,
    agents: agents.size,
    duplicates: Math.max(0, listings - agents.size),
    profiles: read.length,
    withEmail,
    withoutEmail: read.length - withEmail,
    queued: Math.max(0, agents.size - read.length),
    perLocation,
    withAgents,
    noAgents,
    completed: completed.sort((a, b) => a - b),
  }
}

/**
 * Jobs archived in LeadsGhr Zillow (written by the extension): hidden from the job list, with their results kept and
 * still imported by the desktop app. An archived job can be restored to the list.
 */
export const ZILLOW_ARCHIVED_FILE = 'jobs-archived.json'

/** Jobs removed from LeadsGhr Zillow's list (written by the extension); the desktop keeps their runs and agents. */
export const ZILLOW_REMOVED_FILE = 'jobs-removed.json'
export const zillowRemovedJobsSchema = z.object({ version: z.literal(ZILLOW_EXT_FORMAT_VERSION), ids: z.array(z.string().uuid()).max(500) })

/**
 * Which Chrome profile runs each job (written by the extension). Several Chrome profiles can load the same
 * LeadsGhr Zillow folder and so share its data folder; a job belongs to the profile that first starts it
 * (its random installation id), and the other profiles leave it out of their lists.
 */
export const ZILLOW_OWNERS_FILE = 'job-owners.json'
export const zillowJobOwnersSchema = z.object({
  version: z.literal(ZILLOW_EXT_FORMAT_VERSION),
  owners: z.record(z.string().uuid(), z.object({ install: z.string().uuid(), at: z.string() })),
})
export type ZillowJobOwners = z.infer<typeof zillowJobOwnersSchema>

/** The jobs a Chrome profile shows: its own and the ones no profile has started yet. */
export function zillowJobsForInstall<T extends { id: string }>(jobs: T[], owners: unknown, install: string): T[] {
  const parsed = zillowJobOwnersSchema.safeParse(owners)
  const map = parsed.success ? parsed.data.owners : {}
  return jobs.filter((job) => !map[job.id] || map[job.id].install === install)
}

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
  /** Archived in the desktop app or the extension (jobs-archived.json): hidden from the job list, results kept. */
  archived: boolean
}

/** One location of a job, for the desktop job details panel (IPC leadsghr:zillow:job-detail). */
export type ZillowJobDetailLocation = {
  index: number
  label: string
  url: string
  /** Agent cards saved for this location. */
  agents: number
  status: 'done' | 'no-agents' | 'reading' | 'paused' | 'blocked' | 'waiting'
}
export type ZillowJobDetail = {
  jobId: string
  title: string
  createdAt: string
  states: string[]
  state: ZillowJobSummary['state']
  message: string
  profileMode: ZillowProfileMode
  locations: ZillowJobDetailLocation[]
}
export const zillowJobDetailInputSchema = z.object({ jobId: z.string().uuid() })
/** Changes how one job reads agent profiles (desktop IPC leadsghr:zillow:profile-mode); saved in jobs.json. */
export const zillowJobProfileModeSchema = z.object({ jobId: z.string().uuid(), mode: z.enum(ZILLOW_PROFILE_MODES) })

/** Archive or restore jobs (desktop IPC leadsghr:zillow:archive); written to jobs-archived.json, shared with the extension. */
export const zillowArchiveInputSchema = z.object({ jobIds: z.array(z.string().uuid()).min(1).max(500), archived: z.boolean() })

/*
 * Agent profiles (https://www.zillow.com/profile/<id>). LeadsGhr Zillow reads the profile's summary block (the one
 * with "sales last 12 months", "total sales", "price range", "average price", "years of experience", the phone
 * numbers, email, and office address): the visible text plus the links outside the page footer. In that block each
 * value is on the line before its label ("53" then "sales last 12 months"); the phone numbers are tel: links (the
 * agent's first, then the office), the email a mailto: link, and the address a Google Maps link. The contact form is
 * never used. A field the profile does not show stays empty and is shown as "-".
 */
export const zillowAgentProfileSchema = z.object({
  profileUrl: z.string().url().startsWith('https://www.zillow.com/profile/'),
  /** Team role, for example "Lead of Miller & Company". */
  role: z.string().max(200),
  phone: z.string().max(40),
  officePhone: z.string().max(40),
  email: z.string().max(200),
  address: z.string().max(300),
  salesLast12Months: z.number().int().min(0).nullable(),
  totalSales: z.number().int().min(0).nullable(),
  priceRange: z.string().max(40),
  averagePrice: z.string().max(40),
  experienceYears: z.number().int().min(0).max(100).nullable(),
  readAt: z.string(),
})
export type ZillowAgentProfile = z.infer<typeof zillowAgentProfileSchema>

/** What LeadsGhr Zillow reads from a profile page: the visible text and the links outside the footer. */
export type ZillowProfilePage = { text: string; links: { href: string; text: string }[] }

/** Reads one profile page into the profile fields. `name` and `brokerage` come from the agent's card. */
export function parseZillowProfile(
  profileUrl: string,
  page: ZillowProfilePage,
  card: { name: string; brokerage: string },
  readAt = new Date().toISOString(),
): ZillowAgentProfile {
  const lines = page.text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  // The summary block: the last "sales last 12 months" label (lowercase; the sales carousel higher up is capitalised).
  let summaryAt = -1
  for (let index = lines.length - 1; index >= 0; index--)
    if (/^sales? last 12 months$/.test(lines[index]!)) {
      summaryAt = index
      break
    }
  const stat = (label: RegExp) => {
    if (summaryAt < 0) return ''
    for (let index = summaryAt; index < Math.min(lines.length, summaryAt + 12); index++)
      if (label.test(lines[index]!)) return lines[index - 1] ?? ''
    return ''
  }
  const count = (value: string) => {
    const match = value.replace(/,/g, '').match(/^\d+/)
    return match ? Number(match[0]) : null
  }
  // The role: a line such as "Lead of Miller & Company" between the name and the rating, just above the summary.
  let role = ''
  if (summaryAt > 0) {
    const nameAt = lines.lastIndexOf(card.name, summaryAt)
    for (let index = nameAt + 1; nameAt >= 0 && index < summaryAt; index++) {
      const line = lines[index]!
      if (/^\d(\.\d)?$|^stars$|reviews$/i.test(line)) break
      if (line !== card.brokerage && !/^\(.*\)$/.test(line) && / of /i.test(line)) role = line
    }
  }
  const phones: string[] = []
  let email = ''
  let address = ''
  for (const link of page.links) {
    let url: URL
    try {
      url = new URL(link.href)
    } catch {
      continue
    }
    if (url.protocol === 'tel:') {
      const number = (link.text || decodeURIComponent(url.pathname)).trim()
      if (number) phones.push(number)
    } else if (url.protocol === 'mailto:' && !email) email = decodeURIComponent(url.pathname).trim()
    else if (!address && /^https?:$/.test(url.protocol) && /(^|\.)google\.[a-z.]+$/i.test(url.hostname) && url.searchParams.get('q'))
      address =
        link.text
          .split('\n')
          .map((part) => part.trim())
          .filter(Boolean)
          .join(', ') || (url.searchParams.get('q') ?? '')
  }
  return {
    profileUrl,
    role,
    phone: phones[0] ?? '',
    officePhone: phones[1] ?? '',
    email,
    address,
    salesLast12Months: count(stat(/^sales? last 12 months$/)),
    totalSales: count(stat(/^total sales$/)),
    priceRange: stat(/^price range$/),
    averagePrice: stat(/^average price$/),
    experienceYears: count(stat(/^years of experience$/)),
    readAt,
  }
}

/** The desktop app's profile workers: its own Chrome with N tabs reading queued agent profiles. */
export type ZillowProfileWorkStatus = {
  state: 'idle' | 'running' | 'blocked' | 'stopped'
  /** Profiles waiting in the queue, being read now, and read since the workers started. */
  queued: number
  active: number
  read: number
  workers: number
  message: string
}

/** The run whose profiles the desktop app should read now. */
export const zillowProfileRunSchema = z.object({ runId: z.string().uuid() })
