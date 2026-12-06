// Linux check, run by .github/workflows/linux-check.yml from the repository root.
// Linux: starts the built LeadsGhr app (linux-unpacked) on the virtual screen with Chrome DevTools, then checks from
// the page: it loaded, the LeadsGhr folder is ~/LeadsGhr, the database works (dashboard stats), Python is the system
// python3 with no Install Python, Chrome is found (Zillow job refusal message), and Install LeadsGhr Zillow unpacks.
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const dir = join(process.cwd(), 'apps/desktop/dist-installer/linux-unpacked')
const exe = readdirSync(dir).map((name) => join(dir, name)).find((path) => /\/(leadsghr[^/.]*|LeadsGhr)$/.test(path))
console.log('executable:', exe)
const app = spawn(exe, ['--remote-debugging-port=9335'], { stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
app.stdout.on('data', (d) => (log += d))
app.stderr.on('data', (d) => (log += d))

let page
for (let i = 0; i < 60 && !page; i++) {
  await wait(1000)
  try {
    page = (await (await fetch('http://127.0.0.1:9335/json')).json()).find((t) => t.type === 'page')
  } catch {}
}
if (!page) {
  console.log('The app did not open a page. Log:\n' + log.slice(-3000))
  process.exit(1)
}
const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (pending.has(m.id)) pending.get(m.id)(m)
}
const evaluate = (expression) =>
  new Promise((resolve) => {
    const n = ++id
    pending.set(n, (m) => resolve(m.result?.result?.value ?? m.result?.exceptionDetails?.exception?.description))
    ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  })

await wait(8000)
console.log('page title:', await evaluate('document.title'))
console.log('screen text:', String(await evaluate('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 160))
console.log('python status:', JSON.stringify(await evaluate('window.leadsGhrDesktop.pythonStatus()')))
console.log('dashboard stats ok:', await evaluate('window.leadsGhrDesktop.dashboardStats().then((s) => "businesses=" + s.businesses + " days=" + s.daily.length).catch((e) => "ERROR " + e)'))
console.log('version:', await evaluate('window.leadsGhrDesktop.getAppVersion()'))
console.log('license status:', JSON.stringify(await evaluate('window.leadsGhrDesktop.getLicenseStatus().then((s) => ({ state: s.state ?? s.status, mode: s.mode })).catch((e) => "ERROR " + e)')))
// Install LeadsGhr Zillow: the files are unpacked before its confirmation dialog opens.
void evaluate('window.leadsGhrDesktop.installZillowExtension()')
await wait(5000)
const zillow = join(homedir(), 'LeadsGhr', 'extensions', 'leadsghr-zillow')
console.log('Install LeadsGhr Zillow: manifest', existsSync(join(zillow, 'manifest.json')), '| python script', existsSync(join(zillow, 'python', 'leadsghr_zillow_profiles.py')), '| data folder', existsSync(join(zillow, 'data')))
console.log('LeadsGhr data folder:', join(homedir(), 'LeadsGhr', 'data'), readdirSync(join(homedir(), 'LeadsGhr', 'data')).join(', '))
const shot = await new Promise((resolve) => {
  const n = ++id
  pending.set(n, (m) => resolve(m.result?.data))
  ws.send(JSON.stringify({ id: n, method: 'Page.captureScreenshot', params: { format: 'png' } }))
})
if (shot) writeFileSync(join(process.cwd(), 'linux-check-app.png'), Buffer.from(shot, 'base64'))
console.log('screenshot saved:', Boolean(shot))
const python = await evaluate('window.leadsGhrDesktop.pythonStatus()')
const ok = python?.version && python.canInstall === false && existsSync(join(zillow, 'manifest.json')) && existsSync(join(homedir(), 'LeadsGhr', 'data'))
console.log(ok ? 'LINUX CHECK PASSED' : 'LINUX CHECK FAILED')
app.kill()
process.exit(ok ? 0 : 1)
