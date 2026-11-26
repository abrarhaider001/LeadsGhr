import '@leadsghr/ui/tokens.css' // design tokens: the colours, fonts and sizes used in zillow.css
import './zillow.css'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LicenseGate } from '@leadsghr/license/extension'
import type { ZillowJob } from '@leadsghr/schemas'
import { connectDataFolder, dataFolderState, DATA_FOLDER_PATH, type DataFolderState } from './data-folder'
import { runJob, type Control } from './engine'
import { COMMAND_KEY, isLive, readJobProgress, readJobs, type Command, type StoredProgress } from './state'

/**
 * The LeadsGhr Zillow page (also its options page). It shows the data folder, the jobs sent from the desktop app with
 * their progress, and runs the picked job; it must stay open while a job runs. The popup's Start and Stop arrive as
 * commands in chrome.storage.local.
 */
function Page() {
  const [folder, setFolder] = useState<DataFolderState | null>(null)
  const [folderError, setFolderError] = useState('')
  const [jobs, setJobs] = useState<ZillowJob[]>([])
  const [progress, setProgress] = useState<Record<string, StoredProgress | null>>({})
  const [runningId, setRunningId] = useState('')
  const control = useRef<Control>({ action: 'stop' })

  const refresh = async () => {
    setFolder(await dataFolderState())
    const list = await readJobs()
    setJobs(list)
    const entries = await Promise.all(list.map(async (job) => [job.id, await readJobProgress(job.id)] as const))
    setProgress(Object.fromEntries(entries))
  }

  async function start(jobId: string) {
    if (control.current.action === 'run') return
    const job = (await readJobs()).find((item) => item.id === jobId)
    if (!job) return
    control.current = { action: 'run' }
    setRunningId(job.id)
    try {
      await runJob(job, control.current, (update) =>
        setProgress((current) => ({ ...current, [job.id]: { ...update.progress, counts: update.counts, page: update.page } })),
      )
    } catch {
      /* The reason is saved with the job's progress. */
    } finally {
      control.current = { action: 'stop' }
      setRunningId('')
      void refresh()
    }
  }
  const stop = () => {
    control.current.action = 'stop'
  }

  useEffect(() => {
    void refresh().then(() => {
      const autostart = new URLSearchParams(location.search).get('autostart')
      if (autostart) void start(autostart)
    })
    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      const command = changes[COMMAND_KEY]?.newValue as Command | undefined
      if (!command) return
      if (command.action === 'stop') stop()
      else if (command.jobId) void start(command.jobId)
    }
    chrome.storage.onChanged.addListener(listener)
    const timer = setInterval(() => void refresh(), 10_000)
    return () => {
      chrome.storage.onChanged.removeListener(listener)
      clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function chooseFolder() {
    setFolderError('')
    try {
      await connectDataFolder()
      await refresh()
    } catch (failure) {
      setFolderError(String(failure).replace(/^\w*Error:\s*/, ''))
    }
  }

  const stateLabel = (item: StoredProgress | null | undefined, jobId: string) =>
    jobId === runningId || isLive(item)
      ? 'Running'
      : item?.state === 'finished'
        ? 'Finished'
        : item?.state === 'blocked'
          ? 'Stopped by Zillow'
          : item
            ? 'Stopped'
            : 'Not started'

  return (
    <main className="zl-page">
      <header className="zl-head">
        <img src="/icon.svg" alt="" width={36} height={36} />
        <div>
          <strong>LeadsGhr Zillow</strong>
          <small>Keep this page open while a job runs. Each location opens in a new tab of this window.</small>
        </div>
      </header>

      <section className="zl-card">
        <strong>Data folder</strong>
        <small>{DATA_FOLDER_PATH}</small>
        <p className={`zl-status${folder === 'connected' ? '' : ' is-warning'}`}>
          {folder === 'connected'
            ? 'Connected. Jobs from the desktop app arrive here, and agents are saved here for it.'
            : folder === 'needs-permission'
              ? 'Chrome needs permission to save to this folder again.'
              : 'Not chosen yet. Choose the folder above so the desktop app and LeadsGhr Zillow can share jobs and results.'}
        </p>
        {folderError && <p className="zl-status is-warning">{folderError}</p>}
        <div className="zl-actions">
          <button type="button" className={folder === 'connected' ? '' : 'is-primary'} onClick={() => void chooseFolder()}>
            {folder === 'connected' ? 'Choose again' : folder === 'needs-permission' ? 'Allow access' : 'Choose folder'}
          </button>
        </div>
      </section>

      <section className="zl-card">
        <strong>Jobs</strong>
        {jobs.length === 0 ? (
          <p className="zl-muted">No job yet. In the desktop app, open Zillow Scraper, choose locations, and select Start.</p>
        ) : (
          <table className="zl-table">
            <thead>
              <tr>
                <th>Job</th>
                <th>Locations</th>
                <th>Agents</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => {
                const item = progress[job.id]
                const live = job.id === runningId
                return (
                  <tr key={job.id}>
                    <td>
                      <b>{job.title}</b>
                      <small>{new Date(job.createdAt).toLocaleString()}</small>
                    </td>
                    <td>
                      {Math.min(item?.counts?.locationsDone ?? 0, job.locations.length).toLocaleString()} of{' '}
                      {job.locations.length.toLocaleString()}
                    </td>
                    <td>{(item?.counts?.agents ?? 0).toLocaleString()}</td>
                    <td>
                      <span className={`zl-pill${item?.state === 'blocked' ? ' is-warning' : ''}`}>{stateLabel(item, job.id)}</span>
                      {item?.message && <small>{item.message}</small>}
                    </td>
                    <td>
                      {live ? (
                        <button type="button" onClick={stop}>
                          Stop
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="is-primary"
                          disabled={folder !== 'connected' || Boolean(runningId) || item?.state === 'finished'}
                          onClick={() => void start(job.id)}
                        >
                          {item ? 'Continue' : 'Start'}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </section>
      <p className="zl-muted">
        Stops at Zillow&apos;s Press &amp; Hold check page without trying to get past it. Pauses come from the desktop
        app (Preferences → Zillow → Zillow timing) and are saved with each job.
      </p>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LicenseGate product="zillow" logo="/icon.svg">
      <Page />
    </LicenseGate>
  </React.StrictMode>,
)
