import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeZillowCoverage, parseZillowLocationKey, zillowLocationKey } from '../src/index'

test('location keys round-trip, including names with a separator', () => {
  const key = zillowLocationKey('MA', 'subdivision', 'Acton town')
  assert.deepEqual(parseZillowLocationKey(key), { key, state: 'MA', kind: 'subdivision', name: 'Acton town' })
  assert.equal(parseZillowLocationKey('MA|city|Boston'), null)
  assert.equal(parseZillowLocationKey('XYZ|zip|02108'), null)
})

test('coverage is never reported as complete while locations are pending or inaccessible', () => {
  assert.match(describeZillowCoverage({ total: 10, pending: 3, completed: 6, inaccessible: 1 }), /7 of 10 .*not complete: 3 pending, 1 inaccessible/)
  assert.match(describeZillowCoverage({ total: 10, pending: 0, completed: 8, inaccessible: 2 }), /2 were inaccessible; they are coverage gaps/)
  assert.equal(describeZillowCoverage({ total: 3, pending: 0, completed: 3, inaccessible: 0 }), 'All 3 selected locations were checked.')
  // 999 of 1000 rounds down, never up to 100%.
  assert.match(describeZillowCoverage({ total: 1000, pending: 1, completed: 999, inaccessible: 0 }), /\(99\.9%\)/)
})
