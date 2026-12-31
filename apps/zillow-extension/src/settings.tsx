import '@leadsghr/ui/tokens.css' // design tokens: the colours, fonts and sizes used in zillow.css
import './zillow.css'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LicenseGate } from '@leadsghr/license/extension'
import {
  zillowReadFile,
  zillowReadStatsSchema,
  type ZillowJob,
  type ZillowJobStats,
  type ZillowReadStats,
} from '@leadsghr/schemas'
import {
  connectDataFolder,
  dataFolderState,
  DATA_FOLDER_PATH,
  readDataFile,
  type DataFolderState,
} from './data-folder'
import { runJob, type Control } from './engine'
import { icons } from './parts'
import {
  COMMAND_KEY,
  elapsedClock,
  finishedLocations,
  readJobProgress,
  claimJob,
  readArchivedIds,
  readJobStats,
  readJobs,
  removeJob,
  setArchived,
  selectedJobId,
  selectJob,
  type Command,
  type Counts,
  type StoredProgress,
} from './state'

type JobSummary = { progress: StoredProgress | null; done: Set<number> }

const noCounts: Counts = { agents: 0, withAgents: 0, noAgents: 0, perLocation: {} }
const statesOf = (job: ZillowJob) =>
  [...new Set(job.locations.map((location) => location.key.split('|')[0]))].join(', ')

/**
 * The LeadsGhr Zillow page (the gear), laid out like LeadsGhr Scraper's settings page: the data folder, the saved jobs
 * sent from the desktop app (pick one to run, or remove it), the picked job with its controls and counts, and every
 * location of that job with its status and agents found. The run lives here, because this page stays open while it
 * works; the toolbar popup starts, pauses, and stops it through chrome.storage (state.ts). Opened with ?autostart=1 by
 * the popup's Start button. One job runs at a time; while it runs, the list is locked to it.
 */
