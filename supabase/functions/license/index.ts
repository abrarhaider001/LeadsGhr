import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

/*
 * LeadsGhr license service (AGENTS.md, "License keys"). Called by the desktop app and every extension:
 *   POST { action: 'activate' | 'check' | 'my_role' | 'list_users' | 'create_user' | 'revoke_user' | 'list_roles' | 'save_role' | 'delete_role', key, product, installationId, ... }
 * A key is activated once per product and bound to the installation that activated it. Each key stores
 * one access role. Answers carry status, expiry, last eight characters, that role, name, email, and
 * which products the key is used on. Managing users requires a role that can add users (Owner always can).
 */

const PRODUCTS = ['desktop', 'mailer', 'tracker', 'scraper', 'zillow'] as const
const PAGES = [
  'Dashboard', 'Pipeline', 'Crawler', 'New Search', 'Niche Library', 'Zillow Scraper',
  'Email Filtering', 'Email Validation', 'Email Spam Check', 'Email Templates',
  'Email Sending', 'Email Tracking', 'LeadsGhr Scraper',
  'Leads', 'Runs', 'Profiles', 'Exports', 'Compliance',
  'Profile', 'Preferences', 'License', 'Users', 'Pricing', 'Roles',
] as const
const SYSTEM_KEYS = ['owner', 'admin', 'organization', 'user'] as const
const allowed = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...allowed, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })

