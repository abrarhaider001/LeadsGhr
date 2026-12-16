import { useEffect, useMemo, useState } from 'react'
import { maskLicenseKey, type LicenseUserSummary } from '@leadsghr/license'
import type { AccessRole } from '@leadsghr/schemas'
import { Button, DatePicker, EmptyState, Input, Label, Table } from '@leadsghr/ui'
import { CustomSelect } from './custom-select'

type UsersBridge = {
  listLicenseUsers(): Promise<
    { ok: true; users: LicenseUserSummary[] } | { ok: false; message: string }
  >
  createLicenseUser(input: {
    name: string
    email: string
    accessRoleId: string
    expiresAt: string
  }): Promise<
    | {
        ok: true
        licenseKey: string
        user: LicenseUserSummary
        emailSent: boolean
        emailError?: string
      }
    | { ok: false; message: string }
  >
  revokeLicenseUser(
    userId: string,
  ): Promise<{ ok: true; users: LicenseUserSummary[] } | { ok: false; message: string }>
}

const usersBridge = () =>
  (window as Window & { leadsGhrDesktop?: Partial<UsersBridge> }).leadsGhrDesktop

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

const toLocalDay = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const defaultExpiry = () => {
  const date = new Date()
  date.setFullYear(date.getFullYear() + 1)
  return toLocalDay(date)
}

const todayLocal = () => toLocalDay(new Date())

const userStatus = (user: LicenseUserSummary) => {
  if (user.revokedAt) return 'Revoked'
  if (new Date(user.expiresAt).getTime() <= Date.now()) return 'Expired'
  return 'Active'
}

type StatusFilter = 'all' | 'active' | 'expired' | 'revoked'

