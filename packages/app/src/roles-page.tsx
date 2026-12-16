import { Fragment, useEffect, useState } from 'react'
import {
  ACCESS_PAGES,
  type AccessAction,
  type AccessFlags,
  type AccessPageId,
  type AccessRole,
  type AccessSystemKey,
} from '@leadsghr/schemas'
import { Button, DeleteModal, EmptyState, Input, Label, Table } from '@leadsghr/ui'

type RolesBridge = {
  listAccessRoles(): Promise<AccessRole[]>
  saveAccessRole(input: unknown): Promise<AccessRole[]>
  deleteAccessRole(id: string): Promise<AccessRole[]>
}

const bridge = () => (window as Window & { leadsGhrDesktop?: Partial<RolesBridge> }).leadsGhrDesktop

const emptyFlags = (): AccessFlags => ({ read: false, add: false, update: false, delete: false })

function blankPermissions(): Record<AccessPageId, AccessFlags> {
  return Object.fromEntries(ACCESS_PAGES.map((page) => [page.id, emptyFlags()])) as Record<AccessPageId, AccessFlags>
}

function permissionsFrom(role: AccessRole): Record<AccessPageId, AccessFlags> {
  const next = blankPermissions()
  for (const item of role.permissions) next[item.page] = { read: item.read, add: item.add, update: item.update, delete: item.delete }
  return next
}

const flagCount = (role: AccessRole, action: AccessAction) => role.permissions.filter((item) => item[action]).length

/**
 * Settings → Roles and permissions. The list is the page. Add role opens the panel where the name
 * and the Read, Add, Update, and Delete boxes for every screen are set.
 */
