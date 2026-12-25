import type { CrawlRow, Lead, ZillowAgentRow } from '@leadsghr/schemas'

const columns = [
  'name',
  'domain',
  'website',
  'niche',
  'country',
  'city',
  'emails',
  'phones',
  'sourceUrl',
  'seenAt',
] as const
const escapeCell = (value: string) => `"${value.replace(/"/g, '""')}"`

export function leadsToCsv(leads: Lead[]): Uint8Array {
  const rows = [
    columns.join(','),
    ...leads.map((lead) =>
      columns
        .map((column) => {
          const value = lead[column]
          const text = Array.isArray(value) ? value.join('; ') : String(value ?? '')
          // Prevent spreadsheet formula execution on untrusted scraped values.
          return escapeCell(/^[=+\-@]/.test(text) ? `'${text}` : text)
        })
        .join(','),
    ),
  ]
  return new TextEncoder().encode(rows.join('\r\n'))
}

const crawlColumns = [
  'Niche',
  'Run date (UTC)',
  'Run time (UTC)',
  'Business',
  'Website URL',
  'Phone',
  'Location',
  'Address',
  'Maps URL',
  'Source',
  'Emails',
] as const
export function crawlRowsToCsv(rows: CrawlRow[], startedAt: string, niches: string[]): Uint8Array {
  const safe = (value: string) => escapeCell(/^[\s]*[=+\-@]/.test(value) ? `'${value}` : value)
  const [runDate, runTime] = startedAt.split('T')
  const lines = [
    crawlColumns.map(safe).join(','),
    ...rows.map((row) =>
      [
        row.niche ?? niches.join('; '),
        runDate ?? '',
        runTime?.slice(0, 8) ?? '',
        row.name,
        row.website,
        row.phone,
        row.location,
        row.address,
        row.mapsUrl,
        row.source,
        row.emails.join('; '),
      ]
        .map(safe)
        .join(','),
    ),
  ]
  return new TextEncoder().encode('\uFEFF' + lines.join('\r\n') + '\r\n')
}

const zillowColumns = [
  'Agent',
  'Brokerage',
  'Type',
  'Rating',
  'Reviews',
  'Price range',
  'Sales last 12 months',
  'Listed in',
  'Zillow profile',
  'Role',
  'Phone',
  'Office phone',
  'Email',
  'Office address',
  'Total sales',
  'Average price',
  'Years of experience',
  'Profile read (UTC)',
  'First seen (UTC)',
] as const
/** Zillow Scraper agents as CSV (UTF-8 with BOM, like the crawl exports). */
export function zillowAgentsToCsv(rows: ZillowAgentRow[]): Uint8Array {
  const safe = (value: string) => escapeCell(/^[\s]*[=+\-@]/.test(value) ? `'${value}` : value)
  const lines = [
    zillowColumns.map(safe).join(','),
    ...rows.map((row) =>
      [
        row.name,
        row.brokerage,
        row.team ? 'Team' : 'Agent',
        row.rating === null ? '' : row.rating.toFixed(1),
        String(row.reviews),
        row.priceRange,
        String(row.salesLast12Months),
        row.locations.join('; '),
        row.profileUrl,
        row.profile?.role ?? '',
        row.profile?.phone ?? '',
        row.profile?.officePhone ?? '',
        row.profile?.email ?? '',
        row.profile?.address ?? '',
        row.profile?.totalSales == null ? '' : String(row.profile.totalSales),
        row.profile?.averagePrice ?? '',
        row.profile?.experienceYears == null ? '' : String(row.profile.experienceYears),
        row.profile?.readAt ? row.profile.readAt.replace('T', ' ').slice(0, 19) : '',
        row.seenAt.replace('T', ' ').slice(0, 19),
      ]
        .map(safe)
        .join(','),
    ),
  ]
  return new TextEncoder().encode('\uFEFF' + lines.join('\r\n') + '\r\n')
}

const zillowCsv = (header: readonly string[], rows: string[][]) => {
  const safe = (value: string) => escapeCell(/^[\s]*[=+\-@]/.test(value) ? `'${value}` : value)
  const lines = [header.map(safe).join(','), ...rows.map((row) => row.map(safe).join(','))]
  return new TextEncoder().encode('﻿' + lines.join('\r\n') + '\r\n')
}

/**
 * The two files of Zillow Scraper's "Export duplicates check", so the owner can see in Excel that the duplicate
 * count is the same agents listed in more locations, not repeated rows:
 *  - unique: one row per agent (by Zillow profile link) with how many locations listed them;
 *  - duplicates: one row per extra listing (every location after the agent's first).
 * Unique rows + duplicate rows = all listings. Emails used by more than one agent are flagged in both.
 */
export function zillowDuplicateCheckCsv(rows: ZillowAgentRow[]): {
  unique: Uint8Array
  duplicates: Uint8Array
  counts: { listings: number; unique: number; duplicates: number; sharedEmails: number }
} {
  const emailOf = (row: ZillowAgentRow) => (row.profile?.email ?? '').trim().toLowerCase()
  const emailUse = new Map<string, number>()
  for (const row of rows) if (emailOf(row)) emailUse.set(emailOf(row), (emailUse.get(emailOf(row)) ?? 0) + 1)
  const shared = (row: ZillowAgentRow) => {
    const uses = emailUse.get(emailOf(row)) ?? 0
    return uses > 1 ? `Yes (${uses} agents)` : emailOf(row) ? 'No' : ''
  }
  const unique = rows.map((row, index) => [
    String(index + 1),
    row.name,
    row.profileUrl,
    row.profile?.email ?? '',
    row.profile?.phone ?? '',
    row.brokerage,
    String(Math.max(1, row.locations.length)),
    String(Math.max(0, row.locations.length - 1)),
    row.locations[0] ?? '',
    row.locations.join('; '),
    shared(row),
  ])
  const duplicates: string[][] = []
  for (const row of rows) {
    const total = row.locations.length
    row.locations.slice(1).forEach((location, index) =>
      duplicates.push([
        String(duplicates.length + 1),
        row.name,
        row.profileUrl,
        row.profile?.email ?? '',
        location,
        `${index + 2} of ${total}`,
        row.locations[0] ?? '',
        shared(row),
      ]),
    )
  }
  return {
    unique: zillowCsv(
      ['#', 'Agent', 'Zillow profile', 'Email', 'Phone', 'Brokerage', 'Times listed', 'Duplicate listings', 'First location', 'All locations', 'Email also on another agent'],
      unique,
    ),
    duplicates: zillowCsv(
      ['#', 'Agent', 'Zillow profile', 'Email', 'Listed again in', 'Listing', 'Kept in the unique file under', 'Email also on another agent'],
      duplicates,
    ),
    counts: {
      listings: rows.reduce((sum, row) => sum + Math.max(1, row.locations.length), 0),
      unique: rows.length,
      duplicates: duplicates.length,
      sharedEmails: [...emailUse.values()].filter((uses) => uses > 1).length,
    },
  }
}
