// Puts Python's official embeddable package (a private, portable Python for 64-bit Windows) in
// apps/desktop/resources/python, which the installer ships as resources\python. LeadsGhr runs the Zillow profile
// script (apps/zillow-extension/public/python) with it, so users do not install Python themselves.
//
// The version and its SHA-256 are pinned. The hash is the one python.org publishes on the release page
// (https://www.python.org/downloads/release/python-31410/). To move to a newer Python, change both, check the hash on
// that version's release page, and run this script again (it replaces the folder when the version differs).
//
// Runs before every desktop build (apps/desktop package.json "build"); skips the download when the folder already
// holds this version. The folder is build output and is not committed (.gitignore). Windows only: on Linux LeadsGhr
// uses the system's own python3 (apps/desktop/src/python.ts), so nothing is downloaded.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipInto } from './lib/leadsghr-files.mjs'

if (process.platform !== 'win32') {
  console.log('Not Windows: LeadsGhr uses the system python3 here, so no Python is downloaded.')
  process.exit(0)
}

const VERSION = '3.14.10'
const SHA256 = '90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159'
const URL = `https://www.python.org/ftp/python/${VERSION}/python-${VERSION}-embed-amd64.zip`

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const target = join(root, 'apps', 'desktop', 'resources', 'python')
const marker = join(target, 'leadsghr-python-version.txt')
const python = join(target, 'python.exe')

if (existsSync(python) && existsSync(marker) && readFileSync(marker, 'utf8').trim() === VERSION) {
  console.log(`Python ${VERSION} is already in ${target}`)
  process.exit(0)
}

console.log(`Downloading ${URL}`)
const response = await fetch(URL)
if (!response.ok) throw new Error(`Python download failed: HTTP ${response.status}`)
const zip = Buffer.from(await response.arrayBuffer())
const hash = createHash('sha256').update(zip).digest('hex')
if (hash !== SHA256) throw new Error(`Python download has the wrong SHA-256 (${hash}); expected ${SHA256}.`)

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
const zipPath = join(target, '..', `python-${VERSION}-embed-amd64.zip`)
writeFileSync(zipPath, zip)
try {
  unzipInto(zipPath, target)
} finally {
  rmSync(zipPath, { force: true })
}

// The profile script needs only the standard library: check those modules load in this Python.
const check = execFileSync(python, ['-c', 'import base64, json, os, socket, struct, subprocess, sys, time, urllib.parse, urllib.request; print(sys.version.split()[0])'], {
  encoding: 'utf8',
}).trim()
if (check !== VERSION) throw new Error(`The bundled Python reports version ${check}, expected ${VERSION}.`)
writeFileSync(marker, `${VERSION}\n`)
console.log(`Python ${VERSION} ready in ${target}`)
