import { BrowserWindow, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  ZILLOW_LOCATION_KINDS,
  parseZillowLocationKey,
  zillowCoverageStartSchema,
  type ZillowCoverageCounts,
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
    CREATE INDEX IF NOT EXISTS zillow_coverage_runs_created_idx ON zillow_coverage_runs(created_at DESC);`)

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

  return { start, summary, latest, mark }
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
}
