import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { BentoTile, Button, EmptyState, Icon, Table } from '@leadsghr/ui'
import type {
  DesktopPreferences,
  ZillowCoverageSummary,
  ZillowJobDetail,
  ZillowJobDetailLocation,
  ZillowJobSummary,
  ZillowScrapeProgress,
} from '@leadsghr/schemas'
import {
  ZillowLocationsStep,
  ZillowStatesStep,
  type CoverageInventory,
} from './zillow-coverage-picker'
import { ZillowResultsView } from './zillow-results-view'
import { ExtensionInstallSteps } from './extension-install-steps'

/** overview (job list), setup (Add Job step 1: states), locations (step 2), results. */
export type ZillowView = 'overview' | 'setup' | 'locations' | 'results'

export type ZillowStatus = {
  /** Changes whenever saved agents or profiles change (the results table reloads). */
  revision?: number
  open: boolean
  visible: boolean
  startedAt: string | null
  progress?: ZillowScrapeProgress | null
}

type ZillowBridge = {
  listZillowJobs(): Promise<ZillowJobSummary[]>
  archiveZillowJobs(input: { jobIds: string[]; archived: boolean }): Promise<boolean>
  zillowJobDetail(input: { jobId: string }): Promise<ZillowJobDetail | null>
  setZillowProfileMode(input: {
    jobId: string
    mode: ZillowJobDetail['profileMode']
  }): Promise<boolean>
  launchZillow(input: { runId: string }): Promise<ZillowStatus>
  closeZillow(): Promise<ZillowStatus>
  zillowStatus(): Promise<ZillowStatus>
  onZillowStatus(callback: (status: ZillowStatus) => void): () => void
  startZillowCoverage(input: { keys: string[] }): Promise<ZillowCoverageSummary | null>
  latestZillowCoverage(): Promise<ZillowCoverageSummary | null>
  installZillowExtension(): Promise<string>
}

const bridge = () =>
  (window as Window & { leadsGhrDesktop?: Partial<ZillowBridge> }).leadsGhrDesktop

const LOCATION_STATUS: Record<ZillowJobDetailLocation['status'], { label: string; tone: string }> =
  {
    done: { label: 'Done', tone: ' is-done' },
    'no-agents': { label: 'No agents', tone: ' is-done' },
    reading: { label: 'Reading', tone: '' },
    paused: { label: 'Paused here', tone: ' is-warning' },
    blocked: { label: 'Stopped by Zillow', tone: ' is-warning' },
    waiting: { label: 'Waiting', tone: ' is-idle' },
  }
/** The end of a Zillow agent list address, like the extension shows it: …/alachua-fl/ */
const shortZillowPath = (url: string) => {
  const parts = url.split('/').filter(Boolean)
  return `…/${parts[parts.length - 1] ?? ''}/`
}

const JOB_STATE_LABELS: Record<ZillowJobSummary['state'], string> = {
  'not-started': 'Not started',
  running: 'Running',
  waiting: 'Running',
  paused: 'Paused',
  stopped: 'Stopped',
  blocked: 'Stopped by Zillow',
  finished: 'Finished',
}
const jobTone = (state: ZillowJobSummary['state']) =>
  state === 'finished'
    ? ' is-done'
    : state === 'blocked' || state === 'paused' || state === 'stopped'
      ? ' is-warning'
      : state === 'not-started'
        ? ' is-idle'
        : ''
/** How often the Jobs table is refreshed while the page is open (it also refreshes when the extension saves). */
const JOBS_REFRESH_MS = 5000

/**
 * Zillow Scraper (Discovery tools): only the job list. Active and Archived tabs, a ? button that opens the install guide
 * in a centered window, and Archive selected / Restore selected. Archiving is shared with LeadsGhr Zillow through
 * jobs-archived.json in its data folder, so a job archived in either place is archived in both. Each job has
 * Open results. Add Job opens the setup view (states and locations). The header's back control returns to the
 * overview, and Start under the location list records them as a coverage run and sends the job to the extension
 * (apps/desktop/src/zillow.ts).
 */
