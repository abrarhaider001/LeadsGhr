import { app, BrowserWindow, clipboard, ipcMain, safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  activateLicense,
  checkStoredLicense,
  createLicenseUser,
  deleteAccessRoleRemote,
  isLicenseRole,
  listAccessRolesRemote,
  loadMyAccessRole,
  listLicenseUsers,
  saveAccessRoleRemote,
  localLicenseView,
  isLocalMode,
  licenseMessage,
  modeFromEnvFile,
  revokeLicenseUser,
  type LicenseRole,
  type LicenseView,
  type StoredLicense,
} from '@leadsghr/license'
import type Database from 'better-sqlite3'
import { createAccessRoleStore } from './access-roles'
import { leadsGhrDataFile } from './data-folder'
import { sendLicenseKeyEmail } from './mail'

/*
 * Desktop license (AGENTS.md, "License keys"). The activated license lives in C:\LeadsGhr\data\license.bin,
 * encrypted with Windows' per-user encryption (Electron safeStorage), so the key cannot be read from the
 * file. installation.bin holds this installation's random ID; it is kept when a license is removed, so the
 * same installation can re-activate its key. The renderer only ever receives a LicenseView (no full key);
 * Settings → License copies the full key through `leadsghr:license:copy`, which writes it to the clipboard here.
 */

const licenseFile = () => leadsGhrDataFile('license.bin')
const installationFile = () => leadsGhrDataFile('installation.bin')

function encrypt(value: string): Buffer {
  if (!safeStorage.isEncryptionAvailable())
    throw new Error(
      process.platform === 'win32'
        ? 'Windows encryption is unavailable, so the license cannot be stored safely.'
        : 'The system keyring is unavailable (for example GNOME Keyring or KWallet), so the license cannot be stored safely.',
    )
  return safeStorage.encryptString(value)
}

async function decrypt(path: string): Promise<string | null> {
  try {
    return safeStorage.decryptString(await readFile(path))
  } catch {
    return null
  }
}

async function installationId(): Promise<string> {
  const saved = await decrypt(installationFile())
  if (saved && saved.length >= 16) return saved
  const id = randomUUID()
  await writeFile(installationFile(), encrypt(id))
  return id
}

async function readLicense(): Promise<StoredLicense | null> {
  const text = await decrypt(licenseFile())
  if (!text) return null
  try {
    const parsed = JSON.parse(text) as Partial<StoredLicense>
    if (typeof parsed.key !== 'string' || typeof parsed.expiresAt !== 'string') return null
    return {
      key: parsed.key,
      expiresAt: parsed.expiresAt,
      keyEnd: typeof parsed.keyEnd === 'string' ? parsed.keyEnd : parsed.key.slice(-8),
      products: parsed.products ?? {},
      activatedAt: typeof parsed.activatedAt === 'string' ? parsed.activatedAt : new Date().toISOString(),
      lastCheckedAt:
        typeof parsed.lastCheckedAt === 'string' ? parsed.lastCheckedAt : new Date().toISOString(),
      role: isLicenseRole(parsed.role) ? parsed.role : 'user',
      ...(typeof parsed.accessRoleId === 'string' ? { accessRoleId: parsed.accessRoleId } : {}),
      ...(typeof parsed.accessRoleName === 'string' ? { accessRoleName: parsed.accessRoleName } : {}),
      name: typeof parsed.name === 'string' ? parsed.name : '',
      email: typeof parsed.email === 'string' ? parsed.email : '',
    }
  } catch {
    return null
  }
}

async function requireAdminLicense(): Promise<
  { ok: true; key: string; installationId: string } | { ok: false; message: string }
> {
  if (localMode() || current?.state !== 'active' || current.local)
    return {
      ok: false,
      message: 'User management needs an activated admin license (not local mode).',
    }
  if (current.role !== 'admin')
    return { ok: false, message: 'Only an admin license can manage users.' }
  const stored = await readLicense()
  if (!stored?.key) return { ok: false, message: 'Activate an admin license first.' }
  return { ok: true, key: stored.key, installationId: await installationId() }
}

async function saveLicense(stored: StoredLicense | null): Promise<void> {
  if (stored) await writeFile(licenseFile(), encrypt(JSON.stringify(stored)))
  else await rm(licenseFile(), { force: true })
}