export function RolesPage({
  roles,
  loading,
  loadError = '',
  canAdd,
  canUpdate,
  canDelete,
  createRef,
  onRoles,
}: {
  roles: AccessRole[] | null
  loading: boolean
  loadError?: string
  canAdd: boolean
  canUpdate: boolean
  canDelete: boolean
  createRef?: { current: (() => void) | null }
  onRoles: (roles: AccessRole[]) => void
}) {
  const [error, setError] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<{
    id?: string
    name: string
    systemKey: AccessSystemKey | null
    permissions: Record<AccessPageId, AccessFlags>
  } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<AccessRole | null>(null)

  function openCreate() {
    if (!canAdd) return
    setFormError('')
    setDraft({ name: '', systemKey: null, permissions: blankPermissions() })
  }

  function openEdit(role: AccessRole) {
    if (!canUpdate) return
    setFormError('')
    setDraft({ id: role.id, name: role.name, systemKey: role.systemKey, permissions: permissionsFrom(role) })
  }

  useEffect(() => {
    if (!createRef) return
    createRef.current = openCreate
    return () => {
      createRef.current = null
    }
  })

  function setFlag(page: AccessPageId, action: AccessAction, value: boolean) {
    setDraft((current) => {
      if (!current) return current
      const flags = { ...current.permissions[page], [action]: value }
      if (current.systemKey === 'owner' && page === 'Roles' && action === 'read') flags.read = true
      return { ...current, permissions: { ...current.permissions, [page]: flags } }
    })
  }

  function setColumn(action: AccessAction, value: boolean) {
    setDraft((current) => {
      if (!current) return current
      const permissions = { ...current.permissions }
      for (const page of ACCESS_PAGES) {
        const flags = { ...permissions[page.id], [action]: value }
        if (current.systemKey === 'owner' && page.id === 'Roles' && action === 'read') flags.read = true
        permissions[page.id] = flags
      }
      return { ...current, permissions }
    })
  }

  function setRow(page: AccessPageId, value: boolean) {
    setDraft((current) => {
      if (!current) return current
      const flags: AccessFlags = { read: value, add: value, update: value, delete: value }
      if (current.systemKey === 'owner' && page === 'Roles') flags.read = true
      return { ...current, permissions: { ...current.permissions, [page]: flags } }
    })
  }

  async function save() {
    if (!draft || busy) return
    const name = draft.name.trim()
    if (!name) {
      setFormError('Enter a role name.')
      return
    }
    const api = bridge()
    if (typeof api?.saveAccessRole !== 'function') {
      setFormError('Restart LeadsGhr to save roles.')
      return
    }
    setBusy(true)
    setFormError('')
    try {
      const next = await api.saveAccessRole({
        id: draft.id,
        name,
        permissions: ACCESS_PAGES.map((page) => ({ page: page.id, ...draft.permissions[page.id] })),
      })
      onRoles(next)
      setDraft(null)
    } catch (failure) {
      setFormError(String(failure).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }

  async function remove(role: AccessRole) {
    const api = bridge()
    if (typeof api?.deleteAccessRole !== 'function') {
      setDeleteError('Restart LeadsGhr to delete roles.')
      return
    }
    setBusy(true)
    setDeleteError('')
    try {
      onRoles(await api.deleteAccessRole(role.id))
      setPendingDelete(null)
    } catch (failure) {
      setDeleteError(String(failure).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }

  const columnOn = (action: AccessAction) =>
    draft != null && ACCESS_PAGES.every((page) => draft.permissions[page.id][action])
  const rowOn = (flags: AccessFlags) => flags.read && flags.add && flags.update && flags.delete
  const rowSome = (flags: AccessFlags) => flags.read || flags.add || flags.update || flags.delete

  return (
    <div className="la-roles">
      {loadError || error ? (
        <p className="la-users-error" role="alert">
          {loadError || error}
        </p>
      ) : null}
      <Table
        data={roles ?? []}
        loading={loading}
        paginator={false}
        tableClassName="la-roles-table"
        rowKey={(role) => role.id}
        empty={<EmptyState title="No roles yet" description="Add a role, then tick Read, Add, Update, and Delete for each page." />}
        columns={[
          { field: 'name', header: 'Role' },
          {
            field: 'systemKey',
            header: 'Type',
            cell: (role) => (role.systemKey ? 'Built-in' : 'Custom'),
          },
          {
            field: 'read',
            header: 'Read',
            cell: (role) => `${flagCount(role, 'read')} of ${ACCESS_PAGES.length}`,
          },
          {
            field: 'add',
            header: 'Add',
            cell: (role) => `${flagCount(role, 'add')} of ${ACCESS_PAGES.length}`,
          },
          {
            field: 'update',
            header: 'Update',
            cell: (role) => `${flagCount(role, 'update')} of ${ACCESS_PAGES.length}`,
          },
          {
            field: 'delete',
            header: 'Delete',
            cell: (role) => `${flagCount(role, 'delete')} of ${ACCESS_PAGES.length}`,
          },
          {
            field: 'actions',
            header: '',
            className: 'la-roles-actions',
            cell: (role) => (
              <div className="la-roles-row-actions">
                <Button type="button" variant="secondary" size="sm" disabled={!canUpdate || busy} onClick={() => openEdit(role)}>
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!canDelete || busy}
                  onClick={() => {
                    setDeleteError('')
                    setPendingDelete(role)
                  }}
                >
                  Delete
                </Button>
              </div>
            ),
          },
        ]}
      />

      {draft ? (
        <div
          className="la-niche-panel-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) setDraft(null)
          }}
        >
          <aside className="la-niche-panel la-roles-drawer" role="dialog" aria-modal="true" aria-labelledby="la-roles-drawer-title">
            <div className="la-niche-panel-heading">
              <div>
                <h2 id="la-roles-drawer-title">{draft.id ? 'Edit role' : 'Add role'}</h2>
                <p>Tick Read, Add, Update, and Delete for each page.</p>
              </div>
              <button type="button" className="la-niche-panel-close" aria-label="Close role panel" onClick={() => setDraft(null)}>
                ×
              </button>
            </div>
            <Label htmlFor="la-role-name">Role</Label>
            <Input
              id="la-role-name"
              value={draft.name}
              disabled={draft.systemKey !== null}
              maxLength={80}
              placeholder="Role name"
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            />
            <div className="la-roles-permissions">
              <table>
                <thead>
                  <tr>
                    <th>Page</th>
                    {(['read', 'add', 'update', 'delete'] as const).map((action) => (
                      <th key={action} className="la-roles-flag">
                        <label>
                          <input
                            type="checkbox"
                            checked={columnOn(action)}
                            onChange={(event) => setColumn(action, event.target.checked)}
                          />
                          {action[0].toUpperCase() + action.slice(1)}
                        </label>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ACCESS_PAGES.map((page, index) => {
                    const previous = ACCESS_PAGES[index - 1]
                    const flags = draft.permissions[page.id]
                    return (
                      <Fragment key={page.id}>
                        {previous?.group !== page.group ? (
                          <tr className="la-roles-group">
                            <th colSpan={5}>{page.group}</th>
                          </tr>
                        ) : null}
                        <tr>
                          <td>
                            <label className="la-roles-page">
                              <input
                                type="checkbox"
                                aria-label={`${page.id} all`}
                                checked={rowOn(flags)}
                                ref={(element) => {
                                  if (element) element.indeterminate = rowSome(flags) && !rowOn(flags)
                                }}
                                onChange={(event) => setRow(page.id, event.target.checked)}
                              />
                              <span>{page.id === 'Roles' ? 'Roles and permissions' : page.id}</span>
                            </label>
                          </td>
                          {(['read', 'add', 'update', 'delete'] as const).map((action) => (
                            <td key={action} className="la-roles-flag">
                              <input
                                type="checkbox"
                                aria-label={`${page.id} ${action}`}
                                checked={flags[action]}
                                disabled={draft.systemKey === 'owner' && page.id === 'Roles' && action === 'read'}
                                onChange={(event) => setFlag(page.id, action, event.target.checked)}
                              />
                            </td>
                          ))}
                        </tr>
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {formError ? (
              <p className="la-niche-panel-error" role="alert">
                {formError}
              </p>
            ) : null}
            <button type="button" className="la-niche-panel-submit" disabled={busy || !draft.name.trim()} onClick={() => void save()}>
              {busy ? 'Saving…' : draft.id ? 'Save role' : 'Add role'}
            </button>
          </aside>
        </div>
      ) : null}

      <DeleteModal
        open={pendingDelete !== null}
        title="Delete role?"
        description={
          pendingDelete?.systemKey
            ? `${pendingDelete.name} is built in and stays on this computer.`
            : pendingDelete
              ? `"${pendingDelete.name}" will be removed from this computer.`
              : ''
        }
        error={deleteError}
        busy={busy}
        onCancel={() => {
          if (busy) return
          setPendingDelete(null)
          setDeleteError('')
        }}
        onConfirm={() => {
          if (!pendingDelete || busy) return
          if (pendingDelete.systemKey) {
            setDeleteError('Built-in roles cannot be deleted.')
            return
          }
          void remove(pendingDelete)
        }}
      />
    </div>
  )
}
