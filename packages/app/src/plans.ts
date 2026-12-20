import type { AccessPageId, DesktopPreferences } from '@leadsghr/schemas'

/** Every plan includes the same products and roles. The seat count is what changes. */
export const PLAN_INCLUDED = [
  'Desktop app',
  'LeadsGhr Mailer',
  'LeadsGhr Tracker',
  'LeadsGhr Scraper',
  'LeadsGhr Zillow',
  'Owner, Admin, Organization, and User',
] as const

/** Plans on Settings → Pricing. Seat counts are how many users an organization may add. */
export const PLANS = [
  {
    id: 'basic',
    name: 'Basic',
    seats: 3,
    summary: 'A small team starting out.',
    points: ['Up to 3 users', ...PLAN_INCLUDED],
  },
  {
    id: 'expert',
    name: 'Expert',
    seats: 10,
    summary: 'A working team.',
    points: ['Up to 10 users', ...PLAN_INCLUDED],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    seats: 50,
    summary: 'Several teams in one organization.',
    points: ['Up to 50 users', ...PLAN_INCLUDED],
  },
  {
    id: 'custom',
    name: 'Custom',
    seats: null,
    summary: 'A seat limit set for this organization.',
    points: ['Seat limit chosen by the owner', ...PLAN_INCLUDED],
  },
] as const

export type PlanId = (typeof PLANS)[number]['id']

/** Who is signed in. An admin license is the Owner. A user license is a User. */
export type WorkspaceRole = 'owner' | 'organization' | 'user'

export function workspaceRole(license: { state: string; role?: string; local?: boolean }): WorkspaceRole {
  if (license.state === 'active' && (license.local || license.role === 'admin' || license.role === 'owner'))
    return 'owner'
  if (license.state === 'active' && license.role === 'organization') return 'organization'
  return 'user'
}

export const WORKSPACE_ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  organization: 'Organization',
  user: 'User',
}

/** A screen opened from another one uses that screen's permissions. */
const VIEW_OF: Record<string, AccessPageId> = {
  'Crawl Results': 'New Search',
  'New Pipeline': 'Pipeline',
  'Pipeline Export': 'Pipeline',
  'Scraper Results': 'LeadsGhr Scraper',
}

export function accessPage(page: string) {
  return VIEW_OF[page] ?? page
}

export function planById(id: PlanId) {
  return PLANS.find((plan) => plan.id === id) ?? PLANS[3]
}

/** Users an organization may have on the saved plan. Custom uses the number the owner set. */
export function planSeatLimit(preferences: Pick<DesktopPreferences, 'organizationPlan' | 'organizationSeatLimit'>) {
  const plan = planById(preferences.organizationPlan)
  return plan.seats ?? preferences.organizationSeatLimit
}
