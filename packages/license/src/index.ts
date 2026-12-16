/*
 * LeadsGhr license keys (see AGENTS.md, "License keys").
 *
 * The owner creates the first admin key in Supabase (`select create_license_key(..., 'admin')`). Admins can
 * then create more users from Settings → Users in the desktop app. A key is either `admin` or `user` and
 * always has a name and email. A key can be activated once per product; the activation is bound to one
 * installation through a random installation ID. Every product checks its key with the `license` Edge
 * Function when it starts and shows the license screen when the key is missing, expired, revoked, or used
 * elsewhere. Only licensing identity (key, name, email, role, product, installation ID, and dates) ever
 * reaches Supabase — never leads, recipients, or message content.
 */

/**
 * The app mode, set with LEADSGHR_MODE in the repository's .env file (or the environment): `local` turns license
 * keys off for development and testing; `production` (the default) requires them. Anything other than `local`,
 * including a missing value or a typo, counts as production. The desktop app honours `local` only when it is not
 * installed (`pnpm dev`); the extensions read it when they are built.
 */
export function isLocalMode(value: string | undefined | null): boolean {
  return (value ?? '').trim().toLowerCase() === 'local'
}

/** The LEADSGHR_MODE value written in a .env file's text, or undefined when the file does not set it. */
export function modeFromEnvFile(text: string): string | undefined {
  const line = text.match(/^\s*LEADSGHR_MODE\s*=\s*(.*)$/m)
  return line?.[1].replace(/\s+#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2')
}

/** Roles a license key can carry. Admins manage users; users run the same products without that page. */
export const LICENSE_ROLES = ['admin', 'user'] as const
export type LicenseRole = (typeof LICENSE_ROLES)[number]

export function isLicenseRole(value: unknown): value is LicenseRole {
  return value === 'admin' || value === 'user'
}

/** The license view used in local mode: active as admin, with nothing to check, copy, or renew. */
export function localLicenseView(now = new Date()): LicenseView {
  return {
    state: 'active',
    local: true,
    role: 'admin',
    name: 'Local',
    email: '',
    expiresAt: '9999-12-31T00:00:00.000Z',
    keyEnd: '',
    keyLength: 0,
    products: {},
    activatedAt: now.toISOString(),
    lastCheckedAt: now.toISOString(),
    offline: false,
  }
}

/** The Supabase Edge Function that activates and checks keys (`supabase/functions/license`). */
export const LICENSE_ENDPOINT = 'https://ihooxhqcoycumpvgogle.supabase.co/functions/v1/license'

/** Products a key can be activated on, once each. A new extension adds an entry here and in the Edge Function. */
export const LICENSE_PRODUCTS = [
  { id: 'desktop', name: 'Desktop app', short: 'Desktop app' },
  { id: 'mailer', name: 'LeadsGhr Mailer', short: 'Mailer' },
  { id: 'tracker', name: 'LeadsGhr Tracker', short: 'Tracker' },
  { id: 'scraper', name: 'LeadsGhr Scraper', short: 'Scraper' },
  { id: 'zillow', name: 'LeadsGhr Zillow', short: 'Zillow' },
] as const
export type LicenseProduct = (typeof LICENSE_PRODUCTS)[number]['id']

/** How long a product keeps working without reaching the license service (no internet at start-up). */
export const OFFLINE_GRACE_DAYS = 7

export type LicenseServerStatus =
  | 'active'
  | 'invalid'
  | 'expired'
  | 'revoked'
  | 'used'
  | 'not_activated'
export type ProductSlots = Partial<Record<LicenseProduct, 'used' | 'available'>>
export type LicenseResponse = {
  status: LicenseServerStatus
  expiresAt?: string
  keyEnd?: string
  products?: ProductSlots
  activatedAt?: string
  role?: LicenseRole
  name?: string
  email?: string
  /** Present only after an admin creates a user; the full key is shown once. */
  licenseKey?: string
  users?: LicenseUserSummary[]
  roles?: LicenseAccessRole[]
  accessRoleId?: string
  accessRoleName?: string
  error?: string
}
export type LicenseAccessPermission = {
  page: string
  read: boolean
  add: boolean
  update: boolean
  delete: boolean
}
export type LicenseAccessRole = {
  id: string
  name: string
  systemKey: 'owner' | 'admin' | 'organization' | 'user' | null
  createdAt: string
  permissions: LicenseAccessPermission[]
}
export type LicenseRequest = {
  action:
    | 'activate'
    | 'check'
    | 'list_users'
    | 'create_user'
    | 'revoke_user'
    | 'list_roles'
    | 'save_role'
    | 'delete_role'
    | 'my_role'
  key: string
  product: LicenseProduct
  installationId: string
  name?: string
  email?: string
  role?: LicenseRole
  expiresAt?: string
  /** Target license id when an admin revokes another user. */
  userId?: string
  /** Access role being saved or deleted. */
  roleId?: string
  /** Access role assigned to a new license user. */
  accessRoleId?: string
  permissions?: LicenseAccessPermission[]
}

/** One row on Settings → Users (never includes the full key). */
export type LicenseUserSummary = {
  id: string
  name: string
  email: string
  role: LicenseRole
  expiresAt: string
  revokedAt: string | null
  createdAt: string
  keyEnd: string
  products: ProductSlots
  /** Role chosen on Settings → Users. Stored in Supabase with the role catalog. */
  accessRoleId?: string
  accessRoleName?: string
}

/** What a product keeps locally (encrypted). The full key never leaves this record. */
export type StoredLicense = {
  key: string
  expiresAt: string
  keyEnd: string
  products: ProductSlots
  activatedAt: string
  lastCheckedAt: string
  role: LicenseRole
  /** The one role stored on the license key. */
  accessRoleId?: string
  accessRoleName?: string
  name: string
  email: string
}

/** What the UI is allowed to see: never the full key. */
export type LicenseView =
  | {
      state: 'active'
      role: LicenseRole
      name: string
      email: string
      expiresAt: string
      keyEnd: string
      keyLength?: number
      products: ProductSlots
      activatedAt: string
      lastCheckedAt: string
      offline: boolean
      /** Local mode (LEADSGHR_MODE=local): no key is needed or checked. */
      local?: boolean
      /** The role stored on this license key. */
      accessRoleId?: string
      accessRoleName?: string
    }
  | {
      state: 'locked'
      reason: LicenseServerStatus | 'missing' | 'offline' | 'error'
      message: string
      expiresAt?: string
      products?: ProductSlots
    }

/**
 * A license key is 32 characters: capital and small letters, digits, and the special characters !@#$%&*?
 * (made in Supabase from the name, email, time, and a random part; supabase/migrations/0006_license_key_32.sql).
 * Keys are case-sensitive. Older 64-character hex keys are still accepted.
 */
export const LICENSE_KEY_LENGTH = 32
const KEY_PATTERN = /^[A-HJ-NP-Za-km-np-z2-9!@#$%&*?]{32}$/
const LEGACY_KEY_PATTERN = /^[0-9A-Fa-f]{64}$/

/** Removes spaces and line breaks from a pasted key; returns the key, or null when it is not a valid key. */
export function normalizeLicenseKey(input: string): string | null {
  const key = input.replace(/\s/g, '')
  if (KEY_PATTERN.test(key)) return key
  return LEGACY_KEY_PATTERN.test(key) ? key.toLowerCase() : null
}

/** Shows only the last eight characters of a key. */
/** The key at its real length: one dot for each hidden character, then the last characters as they are. */
export const maskLicenseKey = (keyEnd: string, keyLength = LICENSE_KEY_LENGTH) =>
  KEY_MASK_CHAR.repeat(Math.max(0, keyLength - keyEnd.length)) + keyEnd

const productName = (product: LicenseProduct) =>
  LICENSE_PRODUCTS.find((item) => item.id === product)?.name ?? product

/** The sentence a product shows when its key cannot be used. */
export type LockReason = Extract<LicenseView, { state: 'locked' }>['reason']

export function licenseMessage(
  reason: LockReason,
  product: LicenseProduct,
  expiresAt?: string,
): string {
  const date = expiresAt
    ? new Date(expiresAt).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : ''
  switch (reason) {
    case 'invalid':
      return 'This license key does not exist. Check it for typos, or ask your admin for a key.'
    case 'expired':
      return `This key has expired${date ? ` (${date})` : ''}. Ask your admin for a new key.`
    case 'revoked':
      return 'This key has been turned off by your admin. Ask your admin for a new key.'
    case 'used':
      return `This key is already used for ${productName(product)} on another computer. Ask your admin for a new key.`
    case 'not_activated':
      return `This key is not activated for ${productName(product)} on this computer. Enter it again to activate.`
    case 'offline':
      return `LeadsGhr could not check your license for ${OFFLINE_GRACE_DAYS} days. Connect to the internet and try again.`
    case 'error':
      return 'The license service did not answer. Check your internet connection and try again.'
    default:
      return 'Enter the license key you received from your admin.'
  }
}

/** Calls the license service. Throws only when it cannot be reached (the caller decides about offline use). */
export async function callLicenseService(
  request: LicenseRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<LicenseResponse> {
  const response = await fetchImpl(LICENSE_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  const data = (await response.json().catch(() => null)) as LicenseResponse | null
  if (response.status >= 500 && !data?.status)
    throw new Error(data?.error || `License service unavailable (HTTP ${response.status})`)
  if (
    !data ||
    !['active', 'invalid', 'expired', 'revoked', 'used', 'not_activated'].includes(data.status ?? '')
  )
    throw new Error(data?.error || 'Unexpected answer from the license service')
  return data
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** True when the value is a usable email for a license user. */
export function isLicenseEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim())
}

/** Admin-only: list every license user (name, email, role, expiry; never the full key). */
export async function listLicenseUsers(
  key: string,
  product: LicenseProduct,
  installationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; users: LicenseUserSummary[] } | { ok: false; message: string }> {
  try {
    const response = await callLicenseService(
      { action: 'list_users', key, product, installationId },
      fetchImpl,
    )
    if (response.error && !Array.isArray(response.users))
      return { ok: false, message: response.error }
    if (response.status !== 'active' || !Array.isArray(response.users))
      return { ok: false, message: response.error || 'Only an admin license can manage users.' }
    return { ok: true, users: response.users }
  } catch {
    return {
      ok: false,
      message: 'The license service did not answer. Check your internet connection and try again.',
    }
  }
}

/** Admin-only: create a user license and return the new key once. */
export async function createLicenseUser(
  key: string,
  product: LicenseProduct,
  installationId: string,
  input: { name: string; email: string; role: LicenseRole; expiresAt: string; accessRoleId?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<
  | { ok: true; licenseKey: string; user: LicenseUserSummary }
  | { ok: false; message: string }
> {
  const name = input.name.trim()
  const email = input.email.trim().toLowerCase()
  if (!name) return { ok: false, message: "Enter the person's name." }
  if (!isLicenseEmail(email)) return { ok: false, message: 'Enter a valid email address.' }
  if (!isLicenseRole(input.role)) return { ok: false, message: 'Choose admin or user.' }
  if (!input.expiresAt || Number.isNaN(Date.parse(input.expiresAt)))
    return { ok: false, message: 'Choose an expiry date in the future.' }
  try {
    const response = await callLicenseService(
      {
        action: 'create_user',
        key,
        product,
        installationId,
        name,
        email,
        role: input.role,
        expiresAt: input.expiresAt,
        ...(input.accessRoleId ? { accessRoleId: input.accessRoleId } : {}),
      },
      fetchImpl,
    )
    if (response.error && (!response.licenseKey || !response.users?.[0]))
      return { ok: false, message: response.error }
    if (response.status !== 'active' || !response.licenseKey || !response.users?.[0])
      return { ok: false, message: response.error || 'Could not create the user.' }
    return { ok: true, licenseKey: response.licenseKey, user: response.users[0] }
  } catch {
    return {
      ok: false,
      message: 'The license service did not answer. Check your internet connection and try again.',
    }
  }
}

/** Admin-only: turn another user’s key off. */
export async function revokeLicenseUser(
  key: string,
  product: LicenseProduct,
  installationId: string,
  userId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; users: LicenseUserSummary[] } | { ok: false; message: string }> {
  if (!userId.trim()) return { ok: false, message: 'Choose a user to revoke.' }
  try {
    const response = await callLicenseService(
      { action: 'revoke_user', key, product, installationId, userId: userId.trim() },
      fetchImpl,
    )
    if (response.error && !Array.isArray(response.users))
      return { ok: false, message: response.error }
    if (response.status !== 'active' || !Array.isArray(response.users))
      return { ok: false, message: response.error || 'Could not revoke that user.' }
    return { ok: true, users: response.users }
  } catch {
    return {
      ok: false,
      message: 'The license service did not answer. Check your internet connection and try again.',
    }
  }
}

function rolesFrom(response: LicenseResponse, fallback: string) {
  if (response.error && !Array.isArray(response.roles)) return { ok: false as const, message: response.error }
  if (response.status !== 'active' || !Array.isArray(response.roles))
    return { ok: false as const, message: response.error || fallback }
  return { ok: true as const, roles: response.roles }
}

/** The signed-in license's own access role. Any active key can call this; it does not return the rest of the catalog. */
export async function loadMyAccessRole(
  key: string,
  product: LicenseProduct,
  installationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; roles: LicenseAccessRole[] } | { ok: false; message: string }> {
  try {
    const response = await callLicenseService({ action: 'my_role', key, product, installationId }, fetchImpl)
    return rolesFrom(response, 'Could not load your role.')
  } catch (failure) {
    return { ok: false, message: failure instanceof Error ? failure.message : 'Could not load your role.' }
  }
}

/** Admin-only: the role catalog stored in Supabase. */
export async function listAccessRolesRemote(
  key: string,
  product: LicenseProduct,
  installationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; roles: LicenseAccessRole[] } | { ok: false; message: string }> {
  try {
    const response = await callLicenseService({ action: 'list_roles', key, product, installationId }, fetchImpl)
    return rolesFrom(response, 'Could not load roles.')
  } catch {
    return { ok: false, message: 'The license service did not answer. Check your internet connection and try again.' }
  }
}

/** Admin-only: create or update a role and its page permissions in Supabase. */
export async function saveAccessRoleRemote(
  key: string,
  product: LicenseProduct,
  installationId: string,
  input: { roleId?: string; name: string; permissions: LicenseAccessPermission[] },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; roles: LicenseAccessRole[] } | { ok: false; message: string }> {
  try {
    const response = await callLicenseService(
      {
        action: 'save_role',
        key,
        product,
        installationId,
        name: input.name,
        permissions: input.permissions,
        ...(input.roleId ? { roleId: input.roleId } : {}),
      },
      fetchImpl,
    )
    return rolesFrom(response, 'Could not save the role.')
  } catch {
    return { ok: false, message: 'The license service did not answer. Check your internet connection and try again.' }
  }
}

/** Admin-only: delete a custom role from Supabase. Built-in roles are refused by the service. */
export async function deleteAccessRoleRemote(
  key: string,
  product: LicenseProduct,
  installationId: string,
  roleId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; roles: LicenseAccessRole[] } | { ok: false; message: string }> {
  try {
    const response = await callLicenseService(
      { action: 'delete_role', key, product, installationId, roleId },
      fetchImpl,
    )
    return rolesFrom(response, 'Could not delete the role.')
  } catch {
    return { ok: false, message: 'The license service did not answer. Check your internet connection and try again.' }
  }
}

/** True while the last successful check is recent enough to keep working without the license service. */
export function withinOfflineGrace(stored: StoredLicense, now = Date.now()): boolean {
  return (
    now - new Date(stored.lastCheckedAt).getTime() < OFFLINE_GRACE_DAYS * 24 * 60 * 60 * 1000 &&
    new Date(stored.expiresAt).getTime() > now
  )
}

/** Turns a service answer into the stored record (when active) and the view the UI shows. */
export function applyLicenseResponse(
  key: string,
  product: LicenseProduct,
  response: LicenseResponse,
  previous?: StoredLicense,
  now = new Date(),
): { stored: StoredLicense | null; view: LicenseView } {
  if (response.status === 'active' && response.expiresAt && response.keyEnd) {
    const role = isLicenseRole(response.role)
      ? response.role
      : isLicenseRole(previous?.role)
        ? previous.role
        : 'user'
    const accessRoleId =
      typeof response.accessRoleId === 'string' ? response.accessRoleId : previous?.accessRoleId
    const accessRoleName =
      typeof response.accessRoleName === 'string' ? response.accessRoleName : previous?.accessRoleName
    const stored: StoredLicense = {
      key,
      expiresAt: response.expiresAt,
      keyEnd: response.keyEnd,
      products: response.products ?? previous?.products ?? {},
      activatedAt: response.activatedAt ?? previous?.activatedAt ?? now.toISOString(),
      lastCheckedAt: now.toISOString(),
      role,
      ...(accessRoleId ? { accessRoleId } : {}),
      ...(accessRoleName ? { accessRoleName } : {}),
      name: (response.name ?? previous?.name ?? '').trim(),
      email: (response.email ?? previous?.email ?? '').trim().toLowerCase(),
    }
    return {
      stored,
      view: {
        state: 'active',
        role: stored.role,
        name: stored.name,
        email: stored.email,
        expiresAt: stored.expiresAt,
        keyEnd: stored.keyEnd,
        keyLength: stored.key.length,
        products: stored.products,
        activatedAt: stored.activatedAt,
        lastCheckedAt: stored.lastCheckedAt,
        offline: false,
        ...(stored.accessRoleId ? { accessRoleId: stored.accessRoleId } : {}),
        ...(stored.accessRoleName ? { accessRoleName: stored.accessRoleName } : {}),
      },
    }
  }
  const reason = response.status === 'active' ? 'error' : response.status
  return {
    stored: null,
    view: {
      state: 'locked',
      reason,
      message: licenseMessage(reason, product, response.expiresAt),
      expiresAt: response.expiresAt,
      products: response.products,
    },
  }
}

/** Start-up check shared by every product: re-validate the stored key, allowing offline use within the grace period. */
export async function checkStoredLicense(
  stored: StoredLicense | null,
  product: LicenseProduct,
  installationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ stored: StoredLicense | null; view: LicenseView }> {
  if (!stored)
    return {
      stored: null,
      view: { state: 'locked', reason: 'missing', message: licenseMessage('missing', product) },
    }
  try {
    return applyLicenseResponse(
      stored.key,
      product,
      await callLicenseService(
        { action: 'check', key: stored.key, product, installationId },
        fetchImpl,
      ),
      stored,
    )
  } catch {
    if (withinOfflineGrace(stored))
      return {
        stored,
        view: {
          state: 'active',
          role: isLicenseRole(stored.role) ? stored.role : 'user',
          name: stored.name ?? '',
          email: stored.email ?? '',
          ...(stored.accessRoleId ? { accessRoleId: stored.accessRoleId } : {}),
          ...(stored.accessRoleName ? { accessRoleName: stored.accessRoleName } : {}),
          expiresAt: stored.expiresAt,
          keyEnd: stored.keyEnd,
          keyLength: stored.key.length,
          products: stored.products,
          activatedAt: stored.activatedAt,
          lastCheckedAt: stored.lastCheckedAt,
          offline: true,
        },
      }
    return {
      stored,
      view: { state: 'locked', reason: 'offline', message: licenseMessage('offline', product) },
    }
  }
}

/** Activation shared by every product. Throws only when the license service cannot be reached. */
export async function activateLicense(
  input: string,
  product: LicenseProduct,
  installationId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ stored: StoredLicense | null; view: LicenseView }> {
  const key = normalizeLicenseKey(input)
  if (!key)
    return {
      stored: null,
      view: {
        state: 'locked',
        reason: 'invalid',
        message:
          'A license key is 32 characters (letters, digits, and !@#$%&*?). Paste the whole key and try again.',
      },
    }
  return applyLicenseResponse(
    key,
    product,
    await callLicenseService({ action: 'activate', key, product, installationId }, fetchImpl),
  )
}

/** Character shown in place of each hidden key character while typing. */
export const KEY_MASK_CHAR = '•'

/** What the key field shows: every character as a dot except the one at `reveal` (-1 shows none). */
export function maskKeyForDisplay(key: string, reveal = -1): string {
  return Array.from(key, (char, index) => (index === reveal ? char : KEY_MASK_CHAR)).join('')
}

/**
 * Applies an edit made to the masked field to the real key. `before` is what the field showed, `after` is
 * what it shows after the edit; the changed part between their common start and end is the typed, pasted, or
 * deleted text. Returns the new key and the position of the one typed character to reveal (-1 for a paste
 * or a deletion).
 */
export function applyMaskedKeyEdit(
  key: string,
  before: string,
  after: string,
): { key: string; reveal: number } {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  )
    end++
  const inserted = after.slice(start, after.length - end)
  return {
    key: key.slice(0, start) + inserted + key.slice(before.length - end),
    reveal: inserted.length === 1 ? start : -1,
  }
}
