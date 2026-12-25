import { BrowserWindow, ipcMain, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { zillowAgentsToCsv, zillowDuplicateCheckCsv } from '@leadsghr/export'
import { leadsGhrExportsDirectory } from './paths'
import type Database from 'better-sqlite3'
import {
  ZILLOW_LOCATION_KINDS,
  parseZillowLocationKey,
  zillowCoverageStartSchema,
  zillowLocationLabel,
  zillowScrapeStartSchema,
  type ZillowCoverageCounts,
  type ZillowAgentCard,
  type ZillowAgentProfile,
  type ZillowAgentRow,
  type ZillowCoverageStatus,
  type ZillowCoverageSummary,
  type ZillowLocationKind,
} from '@leadsghr/schemas'

/*
 * Zillow Scraper coverage runs (local SQLite only; nothing is sent anywhere). Starting a run records every selected
 * location as pending; each location later becomes completed or inaccessible (with the reason). Summaries count what
 * was actually recorded, so coverage is never reported for locations that were not checked.
 */

type StatusRow = { state: string; kind: ZillowLocationKind; status: ZillowCoverageStatus; count: number }

const emptyCounts = (): ZillowCoverageCounts => ({ total: 0, pending: 0, completed: 0, inaccessible: 0 })

export function createZillowCoverageStore(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS zillow_coverage_runs (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, total INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS zillow_coverage_items (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES zillow_coverage_runs(id) ON DELETE CASCADE, location_key TEXT NOT NULL, state TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', reason TEXT, checked_at TEXT, UNIQUE (run_id, location_key));
    CREATE INDEX IF NOT EXISTS zillow_coverage_items_run_idx ON zillow_coverage_items(run_id, status);
    CREATE INDEX IF NOT EXISTS zillow_coverage_runs_created_idx ON zillow_coverage_runs(created_at DESC);
    CREATE TABLE IF NOT EXISTS zillow_agents (id TEXT PRIMARY KEY, profile_url TEXT NOT NULL UNIQUE, name TEXT NOT NULL, brokerage TEXT NOT NULL DEFAULT '', team INTEGER NOT NULL DEFAULT 0, rating REAL, reviews INTEGER NOT NULL DEFAULT 0, price_range TEXT NOT NULL DEFAULT '', sales_last_12_months INTEGER NOT NULL DEFAULT 0, first_seen_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS zillow_agent_locations (id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES zillow_agents(id) ON DELETE CASCADE, run_id TEXT NOT NULL REFERENCES zillow_coverage_runs(id) ON DELETE CASCADE, location_key TEXT NOT NULL, sales_in_location INTEGER NOT NULL DEFAULT 0, seen_at TEXT NOT NULL, UNIQUE (agent_id, run_id, location_key));
    CREATE INDEX IF NOT EXISTS zillow_agent_locations_run_idx ON zillow_agent_locations(run_id);`)
  // Agent profiles (read by LeadsGhr Zillow from each agent's Zillow profile) are kept as JSON on the agent. Databases
  // created before profiles existed get the column here; their agents have no profile until it is read.
  const agentColumns = db.prepare('PRAGMA table_info(zillow_agents)').all() as { name: string }[]
  if (!agentColumns.some((column) => column.name === 'profile_json')) db.exec('ALTER TABLE zillow_agents ADD COLUMN profile_json TEXT')

  function start(keys: string[]): string {
    const locations = [...new Set(keys)].map(parseZillowLocationKey).filter((item) => item !== null)
    if (!locations.length) throw new Error('Choose at least one location.')
    const runId = randomUUID()
    const insertRun = db.prepare('INSERT INTO zillow_coverage_runs (id, created_at, total) VALUES (?, ?, ?)')
    const insertItem = db.prepare(
      'INSERT OR IGNORE INTO zillow_coverage_items (id, run_id, location_key, state, kind, name) VALUES (?, ?, ?, ?, ?, ?)',
    )
    db.transaction(() => {
      insertRun.run(runId, new Date().toISOString(), locations.length)
      for (const item of locations) insertItem.run(randomUUID(), runId, item.key, item.state, item.kind, item.name)
    })()
    return runId
  }

  function summary(runId: string): ZillowCoverageSummary | null {
    const run = db.prepare('SELECT id, created_at FROM zillow_coverage_runs WHERE id = ?').get(runId) as
      | { id: string; created_at: string }
      | undefined
    if (!run) return null
    const rows = db
      .prepare(
        'SELECT state, kind, status, COUNT(*) AS count FROM zillow_coverage_items WHERE run_id = ? GROUP BY state, kind, status',
      )
      .all(runId) as StatusRow[]
    const total = emptyCounts()
    const byState = new Map<string, ZillowCoverageCounts>()
    const byKind = new Map<ZillowLocationKind, ZillowCoverageCounts>()
    for (const row of rows) {
      for (const counts of [
        total,
        byState.get(row.state) ?? byState.set(row.state, emptyCounts()).get(row.state)!,
        byKind.get(row.kind) ?? byKind.set(row.kind, emptyCounts()).get(row.kind)!,
      ]) {
        counts.total += row.count
        counts[row.status] += row.count
      }
    }
    const gaps = db
      .prepare(
        "SELECT location_key AS key, COALESCE(reason, '') AS reason FROM zillow_coverage_items WHERE run_id = ? AND status = 'inaccessible' ORDER BY checked_at LIMIT 200",
      )
      .all(runId) as { key: string; reason: string }[]
    return {
      runId: run.id,
      createdAt: run.created_at,
      ...total,
      byState: [...byState.entries()].map(([state, counts]) => ({ state, ...counts })).sort((a, b) => a.state.localeCompare(b.state)),
      byKind: ZILLOW_LOCATION_KINDS.filter((kind) => byKind.has(kind)).map((kind) => ({ kind, ...byKind.get(kind)! })),
      gaps,
    }
  }

  function latest(): ZillowCoverageSummary | null {
    const run = db.prepare('SELECT id FROM zillow_coverage_runs ORDER BY created_at DESC LIMIT 1').get() as
      | { id: string }
      | undefined
    return run ? summary(run.id) : null
  }

  /** Records the result for one location of a run (used by the scraping steps). */
  function mark(runId: string, key: string, status: Exclude<ZillowCoverageStatus, 'pending'>, reason = '') {
    db.prepare(
      'UPDATE zillow_coverage_items SET status = ?, reason = ?, checked_at = ? WHERE run_id = ? AND location_key = ?',
    ).run(status, reason || null, new Date().toISOString(), runId, key)
  }

  /** The run's locations that have not been checked yet, in the order they were chosen. */
  function pending(runId: string): { key: string; state: string; kind: ZillowLocationKind; name: string }[] {
    return db
      .prepare(
        "SELECT location_key AS key, state, kind, name FROM zillow_coverage_items WHERE run_id = ? AND status = 'pending' ORDER BY rowid",
      )
      .all(runId) as { key: string; state: string; kind: ZillowLocationKind; name: string }[]
  }

  /**
   * Saves the agent cards read for one location. Each agent is stored once (by profile link) and updated with the
   * latest card; the location it was seen in is recorded for this run.
   */
  function saveCards(runId: string, key: string, cards: ZillowAgentCard[]) {
    const now = new Date().toISOString()
    const upsert = db.prepare(
      `INSERT INTO zillow_agents (id, profile_url, name, brokerage, team, rating, reviews, price_range, sales_last_12_months, first_seen_at, updated_at)
       VALUES (@id, @profileUrl, @name, @brokerage, @team, @rating, @reviews, @priceRange, @salesLast12Months, @now, @now)
       ON CONFLICT(profile_url) DO UPDATE SET name = excluded.name, brokerage = excluded.brokerage, team = excluded.team,
         rating = excluded.rating, reviews = excluded.reviews, price_range = excluded.price_range,
         sales_last_12_months = excluded.sales_last_12_months, updated_at = excluded.updated_at`,
    )
    const agentId = db.prepare('SELECT id FROM zillow_agents WHERE profile_url = ?')
    const seen = db.prepare(
      'INSERT OR IGNORE INTO zillow_agent_locations (id, agent_id, run_id, location_key, sales_in_location, seen_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    db.transaction(() => {
      for (const card of cards) {
        upsert.run({ ...card, id: randomUUID(), team: card.team ? 1 : 0, now })
        const row = agentId.get(card.profileUrl) as { id: string }
        seen.run(randomUUID(), row.id, runId, key, card.salesInLocation, now)
      }
    })()
  }

  /** Saves profiles read by LeadsGhr Zillow onto their agents (matched by profile link; unknown agents are skipped). */
  function saveProfiles(profiles: ZillowAgentProfile[]) {
    const update = db.prepare('UPDATE zillow_agents SET profile_json = ?, updated_at = ? WHERE profile_url = ?')
    db.transaction(() => {
      for (const { profileUrl, ...profile } of profiles) update.run(JSON.stringify(profile), profile.readAt, profileUrl)
    })()
  }

  /** A run's agents whose profile has not been read yet, in the order they were found. */
  function pendingProfiles(runId: string): { profileUrl: string; name: string; brokerage: string }[] {
    return db
      .prepare(
        `SELECT a.profile_url AS profileUrl, a.name, a.brokerage
         FROM zillow_agent_locations l JOIN zillow_agents a ON a.id = l.agent_id
         WHERE l.run_id = ? AND a.profile_json IS NULL
         GROUP BY a.id ORDER BY MIN(l.rowid)`,
      )
      .all(runId) as { profileUrl: string; name: string; brokerage: string }[]
  }

  /** Whether an agent's profile has been read (by its profile link). */
  function hasProfile(profileUrl: string): boolean {
    return Boolean(db.prepare('SELECT 1 FROM zillow_agents WHERE profile_url = ? AND profile_json IS NOT NULL').get(profileUrl))
  }

  /**
   * The one source of truth for the extension's summary cards. A listing can occur in several
   * locations, while an agent is counted once by their Zillow profile URL. An unread profile is
   * queued -- never labelled as an agent without an email.
   */
  function profileStats(runId: string): {
    listings: number
    agents: number
    duplicates: number
    profiles: number
    withEmail: number
    withoutEmail: number
    queued: number
  } {
    const row = db
      .prepare(
        // Listings count every (agent, location) row of the run; every profile number counts each agent once, so
        // an agent listed in several locations is not counted several times as read, with email, or without.
        `SELECT
           (SELECT COUNT(*) FROM zillow_agent_locations WHERE run_id = ?) AS listings,
           COUNT(*) AS agents,
           SUM(CASE WHEN a.profile_json IS NOT NULL AND a.profile_json != '' THEN 1 ELSE 0 END) AS profiles,
           SUM(CASE WHEN a.profile_json IS NOT NULL AND a.profile_json != ''
             AND trim(COALESCE(json_extract(a.profile_json, '$.email'), '')) != ''
             THEN 1 ELSE 0 END) AS with_email,
           SUM(CASE WHEN a.profile_json IS NOT NULL AND a.profile_json != ''
             AND trim(COALESCE(json_extract(a.profile_json, '$.email'), '')) = ''
             THEN 1 ELSE 0 END) AS withoutEmail
         FROM zillow_agents a
         WHERE a.id IN (SELECT agent_id FROM zillow_agent_locations WHERE run_id = ?)`,
      )
      .get(runId, runId) as {
      listings: number
      agents: number
      profiles: number | null
      with_email: number | null
      withoutEmail: number | null
    }
    const listings = row.listings ?? 0
    const agents = row.agents ?? 0
    const profiles = row.profiles ?? 0
    return {
      listings,
      agents,
      duplicates: Math.max(0, listings - agents),
      profiles,
      withEmail: row.with_email ?? 0,
      withoutEmail: row.withoutEmail ?? 0,
      queued: Math.max(0, agents - profiles),
    }
  }

  /** Different agents seen in a run. */
  function agentCount(runId: string): number {
    return (
      db.prepare('SELECT COUNT(DISTINCT agent_id) AS count FROM zillow_agent_locations WHERE run_id = ?').get(runId) as {
        count: number
      }
    ).count
  }

  /** The agents saved in a run, newest first, each with the locations of the run it was listed in. */
  function agents(runId: string): ZillowAgentRow[] {
    const rows = db
      .prepare(
        `SELECT a.id, a.profile_url, a.name, a.brokerage, a.team, a.rating, a.reviews, a.price_range,
           a.sales_last_12_months, a.profile_json, MIN(l.seen_at) AS seen_at, SUM(l.sales_in_location) AS sales_in_location,
           json_group_array(json_object('state', i.state, 'kind', i.kind, 'name', i.name)) AS locations
         FROM zillow_agent_locations l
         JOIN zillow_agents a ON a.id = l.agent_id
         JOIN zillow_coverage_items i ON i.run_id = l.run_id AND i.location_key = l.location_key
         WHERE l.run_id = ?
         GROUP BY a.id
         ORDER BY MIN(l.rowid)`,
      )
      .all(runId) as {
      id: string
      profile_url: string
      name: string
      brokerage: string
      team: number
      rating: number | null
      reviews: number
      price_range: string
      sales_last_12_months: number
      profile_json: string | null
      seen_at: string
      sales_in_location: number
      locations: string
    }[]
    return rows.map((row) => ({
      id: row.id,
      profileUrl: row.profile_url,
      name: row.name,
      brokerage: row.brokerage,
      team: Boolean(row.team),
      rating: row.rating,
      reviews: row.reviews,
      priceRange: row.price_range,
      salesLast12Months: row.sales_last_12_months,
      salesInLocation: row.sales_in_location,
      seenAt: row.seen_at,
      profile: row.profile_json ? (JSON.parse(row.profile_json) as ZillowAgentRow['profile']) : null,
      locations: (JSON.parse(row.locations) as { state: string; kind: ZillowLocationKind; name: string }[]).map(
        zillowLocationLabel,
      ),
    }))
  }

  return { start, summary, latest, mark, pending, saveCards, saveProfiles, pendingProfiles, hasProfile, profileStats, agentCount, agents }
}

export function registerZillowCoverageIpc(store: ReturnType<typeof createZillowCoverageStore>) {
  const owner = (event: Electron.IpcMainInvokeEvent) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
  }
  ipcMain.handle('leadsghr:zillow-coverage:start', (event, input: unknown) => {
    owner(event)
    const { keys } = zillowCoverageStartSchema.parse(input)
    return store.summary(store.start(keys))
  })
  ipcMain.handle('leadsghr:zillow-coverage:latest', (event) => {
    owner(event)
    return store.latest()
  })
  ipcMain.handle('leadsghr:zillow:agents', (event, input: unknown) => {
    owner(event)
    return store.agents(zillowScrapeStartSchema.parse(input).runId)
  })
  /** Writes the run's agents to C:\LeadsGhr\exports as CSV and returns where it was saved. */
  ipcMain.handle('leadsghr:zillow:export', async (event, input: unknown) => {
    owner(event)
    const { runId } = zillowScrapeStartSchema.parse(input)
    const rows = store.agents(runId)
    if (!rows.length) throw new Error('There are no agents to export yet.')
    const folder = leadsGhrExportsDirectory()
    await mkdir(folder, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const fileName = `zillow-agents-${stamp}.csv`
    const filePath = join(folder, fileName)
    await writeFile(filePath, zillowAgentsToCsv(rows))
    return { fileName, filePath, count: rows.length }
  })
  /**
   * "Export duplicates check": writes zillow-unique-<time>.csv (one row per agent) and zillow-duplicates-<time>.csv
   * (one row per extra listing of an agent in another location) to C:\LeadsGhr\exports, both readable in Excel.
   */
  ipcMain.handle('leadsghr:zillow:export-check', async (event, input: unknown) => {
    owner(event)
    const { runId } = zillowScrapeStartSchema.parse(input)
    const rows = store.agents(runId)
    if (!rows.length) throw new Error('There are no agents to export yet.')
    const folder = leadsGhrExportsDirectory()
    await mkdir(folder, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const files = zillowDuplicateCheckCsv(rows)
    const uniquePath = join(folder, `zillow-unique-${stamp}.csv`)
    const duplicatesPath = join(folder, `zillow-duplicates-${stamp}.csv`)
    await writeFile(uniquePath, files.unique)
    await writeFile(duplicatesPath, files.duplicates)
    return { uniquePath, duplicatesPath, ...files.counts }
  })
  ipcMain.handle('leadsghr:zillow:show-export', (event, input: unknown) => {
    owner(event)
    const filePath = String(input)
    // Only files LeadsGhr wrote to its exports folder.
    if (dirname(filePath) !== leadsGhrExportsDirectory() || !/^zillow-(agents|unique|duplicates)-[\w-]+\.csv$/.test(basename(filePath)))
      throw new Error('Unexpected file')
    shell.showItemInFolder(filePath)
  })
}
