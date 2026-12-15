import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACCESS_PAGES, defaultAccess, protectOwnerAccess } from '../src/access'

test('every screen has one id, and the owner can always open roles', () => {
  const ids = ACCESS_PAGES.map((page) => page.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const page of ACCESS_PAGES) {
    assert.equal(defaultAccess('owner', page.id).read, true)
    assert.equal(defaultAccess('owner', page.id).delete, true)
  }
  assert.deepEqual(protectOwnerAccess('owner', 'Roles', { read: false, add: false, update: false, delete: false }).read, true)
  assert.equal(defaultAccess('user', 'Users').read, false)
  assert.equal(defaultAccess('user', 'Pricing').read, false)
  assert.equal(defaultAccess('user', 'Roles').read, false)
  assert.equal(defaultAccess('organization', 'Pricing').read, false)
  assert.equal(defaultAccess('organization', 'Users').add, true)
  assert.equal(defaultAccess('admin', 'Users').add, true)
  assert.equal(defaultAccess('admin', 'Pricing').read, false)
  assert.equal(defaultAccess('admin', 'Roles').read, false)
  assert.equal(defaultAccess('admin', 'Dashboard').delete, true)
  assert.equal(defaultAccess('user', 'Dashboard').read, true)
  assert.equal(defaultAccess(null, 'Dashboard').read, false)
})