/** Same rules as packages/license normalizeLicenseKey and the SQL function normalize_license_key (0006). */
function normalizeKey(input: string): string | null {
  const key = input.replace(/\s/g, '')
  if (/^[A-HJ-NP-Za-km-np-z2-9!@#$%&*?]{32}$/.test(key)) return key
  return /^[0-9A-Fa-f]{64}$/.test(key) ? key.toLowerCase() : null
}

async function sha256(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

type Db = ReturnType<typeof createClient>
type LicenseRow = {
  id: string
  license_key: string
  expires_at: string
  revoked_at: string | null
  access_role_id: string
  name: string | null
  email: string | null
}
type ActivationRow = { product: string; installation_hash: string; activated_at: string }

const slots = (list: { product: string }[] | null) =>
  Object.fromEntries(PRODUCTS.map((item) => [item, list?.some((row) => row.product === item) ? 'used' : 'available']))

type CatalogRole = {
  id: string
  name: string
  systemKey: string | null
  permissions: { page: string; add: boolean }[]
}

/** Owner can always manage users. Every other role can when its Users page allows Add. */
const managesUsers = (role: CatalogRole | undefined) => {
  if (!role) return false
  if (role.systemKey === 'owner') return true
  return role.permissions.some((item) => item.page === 'Users' && item.add)
}

async function listUsers(db: Db) {
  const { data: keys, error } = await db
    .from('license_keys')
    .select('id, name, email, access_role_id, expires_at, revoked_at, created_at, license_key')
    .order('created_at', { ascending: false })
  if (error) throw new Error('License list failed')
  const { data: activations } = await db.from('license_activations').select('license_id, product')
  const byLicense = new Map<string, string[]>()
  for (const row of activations ?? []) {
    const list = byLicense.get(row.license_id) ?? []
    list.push(row.product)
    byLicense.set(row.license_id, list)
  }
  const catalog = await listRoles(db)
  const roleOfId = new Map(catalog.map((role) => [role.id, role]))
  return (keys ?? []).map((row) => {
    const accessRoleId = row.access_role_id as string
    const role = roleOfId.get(accessRoleId)
    return {
      id: row.id as string,
      name: row.name as string,
      email: row.email as string,
      role: managesUsers(role) ? 'admin' : 'user',
      expiresAt: row.expires_at as string,
      revokedAt: (row.revoked_at as string | null) ?? null,
      createdAt: row.created_at as string,
      keyEnd: String(row.license_key).slice(-8),
      products: slots((byLicense.get(row.id as string) ?? []).map((product) => ({ product }))),
      accessRoleId,
      accessRoleName: role?.name ?? '',
    }
  })
}

const flagsFor = (systemKey: string | null, page: string) => {
  const all = { read: true, add: true, update: true, delete: true }
  const none = { read: false, add: false, update: false, delete: false }
  if (systemKey === 'owner') return all
  if ((systemKey === 'admin' || systemKey === 'organization') && (page === 'Pricing' || page === 'Roles')) return none
  if (systemKey === 'user' && (page === 'Pricing' || page === 'Roles' || page === 'Users')) return none
  if (systemKey === 'user' && (page === 'Profile' || page === 'Preferences' || page === 'License'))
    return { read: true, add: false, update: true, delete: false }
  if (systemKey === null) return none
  return all
}

async function listRoles(db: Db) {
  const { data: roles, error } = await db.from('access_roles').select('id, name, system_key, created_at')
  if (error) throw new Error(error.message)
  const { data: permissions, error: permissionError } = await db
    .from('access_role_permissions')
    .select('role_id, page, can_read, can_add, can_update, can_delete')
  if (permissionError) throw new Error(permissionError.message)
  const rank = (key: string | null) => (key === 'owner' ? 0 : key === 'admin' ? 1 : key === 'organization' ? 2 : key === 'user' ? 3 : 4)
  return [...(roles ?? [])]
    .sort((a, b) => rank(a.system_key as string | null) - rank(b.system_key as string | null) || String(a.created_at).localeCompare(String(b.created_at)))
    .map((role) => {
      const systemKey = (SYSTEM_KEYS.find((item) => item === role.system_key) ?? null) as (typeof SYSTEM_KEYS)[number] | null
      return {
        id: role.id as string,
        name: role.name as string,
        systemKey,
        createdAt: role.created_at as string,
        permissions: PAGES.map((page) => {
          const row = (permissions ?? []).find((item) => item.role_id === role.id && item.page === page)
          const flags = row
            ? { read: Boolean(row.can_read), add: Boolean(row.can_add), update: Boolean(row.can_update), delete: Boolean(row.can_delete) }
            : flagsFor(systemKey, page)
          if (systemKey === 'owner' && page === 'Roles') flags.read = true
          return { page, ...flags }
        }),
      }
    })
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response(null, { headers: allowed })
  if (request.method !== 'POST') return json({ error: 'Use POST' }, 405)
  const body = (await request.json().catch(() => null)) as {
    action?: string
    key?: string
    product?: string
    installationId?: string
    name?: string
    email?: string
    role?: string
    expiresAt?: string
    userId?: string
    roleId?: string
    accessRoleId?: string
    permissions?: { page?: string; read?: boolean; add?: boolean; update?: boolean; delete?: boolean }[]
  } | null
  const actions = ['activate', 'check', 'list_users', 'create_user', 'revoke_user', 'list_roles', 'save_role', 'delete_role', 'my_role'] as const
  const key = typeof body?.key === 'string' ? normalizeKey(body.key) : null
  const product = PRODUCTS.find((item) => item === body?.product)
  const installation =
    typeof body?.installationId === 'string' && /^[A-Za-z0-9-]{16,100}$/.test(body.installationId)
      ? body.installationId
      : null
  if (!body || !actions.includes((body.action ?? '') as (typeof actions)[number]) || !product || !installation)
    return json({ error: 'Invalid request' }, 400)
  if (!key) return json({ status: 'invalid' })

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: license, error } = await db
    .from('license_keys')
    .select('id, license_key, expires_at, revoked_at, access_role_id, name, email')
    .eq('license_key', key)
    .maybeSingle()
  if (error) return json({ error: 'License lookup failed' }, 500)
  if (!license) return json({ status: 'invalid' })
  const row = license as LicenseRow
  if (row.revoked_at) return json({ status: 'revoked' })
  if (new Date(row.expires_at).getTime() <= Date.now()) return json({ status: 'expired', expiresAt: row.expires_at })

  const installationHash = await sha256(`leadsghr-installation:${installation}`)
  const { data: activations } = await db
    .from('license_activations')
    .select('product, installation_hash, activated_at')
    .eq('license_id', row.id)
  let mine = (activations as ActivationRow[] | null)?.find((item) => item.product === product)

  if (!mine && body.action === 'activate') {
    const { error: insertError } = await db
      .from('license_activations')
      .insert({ license_id: row.id, product, installation_hash: installationHash })
    if (insertError)
      mine =
        (
          await db
            .from('license_activations')
            .select('product, installation_hash, activated_at')
            .eq('license_id', row.id)
            .eq('product', product)
            .maybeSingle()
        ).data ?? undefined
    else mine = { product, installation_hash: installationHash, activated_at: new Date().toISOString() }
  }
  if (!mine) return json({ status: 'not_activated', expiresAt: row.expires_at, products: slots(activations) })
  if (mine.installation_hash !== installationHash) return json({ status: 'used', products: slots(activations) })

  await db
    .from('license_activations')
    .update({ last_checked_at: new Date().toISOString() })
    .eq('license_id', row.id)
    .eq('product', product)

  const all = [...(activations ?? []).filter((item) => item.product !== product), mine]
  const catalog = await listRoles(db)
  const assigned = catalog.find((role) => role.id === row.access_role_id)
  const active = {
    status: 'active' as const,
    expiresAt: row.expires_at,
    keyEnd: row.license_key.slice(-8),
    products: slots(all),
    activatedAt: mine.activated_at,
    role: managesUsers(assigned) ? ('admin' as const) : ('user' as const),
    name: row.name ?? '',
    email: row.email ?? '',
    accessRoleId: row.access_role_id,
    ...(assigned ? { accessRoleName: assigned.name } : {}),
  }

  if (body.action === 'activate' || body.action === 'check') return json(active)

  // Any active license can read its own role. The full catalog stays with people who can add users.
  if (body.action === 'my_role') {
    if (!assigned) return json({ ...active, error: 'Your role was not found.' }, 404)
    return json({ ...active, roles: [assigned] })
  }

  if (!managesUsers(assigned)) return json({ ...active, error: 'Only an admin license can manage users.' }, 403)

  try {
    if (body.action === 'list_users') return json({ ...active, users: await listUsers(db) })

    if (body.action === 'list_roles') return json({ ...active, roles: await listRoles(db) })

    if (body.action === 'delete_role') {
      const roleId = typeof body.roleId === 'string' ? body.roleId.trim() : ''
      if (!/^[0-9a-f-]{36}$/i.test(roleId)) return json({ ...active, error: 'That role was not found.' }, 400)
      const { data: target } = await db.from('access_roles').select('id, system_key').eq('id', roleId).maybeSingle()
      if (!target) return json({ ...active, error: 'That role was not found.' }, 404)
      if (target.system_key) return json({ ...active, error: 'Owner, Admin, Organization, and User stay in the list.' }, 400)
      const { count: assignedKeys } = await db
        .from('license_keys')
        .select('id', { count: 'exact', head: true })
        .eq('access_role_id', roleId)
      if (assignedKeys) return json({ ...active, error: 'That role is still assigned to a user.' }, 400)
      const { error: deleteError } = await db.from('access_roles').delete().eq('id', roleId)
      if (deleteError) return json({ ...active, error: deleteError.message }, 500)
      return json({ ...active, roles: await listRoles(db) })
    }

    if (body.action === 'save_role') {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      const roleId = typeof body.roleId === 'string' && /^[0-9a-f-]{36}$/i.test(body.roleId) ? body.roleId : ''
      if (!name || name.length > 80) return json({ ...active, error: 'Enter a role name.' }, 400)
      const sent = new Map(
        (body.permissions ?? [])
          .filter((item) => PAGES.includes(item.page as (typeof PAGES)[number]))
          .map((item) => [item.page as string, item]),
      )
      const existing = roleId
        ? (await db.from('access_roles').select('id, system_key, name').eq('id', roleId).maybeSingle()).data
        : null
      if (roleId && !existing) return json({ ...active, error: 'That role was not found.' }, 404)
      const systemKey = (existing?.system_key as string | null) ?? null
      const storedName = systemKey ? (existing?.name as string) : name
      const { data: duplicate } = await db.from('access_roles').select('id, name')
      if ((duplicate ?? []).some((item) => item.id !== existing?.id && String(item.name).toLowerCase() === storedName.toLowerCase()))
        return json({ ...active, error: 'A role with that name already exists.' }, 400)
      const id = (existing?.id as string) ?? crypto.randomUUID()
      if (!existing) {
        const { error: insertError } = await db.from('access_roles').insert({ id, name: storedName, system_key: null })
        if (insertError) return json({ ...active, error: insertError.message }, 500)
      } else if (!systemKey) {
        const { error: renameError } = await db.from('access_roles').update({ name: storedName }).eq('id', id)
        if (renameError) return json({ ...active, error: renameError.message }, 500)
      }
      const rows = PAGES.map((page) => {
        const item = sent.get(page)
        const flags = item
          ? { read: Boolean(item.read), add: Boolean(item.add), update: Boolean(item.update), delete: Boolean(item.delete) }
          : flagsFor(systemKey, page)
        if (systemKey === 'owner' && page === 'Roles') flags.read = true
        return { role_id: id, page, can_read: flags.read, can_add: flags.add, can_update: flags.update, can_delete: flags.delete }
      })
      const { error: clearError } = await db.from('access_role_permissions').delete().eq('role_id', id)
      if (clearError) return json({ ...active, error: clearError.message }, 500)
      const { error: writeError } = await db.from('access_role_permissions').insert(rows)
      if (writeError) return json({ ...active, error: writeError.message }, 500)
      return json({ ...active, roles: await listRoles(db) })
    }

    if (body.action === 'revoke_user') {
      const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json({ ...active, error: 'Choose a user to revoke.' }, 400)
      if (userId === row.id) return json({ ...active, error: 'You cannot revoke your own license.' }, 400)
      const { data: target } = await db.from('license_keys').select('id, revoked_at').eq('id', userId).maybeSingle()
      if (!target) return json({ ...active, error: 'That user was not found.' }, 404)
      if (!target.revoked_at) await db.from('license_keys').update({ revoked_at: new Date().toISOString() }).eq('id', userId)
      return json({ ...active, users: await listUsers(db) })
    }

    // create_user
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
    const accessRoleId = typeof body.accessRoleId === 'string' && /^[0-9a-f-]{36}$/i.test(body.accessRoleId) ? body.accessRoleId : ''
    const expiresAt = typeof body.expiresAt === 'string' ? body.expiresAt : ''
    if (!name) return json({ ...active, error: "Enter the person's name." }, 400)
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ...active, error: 'Enter a valid email address.' }, 400)
    if (!accessRoleId || !catalog.some((role) => role.id === accessRoleId))
      return json({ ...active, error: 'Choose a role from the list.' }, 400)
    if (!expiresAt || Number.isNaN(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now())
      return json({ ...active, error: 'Choose an expiry date in the future.' }, 400)

    const { data: newKey, error: createError } = await db.rpc('create_license_key', {
      p_name: name,
      p_email: email,
      p_expires_at: new Date(expiresAt).toISOString(),
      p_access_role_id: accessRoleId,
    })
    if (createError || typeof newKey !== 'string')
      return json({ ...active, error: createError?.message || 'Could not create the user.' }, 500)

    const users = await listUsers(db)
    const created = users.find((item) => item.email === email && item.keyEnd === newKey.slice(-8))
    if (!created) return json({ ...active, error: 'User was created but could not be listed.', licenseKey: newKey }, 500)
    return json({ ...active, licenseKey: newKey, users: [created] })
  } catch (failure) {
    return json({ ...active, error: failure instanceof Error ? failure.message : 'User management failed' }, 500)
  }
})
