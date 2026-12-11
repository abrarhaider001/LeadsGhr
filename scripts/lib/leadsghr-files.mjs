// Shared by the build scripts (package-extension.mjs, fetch-python-embed.mjs): where LeadsGhr's own folder is, and
// ZIP packing and unpacking with fflate (pure JavaScript), so the scripts run the same on Windows and Linux.
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { unzipSync, zipSync } from 'fflate'

/**
 * LeadsGhr's own folder, the same as apps/desktop/src/paths.ts: C:\LeadsGhr on Windows (the system drive),
 * ~/LeadsGhr on Linux and other systems.
 */
export function leadsGhrRoot() {
  if (process.platform === 'win32') return join(`${process.env.SystemDrive ?? 'C:'}\\`, 'LeadsGhr')
  return join(homedir(), 'LeadsGhr')
}

/** Every file under `folder`, as paths relative to it with forward slashes. */
function filesUnder(folder, prefix = '') {
  const files = []
  for (const entry of readdirSync(join(folder, prefix), { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) files.push(...filesUnder(folder, name))
    else if (entry.isFile()) files.push(name)
  }
  return files
}

/** Packs every file under `folder` into a ZIP at `zipPath` (paths inside the ZIP use forward slashes). */
export function zipFolder(folder, zipPath) {
  const entries = {}
  for (const name of filesUnder(folder)) entries[name] = [readFileSync(join(folder, name)), { mtime: statSync(join(folder, name)).mtime }]
  rmSync(zipPath, { force: true })
  writeFileSync(zipPath, zipSync(entries, { level: 9 }))
}

/**
 * Unpacks `zipPath` into `destination`. Entries may not leave the folder, and files the user already has under
 * data/ are never overwritten (the same rules as the desktop app's installer for LeadsGhr Zillow).
 */
export function unzipInto(zipPath, destination) {
  const root = resolve(destination)
  mkdirSync(root, { recursive: true })
  const entries = unzipSync(new Uint8Array(readFileSync(zipPath)))
  for (const [rawName, bytes] of Object.entries(entries)) {
    const name = rawName.replace(/\\/g, '/')
    const target = resolve(root, ...name.split('/'))
    if (target !== root && !target.startsWith(root + sep)) throw new Error(`Unsafe path in ZIP: ${name}`)
    if (name.endsWith('/')) {
      mkdirSync(target, { recursive: true })
      continue
    }
    if (name.startsWith('data/') && statSafe(target)) continue
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, bytes)
  }
}

function statSafe(path) {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** Empties `folder` except its data folder (the user's records), creating the folder if needed. */
export function emptyExceptData(folder) {
  mkdirSync(folder, { recursive: true })
  for (const name of readdirSync(folder)) if (name.toLowerCase() !== 'data') rmSync(join(folder, name), { recursive: true, force: true })
}