let current: LicenseView | null = null

/**
 * Local mode (LEADSGHR_MODE=local): no license key is needed. It works only while developing (`pnpm dev`, not an
 * installed app), so a release can never start without licensing. The value comes from the environment, or else
 * from the repository's .env file (two folders above apps/desktop).
 */
export function localMode(): boolean {
  if (app.isPackaged) return false
  let value = process.env.LEADSGHR_MODE
  if (value === undefined) {
    try {
      value = modeFromEnvFile(readFileSync(resolve(app.getAppPath(), '../../.env'), 'utf8'))
    } catch {
      /* No .env file: production mode. */
    }
  }
  return isLocalMode(value)
}

/** The start-up check: re-validate the stored key; remove it when it is expired, revoked, or used elsewhere. */
export async function checkLicense(): Promise<LicenseView> {
  if (localMode()) return (current = localLicenseView())
  const result = await checkStoredLicense(await readLicense(), 'desktop', await installationId())
  if (result.view.state === 'locked' && result.view.reason !== 'offline') await saveLicense(null)
  else if (result.stored) await saveLicense(result.stored)
  current = result.view
  return current
}

/** True once a license check passed in this session; IPC that does real work can rely on it. */
export const licenseActive = () => current?.state === 'active'

export function registerLicenseIpc(db: Database.Database): void {
  const accessRoles = createAccessRoleStore(db)
  const present = (view: LicenseView): LicenseView => {
    if (view.state !== 'active' || view.local) return view
    const accessRoleId = view.accessRoleId ?? accessRoles.roleIdForEmail(view.email)
    current = accessRoleId ? { ...view, accessRoleId } : view
    return current
  }
  // Checked once per start (the first call); later calls return the same result unless forced.
  let startupCheck: Promise<LicenseView> | null = null
  ipcMain.handle('leadsghr:license:status', async (event, force: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
    if (!startupCheck || force === true) startupCheck = checkLicense().then(present)
    return startupCheck
  })
  // Copies the activated key to the clipboard without sending it to the renderer.
  ipcMain.handle('leadsghr:license:copy', async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
    const stored = current?.state === 'active' && !current.local ? await readLicense() : null
    if (!stored?.key) return false
    clipboard.writeText(stored.key)
    return true
  })
  ipcMain.handle('leadsghr:license:logout', async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
    if (localMode()) return (current = localLicenseView())
    await saveLicense(null)
    startupCheck = null
    current = {
      state: 'locked',
      reason: 'missing',
      message: licenseMessage('missing', 'desktop'),
    }
    return current
  })
  ipcMain.handle('leadsghr:license:activate', async (event, input: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
    if (typeof input !== 'string' || input.length > 200) throw new Error('Enter a license key')
    if (localMode()) return (current = localLicenseView())
    try {
      const result = await activateLicense(input, 'desktop', await installationId())
      if (result.stored) await saveLicense(result.stored)
      startupCheck = Promise.resolve(present(result.view))
      return startupCheck
    } catch {
      return {
        state: 'locked',
        reason: 'error',
        message:
          'The license service did not answer. Check your internet connection and try again.',
      } satisfies LicenseView
    }
  })
  ipcMain.handle('leadsghr:license:users:list', async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
    const admin = await requireAdminLicense()
    if (!admin.ok) return { ok: false as const, message: admin.message }
    const listed = await listLicenseUsers(admin.key, 'desktop', admin.installationId)
    if (!listed.ok) return listed
    return {
      ok: true as const,
      users: listed.users.map((user) => {
        const assigned = accessRoles.assignmentFor(user.id, user.email)
        return assigned ? { ...user, accessRoleId: assigned.id, accessRoleName: assigned.name } : user
      }),
    }
  })
  ipcMain.handle('leadsghr:license:users:create', async (event, input: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
    const admin = await requireAdminLicense()
    if (!admin.ok) return { ok: false as const, message: admin.message }
    const body = input as {
      name?: unknown
      email?: unknown
      accessRoleId?: unknown
      expiresAt?: unknown
    }
    if (
      typeof body?.name !== 'string' ||
      typeof body?.email !== 'string' ||
      typeof body?.expiresAt !== 'string' ||
      typeof body?.accessRoleId !== 'string'
    )
      return { ok: false as const, message: 'Enter the name, email, role, and expiry date.' }
    let chosen: { name: string; licenseRole: LicenseRole }
    try {
      chosen = accessRoles.choice(body.accessRoleId)
    } catch (failure) {
      return { ok: false as const, message: failure instanceof Error ? failure.message : 'Choose a role from the list.' }
    }
    const created = await createLicenseUser(admin.key, 'desktop', admin.installationId, {
      name: body.name.slice(0, 120),
      email: body.email.slice(0, 200),
      role: chosen.licenseRole,
      expiresAt: body.expiresAt.slice(0, 40),
      accessRoleId: body.accessRoleId,
    })
    if (!created.ok) return created
    try {
      accessRoles.bindUser(created.user.id, created.user.email, body.accessRoleId)
    } catch {
      /* The key exists. The list still shows Admin or User until the role can be saved. */
    }
    const mailed = await sendLicenseKeyEmail({
      to: created.user.email,
      name: created.user.name,
      licenseKey: created.licenseKey,
      role: chosen.name,
      expiresAt: created.user.expiresAt,
    })
    return {
      ...created,
      emailSent: mailed.ok,
      ...(mailed.ok ? {} : { emailError: mailed.message }),
    }
  })
  ipcMain.handle('leadsghr:license:users:revoke', async (event, userId: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
    const admin = await requireAdminLicense()
    if (!admin.ok) return { ok: false as const, message: admin.message }
    if (typeof userId !== 'string' || userId.length > 80)
      return { ok: false as const, message: 'Choose a user to revoke.' }
    return revokeLicenseUser(admin.key, 'desktop', admin.installationId, userId)
  })
}

