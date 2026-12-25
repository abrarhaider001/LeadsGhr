import { useEffect, useMemo, useRef, useState } from 'react'
import type { DesktopPreferences, ZillowAgentRow, ZillowScrapeProgress } from '@leadsghr/schemas'
import { EmptyState, Icon, Table, type TableColumn } from '@leadsghr/ui'
import { CustomSelect } from './custom-select'
import { pageChoices } from './search-setup-page'
import { ZillowMark } from './zillow-mark'

type ResultsBridge = {
  zillowAgents(input: { runId: string }): Promise<ZillowAgentRow[]>
  exportZillowAgents(input: { runId: string }): Promise<{ fileName: string; filePath: string; count: number }>
  showZillowExport(filePath: string): Promise<void>
  exportZillowDuplicateCheck(input: { runId: string }): Promise<DuplicateCheck>
  startZillowProfiles(input: { runId: string }): Promise<unknown>
  stopZillowProfiles(): Promise<unknown>
  openWebsite(url: string): Promise<void>
}
type DuplicateCheck = {
  uniquePath: string
  duplicatesPath: string
  listings: number
  unique: number
  duplicates: number
  sharedEmails: number
}
const fileName = (path: string) => path.split(/[\/]/).pop() ?? path
/**
 * The page open in each run's table. The view is drawn again when the extension saves a page (its status changes),
 * and new agents reload the table; both must keep the page you are on instead of going back to page 1.
 */
const openPages = new Map<string, number>()
const bridge = () => (window as Window & { leadsGhrDesktop?: Partial<ResultsBridge> }).leadsGhrDesktop

const STATE_TEXT: Record<ZillowScrapeProgress['state'], string> = {
  waiting: 'Waiting for LeadsGhr Zillow',
  running: 'Scraping',
  done: 'Scraper finished',
  stopped: 'Scraper stopped',
  blocked: 'Stopped by Zillow check page',
  failed: 'Stopped by an error',
}

/** Which preference shows each column (Preferences → Zillow → Zillow result fields); # is always shown. */
const COLUMN_PREFERENCE: Record<string, keyof DesktopPreferences> = {
  name: 'zillowFieldAgent',
  brokerage: 'zillowFieldBrokerage',
  team: 'zillowFieldType',
  rating: 'zillowFieldRating',
  priceRange: 'zillowFieldPriceRange',
  salesLast12Months: 'zillowFieldSales',
  locations: 'zillowFieldListedIn',
  profileUrl: 'zillowFieldProfile',
  role: 'zillowFieldRole',
  phone: 'zillowFieldPhone',
  officePhone: 'zillowFieldOfficePhone',
  email: 'zillowFieldEmail',
  address: 'zillowFieldAddress',
  totalSales: 'zillowFieldTotalSales',
  averagePrice: 'zillowFieldAveragePrice',
  experienceYears: 'zillowFieldExperience',
}

/** Shown in a cell when Zillow shows nothing for it (or the agent's profile has not been read yet). */
const DASH = '-'
const orDash = (value: string | number | null | undefined) =>
  value === null || value === undefined || value === '' ? DASH : typeof value === 'number' ? value.toLocaleString() : value
function Ellipsis({ text }: { text?: string | null }) {
  return text ? (
    <span className="la-result-ellipsis" title={text}>
      {text}
    </span>
  ) : (
    <>{DASH}</>
  )
}

/** A profile that was read and has no email. An unread profile is still waiting, so it is not counted. */
const noEmailCount = (list: { profile: { email: string } | null }[]) =>
  list.filter((row) => row.profile && !row.profile.email.trim()).length

const errorText = (error: unknown) =>
  String(error).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, '')

/**
 * Zillow Scraper results, laid out like New Search's results (Scraper Results): one status row (the description on the
 * left, the run state on the right), then the agent count, search box, and Export CSV above the shared table. The page
 * header's back control returns to the overview. Rows are the agents saved in the run, refreshed whenever the scraper
 * reports progress.
 */
