// Builds one LeadsGhr Chrome extension and packages it (Windows and Linux):
//   node scripts/package-extension.mjs tracker|mailer|scraper|zillow
// 1. Builds it (pnpm --filter <package> build).
// 2. Packs dist/ into the extension's ZIP in the repository (apps/<folder>/<zip>), which the installer ships.
//    A local-mode build (LEADSGHR_MODE=local in .env) skips the license check, so it must never replace that ZIP:
//    it is packed into a temporary file instead and only the LeadsGhr extensions folder is updated.
// 3. Copies the ZIP to <LeadsGhr>/extensions (C:\LeadsGhr\extensions on Windows, ~/LeadsGhr/extensions on Linux)
//    and unpacks it into the same-named folder beside it, the folder Chrome loads with Load unpacked. That folder
//    is emptied first except its data folder (the user's templates, preferences, jobs and results), which is
//    never deleted or overwritten. The path stays the same, so Chrome keeps the extension's ID.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { emptyExceptData, leadsGhrRoot, unzipInto, zipFolder } from './lib/leadsghr-files.mjs'
import { readLocalMode } from './local-mode.mjs'

const EXTENSIONS = {
  tracker: { name: 'LeadsGhr Tracker', folder: 'extension', pkg: '@leadsghr/extension', zip: 'leadsghr-tracker.zip', dataFolder: false },
  mailer: { name: 'LeadsGhr Mailer', folder: 'mailer-extension', pkg: '@leadsghr/mailer-extension', zip: 'leadsghr-mailer.zip', dataFolder: true },
  scraper: { name: 'LeadsGhr Scraper', folder: 'scraper-extension', pkg: '@leadsghr/scraper-extension', zip: 'leadsghr-scraper.zip', dataFolder: true },
  zillow: { name: 'LeadsGhr Zillow', folder: 'zillow-extension', pkg: '@leadsghr/zillow-extension', zip: 'leadsghr-zillow.zip', dataFolder: true },
}

const key = process.argv[2]
const extension = EXTENSIONS[key]
if (!extension) {
  console.error(`Usage: node scripts/package-extension.mjs ${Object.keys(EXTENSIONS).join('|')}`)
  process.exit(1)
}

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const extensionRoot = join(projectRoot, 'apps', extension.folder)
const distRoot = join(extensionRoot, 'dist')

// pnpm is pnpm.cmd on Windows, so it runs through the shell there.
const build = spawnSync('pnpm', ['--filter', extension.pkg, 'build'], { cwd: projectRoot, stdio: 'inherit', shell: process.platform === 'win32' })
if (build.status !== 0) throw new Error(`${extension.name} build failed.`)
if (!existsSync(join(distRoot, 'manifest.json'))) throw new Error('Built manifest is missing.')

let archivePath = join(extensionRoot, extension.zip)
if (readLocalMode(projectRoot)) {
  archivePath = join(tmpdir(), extension.zip)
  console.warn(`LEADSGHR_MODE is local: this build skips the license check. The repository ZIP is left unchanged; only ${join(leadsGhrRoot(), 'extensions')} is updated.`)
}
zipFolder(distRoot, archivePath)
console.log(`Created ${archivePath}`)

const installRoot = join(leadsGhrRoot(), 'extensions')
mkdirSync(installRoot, { recursive: true })
const zipCopy = join(installRoot, extension.zip)
copyFileSync(archivePath, zipCopy)
console.log(`Copied to ${zipCopy}`)

const unpackedRoot = join(installRoot, extension.zip.replace(/\.zip$/, ''))
emptyExceptData(unpackedRoot)
unzipInto(archivePath, unpackedRoot)
if (extension.dataFolder) mkdirSync(join(unpackedRoot, 'data'), { recursive: true })
console.log(`Extracted to ${unpackedRoot}${extension.dataFolder ? ` (kept ${join(unpackedRoot, 'data')})` : ''}`)
