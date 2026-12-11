import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

/*
 * LeadsGhr license service (AGENTS.md, "License keys"). Called by the desktop app and every extension:
 *   POST { action: 'activate' | 'check' | 'list_users' | 'create_user' | 'revoke_user', key, product, installationId, ... }
 * A key is activated once per product and bound to the installation that activated it. Answers carry
 * status, expiry, last eight characters, role, name, email, and which products the key is used on.
 * Admin actions (list/create/revoke users) require an active admin key on this installation.
 */

const PRODUCTS = ['desktop', 'mailer', 'tracker', 'scraper', 'zillow'] as const
const ROLES = ['admin', 'user'] as const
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
  role: string | null
  name: string | null
  email: string | null
}
type ActivationRow = { product: string; installation_hash: string; activated_at: string }

const slots = (list: { product: string }[] | null) =>
  Object.fromEntries(PRODUCTS.map((item) => [item, list?.some((row) => row.product === item) ? 'used' : 'available']))

const roleOf = (value: string | null | undefined) => (value === 'admin' ? 'admin' : 'user')

async function listUsers(db: Db) {
  const { data: keys, error } = await db
    .from('license_keys')
    .select('id, name, email, role, expires_at, revoked_at, created_at, license_key')
    .order('created_at', { ascending: false })
  if (error) throw new Error('License list failed')
  const { data: activations } = await db.from('license_activations').select('license_id, product')
  const byLicense = new Map<string, string[]>()
  for (const row of activations ?? []) {
    const list = byLicense.get(row.license_id) ?? []
    list.push(row.product)
    byLicense.set(row.license_id, list)
  }
  return (keys ?? []).map((row) => ({
    id: row.id as string,
    name: row.name as string,
    email: row.email as string,
    role: roleOf(row.role as string),
    expiresAt: row.expires_at as string,
    revokedAt: (row.revoked_at as string | null) ?? null,
    createdAt: row.created_at as string,
    keyEnd: String(row.license_key).slice(-8),
    products: slots((byLicense.get(row.id as string) ?? []).map((product) => ({ product }))),
  }))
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
  } | null
  const actions = ['activate', 'check', 'list_users', 'create_user', 'revoke_user'] as const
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
    .select('id, license_key, expires_at, revoked_at, role, name, email')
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
  const active = {
    status: 'active' as const,
    expiresAt: row.expires_at,
    keyEnd: row.license_key.slice(-8),
    products: slots(all),
    activatedAt: mine.activated_at,
    role: roleOf(row.role),
    name: row.name ?? '',
    email: row.email ?? '',
  }

  if (body.action === 'activate' || body.action === 'check') return json(active)

  if (active.role !== 'admin') return json({ ...active, error: 'Only an admin license can manage users.' }, 403)

  try {
    if (body.action === 'list_users') return json({ ...active, users: await listUsers(db) })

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
    const role = ROLES.find((item) => item === body.role) ?? null
    const expiresAt = typeof body.expiresAt === 'string' ? body.expiresAt : ''
    if (!name) return json({ ...active, error: "Enter the person's name." }, 400)
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ...active, error: 'Enter a valid email address.' }, 400)
    if (!role) return json({ ...active, error: 'Choose admin or user.' }, 400)
    if (!expiresAt || Number.isNaN(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now())
      return json({ ...active, error: 'Choose an expiry date in the future.' }, 400)

    const { data: newKey, error: createError } = await db.rpc('create_license_key', {
      p_name: name,
      p_email: email,
      p_expires_at: new Date(expiresAt).toISOString(),
      p_role: role,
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