export function ZillowResultsView({
  runId,
  progress,
  revision = 0,
  preferences,
}: {
  runId: string
  progress: ZillowScrapeProgress | null
  /** Changes whenever saved agents or profiles change: the table reloads. */
  revision?: number
  /** The result field preferences decide which columns are shown. */
  preferences?: DesktopPreferences
}) {
  const [rows, setRows] = useState<ZillowAgentRow[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [page, setPageState] = useState(() => openPages.get(runId) ?? 1)
  const setPage = (next: number) => {
    openPages.set(runId, next)
    setPageState(next)
  }
  const [perPage, setPerPage] = useState(50)
  const [exported, setExported] = useState<{ fileName: string; filePath: string; count: number } | null>(null)
  const [checked, setChecked] = useState<DuplicateCheck | null>(null)
  const live = progress?.runId === runId ? progress : null

  // Reload the agents when the run's counts change (each location saved).
  // Reload when anything saved changes (agents, profiles from the extension or the Python script), or the run's state.
  const version = `${revision}-${live ? `${live.checked}-${live.agents}-${live.state}` : ''}`
  useEffect(() => {
    let active = true
    void bridge()
      ?.zillowAgents?.({ runId })
      .then((next) => active && setRows(next))
      .catch((failure) => active && setError(errorText(failure)))
    return () => {
      active = false
    }
  }, [runId, version])

  const shown = useMemo(() => {
    const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return rows
    return rows.filter((row) => {
      const text = [
        row.name,
        row.brokerage,
        row.priceRange,
        row.profileUrl,
        row.profile?.role,
        row.profile?.phone,
        row.profile?.officePhone,
        row.profile?.email,
        row.profile?.address,
        ...row.locations,
      ]
        .join(' ')
        .toLocaleLowerCase()
      return words.every((word) => text.includes(word))
    })
  }, [rows, query])
  const pageCount = Math.max(1, Math.ceil(shown.length / perPage))
  const currentPage = Math.min(page, pageCount)
  // A new search starts on page 1; another run opens on the page last used for it.
  const searched = useRef(query)
  useEffect(() => {
    if (searched.current === query) return
    searched.current = query
    setPage(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])
  useEffect(() => setPageState(openPages.get(runId) ?? 1), [runId])
  const pageRows = shown.slice((currentPage - 1) * perPage, currentPage * perPage)

  async function exportCsv() {
    setError('')
    try {
      const saved = await bridge()?.exportZillowAgents?.({ runId })
      if (saved) setExported(saved)
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  /** Writes the unique-agents file and the duplicate-listings file, to check the duplicate count in Excel. */
  async function exportCheck() {
    setError('')
    try {
      const saved = await bridge()?.exportZillowDuplicateCheck?.({ runId })
      if (saved) setChecked(saved)
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  const running = live?.state === 'running'
  const status = error
    ? error
    : live
      ? `${live.message} ${live.checked.toLocaleString()} of ${live.total.toLocaleString()} locations checked · ${live.withAgents.toLocaleString()} with agents · ${live.noAgents.toLocaleString()} with no agents${live.inaccessible ? ` · ${live.inaccessible.toLocaleString()} inaccessible` : ''}.`
      : 'Agents saved in this run.'
  // The app's profile workers (Preferences → Zillow → Read agent profiles: In LeadsGhr, with worker tabs).
  const work = progress?.profiles
  const missing = rows.filter((row) => !row.profile).length
  const profileLine = work
    ? work.state === 'running'
      ? work.active || work.queued
        ? `Profiles: ${work.read.toLocaleString()} read, ${work.active} open in ${work.workers} ${work.workers === 1 ? 'tab' : 'tabs'}, ${work.queued.toLocaleString()} waiting. ${work.message}`
        : `Profiles: ${work.message}`
      : work.message
        ? `Profiles: ${work.message}`
        : ''
    : ''

  return (
    <section className="la-maps-results la-scraper-results">
      <div className="la-zillow-status-line">
        <p className={`la-maps-scan-status${error ? ' la-scraper-error' : ''}`} aria-live="polite" title={status}>
          {!error && running && <span className="la-crawler-dot" />}
          <span className="la-zillow-status-text">{status}</span>
        </p>
        <span
          className={`la-scraper-state${live?.state === 'blocked' || live?.state === 'failed' ? ' is-warning' : live?.state === 'done' ? ' is-done' : ''}`}
        >
          <ZillowMark size={16} />
          {live
            ? running
              ? `Scraping · location ${Math.min(live.checked + 1, live.total).toLocaleString()} of ${live.total.toLocaleString()}${live.current ? ` · ${live.current}` : ''}`
              : STATE_TEXT[live.state]
            : 'Saved run'}
        </span>
      </div>
      {profileLine ? (
        <p className={`la-maps-scan-status${work?.state === 'blocked' ? ' la-scraper-error' : ''}`} aria-live="polite">
          {work?.state === 'running' && <span className="la-crawler-dot" />}
          {profileLine}
        </p>
      ) : null}
      {exported && (
        <div className="la-crawl-export-note">
          <span title={exported.filePath}>
            CSV saved: {exported.fileName} · {exported.count.toLocaleString()} agents
          </span>
          <button type="button" className="la-scraper-action" onClick={() => void bridge()?.showZillowExport?.(exported.filePath)}>
            Show in folder
          </button>
        </div>
      )}
      {checked && (
        <div className="la-crawl-export-note">
          <span title={`${checked.uniquePath}
${checked.duplicatesPath}`}>
            Duplicates check saved: {fileName(checked.uniquePath)} ({checked.unique.toLocaleString()} unique agents) and{' '}
            {fileName(checked.duplicatesPath)} ({checked.duplicates.toLocaleString()} duplicate listings) ·{' '}
            {checked.listings.toLocaleString()} listings in all ·{' '}
            {checked.sharedEmails
              ? `${checked.sharedEmails.toLocaleString()} ${checked.sharedEmails === 1 ? 'email is' : 'emails are'} on more than one agent`
              : 'no email is on two agents'}
          </span>
          <button type="button" className="la-scraper-action" onClick={() => void bridge()?.showZillowExport?.(checked.uniquePath)}>
            Show in folder
          </button>
        </div>
      )}
      <div className="la-result-table-toolbar">
        <span>
          {query.trim()
            ? `${shown.length.toLocaleString()} of ${rows.length.toLocaleString()} agents match · No email: ${noEmailCount(shown).toLocaleString()}`
            : `${rows.length.toLocaleString()} agents · No email: ${noEmailCount(rows).toLocaleString()}`}
        </span>
        <label className="la-records-search la-result-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search agents: name, phone, email, address, location..."
            aria-label="Search the agents table"
          />
        </label>
        {work?.state === 'running' ? (
          <button type="button" className="la-scraper-action" onClick={() => void bridge()?.stopZillowProfiles?.()}>
            Stop profiles
          </button>
        ) : (
          <button
            type="button"
            className="la-scraper-action"
            disabled={!missing}
            title="Open the agents' profiles that have not been read yet in the app's worker tabs"
            onClick={() => void bridge()?.startZillowProfiles?.({ runId }).catch((failure) => setError(errorText(failure)))}
          >
            Read profiles{missing ? ` (${missing.toLocaleString()})` : ''}
          </button>
        )}
        <button type="button" className="la-scraper-action" disabled={!rows.length} onClick={() => void exportCsv()}>
          <Icon name="exports" size={15} /> Export CSV
        </button>
        <button
          type="button"
          className="la-scraper-action"
          disabled={!rows.length}
          title="Save two Excel-readable files: one row per unique agent, and one row per extra listing of an agent in another location"
          onClick={() => void exportCheck()}
        >
          <Icon name="exports" size={15} /> Export duplicates check
        </button>
      </div>
      <Table
        data={pageRows.map((row, index) => ({ ...row, rowNumber: (currentPage - 1) * perPage + index + 1 }))}
        loading={false}
        paginator={false}
        tableClassName="la-maps-table"
        rowKey={(row) => row.id}
        empty={
          <EmptyState
            title={rows.length ? 'No matching agents' : running ? 'Waiting for agents' : 'No agents saved'}
            description={
              rows.length
                ? 'No agent matches this search. Clear the search box to see every agent.'
                : running
                  ? 'Agents appear here as each location is read.'
                  : 'The locations checked in this run listed no agents.'
            }
          />
        }
        columns={(
          [
          { field: 'rowNumber', header: '#' },
          {
            field: 'name',
            header: 'Agent',
            cell: (row) => (
              <strong className="la-result-ellipsis" title={row.name}>
                {row.name}
              </strong>
            ),
          },
          {
            field: 'brokerage',
            header: 'Brokerage',
            cell: (row) => (
              <span className="la-result-ellipsis" title={row.brokerage}>
                {orDash(row.brokerage)}
              </span>
            ),
          },
          {
            field: 'team',
            header: 'Type',
            cell: (row) => <span className="la-result-source">{row.team ? 'Team' : 'Agent'}</span>,
          },
          {
            field: 'rating',
            header: 'Rating',
            cell: (row) => (row.rating === null ? DASH : `${row.rating.toFixed(1)} (${row.reviews.toLocaleString()})`),
          },
          // The profile's figures are newer than the results card's, so they are shown once the profile is read.
          { field: 'priceRange', header: 'Price range', cell: (row) => orDash(row.profile?.priceRange || row.priceRange) },
          {
            field: 'salesLast12Months',
            header: 'Sales (12 mo)',
            cell: (row) => orDash(row.profile?.salesLast12Months ?? row.salesLast12Months),
          },
          {
            field: 'locations',
            header: 'Listed in',
            cell: (row) => (
              <span className="la-result-ellipsis" title={row.locations.join('; ')}>
                {row.locations.join('; ')}
              </span>
            ),
          },
          { field: 'role', header: 'Role', cell: (row) => <Ellipsis text={row.profile?.role} /> },
          { field: 'phone', header: 'Phone', cell: (row) => orDash(row.profile?.phone) },
          { field: 'officePhone', header: 'Office phone', cell: (row) => orDash(row.profile?.officePhone) },
          {
            field: 'email',
            header: 'Email',
            cell: (row) =>
              row.profile && !row.profile.email.trim() ? 'No email' : <Ellipsis text={row.profile?.email} />,
          },
          { field: 'address', header: 'Office address', cell: (row) => <Ellipsis text={row.profile?.address} /> },
          { field: 'totalSales', header: 'Total sales', cell: (row) => orDash(row.profile?.totalSales) },
          { field: 'averagePrice', header: 'Average price', cell: (row) => orDash(row.profile?.averagePrice) },
          { field: 'experienceYears', header: 'Experience (years)', cell: (row) => orDash(row.profile?.experienceYears) },
          {
            field: 'profileUrl',
            header: 'Zillow profile',
            className: 'la-maps-url',
            cell: (row) => (
              <a
                className="la-result-ellipsis"
                title={row.profileUrl}
                href={row.profileUrl}
                onClick={(event) => {
                  event.preventDefault()
                  void bridge()?.openWebsite?.(row.profileUrl)
                }}
              >
                {row.profileUrl.replace('https://www.zillow.com', '')}
              </a>
            ),
          },
          ] satisfies TableColumn<ZillowAgentRow & { rowNumber: number }>[]
        ).filter((column) => {
          const key = COLUMN_PREFERENCE[column.field]
          return !key || !preferences || preferences[key] !== false
        })}
      />
      {shown.length > 0 && (
        <div className="la-location-footer-pagination la-zillow-pager">
          <nav className="la-choice-pagination" aria-label="Agent table pages">
            <div className="la-choice-page-buttons">
              <button
                type="button"
                className="la-location-page-arrow la-location-page-arrow--previous"
                aria-label="Previous page"
                title="Previous page"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
              >
                <Icon name="chevron" size={15} />
              </button>
              {pageChoices(currentPage, pageCount).map((item, index) =>
                item === 'ellipsis' ? (
                  <span key={`gap-${index}`} aria-hidden="true">
                    ...
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    aria-current={item === currentPage ? 'page' : undefined}
                    onClick={() => setPage(item)}
                  >
                    {item}
                  </button>
                ),
              )}
              <button
                type="button"
                className="la-location-page-arrow"
                aria-label="Next page"
                title="Next page"
                disabled={currentPage === pageCount}
                onClick={() => setPage(currentPage + 1)}
              >
                <Icon name="chevron" size={15} />
              </button>
            </div>
            <div className="la-choice-page-size">
              <span>Results per page</span>
              <CustomSelect
                label="Results per page"
                value={String(perPage)}
                onChange={(value) => {
                  setPerPage(Number(value))
                  setPage(1)
                }}
                options={[
                  { value: '25', label: '25' },
                  { value: '50', label: '50' },
                  { value: '100', label: '100' },
                ]}
              />
            </div>
            <span className="la-choice-page-range">
              {((currentPage - 1) * perPage + 1).toLocaleString()}-{Math.min(currentPage * perPage, shown.length).toLocaleString()} of{' '}
              {shown.length.toLocaleString()}
            </span>
          </nav>
        </div>
      )}
    </section>
  )
}