async function readyAdmin() {
  if (!current || current.state !== 'active') await checkLicense()
  return requireAdminLicense()
}

/** The license currently checked in this session, including the access role attached at sign-in. */
export function signedInLicense(): { email: string; role: 'admin' | 'user'; accessRoleId?: string } | null {
  if (!current || current.state !== 'active' || current.local) return null
  return {
    email: current.email,
    role: current.role,
    ...(current.accessRoleId ? { accessRoleId: current.accessRoleId } : {}),
  }
}

/** Role catalog in Supabase. Used when the desktop app is not in local mode. */
export async function remoteAccessRoleList() {
  const admin = await readyAdmin()
  if (!admin.ok) throw new Error(admin.message)
  const result = await listAccessRolesRemote(admin.key, 'desktop', admin.installationId)
  if (!result.ok) throw new Error(result.message)
  return result.roles
}

/** One role for the signed-in license. Returns null when the license service does not offer this call yet. */
export async function remoteOwnAccessRole(): Promise<unknown | null> {
  if (!current || current.state !== 'active') await checkLicense()
  if (!current || current.state !== 'active' || current.local) return null
  const stored = await readLicense()
  if (!stored?.key) return null
  const result = await loadMyAccessRole(stored.key, 'desktop', await installationId())
  if (!result.ok) return null
  return result.roles[0] ?? null
}

export async function remoteAccessRoleSave(input: unknown) {
  const admin = await readyAdmin()
  if (!admin.ok) throw new Error(admin.message)
  const body = input as { id?: string; name?: string; permissions?: unknown }
  if (typeof body?.name !== 'string' || !Array.isArray(body.permissions)) throw new Error('Enter a role name.')
  const result = await saveAccessRoleRemote(admin.key, 'desktop', admin.installationId, {
    roleId: typeof body.id === 'string' ? body.id : undefined,
    name: body.name,
    permissions: body.permissions as { page: string; read: boolean; add: boolean; update: boolean; delete: boolean }[],
  })
  if (!result.ok) throw new Error(result.message)
  return result.roles
}

export async function remoteAccessRoleDelete(id: string) {
  const admin = await readyAdmin()
  if (!admin.ok) throw new Error(admin.message)
  const result = await deleteAccessRoleRemote(admin.key, 'desktop', admin.installationId, id)
  if (!result.ok) throw new Error(result.message)
  return result.roles
}
