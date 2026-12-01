import { useEffect, useState, type MutableRefObject } from 'react'
import { BentoFloat, BentoGrid, BentoTile, Button, EmptyState, Icon, Table } from '@leadsghr/ui'
import type { DesktopPreferences, ZillowCoverageSummary, ZillowJobSummary, ZillowScrapeProgress } from '@leadsghr/schemas'
import { ZillowCoveragePicker, type CoverageInventory } from './zillow-coverage-picker'
import { ZILLOW_BLUE, ZillowMark } from './zillow-mark'
import { ZillowResultsView } from './zillow-results-view'
import { ExtensionInstallSteps } from './extension-install-steps'

export type ZillowView = 'overview' | 'setup' | 'results'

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
  launchZillow(input: { runId: string }): Promise<ZillowStatus>
  closeZillow(): Promise<ZillowStatus>
  zillowStatus(): Promise<ZillowStatus>
  onZillowStatus(callback: (status: ZillowStatus) => void): () => void
  startZillowCoverage(input: { keys: string[] }): Promise<ZillowCoverageSummary | null>
  latestZillowCoverage(): Promise<ZillowCoverageSummary | null>
  installZillowExtension(): Promise<string>
}

const bridge = () => (window as Window & { leadsGhrDesktop?: Partial<ZillowBridge> }).leadsGhrDesktop

/**
 * A small picture of a Chrome window open at zillow.com, laid out like the site's home page: a top bar with the menu,
 * the Zillow mark and Sign in, a left rail of icons, a light grey block where the page's large picture sits, and a
 * panel below. Placeholder shapes, not Zillow's photos or copy.
 */
