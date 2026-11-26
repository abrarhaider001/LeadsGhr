import '@leadsghr/ui/tokens.css' // design tokens: the colours, fonts and sizes used in zillow.css
import './zillow.css'
import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LicenseGate } from '@leadsghr/license/extension'
import type { ZillowJob } from '@leadsghr/schemas'
import { dataFolderState, type DataFolderState } from './data-folder'
import { isLive, PROGRESS_KEY, readJobProgress, readJobs, sendCommand, startRun, type StoredProgress } from './state'

/**
 * The toolbar popup: the newest job sent from LeadsGhr (its locations, progress, and status) with Start and Stop.
 * The full list of jobs and the data folder are on the LeadsGhr Zillow page, where the run happens; Start opens it
 * when needed.
 */
function Popup() {
  const [folder, setFolder] = useState<DataFolderState | null>(null)
  const [job, setJob] = useState<ZillowJob | null>(null)
  const [progress, setProgress] = useState<StoredProgress | null>(null)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    void (async () => {
      setFolder(await dataFolderState())
      const live = (await chrome.storage.local.get(PROGRESS_KEY))[PROGRESS_KEY] as StoredProgress | undefined
      const jobs = await readJobs()
      const picked = jobs.find((item) => item.id === live?.jobId) ?? jobs[0] ?? null
      setJob(picked)
      if (picked) setProgress(await readJobProgress(picked.id))
      setLoaded(true)
    })()
    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      const next = changes[PROGRESS_KEY]?.newValue as StoredProgress | undefined
      if (next) setProgress((current) => (!current || current.jobId === next.jobId ? next : current))
    }
    chrome.storage.onChanged.addListener(listener)
    return () => chrome.storage.onChanged.removeListener(listener)
  }, [])

  const running = isLive(progress)
  const openPage = () => void chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') })
  const percent = job && progress ? Math.floor((Math.min(progress.current, job.locations.length) / job.locations.length) * 100) : 0

  return (
    <main className="zl-popup">
      <header className="zl-head">
        <img src="/icon.svg" alt="" width={28} height={28} />
        <strong>LeadsGhr Zillow</strong>
        <button type="button" className="zl-link" onClick={openPage}>
          Open page
        </button>
      </header>
      {folder && folder !== 'connected' && (
        <button type="button" className="zl-notice" onClick={openPage}>
          Data folder not connected. <b>Set up</b>
        </button>
      )}
      {!loaded ? (
        <p className="zl-muted">Loading…</p>
      ) : !job ? (
        <p className="zl-muted">
          No job yet. In the LeadsGhr desktop app, open Zillow Scraper, choose locations, and select Start.
        </p>
      ) : (
        <section className="zl-card">
          <strong>{job.title}</strong>
          <small>Sent {new Date(job.createdAt).toLocaleString()}</small>
          <div className="zl-bar" aria-hidden="true">
            <i style={{ width: `${percent}%` }} />
          </div>
          <small>
            Location {Math.min((progress?.current ?? 0) + (running ? 1 : 0), job.locations.length).toLocaleString()} of{' '}
            {job.locations.length.toLocaleString()} · {(progress?.counts?.agents ?? 0).toLocaleString()} agents
          </small>
          <p className={`zl-status${progress?.state === 'blocked' ? ' is-warning' : ''}`} role="status">
            {progress?.message ?? 'Not started.'}
          </p>
          <div className="zl-actions">
            {running ? (
              <button type="button" onClick={() => void sendCommand('stop', job.id)}>
                Stop
              </button>
            ) : (
              <button type="button" className="is-primary" disabled={folder !== 'connected'} onClick={() => void startRun(job.id)}>
                {progress && progress.state !== 'finished' ? 'Continue' : 'Start'}
              </button>
            )}
          </div>
        </section>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LicenseGate product="zillow" logo="/icon.svg">
      <Popup />
    </LicenseGate>
  </React.StrictMode>,
)