/** Settings → Users: listing on the page; Add user opens the shared right-side panel. */
export function UsersPage({
  createRef,
  canDelete = true,
  roles,
  seatLimit = null,
  onActiveCount,
}: {
  createRef?: { current: (() => void) | null }
  /** Revoke is the delete permission for Users. */
  canDelete?: boolean
  /** Roles from Settings → Roles and permissions, including ones added on that page. */
  roles: AccessRole[] | null
  /** When set, this organization cannot add users past the plan. Owner passes null. */
  seatLimit?: number | null
  onActiveCount?: (count: number) => void
}) {
  const [users, setUsers] = useState<LicenseUserSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [createdKey, setCreatedKey] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('')
  const [expiresAt, setExpiresAt] = useState(defaultExpiry)
  const [formError, setFormError] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [roleFilter, setRoleFilter] = useState('all')
  const userRoleId = roles?.find((item) => item.systemKey === 'user')?.id ?? roles?.[0]?.id ?? ''
  const activeCount = useMemo(() => users.filter((user) => userStatus(user) === 'Active').length, [users])
  const shownRoleId = (user: LicenseUserSummary) => {
    if (user.accessRoleId) return user.accessRoleId
    const key = user.role === 'admin' ? 'admin' : 'user'
    return roles?.find((item) => item.systemKey === key)?.id ?? ''
  }
  const shownRoleName = (user: LicenseUserSummary) =>
    user.accessRoleName ?? (user.role === 'admin' ? 'Admin' : 'User')
  const seatsFull = seatLimit != null && activeCount >= seatLimit

  useEffect(() => {
    onActiveCount?.(activeCount)
  }, [activeCount, onActiveCount])

  const visibleUsers = useMemo(
    () =>
      users.filter((user) => {
        const statusMatches =
          statusFilter === 'all' || userStatus(user).toLowerCase() === statusFilter
        const roleMatches = roleFilter === 'all' || shownRoleId(user) === roleFilter
        return statusMatches && roleMatches
      }),
    [users, statusFilter, roleFilter, roles],
  )

  async function refresh() {
    const api = usersBridge()
    if (typeof api?.listLicenseUsers !== 'function') {
      setError('Restart LeadsGhr to load user management.')
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const result = await api.listLicenseUsers()
      if (!result.ok) {
        setError(result.message)
        setUsers([])
      } else {
        setUsers(result.users)
      }
    } catch {
      setError('Could not load users. Check your internet connection and try again.')
      setUsers([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  useEffect(() => {
    if (!createRef) return
    createRef.current = () => openDrawer()
    return () => {
      createRef.current = null
    }
  })

  function openDrawer() {
    if (seatsFull) {
      setError(`This plan allows ${seatLimit} users.`)
      return
    }
    setName('')
    setEmail('')
    setRole(userRoleId)
    setExpiresAt(defaultExpiry())
    setCreatedKey('')
    setFormError('')
    setDrawerOpen(true)
  }

  function closeDrawer() {
    setDrawerOpen(false)
    setFormError('')
  }

  async function createUser() {
    const api = usersBridge()
    if (typeof api?.createLicenseUser !== 'function' || busy) return
    if (!role) {
      setFormError('Choose a role.')
      return
    }
    if (seatsFull) {
      setFormError(`This plan allows ${seatLimit} users.`)
      return
    }
    setBusy(true)
    setFormError('')
    setMessage('')
    setCreatedKey('')
    try {
      const result = await api.createLicenseUser({
        name,
        email,
        accessRoleId: role,
        expiresAt: new Date(`${expiresAt}T23:59:59.000Z`).toISOString(),
      })
      if (!result.ok) {
        setFormError(result.message)
        return
      }
      setCreatedKey(result.licenseKey)
      setMessage(
        result.emailSent
          ? `Created ${result.user.name} and emailed the license key to ${result.user.email}.`
          : `Created ${result.user.name}. ${result.emailError ?? 'Email was not sent — copy the key below.'}`,
      )
      if (!result.emailSent && result.emailError) setFormError(result.emailError)
      await refresh()
    } catch {
      setFormError('Could not create the user. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function revokeUser(user: LicenseUserSummary) {
    const api = usersBridge()
    if (typeof api?.revokeLicenseUser !== 'function' || busy) return
    if (
      !window.confirm(
        `Turn off the license for ${user.name} (${user.email})? They will need a new key to open LeadsGhr.`,
      )
    )
      return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result = await api.revokeLicenseUser(user.id)
      if (!result.ok) {
        setError(result.message)
        return
      }
      setUsers(result.users)
      setMessage(`Revoked the license for ${user.name}.`)
    } catch {
      setError('Could not revoke that user. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function copyCreatedKey() {
    if (!createdKey) return
    try {
      await navigator.clipboard.writeText(createdKey)
      setFormError('')
      setMessage(
        'License key copied. Send it to the user; it is not shown again after you close this panel.',
      )
    } catch {
      setFormError('Could not copy the key. Select it and copy manually.')
    }
  }

  return (
    <section className="la-users" aria-label="Users">
      <div className="la-section-heading">
        <div className="la-users-heading-actions">
          <CustomSelect
            label="Status"
            value={statusFilter}
            onChange={(value) => setStatusFilter(value as StatusFilter)}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'active', label: 'Active' },
              { value: 'expired', label: 'Expired' },
              { value: 'revoked', label: 'Revoked' },
            ]}
          />
          <CustomSelect
            label="Role"
            value={roleFilter}
            onChange={setRoleFilter}
            options={[
              { value: 'all', label: 'All roles' },
              ...(roles ?? []).map((item) => ({ value: item.id, label: item.name })),
            ]}
          />
          <Button type="button" variant="secondary" onClick={() => void refresh()} disabled={loading || busy}>
            {loading ? 'Loading…' : 'Refresh'}
          </Button>
        </div>
      </div>
      {message ? (
        <p className="la-users-message" role="status">
          {message}
        </p>
      ) : null}
      {seatLimit != null ? (
        <p className="la-users-message" role="status">
          {activeCount.toLocaleString()} of {seatLimit.toLocaleString()} users on this plan.
        </p>
      ) : null}
      {error ? (
        <p className="la-users-error" role="alert">
          {error}
        </p>
      ) : null}
      <Table
        data={visibleUsers}
        loading={loading && users.length === 0}
        empty={
          users.length === 0 ? (
            <EmptyState title="No users yet" description="Use Add user to create the first one." />
          ) : (
            <EmptyState
              title="No matching users"
              description="No user matches these filters. Choose another status or role to see them."
            />
          )
        }
        tableClassName="la-users-table"
        rowKey={(user) => user.id}
        columns={[
          { field: 'name', header: 'Name' },
          { field: 'email', header: 'Email' },
          {
            field: 'role',
            header: 'Role',
            cell: (user) => {
              const assigned = roles?.find((item) => item.id === user.accessRoleId)
              const elevated = assigned
                ? assigned.systemKey === 'owner' || assigned.systemKey === 'admin'
                : user.role === 'admin'
              return <span className={elevated ? 'la-users-role is-admin' : 'la-users-role'}>{shownRoleName(user)}</span>
            },
          },
          {
            field: 'keyEnd',
            header: 'Key',
            cell: (user) => <span className="la-license-mono">{maskLicenseKey(user.keyEnd)}</span>,
          },
          {
            field: 'expiresAt',
            header: 'Expires',
            cell: (user) => formatDate(user.expiresAt),
          },
          {
            field: 'status',
            header: 'Status',
            cell: (user) => userStatus(user),
          },
          {
            field: 'actions',
            header: '',
            cell: (user) => (
              <div className="la-users-action">
                {canDelete ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className={user.revokedAt ? 'la-users-action-reserved' : undefined}
                    disabled={busy || Boolean(user.revokedAt)}
                    tabIndex={user.revokedAt ? -1 : 0}
                    aria-hidden={user.revokedAt ? true : undefined}
                    onClick={() => {
                      if (!user.revokedAt) void revokeUser(user)
                    }}
                  >
                    Revoke
                  </Button>
                ) : null}
              </div>
            ),
          },
        ]}
      />

      {drawerOpen ? (
        <div
          className="la-niche-panel-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDrawer()
          }}
        >
          <aside
            className="la-niche-panel la-users-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="la-users-drawer-title"
          >
            <div className="la-niche-panel-heading">
              <div>
                <h2 id="la-users-drawer-title">Add user</h2>
                <p>Enter the person's name, email, role, and when their license expires.</p>
              </div>
              <button
                type="button"
                className="la-niche-panel-close"
                aria-label="Close add user panel"
                onClick={closeDrawer}
              >
                ×
              </button>
            </div>

            {!createdKey ? (
              <>
                <Label htmlFor="la-users-name">Name</Label>
                <Input
                  id="la-users-name"
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value)
                    setFormError('')
                  }}
                  maxLength={120}
                  autoComplete="off"
                  autoFocus
                  placeholder="Ali Khan"
                />
                <Label htmlFor="la-users-email">Email</Label>
                <Input
                  id="la-users-email"
                  type="email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value)
                    setFormError('')
                  }}
                  maxLength={200}
                  autoComplete="off"
                  placeholder="ali@example.com"
                />
                <Label>Role</Label>
                <CustomSelect
                  label="Role"
                  value={role}
                  options={(roles ?? []).map((item) => ({ value: item.id, label: item.name }))}
                  onChange={setRole}
                />
                <Label htmlFor="la-users-expires">Expires</Label>
                <DatePicker
                  id="la-users-expires"
                  aria-label="Expires"
                  value={expiresAt}
                  min={todayLocal()}
                  onChange={setExpiresAt}
                  placeholder="Choose expiry date"
                />
                <p className="la-choice-hint">
                  LeadsGhr emails the new license key to this address, and shows it once here so you
                  can copy it if needed.
                </p>
              </>
            ) : (
              <>
                <Label>New license key</Label>
                <div className="la-users-created">
                  <code className="la-license-mono">{createdKey}</code>
                </div>
                <p className="la-choice-hint">
                  This key is not shown again after you close this panel. Copy it if the email did
                  not arrive.
                </p>
                <button type="button" className="la-users-copy" onClick={() => void copyCreatedKey()}>
                  Copy key
                </button>
              </>
            )}

            {formError ? (
              <p className="la-niche-panel-error" role="alert">
                {formError}
              </p>
            ) : null}

            {createdKey ? (
              <button type="button" className="la-niche-panel-submit" onClick={closeDrawer}>
                Done
              </button>
            ) : (
              <button
                type="button"
                className="la-niche-panel-submit"
                disabled={busy || !name.trim() || !email.trim() || !role}
                onClick={() => void createUser()}
              >
                {busy ? 'Creating…' : 'Add user'}
              </button>
            )}
          </aside>
        </div>
      ) : null}
    </section>
  )
}
