import { z } from 'zod'

/**
 * Screens a role can be allowed to read, add, update, or delete.
 * Sidebar destinations plus Profile. A view opened from one of these (Crawl Results, for example)
 * uses that screen's permissions.
 */
export const ACCESS_PAGES = [
  { id: 'Dashboard', group: 'Main' },
  { id: 'Pipeline', group: 'Main' },
  { id: 'Crawler', group: 'Discovery' },
  { id: 'New Search', group: 'Discovery' },
  { id: 'Niche Library', group: 'Discovery' },
  { id: 'Zillow Scraper', group: 'Discovery' },
  { id: 'Email Filtering', group: 'Email' },
  { id: 'Email Validation', group: 'Email' },
  { id: 'Email Spam Check', group: 'Email' },
  { id: 'Email Templates', group: 'Email' },
  { id: 'Email Sending', group: 'Extensions' },
  { id: 'Email Tracking', group: 'Extensions' },
  { id: 'LeadsGhr Scraper', group: 'Extensions' },
  { id: 'Leads', group: 'Workspace' },
  { id: 'Runs', group: 'Workspace' },
  { id: 'Profiles', group: 'Workspace' },
  { id: 'Exports', group: 'Workspace' },
  { id: 'Compliance', group: 'Workspace' },
  { id: 'Profile', group: 'Settings' },
  { id: 'Preferences', group: 'Settings' },
  { id: 'License', group: 'Settings' },
  { id: 'Users', group: 'Settings' },
  { id: 'Pricing', group: 'Settings' },
  { id: 'Roles', group: 'Settings' },
] as const

export type AccessPageId = (typeof ACCESS_PAGES)[number]['id']
export const ACCESS_PAGE_IDS = ACCESS_PAGES.map((page) => page.id) as [AccessPageId, ...AccessPageId[]]

export const ACCESS_ACTIONS = ['read', 'add', 'update', 'delete'] as const
export type AccessAction = (typeof ACCESS_ACTIONS)[number]

export const accessFlagsSchema = z.object({
  read: z.boolean(),
  add: z.boolean(),
  update: z.boolean(),
  delete: z.boolean(),
})
export type AccessFlags = z.infer<typeof accessFlagsSchema>

export const accessPermissionSchema = accessFlagsSchema.extend({
  page: z.enum(ACCESS_PAGE_IDS),
})
export type AccessPermission = z.infer<typeof accessPermissionSchema>

export const ACCESS_SYSTEM_KEYS = ['owner', 'admin', 'organization', 'user'] as const
export type AccessSystemKey = (typeof ACCESS_SYSTEM_KEYS)[number]

export const accessRoleSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  systemKey: z.enum(ACCESS_SYSTEM_KEYS).nullable(),
  createdAt: z.string(),
  permissions: z.array(accessPermissionSchema),
})
export type AccessRole = z.infer<typeof accessRoleSchema>

export const accessRoleSaveSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  permissions: z.array(accessPermissionSchema).max(ACCESS_PAGES.length),
})
export type AccessRoleSave = z.infer<typeof accessRoleSaveSchema>

const ALL: AccessFlags = { read: true, add: true, update: true, delete: true }
const NONE: AccessFlags = { read: false, add: false, update: false, delete: false }
const READ_UPDATE: AccessFlags = { read: true, add: false, update: true, delete: false }

const OWNER_PAGES = new Set<AccessPageId>(['Pricing', 'Roles'])
const CLOSED_TO_USER = new Set<AccessPageId>(['Pricing', 'Roles', 'Users'])
const OWN_ACCOUNT = new Set<AccessPageId>(['Profile', 'Preferences', 'License'])

/** Permissions a built-in role starts with. Custom roles start with everything off. */
export function defaultAccess(role: AccessSystemKey | null, page: AccessPageId): AccessFlags {
  if (role === 'owner') return ALL
  if (role === null) return NONE
  if (role === 'admin' || role === 'organization') return OWNER_PAGES.has(page) ? NONE : ALL
  if (CLOSED_TO_USER.has(page)) return NONE
  if (OWN_ACCOUNT.has(page)) return READ_UPDATE
  return ALL
}

/** The Owner can always open Roles, so the permission list cannot be locked away. */
export function protectOwnerAccess(role: AccessSystemKey | null, page: AccessPageId, flags: AccessFlags): AccessFlags {
  if (role === 'owner' && page === 'Roles') return { ...flags, read: true }
  return flags
}
