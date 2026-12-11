import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { unzipSync } from 'fflate'

/**
 * Unpacks an extension ZIP into its folder (Windows and Linux, pure JavaScript with fflate), with the same rules as
 * scripts/lib/leadsghr-files.mjs: entries may not leave the folder, and files the user already has under data/ are
 * never overwritten.
 */
export async function unzipInto(zipPath: string, destination: string) {
  const root = resolve(destination)
  await mkdir(root, { recursive: true })
  const entries = unzipSync(new Uint8Array(await readFile(zipPath)))
  for (const [rawName, bytes] of Object.entries(entries)) {
    const name = rawName.replace(/\\/g, '/')
    const target = resolve(root, ...name.split('/'))
    if (target !== root && !target.startsWith(root + sep)) throw new Error(`Unsafe path in ZIP: ${name}`)
    if (name.endsWith('/')) {
      await mkdir(target, { recursive: true })
      continue
    }
    if (name.startsWith('data/') && (await stat(target).catch(() => null))) continue
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes)
  }
}
