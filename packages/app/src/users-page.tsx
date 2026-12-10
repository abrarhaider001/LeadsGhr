import { useEffect, useState } from 'react'
import {
  maskLicenseKey,
  type LicenseRole,
  type LicenseUserSummary,
} from '@leadsghr/license'
import { Button, Input, Label, Table } from '@leadsghr/ui'
import { CustomSelect } from './custom-select'

type UsersBridge = {
  listLicenseUsers(): Promise<
    { ok: true; users: LicenseUserSummary[] } | { ok: false; message: string }
  >
  createLicenseUser(input: {
    name: string
    email: string
    role: LicenseRole
    expiresAt: string
  }): Promise<
    | { ok: true; licenseKey: string; user: LicenseUserSummary }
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

const defaultExpiry = () => {
  const date = new Date()
  date.setFullYear(date.getFullYear() + 1)
  return date.toISOString().slice(0, 10)
}

const userStatus = (user: LicenseUserSummary) => {
  if (user.revokedAt) return 'Revoked'
  if (new Date(user.expiresAt).getTime() <= Date.now()) return 'Expired'
  return 'Active'
}

/** Settings → Users: admins create licenses with name, email, and role. */
export function UsersPage() {
  const [users, setUsers] = useState<LicenseUserSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [createdKey, setCreatedKey] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<LicenseRole>('user')
  const [expiresAt, setExpiresAt] = useState(defaultExpiry)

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

  async function createUser(event: React.FormEvent) {
    event.preventDefault()
    const api = usersBridge()
    if (typeof api?.createLicenseUser !== 'function' || busy) return
    setBusy(true)
    setError('')
    setMessage('')
    setCreatedKey('')
    try {
      const result = await api.createLicenseUser({
        name,
        email,
        role,
        expiresAt: new Date(`${expiresAt}T23:59:59.000Z`).toISOString(),
      })
      if (!result.ok) {
        setError(result.message)
        return
      }
      setCreatedKey(result.licenseKey)
      setMessage(
        `Created ${result.user.name} (${result.user.email}). Copy the key below and send it to them.`,
      )
      setName('')
      setEmail('')
      setRole('user')
      setExpiresAt(defaultExpiry())
      await refresh()
    } catch {
      setError('Could not create the user. Try again.')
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
      setMessage(
        'License key copied. Send it to the user; it is not shown again after you leave this page.',
      )
    } catch {
      setError('Could not copy the key. Select it and copy manually.')
    }
  }

  return (
    <section className="la-users" aria-label="Users">
      <form className="la-users-create" onSubmit={(event) => void createUser(event)}>
        <div className="la-users-create-head">
          <h2>Create user</h2>
          <p>
            Make a license key with the person’s name, email, and role. Admins can manage users; users
            cannot.
          </p>
        </div>
        <div className="la-users-fields">
          <div className="la-users-field">
            <Label htmlFor="la-users-name">Name</Label>
            <Input
              id="la-users-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              required
              autoComplete="off"
              placeholder="Ali Khan"
            />
          </div>
          <div className="la-users-field">
            <Label htmlFor="la-users-email">Email</Label>
            <Input
              id="la-users-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              maxLength={200}
              required
              autoComplete="off"
              placeholder="ali@example.com"
            />
          </div>
          <div className="la-users-field">
            <Label>Role</Label>
            <CustomSelect
              label="Role"
              value={role}
              options={[
                { value: 'user', label: 'User' },
                { value: 'admin', label: 'Admin' },
              ]}
              onChange={(value) => setRole(value === 'admin' ? 'admin' : 'user')}
            />
          </div>
          <div className="la-users-field">
            <Label htmlFor="la-users-expires">Expires</Label>
            <Input
              id="la-users-expires"
              type="date"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
              required
            />
          </div>
        </div>
        <div className="la-users-actions">
          <Button type="submit" disabled={busy || !name.trim() || !email.trim()}>
            {busy ? 'Creating…' : 'Create user'}
          </Button>
        </div>
        {createdKey ? (
          <div className="la-users-created" role="status">
            <p>New license key (copy it now):</p>
            <div className="la-users-created-row">
              <code className="la-license-mono">{createdKey}</code>
              <Button type="button" variant="secondary" onClick={() => void copyCreatedKey()}>
                Copy key
              </Button>
            </div>
          </div>
        ) : null}
        {message ? (
          <p className="la-users-message" role="status">
            {message}
          </p>
        ) : null}
        {error ? (
          <p className="la-users-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>

      <div className="la-users-list">
        <div className="la-users-list-head">
          <h2>All users</h2>
          <Button type="button" variant="secondary" onClick={() => void refresh()} disabled={loading || busy}>
            {loading ? 'Loading…' : 'Refresh'}
          </Button>
        </div>
        <Table
          data={users}
          loading={loading && users.length === 0}
          paginator={users.length > 10}
          empty={<p className="la-users-empty">No users yet. Create the first one above.</p>}
          tableClassName="la-users-table"
          rowKey={(user) => user.id}
          columns={[
            { field: 'name', header: 'Name' },
            { field: 'email', header: 'Email' },
            {
              field: 'role',
              header: 'Role',
              cell: (user) => <span className={`la-users-role is-${user.role}`}>{user.role}</span>,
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
              cell: (user) =>
                user.revokedAt ? null : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void revokeUser(user)}
                  >
                    Revoke
                  </Button>
                ),
            },
          ]}
        />
      </div>
    </section>
  )
}
