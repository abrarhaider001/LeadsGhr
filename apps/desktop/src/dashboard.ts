import { BrowserWindow, ipcMain } from 'electron'
import type { DashboardSource, DashboardStats } from '@leadsghr/schemas'

/*
 * The Dashboard's numbers, read from the local SQLite database (nothing is sent anywhere): businesses found by every
 * search (crawl_run_rows, with their website and emails), Zillow agents and the profiles read (zillow_agents), CSV
 * exports, one count per day for the activity grid and per month for the chart, results by state, recent runs of
 * every tool, and recent events. The Zillow tables are created by zillow-coverage.ts before this is read.
 */

type Db = { prepare(sql: string): { get(...args: unknown[]): unknown; all(...args: unknown[]): unknown[] } }

const DAY = 86_400_000
const isoDay = (date: Date) => date.toISOString().slice(0, 10)

export function computeDashboardStats(db: Db, now = new Date()): DashboardStats {
  const count = (sql: string, ...args: unknown[]) => Number((db.prepare(sql).get(...args) as { n: number | null }).n ?? 0)
  const today = new Date(now)
  today.setUTCHours(0, 0, 0, 0)
  const since = (days: number) => new Date(today.getTime() - days * DAY).toISOString()

  const businesses = count('SELECT COUNT(*) AS n FROM crawl_run_rows')
  const withWebsite = count("SELECT COUNT(*) AS n FROM crawl_run_rows WHERE COALESCE(json_extract(payload, '$.website'), '') <> ''")
  const withEmail = count("SELECT COUNT(*) AS n FROM crawl_run_rows WHERE json_array_length(COALESCE(json_extract(payload, '$.emails'), '[]')) > 0")
  const zillowAgents = count('SELECT COUNT(*) AS n FROM zillow_agents')
  const zillowProfiles = count('SELECT COUNT(*) AS n FROM zillow_agents WHERE profile_json IS NOT NULL')
  const profilesToday = count(
    "SELECT COUNT(*) AS n FROM zillow_agents WHERE profile_json IS NOT NULL AND json_extract(profile_json, '$.readAt') >= ?",
    today.toISOString(),
  )
  const exportsCount = count('SELECT COUNT(*) AS n FROM crawl_exports')
  const exportsThisWeek = count('SELECT COUNT(*) AS n FROM crawl_exports WHERE exported_at >= ?', since(7))
  const exportsLastWeek = count('SELECT COUNT(*) AS n FROM crawl_exports WHERE exported_at >= ? AND exported_at < ?', since(14), since(7))
  const businessesThisWeek = count('SELECT COUNT(*) AS n FROM crawl_run_rows WHERE first_seen_at >= ?', since(7))
  const thisMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)).toISOString()
  const lastMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)).toISOString()
  const foundThisMonth =
    count('SELECT COUNT(*) AS n FROM crawl_run_rows WHERE first_seen_at >= ?', thisMonth) +
    count('SELECT COUNT(*) AS n FROM zillow_agents WHERE first_seen_at >= ?', thisMonth)
  const foundLastMonth =
    count('SELECT COUNT(*) AS n FROM crawl_run_rows WHERE first_seen_at >= ? AND first_seen_at < ?', lastMonth, thisMonth) +
    count('SELECT COUNT(*) AS n FROM zillow_agents WHERE first_seen_at >= ? AND first_seen_at < ?', lastMonth, thisMonth)

  // Leads found per day over the last year (businesses and Zillow agents, by the day they were first saved).
  const start = new Date(today.getTime() - 364 * DAY)
  const perDay = new Map<string, number>()
  const addDays = (sql: string) => {
    for (const row of db.prepare(sql).all(start.toISOString()) as { day: string; n: number }[])
      perDay.set(row.day, (perDay.get(row.day) ?? 0) + row.n)
  }
  addDays('SELECT substr(first_seen_at, 1, 10) AS day, COUNT(*) AS n FROM crawl_run_rows WHERE first_seen_at >= ? GROUP BY day')
  addDays('SELECT substr(first_seen_at, 1, 10) AS day, COUNT(*) AS n FROM zillow_agents WHERE first_seen_at >= ? GROUP BY day')
  const daily = Array.from({ length: 365 }, (_, index) => {
    const date = isoDay(new Date(start.getTime() + index * DAY))
    return { date, count: perDay.get(date) ?? 0 }
  })

  // Leads found per month, the last 12 months.
  const monthly = Array.from({ length: 12 }, (_, index) => {
    const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 11 + index, 1))
    const key = month.toISOString().slice(0, 7)
    const total = daily.filter((day) => day.date.startsWith(key)).reduce((sum, day) => sum + day.count, 0)
    return { month: key, count: total }
  })

  // Results by state: a business's location ends with its state ("Acacia Villas CDP, Florida"); a Zillow agent counts
  // for the state of each location it was listed in.
  const states = new Map<string, number>()
  for (const row of db
    .prepare("SELECT json_extract(payload, '$.location') AS location, COUNT(*) AS n FROM crawl_run_rows GROUP BY location")
    .all() as { location: string | null; n: number }[]) {
    const state = (row.location ?? '').split(',').pop()?.trim()
    if (state) states.set(state, (states.get(state) ?? 0) + row.n)
  }
  const stateNames: Record<string, string> = Object.fromEntries(
    (db.prepare("SELECT DISTINCT state FROM zillow_coverage_items").all() as { state: string }[]).map((row) => [row.state, row.state]),
  )
  for (const row of db
    .prepare('SELECT i.state AS state, COUNT(DISTINCT l.agent_id) AS n FROM zillow_agent_locations l JOIN zillow_coverage_items i ON i.run_id = l.run_id AND i.location_key = l.location_key GROUP BY i.state')
    .all() as { state: string; n: number }[]) {
    const name = STATE_NAMES[row.state] ?? stateNames[row.state] ?? row.state
    states.set(name, (states.get(name) ?? 0) + row.n)
  }
  const topStates = [...states.entries()]
    .map(([state, total]) => ({ state, count: total }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)

  // Recent runs of every tool: searches (New Search, Pipeline, LeadsGhr Scraper) and Zillow runs.
  const searchRuns = (
    db
      .prepare(
        `SELECT r.id, r.kind, r.provider, r.criteria_json AS criteria, r.searches_json AS searches, r.started_at AS at, r.status, r.next_query_index AS done,
           (SELECT COUNT(*) FROM crawl_run_rows w WHERE w.run_id = r.id) AS results
         FROM crawl_runs r ORDER BY r.started_at DESC LIMIT 6`,
      )
      .all() as { id: string; kind: string; provider: string; criteria: string; searches: string; at: string; status: string; done: number; results: number }[]
  ).map((run) => {
    const criteria = JSON.parse(run.criteria) as { selectedNiches?: string[]; selectedStates?: string[] }
    const total = (JSON.parse(run.searches) as unknown[]).length || 1
    const percent = run.status === 'completed' ? 100 : Math.min(100, Math.round((run.done / total) * 100))
    return {
      id: run.id,
      // Where the run came from: Pipeline, the LeadsGhr Scraper extension (provider "google"), or New Search.
      tool: (run.kind === 'pipeline' ? 'pipeline' : run.provider === 'google' ? 'scraper' : 'search') as DashboardSource,
      title: criteria.selectedNiches?.join(', ') || 'Search',
      location: criteria.selectedStates?.join(', ') || '',
      results: run.results,
      percent,
      label: run.status === 'completed' ? '100%' : `${percent}% · ${run.status}`,
      at: run.at,
    }
  })
  const zillowRuns = (
    db
      .prepare(
        `SELECT r.id, r.created_at AS at, r.total,
           (SELECT COUNT(*) FROM zillow_coverage_items i WHERE i.run_id = r.id AND i.status <> 'pending') AS checked,
           (SELECT COUNT(DISTINCT agent_id) FROM zillow_agent_locations l WHERE l.run_id = r.id) AS agents,
           (SELECT COUNT(DISTINCT l.agent_id) FROM zillow_agent_locations l JOIN zillow_agents a ON a.id = l.agent_id WHERE l.run_id = r.id AND a.profile_json IS NOT NULL) AS profiles,
           (SELECT group_concat(DISTINCT state) FROM zillow_coverage_items i WHERE i.run_id = r.id) AS states
         FROM zillow_coverage_runs r ORDER BY r.created_at DESC LIMIT 6`,
      )
      .all() as { id: string; at: string; total: number; checked: number; agents: number; profiles: number; states: string | null }[]
  ).map((run) => {
    const percent = run.agents ? Math.round((run.profiles / run.agents) * 100) : Math.round((run.checked / Math.max(1, run.total)) * 100)
    return {
      id: run.id,
      tool: 'zillow' as const,
      title: 'Zillow agents',
      location: `${run.states ?? ''} · ${run.total.toLocaleString()} ${run.total === 1 ? 'location' : 'locations'}`,
      results: run.agents,
      percent,
      label: run.agents ? `${percent}% profiles` : `${run.checked} of ${run.total} checked`,
      at: run.at,
    }
  })
  const recentRuns = [...searchRuns, ...zillowRuns].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6)

  // Recent events: searches started and finished, exports, Zillow runs, and profiles read (one line per day).
  const events: DashboardStats['events'] = []
  for (const run of searchRuns)
    events.push({ tool: run.tool, text: `${run.title} · ${run.location || 'search'}: ${run.results.toLocaleString()} results`, at: run.at })
  for (const item of db
    .prepare(
      `SELECT e.file_name AS name, e.entry_count AS rows, e.exported_at AS at FROM crawl_exports e ORDER BY e.exported_at DESC LIMIT 5`,
    )
    .all() as { name: string; rows: number; at: string }[])
    events.push({ tool: 'export', text: `CSV exported · ${item.rows.toLocaleString()} rows`, at: item.at })
  for (const run of zillowRuns) events.push({ tool: 'zillow', text: `Zillow job · ${run.location}: ${run.results} agents`, at: run.at })
  for (const row of db
    .prepare(
      "SELECT substr(json_extract(profile_json, '$.readAt'), 1, 10) AS day, MAX(json_extract(profile_json, '$.readAt')) AS at, COUNT(*) AS n FROM zillow_agents WHERE profile_json IS NOT NULL GROUP BY day ORDER BY day DESC LIMIT 3",
    )
    .all() as { day: string; at: string; n: number }[])
    events.push({ tool: 'zillow', text: `${row.n.toLocaleString()} Zillow agent profiles read`, at: row.at })
  events.sort((a, b) => b.at.localeCompare(a.at))

  return {
    businesses,
    withWebsite,
    withEmail,
    zillowAgents,
    zillowProfiles,
    profilesToday,
    exports: exportsCount,
    exportsThisWeek,
    exportsLastWeek,
    businessesThisWeek,
    foundThisMonth,
    foundLastMonth,
    daily,
    monthly,
    topStates,
    recentRuns,
    events: events.slice(0, 6),
  }
}

/** U.S. state abbreviations (Zillow locations) to the names New Search uses, so both count toward one state. */
const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana',
  NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
}

export function registerDashboardIpc(db: Db) {
  ipcMain.handle('leadsghr:dashboard:stats', (event) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
    return computeDashboardStats(db)
  })
}
