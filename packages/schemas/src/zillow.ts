import { z } from 'zod'

/*
 * Zillow Scraper geographic coverage. The inventory (packages/app/data/us-coverage.json, built from US Census
 * reference files by scripts/build-us-coverage.mjs) lists, for the 50 states and DC, every county and
 * county-equivalent, every incorporated place and CDP, every active town/township government that is not a place,
 * and every ZIP Code Tabulation Area. A coverage run tracks each selected location as pending, completed, or
 * inaccessible (with the reason), so coverage is always reported from what was actually checked.
 */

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
