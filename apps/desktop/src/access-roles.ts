import { randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type Database from 'better-sqlite3'
import {
  ACCESS_PAGES,
  accessRoleSaveSchema,
  accessRoleSchema,
  defaultAccess,
  protectOwnerAccess,
  type AccessFlags,
  type AccessPageId,
  type AccessRole,
  type AccessSystemKey,
} from '@leadsghr/schemas'

const SYSTEM: { id: string; key: AccessSystemKey; name: string }[] = [
  { id: '11111111-1111-4111-8111-111111111111', key: 'owner', name: 'Owner' },
  { id: '44444444-4444-4444-8444-444444444444', key: 'admin', name: 'Admin' },
  { id: '22222222-2222-4222-8222-222222222222', key: 'organization', name: 'Organization' },
  { id: '33333333-3333-4333-8333-333333333333', key: 'user', name: 'User' },
]

/** The license service only stores admin or user. Owner, Admin, and Organization can manage users. */
export function licenseRoleForAccess(systemKey: AccessSystemKey | null): 'admin' | 'user' {
  return systemKey === 'owner' || systemKey === 'admin' || systemKey === 'organization' ? 'admin' : 'user'
}

type PermissionRow = {
  role_id: string
  page: string
  can_read: number
  can_add: number
  can_update: number
  can_delete: number
}

/**
 * Local cache of the role catalog. With an admin license the catalog is saved in Supabase and copied here
 * after each load. Local mode (no license key) keeps the catalog in this database only.
 * Built-in Owner, Admin, Organization, and User are created on first use and cannot be deleted.
 */
export function createAccessRoleStore(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS access_roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      system_key TEXT UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_access_roles (
      id TEXT PRIMARY KEY,
      license_user_id TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      access_role_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS access_role_permissions (
      id TEXT PRIMARY KEY,
      role_id TEXT NOT NULL REFERENCES access_roles(id) ON DELETE CASCADE,
      page TEXT NOT NULL,
      can_read INTEGER NOT NULL,
      can_add INTEGER NOT NULL,
      can_update INTEGER NOT NULL,
      can_delete INTEGER NOT NULL,
      UNIQUE (role_id, page)
    );
  `)

  const insertRole = db.prepare(
    'INSERT INTO access_roles (id, name, system_key, created_at) VALUES (?, ?, ?, ?)',
  )
  const insertPermission = db.prepare(
    `INSERT INTO access_role_permissions (id, role_id, page, can_read, can_add, can_update, can_delete)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
  const findPermission = db.prepare(
    'SELECT 1 FROM access_role_permissions WHERE role_id = ? AND page = ?',
  )

  function writeFlags(roleId: string, systemKey: AccessSystemKey | null, page: AccessPageId, flags: AccessFlags) {
    const next = protectOwnerAccess(systemKey, page, flags)
    insertPermission.run(
      randomUUID(),
      roleId,
      page,
      next.read ? 1 : 0,
      next.add ? 1 : 0,
      next.update ? 1 : 0,
      next.delete ? 1 : 0,
    )
  }

  /** Creates the three built-in roles, and a row for any screen added after the roles were saved. */
  function ensure() {
    const now = new Date().toISOString()
    const seed = db.transaction(() => {
      for (const role of SYSTEM) {
        const existing = db.prepare('SELECT id FROM access_roles WHERE system_key = ?').get(role.key) as
          | { id: string }
          | undefined
        const roleId = existing?.id ?? role.id
        if (!existing) insertRole.run(role.id, role.name, role.key, now)
        for (const page of ACCESS_PAGES) {
          if (findPermission.get(roleId, page.id)) continue
          writeFlags(roleId, role.key, page.id, defaultAccess(role.key, page.id))
        }
      }
    })
    seed()
  }

  function flagsOf(row: PermissionRow): AccessFlags {
    return {
      read: row.can_read === 1,
      add: row.can_add === 1,
      update: row.can_update === 1,
      delete: row.can_delete === 1,
    }
  }

  function list(): AccessRole[] {
    ensure()
    const roles = db
      .prepare(
        `SELECT id, name, system_key, created_at FROM access_roles
         ORDER BY CASE system_key WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'organization' THEN 2 WHEN 'user' THEN 3 ELSE 4 END,
           created_at, name`,
      )
      .all() as { id: string; name: string; system_key: AccessSystemKey | null; created_at: string }[]
    const permissions = db
      .prepare('SELECT role_id, page, can_read, can_add, can_update, can_delete FROM access_role_permissions')
      .all() as PermissionRow[]
    return roles.map((role) => ({
      id: role.id,
      name: role.name,
      systemKey: role.system_key,
      createdAt: role.created_at,
      permissions: ACCESS_PAGES.map((page) => {
        const row = permissions.find((item) => item.role_id === role.id && item.page === page.id)
        const flags = row ? flagsOf(row) : defaultAccess(role.system_key, page.id)
        return { page: page.id, ...protectOwnerAccess(role.system_key, page.id, flags) }
      }),
    }))
  }

  function save(input: unknown): AccessRole[] {
    const draft = accessRoleSaveSchema.parse(input)
    ensure()
    const existing = draft.id
      ? (db.prepare('SELECT id, system_key FROM access_roles WHERE id = ?').get(draft.id) as
          | { id: string; system_key: AccessSystemKey | null }
          | undefined)
      : undefined
    if (draft.id && !existing) throw new Error('That role was not found.')
    const duplicate = db
      .prepare('SELECT id FROM access_roles WHERE lower(name) = lower(?) AND id != ?')
      .get(draft.name, existing?.id ?? '') as { id: string } | undefined
    if (duplicate) throw new Error('A role with that name already exists.')
    const systemKey = existing?.system_key ?? null
    const name = systemKey ? (SYSTEM.find((role) => role.key === systemKey)?.name ?? draft.name) : draft.name
    const byPage = new Map(draft.permissions.map((item) => [item.page, item]))
    const write = db.transaction(() => {
      const roleId = existing?.id ?? randomUUID()
      if (existing) db.prepare('UPDATE access_roles SET name = ? WHERE id = ?').run(name, roleId)
      else insertRole.run(roleId, name, null, new Date().toISOString())
      db.prepare('DELETE FROM access_role_permissions WHERE role_id = ?').run(roleId)
      for (const page of ACCESS_PAGES) {
        const flags = byPage.get(page.id) ?? defaultAccess(systemKey, page.id)
        writeFlags(roleId, systemKey, page.id, flags)
      }
    })
    write()
    return list()
  }

  function remove(id: string): AccessRole[] {
    const role = db.prepare('SELECT system_key FROM access_roles WHERE id = ?').get(id) as
      | { system_key: string | null }
      | undefined
    if (!role) throw new Error('That role was not found.')
    if (role.system_key) throw new Error('Owner, Admin, Organization, and User stay in the list.')
    const drop = db.transaction(() => {
      db.prepare('DELETE FROM user_access_roles WHERE access_role_id = ?').run(id)
      db.prepare('DELETE FROM access_roles WHERE id = ?').run(id)
    })
    drop()
    return list()
  }

  /** The license-service role for a saved access role, without writing an assignment. */
  function choice(accessRoleId: string) {
    ensure()
    const role = db.prepare('SELECT id, name, system_key FROM access_roles WHERE id = ?').get(accessRoleId) as
      | { id: string; name: string; system_key: AccessSystemKey | null }
      | undefined
    if (!role) throw new Error('Choose a role from the list.')
    return { name: role.name, licenseRole: licenseRoleForAccess(role.system_key) }
  }

  /** The role chosen for a license user on this computer, used by the Users list and by sign-in. */
  function bindUser(licenseUserId: string, email: string, accessRoleId: string) {
    ensure()
    const role = db.prepare('SELECT id, name, system_key FROM access_roles WHERE id = ?').get(accessRoleId) as
      | { id: string; name: string; system_key: AccessSystemKey | null }
      | undefined
    if (!role) throw new Error('Choose a role from the list.')
    const existing = db.prepare('SELECT id FROM user_access_roles WHERE license_user_id = ?').get(licenseUserId) as
      | { id: string }
      | undefined
    if (existing) {
      db.prepare('UPDATE user_access_roles SET email = ?, access_role_id = ? WHERE id = ?').run(
        email.trim().toLowerCase(),
        role.id,
        existing.id,
      )
    } else {
      db.prepare(
        'INSERT INTO user_access_roles (id, license_user_id, email, access_role_id, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(randomUUID(), licenseUserId, email.trim().toLowerCase(), role.id, new Date().toISOString())
    }
    return { name: role.name, licenseRole: licenseRoleForAccess(role.system_key) }
  }

  function assignmentFor(licenseUserId: string, email: string) {
    const row = db
      .prepare(
        `SELECT r.id, r.name FROM user_access_roles a
         JOIN access_roles r ON r.id = a.access_role_id
         WHERE a.license_user_id = ? OR lower(a.email) = lower(?)
         ORDER BY CASE WHEN a.license_user_id = ? THEN 0 ELSE 1 END
         LIMIT 1`,
      )
      .get(licenseUserId, email, licenseUserId) as { id: string; name: string } | undefined
    return row ?? null
  }

  /** Writes one role from the license service without removing the rest of the catalog. */
  function upsert(role: AccessRole) {
    const parsed = accessRoleSchema.parse(role)
    const write = db.transaction(() => {
      const existing = db.prepare('SELECT id FROM access_roles WHERE id = ?').get(parsed.id) as { id: string } | undefined
      if (existing) db.prepare('UPDATE access_roles SET name = ? WHERE id = ?').run(parsed.name, parsed.id)
      else insertRole.run(parsed.id, parsed.name, parsed.systemKey, parsed.createdAt)
      db.prepare('DELETE FROM access_role_permissions WHERE role_id = ?').run(parsed.id)
      for (const item of parsed.permissions) writeFlags(parsed.id, parsed.systemKey, item.page, item)
    })
    write()
  }

  /** Replaces the cached catalog with the list returned by Supabase. */
  function replace(roles: AccessRole[]) {
    const parsed = accessRoleSchema.array().parse(roles)
    const write = db.transaction(() => {
      db.prepare('DELETE FROM access_role_permissions').run()
      db.prepare('DELETE FROM access_roles').run()
      for (const role of parsed) {
        insertRole.run(role.id, role.name, role.systemKey, role.createdAt)
        for (const item of role.permissions) writeFlags(role.id, role.systemKey, item.page, item)
      }
    })
    write()
  }

  function roleIdForEmail(email: string) {
    ensure()
    const row = db
      .prepare(
        `SELECT access_role_id FROM user_access_roles WHERE lower(email) = lower(?) ORDER BY created_at DESC LIMIT 1`,
      )
      .get(email) as { access_role_id: string } | undefined
    return row?.access_role_id ?? null
  }

  return { list, save, remove, replace, upsert, choice, bindUser, assignmentFor, roleIdForEmail }
}

export type AccessRoleRemote = {
  list(): Promise<unknown>
  /** The signed-in license's own role, for a key that cannot read the whole catalog. */
  own(): Promise<unknown | null>
  session(): { email: string; role: 'admin' | 'user'; accessRoleId?: string } | null
  save(input: unknown): Promise<unknown>
  remove(id: string): Promise<unknown>
}

export function registerAccessRoleIpc(db: Database.Database, remote: AccessRoleRemote | null) {
  const store = createAccessRoleStore(db)
  const owner = (event: IpcMainInvokeEvent) => {
    if (!BrowserWindow.fromWebContents(event.sender)) throw new Error('Unexpected caller')
  }
  const published = async (load: () => Promise<unknown>) => {
    const roles = accessRoleSchema.array().parse(await load())
    store.replace(roles)
    return roles
  }
  ipcMain.handle('leadsghr:access:roles:list', async (event) => {
    owner(event)
    if (!remote) return store.list()
    try {
      return await published(() => remote.list())
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : ''
      if (message !== 'Only an admin license can manage users.') throw failure
      const fromServer = await remote.own()
      if (fromServer) {
        const role = accessRoleSchema.parse(fromServer)
        store.upsert(role)
        return [role]
      }
      const session = remote.session()
      const roles = store.list()
      const id = session?.accessRoleId ?? (session?.email ? store.roleIdForEmail(session.email) : null)
      const mine =
        (id ? roles.find((role) => role.id === id) : undefined) ??
        roles.find((role) => role.systemKey === (session?.role === 'admin' ? 'admin' : 'user'))
      return mine ? [mine] : []
    }
  })
  ipcMain.handle('leadsghr:access:roles:save', (event, input: unknown) => {
    owner(event)
    return remote ? published(() => remote.save(input)) : store.save(input)
  })
  ipcMain.handle('leadsghr:access:roles:delete', (event, id: unknown) => {
    owner(event)
    if (typeof id !== 'string' || !id) throw new Error('That role was not found.')
    return remote ? published(() => remote.remove(id)) : store.remove(id)
  })
}
