import { execFile } from 'node:child_process'

/**
 * Finds Python 3 for the Zillow profile script (profile mode "python"). Tries `python`, then the Windows Python
 * launcher `py -3`. The Microsoft Store placeholder `python.exe` (installed with Windows) prints nothing and fails, so
 * it counts as missing. A found Python is remembered; a missing one is looked for again next time, so installing
 * Python works without restarting LeadsGhr.
 */
export type PythonCommand = { command: string; args: string[]; version: string }

export const PYTHON_MISSING_MESSAGE =
  'Python 3 is needed to read Zillow agent profiles with the Python script, and it was not found on this PC. ' +
  'Install it from python.org (tick "Add python.exe to PATH" during setup), then try again. ' +
  'Or choose Preferences → Zillow → Read agent profiles → In the extension, after each page.'

const CANDIDATES: { command: string; args: string[] }[] = [
  { command: 'python', args: [] },
  { command: 'py', args: ['-3'] },
]

let found: PythonCommand | null = null

function versionOf(candidate: { command: string; args: string[] }) {
  return new Promise<string | null>((resolve) => {
    execFile(candidate.command, [...candidate.args, '--version'], { timeout: 8000, windowsHide: true }, (error, stdout, stderr) => {
      const match = /Python (3\.\d+(?:\.\d+)?)/.exec(`${stdout}${stderr}`)
      resolve(!error && match ? match[1]! : null)
    })
  })
}

/** Python 3's command and version, or null when it is not installed (or only the Store placeholder is). */
export async function findPython(): Promise<PythonCommand | null> {
  if (found) return found
  for (const candidate of CANDIDATES) {
    const version = await versionOf(candidate)
    if (version) return (found = { ...candidate, version })
  }
  return null
}