export function ZillowPage({
  preferences,
  actionRef,
  backRef,
  onStatusChange,
  onViewChange,
}: {
  preferences: DesktopPreferences
  actionRef?: MutableRefObject<(() => void) | null>
  /** Set while a nested view is open so the page header's back control can return to the overview. */
  backRef?: MutableRefObject<(() => void) | null>
  onStatusChange?(status: ZillowStatus): void
  /** The page's views: the overview tiles, the setup view (states and locations), and the results table. */
  onViewChange?(view: ZillowView): void
}) {
  const [status, setStatus] = useState<ZillowStatus>({
    open: false,
    visible: false,
    startedAt: null,
  })
  const [message, setMessage] = useState('')
  const [view, setView] = useState<ZillowView>('overview')
  const [inventory, setInventory] = useState<CoverageInventory | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  /** The states chosen in Add Job's first step. */
  const [states, setStates] = useState<string[]>([])
  const [summary, setSummary] = useState<ZillowCoverageSummary | null>(null)
  const [jobs, setJobs] = useState<ZillowJobSummary[] | null>(null)
  /** The run whose results are open (a job from the table, or the job just sent). */
  const [openRunId, setOpenRunId] = useState<string | null>(null)
  const [tab, setTab] = useState<'active' | 'archived'>('active')
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [helpOpen, setHelpOpen] = useState(false)
  const [query, setQuery] = useState('')
  /** The job whose details side panel is open, and its loaded details (refreshed while open). */
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ZillowJobDetail | null>(null)
  const [profileNote, setProfileNote] = useState('')
  const [editingProfile, setEditingProfile] = useState(false)

  /** Saves the job's profile reading mode; a running job uses it from its next start. */
  async function changeProfileMode(mode: ZillowJobDetail['profileMode']) {
    if (!detail || mode === detail.profileMode) {
      setEditingProfile(false)
      return
    }
    try {
      const api = bridge()
      if (!api?.setZillowProfileMode || !api.zillowJobDetail)
        throw new Error(
          'Could not save: restart LeadsGhr (stop pnpm dev and start it again), then try again.',
        )
      await api.setZillowProfileMode({ jobId: detail.jobId, mode })
      // Read it back, so the panel shows what jobs.json now says.
      const saved = await api.zillowJobDetail({ jobId: detail.jobId })
      if (saved?.profileMode !== mode)
        throw new Error('Could not save the change to the job. Try again.')
      setDetail(saved)
      setEditingProfile(false)
      setProfileNote(
        detail.state === 'running' || detail.state === 'waiting'
          ? 'Saved. The running job uses it after you pause and start it again.'
          : mode === 'python'
            ? 'Saved. The Python script reads the profiles of new pages.'
            : 'Saved. LeadsGhr Zillow reads the profiles after each page.',
      )
    } catch (error) {
      const text = String(error)
      setProfileNote(
        /No handler registered/.test(text)
          ? 'Could not save: restart LeadsGhr (stop pnpm dev and start it again), then try again.'
          : text.replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, ''),
      )
    }
  }
  const refreshRef = useRef<() => void>(() => {})

  const apply = (next: ZillowStatus) => {
    setStatus(next)
    onStatusChange?.(next)
  }

  useEffect(() => {
    // The page always opens on the overview; the header shows Start scraping only on that view.
    onViewChange?.('overview')
    void bridge()
      ?.zillowStatus?.()
      .then((current) => current && apply(current))
    void bridge()
      ?.latestZillowCoverage?.()
      .then((latest) => setSummary(latest ?? null))
    // The coverage inventory is large: load it only when this page opens.
    void import('../data/us-coverage.json').then((module) =>
      setInventory(module.default as CoverageInventory),
    )
    // The Jobs table: refreshed every few seconds and whenever the extension saves (the status message).
    let active = true
    let timer = 0
    const refresh = async () => {
      try {
        const list = await bridge()?.listZillowJobs?.()
        if (active) setJobs(list ?? [])
      } catch {
        if (active) setJobs((current) => current ?? [])
      }
      window.clearTimeout(timer)
      if (active) timer = window.setTimeout(() => void refresh(), JOBS_REFRESH_MS)
    }
    refreshRef.current = () => void refresh()
    void refresh()
    const unsubscribe = bridge()?.onZillowStatus?.((next) => {
      apply(next)
      void refresh()
    })
    return () => {
      active = false
      window.clearTimeout(timer)
      unsubscribe?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Start scraping: record the selected locations as a coverage run, then open Zillow. Stop: close Chrome. */
  const show = (next: ZillowView) => {
    setView(next)
    onViewChange?.(next)
  }

  async function toggle() {
    setMessage('')
    // Overview: Add Job opens the setup view (states, locations, coverage).
    if (view !== 'locations' && !status.open) {
      show('setup')
      return
    }
    try {
      const api = bridge()
      if (!api?.launchZillow || !api.closeZillow || !api.startZillowCoverage)
        throw new Error('Restart the desktop app to enable Zillow.')
      if (status.open) {
        apply(await api.closeZillow())
        return
      }
      if (!selected.size) throw new Error('Select at least one state and location first.')
      const run = await api.startZillowCoverage({ keys: [...selected] })
      setSummary(run)
      if (!run) throw new Error('The coverage run could not be recorded.')
      apply(await api.launchZillow({ runId: run.runId }))
      setOpenRunId(run.runId)
      show('results')
    } catch (error) {
      setMessage(
        String(error).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, ''),
      )
    }
  }

  /** Installs or updates LeadsGhr Zillow from the copy bundled with the app (keeps its data folder). */
  async function installExtension() {
    setMessage('')
    try {
      const api = bridge()
      if (!api?.installZillowExtension)
        throw new Error('Restart the desktop app to enable installing the extension.')
      setMessage(`LeadsGhr Zillow installed in ${await api.installZillowExtension()}`)
    } catch (error) {
      setMessage(
        String(error).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, ''),
      )
    }
  }

  /** Archive (or restore) the ticked jobs; the extension reads the same file and hides them too. */
  async function archive(archived: boolean) {
    setMessage('')
    try {
      const api = bridge()
      if (!api?.archiveZillowJobs) throw new Error('Restart the desktop app to enable archiving.')
      const jobIds = [...checked].filter((id) => shown.some((job) => job.jobId === id))
      if (!jobIds.length) return
      await api.archiveZillowJobs({ jobIds, archived })
      setChecked(new Set())
      refreshRef.current()
    } catch (error) {
      setMessage(
        String(error).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, ''),
      )
    }
  }

  useEffect(() => {
    setProfileNote('')
    setEditingProfile(false)
    if (!detailId) {
      setDetail(null)
      return
    }
    let active = true
    const load = () =>
      void bridge()
        ?.zillowJobDetail?.({ jobId: detailId })
        .then((next) => active && setDetail(next))
        .catch(() => undefined)
    load()
    const timer = window.setInterval(load, JOBS_REFRESH_MS)
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setDetailId(null)
    window.addEventListener('keydown', onKey)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('keydown', onKey)
    }
  }, [detailId])

  useEffect(() => {
    if (!helpOpen) return
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setHelpOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [helpOpen])

  const activeJobs = (jobs ?? []).filter((job) => !job.archived)
  const archivedJobs = (jobs ?? []).filter((job) => job.archived)
  const needle = query.trim().toLowerCase()
  const shown = (tab === 'active' ? activeJobs : archivedJobs).filter(
    (job) => !needle || job.title.toLowerCase().includes(needle),
  )
  const checkedShown = shown.filter((job) => checked.has(job.jobId))
  const toggleChecked = (id: string) =>
    setChecked((all) => {
      const next = new Set(all)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const allChecked = shown.length > 0 && checkedShown.length === shown.length

  useEffect(() => {
    if (!actionRef) return
    actionRef.current = () => void toggle()
    return () => {
      actionRef.current = null
    }
  })

  useEffect(() => {
    if (!backRef) return
    backRef.current = () => show(view === 'locations' ? 'setup' : 'overview')
    return () => {
      backRef.current = null
    }
  })

  const resultsRunId = openRunId ?? status.progress?.runId ?? summary?.runId ?? null
  if (view === 'results' && resultsRunId)
    return (
      <ZillowResultsView
        runId={resultsRunId}
        progress={status.progress ?? null}
        revision={status.revision ?? 0}
        preferences={preferences}
      />
    )
  if (view === 'setup' || view === 'locations')
    return (
      // Same wrapper as New Search, so the footer (Select locations, the pager and Add Job) sits at the bottom.
      <section className="la-search-setup">
        {message ? (
          <p className="la-mailer-status la-scraper-error" role="status">
            {message}
          </p>
        ) : null}
        {!inventory ? (
          <p className="la-mailer-status">Loading the US location inventory…</p>
        ) : view === 'setup' ? (
          <ZillowStatesStep
            inventory={inventory}
            states={states}
            onStates={setStates}
            selected={selected}
            onSelected={setSelected}
            onNext={() => show('locations')}
          />
        ) : (
          <ZillowLocationsStep
            inventory={inventory}
            states={states}
            selected={selected}
            onSelected={setSelected}
            onStart={() => void toggle()}
          />
        )}
      </section>
    )

  return (
    <section className="la-ext-page">
      {message ? (
        <p className="la-mailer-status la-scraper-error" role="status">
          {message}
        </p>
      ) : null}
      <div className="la-zillow-head">
        <div className="la-profile-tabs" role="tablist" aria-label="Jobs">
          {(['active', 'archived'] as const).map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              onClick={() => {
                setTab(name)
                setChecked(new Set())
              }}
            >
              {name === 'active' ? 'Active jobs' : 'Archived jobs'} (
              {(name === 'active' ? activeJobs : archivedJobs).length})
            </button>
          ))}
        </div>
        <div className="la-choice-toolbar la-zillow-toolbar">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a job..."
            aria-label="Find a job"
          />
          <button
            type="button"
            className="la-scraper-action la-zillow-archive"
            disabled={!checkedShown.length}
            title={
              tab === 'active'
                ? 'Hide the ticked jobs here and in LeadsGhr Zillow. Their agents stay.'
                : 'Put the ticked jobs back in the job list.'
            }
            onClick={() => void archive(tab === 'active')}
          >
            <Icon name={tab === 'active' ? 'archive' : 'restore'} size={14} />
            {tab === 'active' ? 'Archive' : 'Restore'}
            {checkedShown.length ? ` (${checkedShown.length})` : ''}
          </button>
          <button
            type="button"
            className="la-choice-icon-action"
            aria-label="Install LeadsGhr Zillow"
            title="Install LeadsGhr Zillow"
            onClick={() => setHelpOpen(true)}
          >
            <Icon name="download" size={18} />
          </button>
        </div>
      </div>
      <Table
        data={shown}
        loading={jobs === null}
        paginator={false}
        tableClassName="la-scraper-jobs-table"
        rowKey={(job) => job.jobId}
        rowClassName={(job) => (checked.has(job.jobId) ? 'is-checked' : undefined)}
        empty={
          tab === 'archived' ? (
            <EmptyState
              title="No archived jobs"
              description="Jobs you archive here or in LeadsGhr Zillow are listed here."
            />
          ) : (
            <EmptyState
              title="No jobs yet"
              description="Select Add Job, choose the states and locations, then select Start."
            />
          )
        }
        columns={[
          {
            field: 'select',
            header: (
              <input
                type="checkbox"
                className="la-zillow-check"
                aria-label="Select all jobs"
                checked={allChecked}
                disabled={!shown.length}
                onChange={() =>
                  setChecked(allChecked ? new Set() : new Set(shown.map((job) => job.jobId)))
                }
              />
            ),
            className: 'la-zillow-check-cell',
            cell: (job) => (
              <input
                type="checkbox"
                className="la-zillow-check"
                aria-label={`Select ${job.title}`}
                checked={checked.has(job.jobId)}
                onChange={() => toggleChecked(job.jobId)}
              />
            ),
          },
          {
            field: 'title',
            header: 'Job',
            cell: (job) => (
              <>
                <strong className="la-result-ellipsis" title={job.title}>
                  {job.title}
                </strong>
                <small className="la-scraper-jobs-date">
                  Sent {new Date(job.createdAt).toLocaleString()}
                </small>
              </>
            ),
          },
          {
            field: 'state',
            header: 'Status',
            cell: (job) => (
              <span className={`la-scraper-state${jobTone(job.state)}`} title={job.message}>
                {JOB_STATE_LABELS[job.state]}
              </span>
            ),
          },
          {
            field: 'locations',
            header: 'Locations',
            cell: (job) => (
              <span className="la-zillow-locations-cell">
                {job.locationsDone.toLocaleString()} of {job.locations.toLocaleString()}
                <button
                  type="button"
                  className="la-zillow-info"
                  aria-label={`Show the details and locations of ${job.title}`}
                  title="Details and locations"
                  onClick={(event) => {
                    event.stopPropagation()
                    setDetailId(job.jobId)
                  }}
                >
                  <Icon name="help" size={16} />
                </button>
              </span>
            ),
          },
          { field: 'agents', header: 'Agents', cell: (job) => job.agents.toLocaleString() },
          {
            field: 'actions',
            header: '',
            className: 'la-scraper-jobs-actions',
            cell: (job) => (
              <button
                type="button"
                className="la-scraper-action"
                onClick={() => {
                  setOpenRunId(job.runId)
                  show('results')
                }}
              >
                <Icon name="search" size={14} /> Open results
              </button>
            ),
          },
        ]}
      />
      {detailId ? (
        <div
          className="la-niche-panel-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDetailId(null)
          }}
        >
          <aside
            className="la-niche-panel la-zillow-detail"
            role="dialog"
            aria-modal="true"
            aria-labelledby="la-zillow-detail-title"
          >
            <div className="la-niche-panel-heading">
              <div>
                <h2 id="la-zillow-detail-title">{detail?.title ?? 'Job details'}</h2>
                <p>{detail ? `Sent ${new Date(detail.createdAt).toLocaleString()}` : 'Loading…'}</p>
              </div>
              <button
                type="button"
                className="la-zillow-modal-close"
                aria-label="Close job details"
                onClick={() => setDetailId(null)}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
            {detail ? (
              <>
                <dl className="la-zillow-facts">
                  <div>
                    <dt>Status</dt>
                    <dd>
                      <span className={`la-scraper-state${jobTone(detail.state)}`}>
                        {JOB_STATE_LABELS[detail.state]}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>{detail.states.length === 1 ? 'State' : 'States'}</dt>
                    <dd>{detail.states.join(', ')}</dd>
                  </div>
                  <div>
                    <dt>Locations</dt>
                    <dd>
                      {detail.locations
                        .filter((item) => item.status === 'done' || item.status === 'no-agents')
                        .length.toLocaleString()}{' '}
                      of {detail.locations.length.toLocaleString()} done
                    </dd>
                  </div>
                  <div>
                    <dt>Agents listed</dt>
                    <dd>
                      {detail.locations
                        .reduce((sum, item) => sum + item.agents, 0)
                        .toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="la-zillow-fact-head">
                      Profiles
                      {!editingProfile ? (
                        <button
                          type="button"
                          className="la-zillow-fact-edit"
                          aria-label="Change how agent profiles are read"
                          title="Change how agent profiles are read"
                          onClick={() => setEditingProfile(true)}
                        >
                          <Icon name="edit" size={14} />
                        </button>
                      ) : null}
                    </dt>
                    <dd>
                      {!editingProfile ? (
                        detail.profileMode === 'python' ? (
                          'Read with Python'
                        ) : (
                          'Read by the Chrome extension after each page'
                        )
                      ) : (
                        <span
                          className="la-zillow-profile-options"
                          role="radiogroup"
                          aria-label="How agent profiles are read"
                        >
                          {(
                            [
                              ['python', 'Read with Python'],
                              ['after-each-page', 'Read by the Chrome extension after each page'],
                            ] as const
                          ).map(([value, label]) => (
                            <label key={value}>
                              <input
                                type="radio"
                                name="la-zillow-profile-mode"
                                checked={detail.profileMode === value}
                                onChange={() => void changeProfileMode(value)}
                              />
                              {label}
                            </label>
                          ))}
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>
                {profileNote ? <p className="la-zillow-detail-message">{profileNote}</p> : null}
                <p className="la-zillow-detail-message">{detail.message}</p>
                <h3 className="la-zillow-detail-subhead">Locations</h3>
                <div className="la-zillow-detail-table">
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Location</th>
                        <th>Zillow page</th>
                        <th>Status</th>
                        <th>Agents</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.locations.map((item) => (
                        <tr key={item.index}>
                          <td>{item.index + 1}</td>
                          <td>{item.label}</td>
                          <td className="la-zillow-detail-path" title={item.url}>
                            {shortZillowPath(item.url)}
                          </td>
                          <td>
                            <span
                              className={`la-scraper-state${LOCATION_STATUS[item.status].tone}`}
                            >
                              {LOCATION_STATUS[item.status].label}
                            </span>
                          </td>
                          <td>{item.agents.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </aside>
        </div>
      ) : null}
      {helpOpen ? (
        <div className="la-zillow-modal-backdrop" onClick={() => setHelpOpen(false)}>
          <div
            className="la-zillow-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Install LeadsGhr Zillow"
            onClick={(event) => event.stopPropagation()}
          >
            <BentoTile
              className="la-ext-install"
              title="Install LeadsGhr Zillow"
              art={
                <ExtensionInstallSteps
                  firstStep="Select Install LeadsGhr Zillow below"
                  lastStep="Choose its data folder on its page"
                />
              }
            >
              Select Install LeadsGhr Zillow, then load the folder it shows (in the LeadsGhr folder)
              in a Chrome profile kept for this.
              <span className="la-zillow-install la-zillow-modal-actions">
                <button
                  type="button"
                  className="la-scraper-action la-zillow-cancel"
                  onClick={() => setHelpOpen(false)}
                >
                  Cancel
                </button>
                <Button type="button" onClick={() => void installExtension()}>
                  <Icon name="download" size={16} /> Install LeadsGhr Zillow
                </Button>
              </span>
              {message ? <span className="la-zillow-modal-note">{message}</span> : null}
            </BentoTile>
          </div>
        </div>
      ) : null}
    </section>
  )
}
