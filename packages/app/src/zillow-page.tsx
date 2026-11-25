import { useEffect, useState, type MutableRefObject } from 'react'
import { BentoFloat, BentoGrid, BentoTile } from '@leadsghr/ui'
import type { DesktopPreferences } from '@leadsghr/schemas'
import { ZILLOW_BLUE, ZillowMark } from './zillow-mark'

export type ZillowStatus = { open: boolean; visible: boolean; startedAt: string | null }

type ZillowBridge = {
  launchZillow(): Promise<ZillowStatus>
  closeZillow(): Promise<ZillowStatus>
  zillowStatus(): Promise<ZillowStatus>
  onZillowStatus(callback: (status: ZillowStatus) => void): () => void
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
}: {
  preferences: DesktopPreferences
  actionRef?: MutableRefObject<(() => void) | null>
  onStatusChange?(status: ZillowStatus): void
}) {
  const [status, setStatus] = useState<ZillowStatus>({ open: false, visible: false, startedAt: null })
  const [message, setMessage] = useState('')

  const apply = (next: ZillowStatus) => {
    setStatus(next)
    onStatusChange?.(next)
  }

  useEffect(() => {
    void bridge()?.zillowStatus?.().then((current) => current && apply(current))
    const unsubscribe = bridge()?.onZillowStatus?.((next) => apply(next))
    return () => unsubscribe?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function toggle() {
    setMessage('')
    try {
      const api = bridge()
      if (!api?.launchZillow || !api.closeZillow) throw new Error('Restart the desktop app to enable Zillow.')
      apply(status.open ? await api.closeZillow() : await api.launchZillow())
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
              ? 'Zillow is open in a separate Chrome window. Select Close Zillow in the header to close it.'
              : 'Zillow is running in Chrome in the background. Select Close Zillow in the header to stop it.'
            : 'Select Launch Zillow to open zillow.com in a fresh Chrome that is not signed in, like the Google Maps search. Closing it removes its temporary profile.'}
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
