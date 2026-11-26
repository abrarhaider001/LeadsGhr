import { useEffect, useState, type MutableRefObject } from 'react'
import { BentoFloat, BentoGrid, BentoTile, Icon } from '@leadsghr/ui'
import type { DesktopPreferences, ZillowCoverageSummary, ZillowScrapeProgress } from '@leadsghr/schemas'
import { ZillowCoveragePicker, type CoverageInventory } from './zillow-coverage-picker'
import { ZILLOW_BLUE, ZillowMark } from './zillow-mark'
import { ZillowResultsView } from './zillow-results-view'
import { ExtensionInstallSteps } from './extension-install-steps'

export type ZillowView = 'overview' | 'setup' | 'results'

export type ZillowStatus = {
  open: boolean
  visible: boolean
  startedAt: string | null
  progress?: ZillowScrapeProgress | null
}

type ZillowBridge = {
  launchZillow(input: { runId: string }): Promise<ZillowStatus>
  closeZillow(): Promise<ZillowStatus>
  zillowStatus(): Promise<ZillowStatus>
  onZillowStatus(callback: (status: ZillowStatus) => void): () => void
  startZillowCoverage(input: { keys: string[] }): Promise<ZillowCoverageSummary | null>
  latestZillowCoverage(): Promise<ZillowCoverageSummary | null>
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

const STATE_LABELS: Record<ZillowScrapeProgress['state'], string> = {
  waiting: 'Waiting for LeadsGhr Zillow',
  running: 'Scraping',
  done: 'Finished',
  stopped: 'Stopped',
  blocked: 'Stopped at a Zillow check page',
  failed: 'Stopped by an error',
}

/** Live progress of the scraper: locations checked, with and without agents, and agents read. */
function ZillowProgressPanel({ progress, onOpen }: { progress: ZillowScrapeProgress; onOpen?(): void }) {
  const stats: [string, number][] = [
    ['Locations checked', progress.checked],
    ['With agents', progress.withAgents],
    ['No agents', progress.noAgents],
    ['Inaccessible', progress.inaccessible],
    ['Agent cards read', progress.cardsRead],
    ['Different agents', progress.agents],
  ]
  return (
    <div className={`la-zillow-progress is-${progress.state}`} role="status" aria-live="polite">
      <div className="la-zillow-progress-head">
        <b>{STATE_LABELS[progress.state]}</b>
        <span>
          {progress.checked.toLocaleString()} of {progress.total.toLocaleString()} locations
        </span>
        {onOpen ? (
          <button type="button" className="la-scraper-action" onClick={onOpen}>
            Open results
          </button>
        ) : null}
      </div>
      <div className="la-zillow-progress-bar" aria-hidden="true">
        <i style={{ width: `${progress.total ? Math.floor((progress.checked / progress.total) * 100) : 0}%` }} />
      </div>
      {progress.message ? <p className="la-mailer-status">{progress.message}</p> : null}
      <dl className="la-zillow-progress-stats">
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value.toLocaleString()}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

/**
 * Zillow Scraper (Discovery tools): Start records the chosen locations as a coverage run, then the desktop app opens
 * each location's Zillow agent page in its own Chrome (visible or in the background, Preferences → Zillow) and reads
 * the agent cards (apps/desktop/src/zillow.ts). Progress arrives with the status; Stop closes Chrome.
 */
export function ZillowPage({
  preferences,
  actionRef,
  onStatusChange,
  onViewChange,
}: {
  preferences: DesktopPreferences
  actionRef?: MutableRefObject<(() => void) | null>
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

  const apply = (next: ZillowStatus) => {
    setStatus(next)
    onStatusChange?.(next)
  }

  useEffect(() => {
    // The page always opens on the overview; tell the header so its button reads Start scraping.
    onViewChange?.('overview')
    void bridge()?.zillowStatus?.().then((current) => current && apply(current))
    void bridge()?.latestZillowCoverage?.().then((latest) => setSummary(latest ?? null))
    // The coverage inventory is large: load it only when this page opens.
    void import('../data/us-coverage.json').then((module) => setInventory(module.default as CoverageInventory))
    const unsubscribe = bridge()?.onZillowStatus?.((next) => apply(next))
    return () => unsubscribe?.()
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
      show('results')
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

  const resultsRunId = status.progress?.runId ?? summary?.runId ?? null
  if (view === 'results' && resultsRunId)
    return <ZillowResultsView runId={resultsRunId} progress={status.progress ?? null} onBack={() => show('overview')} />
  if (view === 'setup')
    return (
      <section className="la-ext-page">
        <button type="button" className="la-scraper-back la-zillow-back" onClick={() => show('overview')}>
          <Icon name="chevron" size={14} /> Zillow Scraper
        </button>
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
      </section>
    )

  return (
    <section className="la-ext-page">
      {message ? (
        <p className="la-mailer-status la-scraper-error" role="status">
          {message}
        </p>
      ) : null}
      {status.progress ? (
        <ZillowProgressPanel progress={status.progress} onOpen={() => show('results')} />
      ) : summary ? (
        <p className="la-mailer-status">
          Last run: {(summary.completed + summary.inaccessible).toLocaleString()} of {summary.total.toLocaleString()} locations checked.{' '}
          <button type="button" className="la-scraper-action" onClick={() => show('results')}>
            Open results
          </button>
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
          art={<ExtensionInstallSteps lastStep="Choose its data folder on its page" />}
        >
          Build it with pnpm build:zillow-extension, then load C:\LeadsGhr\extensions\leadsghr-zillow in a Chrome
          profile kept for this. To update, build again and press Reload in chrome://extensions.
        </BentoTile>
      </BentoGrid>
    </section>
  )
}