function BrowserPreview() {
  return (
    <BentoFloat className="la-zillow-window">
      <div className="la-zillow-window-bar">
        <i />
        <i />
        <i />
        <span>
          <ZillowMark size={14} />
          zillow.com
        </span>
      </div>
      <div className="la-zillow-site-top">
        <span className="la-zillow-site-links">
          <b>Buy</b>
          <b>Rent</b>
          <b>Sell</b>
          <b>Loans</b>
        </span>
        <ZillowMark size={18} />
        <span className="la-zillow-site-links">
          <b>Rentals</b>
          <b>Help</b>
          <span className="la-zillow-site-signin" style={{ background: ZILLOW_BLUE }}>
            Sign in
          </span>
        </span>
      </div>
      <div className="la-zillow-site-main">
        <div className="la-zillow-site-rail">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="la-zillow-site-content">
          <div className="la-zillow-site-hero" />
          <div className="la-zillow-site-panel">
            <span>
              <i className="la-zillow-site-panel-line" />
              <i className="la-zillow-site-panel-line is-short" />
            </span>
            <b style={{ background: ZILLOW_BLUE }}>See more</b>
          </div>
        </div>
      </div>
    </BentoFloat>
  )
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
 * Zillow Scraper (Discovery tools), laid out like the LeadsGhr Scraper page: two bento tiles (what it does, and how to
 * install LeadsGhr Zillow), then every job sent to the extension with its status, locations, and agents, each with
 * Open results. Start scraping opens the setup view (states and locations). The header's back control returns to the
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
  const [status, setStatus] = useState<ZillowStatus>({ open: false, visible: false, startedAt: null })
  const [message, setMessage] = useState('')
  const [view, setView] = useState<ZillowView>('overview')
  const [inventory, setInventory] = useState<CoverageInventory | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [summary, setSummary] = useState<ZillowCoverageSummary | null>(null)
  const [jobs, setJobs] = useState<ZillowJobSummary[] | null>(null)
  /** The run whose results are open (a job from the table, or the job just sent). */
  const [openRunId, setOpenRunId] = useState<string | null>(null)

  const apply = (next: ZillowStatus) => {
    setStatus(next)
    onStatusChange?.(next)
  }

  useEffect(() => {
    // The page always opens on the overview; the header shows Start scraping only on that view.
    onViewChange?.('overview')
    void bridge()?.zillowStatus?.().then((current) => current && apply(current))
    void bridge()?.latestZillowCoverage?.().then((latest) => setSummary(latest ?? null))
    // The coverage inventory is large: load it only when this page opens.
    void import('../data/us-coverage.json').then((module) => setInventory(module.default as CoverageInventory))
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
    // Overview: Start scraping opens the setup view (states, locations, coverage).
    if (view !== 'setup' && !status.open) {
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
      setMessage(String(error).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, ''))
    }
  }

  /** Installs or updates LeadsGhr Zillow from the copy bundled with the app (keeps its data folder). */
  async function installExtension() {
    setMessage('')
    try {
      const api = bridge()
      if (!api?.installZillowExtension) throw new Error('Restart the desktop app to enable installing the extension.')
      setMessage(`LeadsGhr Zillow installed in ${await api.installZillowExtension()}`)
    } catch (error) {
      setMessage(String(error).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, ''))
    }
  }

  useEffect(() => {
    if (!actionRef) return
    actionRef.current = () => void toggle()
    return () => {
      actionRef.current = null
    }
  })

  useEffect(() => {
    if (!backRef) return
    backRef.current = () => show('overview')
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
  if (view === 'setup')
    return (
      <section className="la-ext-page">
        {message ? (
          <p className="la-mailer-status la-scraper-error" role="status">
            {message}
          </p>
        ) : null}
        <p className="la-mailer-status">
          Start sends the chosen locations to LeadsGhr Zillow, the Chrome extension, as a job. Start it there; the agents
          appear in the results here as each page is read.
        </p>
        {inventory ? (
          <ZillowCoveragePicker inventory={inventory} selected={selected} onSelected={setSelected} />
        ) : (
          <p className="la-mailer-status">Loading the US location inventory…</p>
        )}
        <div className="la-search-start">
          <p className="la-choice-footnote">
            {selected.size
              ? `${selected.size.toLocaleString()} ${selected.size === 1 ? 'location' : 'locations'} selected.`
              : 'Select at least one state and location.'}
          </p>
          <button type="button" disabled={!selected.size} onClick={() => void toggle()}>
            Start
          </button>
        </div>
      </section>
    )

  return (
    <section className="la-ext-page">
      {message ? (
        <p className="la-mailer-status la-scraper-error" role="status">
          {message}
        </p>
      ) : null}
      <BentoGrid>
        <BentoTile
          tone="brand"
          className="la-zillow-hero"
          title="Zillow, from your own Chrome"
          art={<BrowserPreview />}
        >
          Select Start scraping to choose states and locations. Start sends them to LeadsGhr Zillow, which opens each
          location's agent list in your Chrome, pages through it, and saves the agents here.
        </BentoTile>
        <BentoTile
          className="la-ext-install"
          title="Install LeadsGhr Zillow"
          art={<ExtensionInstallSteps firstStep="Select Install LeadsGhr Zillow below" lastStep="Choose its data folder on its page" />}
        >
          Select Install LeadsGhr Zillow, then load C:\LeadsGhr\extensions\leadsghr-zillow in a Chrome profile kept
          for this. To update, install again and press Reload in chrome://extensions. LeadsGhr brings its own Python for
          reading agent profiles (Preferences → Zillow → Python).
          <span className="la-zillow-install">
            <Button type="button" onClick={() => void installExtension()}>
              <Icon name="download" size={16} /> Install LeadsGhr Zillow
            </Button>
          </span>
        </BentoTile>
      </BentoGrid>
      <section className="la-mailer-block" aria-labelledby="la-zillow-jobs">
        <header>
          <h3 id="la-zillow-jobs">Jobs{jobs ? ` (${jobs.length})` : ''}</h3>
        </header>
        <p className="la-mailer-status">
          Every job sent to LeadsGhr Zillow, newest first. Agents are imported here as the extension saves each page,
          also while this page is closed.
        </p>
        <Table
          data={jobs ?? []}
          loading={jobs === null}
          paginator={false}
          tableClassName="la-scraper-jobs-table"
          rowKey={(job) => job.jobId}
          empty={
            <EmptyState
              title="No jobs yet"
              description="Select Start scraping, choose the states and locations, then select Start."
            />
          }
          columns={[
            {
              field: 'title',
              header: 'Job',
              cell: (job) => (
                <>
                  <strong className="la-result-ellipsis" title={job.title}>
                    {job.title}
                  </strong>
                  <small className="la-scraper-jobs-date">Sent {new Date(job.createdAt).toLocaleString()}</small>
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
              cell: (job) => `${job.locationsDone.toLocaleString()} of ${job.locations.toLocaleString()}`,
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
      </section>
    </section>
  )
}
