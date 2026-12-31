import '@leadsghr/ui/tokens.css' // design tokens: the colours, fonts and sizes used in zillow.css
import './zillow.css'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LicenseGate } from '@leadsghr/license/extension'
import { zillowReadFile, zillowReadStatsSchema, type ZillowJob, type ZillowJobStats, type ZillowReadStats } from '@leadsghr/schemas'
import { dataFolderState, readDataFile, type DataFolderState } from './data-folder'
import { icons, JobSelect } from './parts'
import {
  elapsedClock,
  finishedLocations,
  isLive,
  PROGRESS_KEY,
  readJobProgress,
  readArchivedIds,
  readJobStats,
  readJobs,
  selectedJobId,
  selectJob,
  sendCommand,
  startRun,
  type StoredProgress,
} from './state'

/**
 * The toolbar popup, laid out like LeadsGhr Scraper's: pick one of the saved jobs (sent from LeadsGhr's Zillow
 * Scraper) and see its summary (progress and counts), with Start, Pause, and Stop. The full list of jobs and
 * locations and the data folder are on the page (the gear). The run itself happens on that page, which the popup
 * opens in the background when needed. While a job runs, the picker shows that job and is locked.
 */
function Popup() {
  const [folder, setFolder] = useState<DataFolderState | null>(null)
  const [jobs, setJobs] = useState<ZillowJob[] | undefined>(undefined)
  const jobsRef = useRef<ZillowJob[]>([])
  const [selected, setSelected] = useState('')
  const [live, setLive] = useState<StoredProgress | null>(null)
  const [progress, setProgress] = useState<StoredProgress | null>(null)
  const [doneHere, setDone] = useState(0)
  const [read, setRead] = useState<ZillowReadStats | null>(null)
  const [own, setOwn] = useState<ZillowJobStats | null>(null)
  const [now, setNow] = useState(Date.now())

  async function show(jobId: string) {
    setSelected(jobId)
    setProgress(jobId ? await readJobProgress(jobId) : null)
    setDone(jobId ? (await finishedLocations(jobId)).size : 0)
    const parsed = jobId ? zillowReadStatsSchema.safeParse(await readDataFile(zillowReadFile(jobId))) : null
    setRead(parsed?.success ? parsed.data : null)
    const picked = jobsRef.current.find((item) => item.id === jobId)
    setOwn(picked ? await readJobStats(picked) : null)
  }

  useEffect(() => {
    void (async () => {
      setFolder(await dataFolderState())
      // Archived jobs are hidden here too (they are listed on the settings page).
      const archived = await readArchivedIds()
      const loaded = (await readJobs()).filter((item) => !archived.has(item.id))
      jobsRef.current = loaded
      setJobs(loaded)
      const running = (await chrome.storage.local.get(PROGRESS_KEY))[PROGRESS_KEY] as StoredProgress | undefined
      setLive(running ?? null)
      // A running job is always the one shown.
      await show(isLive(running) && loaded.some((job) => job.id === running!.jobId) ? running!.jobId : await selectedJobId(loaded))
    })()
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!selected) return
    const timer = setInterval(() => {
      void readDataFile(zillowReadFile(selected)).then((value) => {
        const parsed = zillowReadStatsSchema.safeParse(value)
        setRead(parsed.success ? parsed.data : null)
      })
      const picked = jobsRef.current.find((item) => item.id === selected)
      if (picked) void readJobStats(picked).then(setOwn)
    }, 5000)
    return () => clearInterval(timer)
  }, [selected])

  useEffect(() => {
    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      const next = changes[PROGRESS_KEY]?.newValue as StoredProgress | undefined
      if (!next) return
      setLive(next)
      if (next.jobId === selected) {
        setProgress(next)
        void finishedLocations(next.jobId).then((set) => setDone(set.size))
      } else if (isLive(next)) void show(next.jobId)
    }
    chrome.storage.onChanged.addListener(listener)
    return () => chrome.storage.onChanged.removeListener(listener)
  }, [selected])

  const job = jobs?.find((item) => item.id === selected) ?? null
  const running = isLive(live)
  const active = running && live?.jobId === selected
  const state = progress?.state
  const total = job?.locations.length ?? 0
  // Finished locations: this profile's record, or every results file marked complete.
  const done = Math.max(doneHere, own?.completed.length ?? 0)
  const finished = !!job && done >= total
  const counts = progress?.counts
  // Counted from the job's own results files, so they keep updating with the desktop app closed. In Python mode the
  // desktop app reads the profiles, so its counts (read.json) are used when they are higher.
  const agents = own?.agents ?? counts?.agents ?? 0
  const duplicates = own?.duplicates ?? 0
  const desktopProfiles = read?.profiles ?? 0
  const useDesktop = desktopProfiles > (own?.profiles ?? 0)
  const profilesRead = useDesktop ? desktopProfiles : (own?.profiles ?? counts?.profiles ?? 0)
  const withEmail = useDesktop
    ? (read?.withEmail ?? Math.max(0, desktopProfiles - (read?.withoutEmail ?? 0)))
    : (own?.withEmail ?? 0)
  const withoutEmail = useDesktop ? (read?.withoutEmail ?? 0) : (own?.withoutEmail ?? 0)
  const queued = Math.max(0, agents - profilesRead)
  const current = Math.min((active ? (progress?.current ?? done) : done) + 1, total)
  const canStart = folder === 'connected' && !!job && !finished && !running

  return (
    <div className="sc-popup">
      <header className="sc-bar-head">
        <img src="/icon.svg" alt="" width={22} height={22} />
        <b>LeadsGhr Zillow</b>
        <button type="button" className="sc-icon-button" title="Settings" aria-label="Settings" onClick={() => void chrome.runtime.openOptionsPage()}>
          {icons.gear}
        </button>
      </header>
      <main className="sc-popup-body">
        {folder && folder !== 'connected' && (
          <div className="sc-notice">
            <span>{folder === 'needs-permission' ? 'Data folder needs permission again.' : 'Data folder not connected.'}</span>
            <button type="button" className="sc-link" onClick={() => void chrome.runtime.openOptionsPage()}>
              Set up
            </button>
          </div>
        )}
        {jobs === undefined ? (
          <p className="sc-muted">Loading...</p>
        ) : !jobs.length ? (
          <div className="sc-empty-line">
            <b>No saved jobs yet</b>
            <span>
              In LeadsGhr, open <b>Zillow Scraper</b>, select <b>Start scraping</b>, choose the states and locations, then
              select <b>Start</b>. Each job you send is saved here.
            </span>
          </div>
        ) : (
          <>
            <section>
              <h2 className="sc-section-title" id="job-label">
                Job
              </h2>
              <JobSelect
                labelledBy="job-label"
                options={jobs.map((item) => ({ id: item.id, name: item.title, detail: new Date(item.createdAt).toLocaleString() }))}
                value={selected}
                disabled={running}
                onChange={(id) => {
                  void selectJob(id)
                  void show(id)
                }}
              />
              <p className="sc-job-line">
                {jobs.length} saved {jobs.length === 1 ? 'job' : 'jobs'}
                {job ? ` · sent ${new Date(job.createdAt).toLocaleDateString()}` : ''}
                {running && !active ? ' · another job is running' : ''}
              </p>
            </section>
            {job && (
              <section className="sc-summary">
                <div className="sc-pt">
                  <b>
                    {finished
                      ? `All ${total} ${total === 1 ? 'location' : 'locations'} finished`
                      : `Location ${current} of ${total}${active && progress?.page ? ` · page ${progress.page}` : ''}`}
                  </b>
                  <span>
                    {progress?.startedAt && (active || finished)
                      ? elapsedClock((finished ? Date.parse(progress.updatedAt) : now) - progress.startedAt)
                      : ''}
                  </span>
                </div>
                <div className="sc-bar">
                  <i style={{ width: `${total ? Math.round(((done + (active ? 0.5 : 0)) / total) * 100) : 0}%` }} />
                </div>
                <div className="sc-stats sc-stats-wide sc-zillow-stats">
                  <div>
                    <b>{agents}</b>
                    <small>unique agents</small>
                  </div>
                  <div>
                    <b>{duplicates}</b>
                    <small>duplicates</small>
                  </div>
                  <div>
                    <b>{profilesRead}</b>
                    <small>profiles read</small>
                  </div>
                  <div>
                    <b>{queued}</b>
                    <small>queued</small>
                  </div>
                  <div>
                    <b>{withEmail}</b>
                    <small>with email</small>
                  </div>
                  <div>
                    <b>{withoutEmail}</b>
                    <small>without email</small>
                  </div>
                  <div>
                    <b>{counts?.noAgents ?? 0}</b>
                    <small>no agents</small>
                  </div>
                </div>
              </section>
            )}
            {progress?.message && (
              <p className={`sc-status${state === 'blocked' ? ' sc-status-warn' : ''}`}>
                {active && <i className="sc-dot" />}
                {active || (state !== 'running' && state !== 'waiting')
                  ? progress.message
                  : 'Interrupted (the LeadsGhr Zillow tab was closed). Resume to continue.'}
              </p>
            )}
          </>
        )}
      </main>
      <footer className="sc-footer">
        {active ? (
          <button type="button" className="sc-primary" onClick={() => void sendCommand('pause')}>
            {icons.pause}Pause
          </button>
        ) : (
          <button type="button" className="sc-primary" disabled={!canStart} onClick={() => void startRun(selected)}>
            {icons.play}
            {done && !finished ? 'Resume scraping' : 'Start scraping'}
          </button>
        )}
        <button
          type="button"
          className="sc-square"
          title="Stop"
          aria-label="Stop"
          disabled={!active}
          onClick={() => void sendCommand('stop')}
        >
          {icons.stopFilled}
        </button>
      </footer>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LicenseGate product="zillow" logo="/icon.svg">
      <Popup />
    </LicenseGate>
  </React.StrictMode>,
)
