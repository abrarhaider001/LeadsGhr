import { useEffect, useState, type MutableRefObject } from 'react'
import { BentoFloat, BentoGrid, BentoTile, Icon } from '@leadsghr/ui'
import type { DesktopPreferences, ZillowCoverageSummary } from '@leadsghr/schemas'
import { ZillowCoveragePicker, type CoverageInventory } from './zillow-coverage-picker'
import { ZILLOW_BLUE, ZillowMark } from './zillow-mark'

export type ZillowStatus = { open: boolean; visible: boolean; startedAt: string | null }

type ZillowBridge = {
  launchZillow(): Promise<ZillowStatus>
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

/**
 * Zillow Scraper (Discovery tools): opens zillow.com in its own Chrome, like the Google Maps search, visible or in
 * the background as chosen in Preferences → Zillow. Launch Zillow / Close Zillow sits in the page header. It only
 * opens the page; nothing is read from Zillow.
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
  /** The page has two views: the overview tiles, and the setup view with states, locations, and coverage. */
  onViewChange?(view: 'overview' | 'setup'): void
}) {
  const [status, setStatus] = useState<ZillowStatus>({ open: false, visible: false, startedAt: null })
  const [message, setMessage] = useState('')
  const [view, setView] = useState<'overview' | 'setup'>('overview')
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
  const show = (next: 'overview' | 'setup') => {
    setView(next)
    onViewChange?.(next)
  }

  async function toggle() {
    setMessage('')
    // Overview: Start scraping opens the setup view (states, locations, coverage).
    if (view === 'overview' && !status.open) {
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
      setSummary(await api.startZillowCoverage({ keys: [...selected] }))
      apply(await api.launchZillow())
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

  const shown = preferences.zillowShowChrome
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
        {status.open && (
          <p className="la-mailer-status" role="status">
            {status.visible ? 'Zillow is open in a separate Chrome window.' : 'Zillow is running in Chrome in the background.'}{' '}
            Select Stop in the header to close it.
          </p>
        )}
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
      <BentoGrid>
        <BentoTile
          tone="brand"
          className="la-zillow-hero"
          title={status.open ? 'Zillow is open' : 'Zillow in its own Chrome'}
          art={<BrowserPreview />}
        >
          {status.open
            ? status.visible
              ? 'Zillow is open in a separate Chrome window. Select Stop in the header to close it.'
              : 'Zillow is running in Chrome in the background. Select Stop in the header to stop it.'
            : 'Select Start scraping to choose states and locations. Start then records them as a coverage run and opens zillow.com in a fresh Chrome that is not signed in.'}
        </BentoTile>
        <BentoTile
          title={shown ? 'Chrome window is shown' : 'Chrome runs in the background'}
          art={
            <div className="la-zillow-setting">
              <span className={shown ? 'is-on' : ''}>Show Chrome while using Zillow</span>
              <b>{shown ? 'On' : 'Off'}</b>
            </div>
          }
        >
          Change it in Settings → Preferences → Zillow. The setting is used the next time you launch
          Zillow.
        </BentoTile>
      </BentoGrid>
    </section>
  )
}
