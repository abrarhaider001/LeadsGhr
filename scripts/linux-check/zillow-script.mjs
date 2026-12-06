// Linux check, run by .github/workflows/linux-check.yml from the repository root.
// Linux: runs the real Zillow profile script with the system python3 against fake profile pages served locally (no
// Zillow), for Show Chrome on/off and Show the terminal on/off (xterm, as the app does when it is the terminal found),
// then checks the windows on the virtual screen, the profiles read, and that Chrome was closed afterwards.
import { execFileSync, execSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const script = join(process.cwd(), 'apps/zillow-extension/public/python/leadsghr_zillow_profiles.py')
const chrome = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].find((p) => existsSync(p))
const folder = '/tmp/lg-python-test'
rmSync(folder, { recursive: true, force: true })
mkdirSync(folder, { recursive: true })
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end('<!doctype html><title>LeadsGhr test profile</title><h1>Jane Test</h1><a href="tel:5551234567">Call</a>')
}).listen(8765)

const windows = () => {
  try {
    return execSync('xwininfo -root -tree', { encoding: 'utf8' })
  } catch {
    return ''
  }
}
/** Chrome processes still using this test's profile (pgrep without a shell, so the search does not count itself). */
const running = (marker) => {
  try {
    return String(execFileSync('pgrep', ['-f', '--', marker], { encoding: 'utf8' }).trim().split(/\s+/).filter(Boolean).length)
  } catch {
    return '0'
  }
}

async function run(showChrome, showTerminal) {
  const label = `chrome-${showChrome ? 'shown' : 'hidden'}_terminal-${showTerminal ? 'shown' : 'hidden'}`
  const output = join(folder, `${label}.jsonl`)
  const jobFile = join(folder, `${label}.json`)
  const profile = join(folder, `profile-${label}`)
  writeFileSync(output, '')
  writeFileSync(jobFile, JSON.stringify({
    profiles: [1, 2].map((n) => ({ profileUrl: `http://127.0.0.1:8765/profile/test${n}/`, name: `Test agent ${n}` })),
    batch: 2, pause: 1, loadWait: 10, showChrome, chrome, chromeProfile: profile, output, stopFile: join(folder, 'stop'),
  }))
  // The same commands apps/desktop/src/zillow-profiles.ts uses on Linux (xterm is the terminal found here).
  if (showTerminal) spawn('xterm', ['-T', 'LeadsGhr Zillow', '-e', 'python3', '-u', script, jobFile], { detached: true, stdio: 'ignore' }).unref()
  else spawn('python3', ['-u', script, jobFile], { detached: true, stdio: 'ignore' }).unref()
  await wait(8000)
  const tree = windows()
  const terminal = tree.includes('"LeadsGhr Zillow"')
  const chromeWindow = /LeadsGhr test profile|Google Chrome/.test(tree)
  for (let i = 0; i < 80 && !readFileSync(output, 'utf8').includes('"done"'); i++) await wait(500)
  await wait(1500)
  const lines = readFileSync(output, 'utf8').trim().split('\n').filter(Boolean)
  const read = lines.filter((line) => line.includes('"text"')).length
  if (read !== 2 || terminal !== showTerminal || chromeWindow !== showChrome || running(profile) !== '0') process.exitCode = 1
  console.log(`${label}: terminal ${terminal ? 'VISIBLE' : 'not visible'}; Chrome window ${chromeWindow ? 'VISIBLE' : 'not visible'}; profiles read ${read}/2; Chrome processes left after done: ${running(profile)}; last line ${lines.at(-1)}`)
}

for (const [showChrome, showTerminal] of [[true, true], [true, false], [false, true], [false, false]]) {
  await run(showChrome, showTerminal)
  await wait(5000)
}
server.close()
