import { useEffect, useState } from 'react'
import { BrandMark, Button, Icon } from '@leadsghr/ui'
import type { PythonInstallEvent, PythonStatus } from '@leadsghr/schemas'

type PythonBridge = {
  pythonStatus(): Promise<PythonStatus>
  installPython(): Promise<PythonStatus>
  onPythonInstallEvent(callback: (event: PythonInstallEvent) => void): () => void
}
const bridge = () => (window as Window & { leadsGhrDesktop?: Partial<PythonBridge> }).leadsGhrDesktop

/** The Python Install Python installs (same version as apps/desktop/src/python.ts). */
const INSTALL_VERSION = '3.14.10'

const glyph = (path: string, size = 22) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path} />
  </svg>
)
/** A terminal window with a prompt: Python is the program that runs the profile script. */
const TERMINAL = glyph('M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM7 10l3 2-3 2M12.5 15H17')
const CHECK = glyph('m5 12 5 5 9-10', 16)

const STEPS: { stage: PythonInstallEvent['stage']; label: string }[] = [
  { stage: 'downloading', label: 'Download Python from python.org (about 32 MB)' },
  { stage: 'checking', label: 'Check it against python.org’s published fingerprint' },
  { stage: 'installing', label: 'Install it for your Windows account (no administrator rights)' },
]
const ORDER: PythonInstallEvent['stage'][] = ['downloading', 'checking', 'installing', 'done']

/**
 * Preferences → Zillow → Python: which Python reads agent profiles (LeadsGhr's own, one installed on this PC, or
 * none), with Install Python when none is found. Install Python opens a window like LeadsGhr Setup that downloads python.org's
 * installer, checks it, installs it for this Windows user, and then shows the installed version.
 */
export function PythonSettings() {
  const [status, setStatus] = useState<PythonStatus | null>(null)
  const [open, setOpen] = useState(false)
  const [event, setEvent] = useState<PythonInstallEvent | null>(null)
  /** The last step reached (kept when an error arrives, to mark the step that failed). */
  const [phase, setPhase] = useState<PythonInstallEvent['stage']>('downloading')
  const running = event !== null && event.stage !== 'done' && event.stage !== 'error'

  useEffect(() => {
    let active = true
    void bridge()
      ?.pythonStatus?.()
      .then((next) => active && setStatus(next))
      .catch(() => active && setStatus({ version: null, source: null, installing: false, canInstall: false }))
    const off = bridge()?.onPythonInstallEvent?.((next) => {
      if (!active) return
      setEvent(next)
      if (next.stage !== 'error') setPhase(next.stage)
    })
    return () => {
      active = false
      off?.()
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (key: KeyboardEvent) => {
      if (key.key === 'Escape' && !running) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, running])

  async function install() {
    const api = bridge()
    if (!api?.installPython) {
      setEvent({ stage: 'error', message: 'Restart the desktop app to enable Install Python.' })
      return
    }
    setPhase('downloading')
    setEvent({ stage: 'downloading', percent: 0, message: 'Starting the download…' })
    try {
      setStatus(await api.installPython())
    } catch (error) {
      setEvent({ stage: 'error', message: String(error).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, '') })
    }
  }

  function openInstaller() {
    setEvent(null)
    setOpen(true)
  }

  const version = status?.version
  const reached = event ? ORDER.indexOf(event.stage === 'error' ? phase : event.stage) : -1

  return (
    <>
      {/* Laid out like the other preference groups (title, description, and a bordered list of options). */}
      <section className="la-profile-preference-group">
        <div>
          <h2>Python</h2>
          <p>
            The Python script that reads Zillow agent profiles (Read agent profiles → With the Python script) runs with
            Python.{' '}
            {status && !status.canInstall
              ? 'On Linux it uses the computer’s own Python 3, which most distributions include.'
              : 'LeadsGhr brings its own, so normally there is nothing to install.'}
          </p>
        </div>
        <div className="la-profile-option-list">
          <div className="la-profile-option la-timing-row">
            <span>
              <strong>Python for agent profiles</strong>
              <small>
                {status === null
                  ? 'Checking for Python…'
                  : version
                    ? status.source === 'bundled'
                      ? `Python ${version} comes with LeadsGhr.`
                      : `Python ${version} is installed on this computer.`
                    : status.canInstall
                      ? 'Python is not installed. Reading agent profiles with the Python script needs it.'
                      : 'Python 3 is not installed. Install it with your package manager, then reopen this page.'}
              </small>
            </span>
            {version ? (
              <span className="la-python-version">Python {version}</span>
            ) : status && !status.canInstall ? (
              <code className="la-python-command">sudo apt install python3</code>
            ) : status ? (
              <Button type="button" onClick={openInstaller}>
                <Icon name="download" size={16} /> Install Python
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      {open ? (
        <div className="la-pyinst-backdrop" role="presentation">
          <div className="la-pyinst" role="dialog" aria-modal="true" aria-labelledby="la-pyinst-title">
            <div className="la-pyinst__hero" aria-hidden="true">
              <span className="la-pyinst__logo">
                <BrandMark size={34} />
              </span>
              <span className="la-pyinst__plus">+</span>
              <span className="la-pyinst__logo is-python">{TERMINAL}</span>
            </div>
            <h2 id="la-pyinst-title">{event?.stage === 'done' ? 'Python is installed' : `Install Python ${INSTALL_VERSION}`}</h2>
            <p className="la-pyinst__lead">
              {event?.stage === 'done'
                ? `Python ${event.version ?? INSTALL_VERSION} is ready. LeadsGhr will use it to read Zillow agent profiles.`
                : 'LeadsGhr downloads the official Python installer from python.org, checks it, and installs it for your Windows account. It takes about a minute.'}
            </p>
            <ol className="la-pyinst__steps">
              {STEPS.map((step, index) => {
                const state =
                  event?.stage === 'error' && index === reached
                    ? 'is-error'
                    : reached > index
                      ? 'is-done'
                      : reached === index
                        ? 'is-active'
                        : ''
                return (
                  <li key={step.stage} className={state}>
                    <span className="la-pyinst__dot">{state === 'is-done' ? CHECK : index + 1}</span>
                    {step.label}
                  </li>
                )
              })}
            </ol>
            {event && event.stage !== 'error' ? (
              <div
                className={`la-pyinst__track${event.stage === 'installing' ? ' is-busy' : ''}`}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={event.stage === 'installing' ? undefined : (event.percent ?? 0)}
              >
                <div
                  className="la-pyinst__fill"
                  style={event.stage === 'installing' ? undefined : { transform: `scaleX(${(event.percent ?? 0) / 100})` }}
                />
              </div>
            ) : null}
            {event ? (
              <p className={`la-pyinst__status${event.stage === 'error' ? ' is-error' : ''}`} role="status">
                {event.message}
              </p>
            ) : null}
            <div className="la-pyinst__actions">
              {event?.stage === 'done' ? (
                <Button type="button" onClick={() => setOpen(false)}>
                  Done
                </Button>
              ) : event?.stage === 'error' ? (
                <>
                  <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                    Close
                  </Button>
                  <Button type="button" onClick={() => void install()}>
                    Try again
                  </Button>
                </>
              ) : (
                <>
                  {running ? null : (
                    <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                      Cancel
                    </Button>
                  )}
                  <Button type="button" disabled={running} onClick={() => void install()}>
                    {running ? 'Installing…' : 'Install'}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}