function Settings() {
  const [folder, setFolder] = useState<DataFolderState | null>(null)
  const [jobs, setJobs] = useState<ZillowJob[] | undefined>(undefined)
  const [selected, setSelected] = useState('')
  const [summaries, setSummaries] = useState<Record<string, JobSummary>>({})
  const [reads, setReads] = useState<Record<string, ZillowReadStats>>({})
  const [stats, setStats] = useState<Record<string, ZillowJobStats>>({})
  const [archived, setArchivedIds] = useState<Set<string>>(new Set())
  /** Jobs ticked for Archive selected (or, in the archived list, Restore selected). */
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now())
  const control = useRef<Control>({ action: 'run' })
  const runningRef = useRef(false)
  const jobsRef = useRef<ZillowJob[]>([])
  const selectedRef = useRef('')

  async function summarize(jobId: string): Promise<JobSummary> {
    return { progress: await readJobProgress(jobId), done: await finishedLocations(jobId) }
  }

  async function loadReads(list: ZillowJob[]) {
    const entries = await Promise.all(
      list.map(async (job) => {
        const parsed = zillowReadStatsSchema.safeParse(await readDataFile(zillowReadFile(job.id)))
        return [job.id, parsed.success ? parsed.data : null] as const
      }),
    )
    setReads(
      Object.fromEntries(
        entries.filter((entry): entry is [string, ZillowReadStats] => entry[1] !== null),
      ),
    )
  }

  /** Counts each job's numbers from its own results files (the desktop app is not needed). */
  async function loadStats(list: ZillowJob[]) {
    const entries = await Promise.all(
      list.map(async (item) => [item.id, await readJobStats(item)] as const),
    )
    setStats((all) => ({ ...all, ...Object.fromEntries(entries) }))
  }

  async function load() {
    setFolder(await dataFolderState())
    const loaded = await readJobs()
    setArchivedIds(await readArchivedIds())
    void loadStats(loaded)
    jobsRef.current = loaded
    setJobs(loaded)
    const entries = await Promise.all(
      loaded.map(async (job) => [job.id, await summarize(job.id)] as const),
    )
    setSummaries(Object.fromEntries(entries))
    await loadReads(loaded)
    if (!runningRef.current) pick(await selectedJobId(loaded))
    return loaded
  }

  function pick(jobId: string) {
    selectedRef.current = jobId
    setSelected(jobId)
    if (jobId) void selectJob(jobId)
  }

  async function start(jobId = selectedRef.current) {
    const current = jobsRef.current.find((job) => job.id === jobId)
    if (!current || runningRef.current) return
    pick(current.id)
    setError('')
    control.current = { action: 'run' }
    runningRef.current = true
    setRunning(true)
    try {
      // The job becomes this Chrome profile's, so another profile with the same extension folder stops listing it.
      if (!(await claimJob(current.id))) {
        await load()
        throw new Error('This job is running in another Chrome profile. Pick another job here.')
      }
      await runJob(current, control.current, (update) => {
        const progress = {
          ...update.progress,
          counts: { ...update.counts, perLocation: { ...update.counts.perLocation } },
          page: update.page,
          startedAt: update.startedAt,
        }
        setSummaries((all) => ({
          ...all,
          [current.id]: { progress, done: all[current.id]?.done ?? new Set() },
        }))
        // Finished locations are recorded by the engine; read them back so the Done marks and counts follow.
        void finishedLocations(current.id).then((done) =>
          setSummaries((all) => ({
            ...all,
            [current.id]: { progress: all[current.id]?.progress ?? progress, done },
          })),
        )
      })
    } catch (failure) {
      setError(String(failure).replace(/^Error:\s*/, ''))
    } finally {
      runningRef.current = false
      setRunning(false)
      const summary = await summarize(current.id)
      setSummaries((all) => ({ ...all, [current.id]: summary }))
    }
  }

  useEffect(() => {
    void load().then(async () => {
      if (
        new URLSearchParams(location.search).get('autostart') === '1' &&
        (await dataFolderState()) === 'connected'
      )
        void start()
    })
    // Commands from the toolbar popup.
    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      const command = changes[COMMAND_KEY]?.newValue as Command | undefined
      if (!command || Date.now() - command.at > 10_000) return
      if (command.action === 'start')
        void load().then(() => start(command.jobId ?? selectedRef.current))
      else if (runningRef.current) control.current.action = command.action
    }
    chrome.storage.onChanged.addListener(listener)
    const timer = setInterval(() => setNow(Date.now()), 1000)
    // Every five seconds: the picked job's numbers from its results files, and the desktop app's counts (Python mode).
    const readsTimer = setInterval(() => {
      // Archived in the desktop app too (the same jobs-archived.json).
      void readArchivedIds().then(setArchivedIds)
      if (!jobsRef.current.length) return
      void loadReads(jobsRef.current)
      const picked = jobsRef.current.find((item) => item.id === selectedRef.current)
      if (picked) void loadStats([picked])
    }, 5000)
    // Refresh the list when the window is focused again (a job may have been sent from LeadsGhr meanwhile).
    const refresh = () => {
      if (!runningRef.current) void load()
    }
    window.addEventListener('focus', refresh)
    return () => {
      chrome.storage.onChanged.removeListener(listener)
      window.removeEventListener('focus', refresh)
      clearInterval(timer)
      clearInterval(readsTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function connect() {
    setError('')
    try {
      await connectDataFolder()
      await load()
    } catch (failure) {
      setError(String(failure).replace(/^Error:\s*/, ''))
    }
  }

  async function remove(job: ZillowJob) {
    if (
      !confirm(
        `Remove "${job.title}" from the list? LeadsGhr keeps the agents already saved for it.`,
      )
    )
      return
    setError('')
    try {
      await removeJob(job.id)
      if (selectedRef.current === job.id) pick('')
      await load()
    } catch (failure) {
      setError(String(failure).replace(/^Error:\s*/, ''))
    }
  }

  async function archive(ids: string[], value: boolean) {
    setError('')
    try {
      await setArchived(ids, value)
      if (value && ids.includes(selectedRef.current)) pick('')
      setChecked(new Set())
      await load()
    } catch (failure) {
      setError(String(failure).replace(/^Error:\s*/, ''))
    }
  }

  const toggleChecked = (id: string) =>
    setChecked((all) => {
      const next = new Set(all)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const activeJobs = jobs?.filter((item) => !archived.has(item.id)) ?? []
  const archivedJobs = jobs?.filter((item) => archived.has(item.id)) ?? []
  const checkedActive = activeJobs.filter(
    (item) => checked.has(item.id) && !(running && item.id === selected),
  )
  const checkedArchived = archivedJobs.filter((item) => checked.has(item.id))
  const job = jobs?.find((item) => item.id === selected) ?? null
  const summary = job ? summaries[job.id] : undefined
  const progress = summary?.progress ?? null
  const counts: Counts = progress?.counts?.perLocation ? progress.counts : noCounts
  const own = job ? stats[job.id] : undefined
  // Finished locations: this profile's record plus every results file marked complete.
  const done = new Set<number>([...(summary?.done ?? []), ...(own?.completed ?? [])])
  const read = job ? reads[job.id] : undefined
  // The numbers come from the job's own results files, so they keep updating with the desktop app closed. In Python
  // mode the desktop app reads the profiles, so its counts (read.json) are used when they are higher.
  const listed = own?.listings ?? counts.agents
  const agents = own?.agents ?? counts.agents
  const duplicates = own?.duplicates ?? 0
  const desktopProfiles = read?.profiles ?? 0
  const useDesktop = desktopProfiles > (own?.profiles ?? 0)
  const profilesRead = useDesktop ? desktopProfiles : (own?.profiles ?? counts.profiles ?? 0)
  const withEmail = useDesktop
    ? (read?.withEmail ?? Math.max(0, desktopProfiles - (read?.withoutEmail ?? 0)))
    : (own?.withEmail ?? 0)
  const withoutEmail = useDesktop ? (read?.withoutEmail ?? 0) : (own?.withoutEmail ?? 0)
  const queued = Math.max(0, agents - profilesRead)
  const noAgents = own?.noAgents ?? counts.noAgents
  const perLocation = own?.perLocation ?? counts.perLocation
  const total = job?.locations.length ?? 0
  const finished = !!job && done.size >= total
  const remaining = job?.locations.filter((location) => !done.has(location.index)) ?? []
  const state = progress?.state

  const doneCount = (item: ZillowJob) =>
    new Set([...(summaries[item.id]?.done ?? []), ...(stats[item.id]?.completed ?? [])]).size
  const jobStatus = (item: ZillowJob) => {
    const info = summaries[item.id]
    const count = doneCount(item)
    if (running && item.id === selected) return { label: 'Running', tone: 'run' }
    if (count >= item.locations.length) return { label: 'Finished', tone: 'ok' }
    if (info?.progress?.state === 'blocked') return { label: 'Stopped by Zillow', tone: 'warn' }
    if (count || info?.progress) return { label: 'Paused', tone: 'warn' }
    return { label: 'Not started', tone: '' }
  }
  const statusOf = (index: number) =>
    done.has(index)
      ? { label: 'Done', tone: 'ok' }
      : state === 'blocked' && progress?.current === index
        ? { label: 'Stopped by Zillow', tone: 'warn' }
        : running && progress?.current === index
          ? state === 'waiting'
            ? { label: 'Waiting to start', tone: 'run' }
            : { label: `Reading page ${Math.max(progress?.page ?? 1, 1)}`, tone: 'run' }
          : !running && progress?.current === index && state !== 'finished'
            ? { label: 'Paused here', tone: 'warn' }
            : { label: 'Waiting', tone: '' }

  return (
    <div className="sc-settings">
      <header className="sc-settings-head">
        <img src="/icon.svg" alt="" width={44} height={44} />
        <h1>LeadsGhr Zillow</h1>
      </header>
      <p className="sc-settings-lead">
        Runs the Zillow locations sent from LeadsGhr's Zillow Scraper: opens each location's public
        agent list, reads every results page, and when Zillow stops one search at 375 agents
        continues with narrower name, price, specialty, and language searches. It saves the agents
        for the LeadsGhr desktop app. Every job you send is saved in the list below; pick one, then
        start, pause, and stop it from the toolbar popup or here.
      </p>

      <section className="sc-panel">
        <div className="sc-panel-head">
          <div>
            <h2>Data folder</h2>
            <p>
              Jobs, progress, and the agents found are stored as files in{' '}
              <code>{DATA_FOLDER_PATH}</code>, so the desktop app can read them and rebuilding the
              extension does not remove them.
            </p>
          </div>
          <button type="button" className="sc-primary sc-fit" onClick={() => void connect()}>
            {folder === 'connected'
              ? 'Change folder'
              : folder === 'needs-permission'
                ? 'Allow folder'
                : 'Choose folder'}
          </button>
        </div>
        {folder === 'connected' ? (
          <p className="sc-state-ok">
            {icons.check}Connected. Agents are saved there as each page is read.
          </p>
        ) : folder ? (
          <p className="sc-state-bad">
            {folder === 'needs-permission'
              ? 'Chrome needs permission again. Select Allow folder, then Allow on every visit.'
              : 'Not chosen yet. Choose the folder once so LeadsGhr Zillow can read jobs and save agents there.'}
          </p>
        ) : null}
      </section>
      <div className="sc-layout">
        <div className="sc-col sc-col-side">
          <section className="sc-panel">
            <div className="sc-panel-head">
              <div>
                <h2>Jobs</h2>
                <p>
                  {activeJobs.length
                    ? 'Saved jobs from LeadsGhr, newest first. Select a job to see its numbers and locations and run it. Tick jobs and select Archive selected to hide them; their results stay.'
                    : jobs?.length
                      ? 'Every job is archived. Restore one from the archived list below.'
                      : 'No saved jobs yet. In LeadsGhr, open Zillow Scraper, select Start scraping, choose the states and locations, then select Start. Each job you send is added here.'}
                </p>
              </div>
              {!!activeJobs.length && (
                <button
                  type="button"
                  className="sc-secondary sc-fit"
                  disabled={!checkedActive.length || folder !== 'connected'}
                  title="Hide the ticked jobs from this list. Their results stay, and the desktop app still imports them."
                  onClick={() =>
                    void archive(
                      checkedActive.map((item) => item.id),
                      true,
                    )
                  }
                >
                  {icons.archive}Archive selected
                  {checkedActive.length ? ` (${checkedActive.length})` : ''}
                </button>
              )}
            </div>
            {!!activeJobs.length && (
              <div className="sc-table-wrap">
                <table className="sc-table sc-jobs">
                  <thead>
                    <tr>
                      <th aria-label="Select for archiving" />
                      <th>Job</th>
                      <th>Sent</th>
                      <th>Locations</th>
                      <th>Status</th>
                      <th>Agents</th>
                      <th aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {activeJobs.map((item) => {
                      const status = jobStatus(item)
                      const info = summaries[item.id]
                      const isSelected = item.id === selected
                      const locked = running && !isSelected
                      return (
                        <tr
                          key={item.id}
                          className={`${isSelected ? 'sc-row-selected' : ''}${locked ? ' sc-row-locked' : ''}`}
                          aria-selected={isSelected}
                          onClick={() => !running && pick(item.id)}
                        >
                          <td onClick={(event) => event.stopPropagation()}>
                            <input
                              type="checkbox"
                              className="sc-check"
                              aria-label={`Select ${item.title} for archiving`}
                              checked={checked.has(item.id)}
                              disabled={running && isSelected}
                              onChange={() => toggleChecked(item.id)}
                            />
                          </td>
                          <td>
                            <label className="sc-job-pick">
                              <input
                                type="radio"
                                name="job"
                                checked={isSelected}
                                disabled={running}
                                onChange={() => pick(item.id)}
                              />
                              <span>{item.title}</span>
                            </label>
                          </td>
                          <td className="sc-muted">{new Date(item.createdAt).toLocaleString()}</td>
                          <td>
                            {doneCount(item)} of {item.locations.length}
                          </td>
                          <td>
                            <span className={`sc-pill${status.tone ? ` sc-${status.tone}` : ''}`}>
                              {status.tone === 'run' && <i className="sc-spin" />}
                              {status.tone === 'ok' && icons.check}
                              {status.label}
                            </span>
                          </td>
                          <td>{stats[item.id]?.agents ?? info?.progress?.counts?.agents ?? 0}</td>
                          <td>
                            <button
                              type="button"
                              className="sc-icon-button"
                              title="Remove from the list"
                              aria-label={`Remove ${item.title}`}
                              disabled={running || folder !== 'connected'}
                              onClick={(event) => {
                                event.stopPropagation()
                                void remove(item)
                              }}
                            >
                              {icons.trash}
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {error && !job && <p className="sc-error">{error}</p>}
          </section>

          {!!archivedJobs.length && (
            <section className="sc-panel">
              <div className="sc-panel-head">
                <div>
                  <h2>Archived jobs</h2>
                  <p>
                    Hidden from the job list. Their results are kept and the desktop app still
                    imports them.
                  </p>
                </div>
                <button
                  type="button"
                  className="sc-secondary sc-fit"
                  disabled={!checkedArchived.length || folder !== 'connected'}
                  onClick={() =>
                    void archive(
                      checkedArchived.map((item) => item.id),
                      false,
                    )
                  }
                >
                  {icons.restore}Restore selected
                  {checkedArchived.length ? ` (${checkedArchived.length})` : ''}
                </button>
              </div>
              <div className="sc-table-wrap">
                <table className="sc-table sc-jobs">
                  <thead>
                    <tr>
                      <th aria-label="Select for restoring" />
                      <th>Job</th>
                      <th>Sent</th>
                      <th>Locations</th>
                      <th>Agents</th>
                    </tr>
                  </thead>
                  <tbody>
                    {archivedJobs.map((item) => (
                      <tr
                        key={item.id}
                        className={item.id === selected ? 'sc-row-selected' : ''}
                        onClick={() => !running && pick(item.id)}
                      >
                        <td onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="sc-check"
                            aria-label={`Select ${item.title} for restoring`}
                            checked={checked.has(item.id)}
                            onChange={() => toggleChecked(item.id)}
                          />
                        </td>
                        <td>{item.title}</td>
                        <td className="sc-muted">{new Date(item.createdAt).toLocaleString()}</td>
                        <td>
                          {doneCount(item)} of {item.locations.length}
                        </td>
                        <td>{stats[item.id]?.agents ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        <div className="sc-col sc-col-main">
          {!job && (
            <section className="sc-panel sc-empty-job">
              <p className="sc-muted">Select a job on the left to see its numbers and locations.</p>
            </section>
          )}
          {job && (
            <section className="sc-panel">
              <div className="sc-panel-head">
                <div>
                  <h2>{job.title}</h2>
                  <p>Sent from LeadsGhr on {new Date(job.createdAt).toLocaleString()}.</p>
                </div>
                <div className="sc-controls">
                  {running ? (
                    <>
                      <button
                        type="button"
                        className="sc-secondary sc-fit"
                        onClick={() => (control.current.action = 'pause')}
                      >
                        {icons.pause}Pause
                      </button>
                      <button
                        type="button"
                        className="sc-secondary sc-fit sc-danger"
                        onClick={() => (control.current.action = 'stop')}
                      >
                        {icons.stop}Stop
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="sc-primary sc-fit"
                      disabled={folder !== 'connected' || finished}
                      onClick={() => void start()}
                    >
                      {icons.play}
                      {finished
                        ? 'Finished'
                        : done.size || progress
                          ? `Resume from ${remaining[0]?.label}`
                          : 'Start scraping'}
                    </button>
                  )}
                </div>
              </div>
              <dl className="sc-facts">
                <div>
                  <dt>States</dt>
                  <dd>{statesOf(job)}</dd>
                </div>
                <div>
                  <dt>Locations</dt>
                  <dd>
                    {done.size} of {total} done
                  </dd>
                </div>
                <div>
                  <dt>Current page</dt>
                  <dd>{running && progress?.page ? progress.page : '—'}</dd>
                </div>
                <div>
                  <dt>Time</dt>
                  <dd>
                    {progress?.startedAt
                      ? elapsedClock(
                          (running ? now : Date.parse(progress.updatedAt)) - progress.startedAt,
                        )
                      : '—'}
                  </dd>
                </div>
              </dl>
              <div className="sc-bar">
                <i
                  style={{
                    width: `${total ? Math.round(((done.size + (running ? 0.5 : 0)) / total) * 100) : 0}%`,
                  }}
                />
              </div>
              <div className="sc-stats sc-stats-wide sc-zillow-stats">
                <div>
                  <b>{agents}</b>
                  <small>unique agents</small>
                </div>
                <div>
                  <b>{listed}</b>
                  <small>listings found</small>
                </div>
                <div>
                  <b>{duplicates}</b>
                  <small>duplicate listings</small>
                </div>
                <div>
                  <b>{profilesRead}</b>
                  <small>profiles read</small>
                </div>
                <div>
                  <b>{queued}</b>
                  <small>profiles queued</small>
                </div>
                <div>
                  <b>{withEmail}</b>
                  <small>profiles with email</small>
                </div>
                <div>
                  <b>{withoutEmail}</b>
                  <small>profiles without email</small>
                </div>
                <div>
                  <b>{noAgents}</b>
                  <small>locations with no agents</small>
                </div>
              </div>
              {progress?.message && (
                <p className={`sc-status${state === 'blocked' ? ' sc-status-warn' : ''}`}>
                  {running && <i className="sc-dot" />}
                  {running || (state !== 'running' && state !== 'waiting')
                    ? progress.message
                    : 'Interrupted (the LeadsGhr Zillow tab was closed). Resume to continue.'}
                </p>
              )}
              {error && <p className="sc-error">{error}</p>}

              <h3 className="sc-subhead">Locations</h3>
              <p className="sc-muted sc-small">
                In the order they run. Each opens in a new tab in this window, every results page is
                read, then it closes; finished locations are not opened again when you resume.
              </p>
              <div className="sc-table-wrap">
                <table className="sc-table">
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
                    {job.locations.map((location) => {
                      const status = statusOf(location.index)
                      return (
                        <tr key={location.index}>
                          <td>{location.index + 1}</td>
                          <td>
                            <span className="sc-loc">
                              {icons.pin}
                              {location.label}
                            </span>
                          </td>
                          <td className="sc-muted">
                            {location.url.replace(
                              'https://www.zillow.com/professionals/real-estate-agent-reviews',
                              '…',
                            )}
                          </td>
                          <td>
                            <span className={`sc-pill${status.tone ? ` sc-${status.tone}` : ''}`}>
                              {status.tone === 'run' && <i className="sc-spin" />}
                              {status.tone === 'ok' && icons.check}
                              {status.label}
                            </span>
                          </td>
                          <td>
                            {perLocation[location.index] ?? (done.has(location.index) ? '—' : '')}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className="sc-muted sc-small">
                About {job.pacing.pagePauseSec} seconds between results pages,{' '}
                {job.pacing.locationPauseSec} seconds between locations, and{' '}
                {job.pacing.profileMode === 'python'
                  ? 'agent profiles read by the LeadsGhr desktop app with its Python script, in batches'
                  : `${job.pacing.profilePauseSec} seconds between agent profiles (after each results page)`}{' '}
                (from LeadsGhr's Zillow timing when this job was sent). If Zillow shows its Press
                &amp; Hold page, LeadsGhr Zillow stops and keeps what it saved. Tip: run it in a
                Chrome profile kept for this.
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LicenseGate product="zillow" logo="/icon.svg">
      <Settings />
    </LicenseGate>
  </React.StrictMode>,
)
