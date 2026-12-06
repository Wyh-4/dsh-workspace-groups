import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  emptyState,
  normalizeState,
  readGroupsFile,
  writeGroupsFile,
  buildView,
  createGroup,
  renameGroup,
  deleteGroup,
  assign,
  moveWorkspace,
  groupMembersFromAssignments,
  reorderGroup,
  reorderGroups,
  setCollapsed,
  setSidebarMode,
} from '../lib/groups-store.js'

const WORKSPACES = ['w-a', 'w-b', 'w-c']

function seeded() {
  let state = emptyState()
  state = createGroup(state, '前端', 'g-front')
  state = createGroup(state, '爬虫', 'g-crawl')
  return state
}

test('assign is single membership: assigning elsewhere replaces, never duplicates', () => {
  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  state = assign(state, 'w-a', 'g-crawl', 0)

  const view = buildView(state, WORKSPACES)
  const front = view.groups.find((group) => group.id === 'g-front')
  const crawl = view.groups.find((group) => group.id === 'g-crawl')

  assert.deepEqual(front.members, [])
  assert.deepEqual(crawl.members, ['w-a'])
  assert.equal(Object.keys(state.assignments).length, 1)
})

test('buildView falls back to ungrouped for workspaces without an assignment', () => {
  let state = seeded()
  state = assign(state, 'w-b', 'g-front', 0)

  const view = buildView(state, WORKSPACES)
  assert.deepEqual(view.groups.find((group) => group.id === 'g-front').members, ['w-b'])
  assert.deepEqual(view.ungrouped, ['w-a', 'w-c'])
})

test('deleteGroup returns members to ungrouped and never deletes work', () => {
  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  state = assign(state, 'w-b', 'g-front', 1)

  state = deleteGroup(state, 'g-front')
  const view = buildView(state, WORKSPACES)

  assert.deepEqual(view.groups.map((group) => group.id), ['g-crawl'])
  assert.deepEqual(view.ungrouped, ['w-a', 'w-b', 'w-c'])
  assert.deepEqual(Object.keys(state.assignments), [])
})

test('normalizeState drops workspaces the host no longer knows', () => {
  const raw = {
    schema: 1,
    groups: [{ id: 'g-front', name: '前端', order: 0 }],
    assignments: {
      'w-gone': { groupId: 'g-front', order: 0 },
      'w-a': { groupId: 'g-front', order: 1 },
    },
  }
  const state = normalizeState(raw, WORKSPACES)
  assert.deepEqual(Object.keys(state.assignments), ['w-a'])
})

test('normalizeState drops dangling group references (falls back to ungrouped)', () => {
  const raw = {
    schema: 1,
    groups: [],
    assignments: { 'w-a': { groupId: 'g-deleted', order: 0 } },
  }
  const state = normalizeState(raw, WORKSPACES)
  assert.deepEqual(state.assignments, {})
  assert.deepEqual(buildView(state, WORKSPACES).ungrouped, ['w-a', 'w-b', 'w-c'])
})

test('normalizeState tolerates garbage input', () => {
  for (const raw of [null, undefined, 42, 'nope', [], {}]) {
    const state = normalizeState(raw, WORKSPACES)
    assert.equal(state.groups.length, 0)
    assert.deepEqual(state.assignments, {})
  }
})

test('group names are trimmed, squeezed, and rejected when blank or too long', () => {
  let state = emptyState()
  state = createGroup(state, '  前端   项目  ', 'g-front')
  assert.equal(state.groups[0].name, '前端 项目')

  assert.throws(() => createGroup(state, '   ', 'g-blank'), /blank/)
  assert.throws(() => createGroup(state, 'x'.repeat(61), 'g-long'), /at most/)
  assert.throws(() => renameGroup(state, 'g-front', '  '), /blank/)
  assert.throws(() => renameGroup(state, 'g-missing', 'ok'), /unknown group/)
})

test('group ids are unique', () => {
  const state = seeded()
  assert.throws(() => createGroup(state, '再来一个', 'g-front'), /already exists/)
})

test('reorderGroup reorders members inside one group only', () => {
  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  state = assign(state, 'w-b', 'g-front', 1)
  state = assign(state, 'w-c', 'g-crawl', 0)

  state = reorderGroup(state, 'g-front', ['w-b', 'w-a', 'w-c'])
  const view = buildView(state, WORKSPACES)

  assert.deepEqual(view.groups.find((group) => group.id === 'g-front').members, ['w-b', 'w-a'])
  assert.deepEqual(view.groups.find((group) => group.id === 'g-crawl').members, ['w-c'])
})

test('reorderGroups moves a whole group and is stable for leftovers', () => {
  let state = seeded()
  state = reorderGroups(state, ['g-crawl'])
  assert.deepEqual(state.groups.map((group) => group.id), ['g-crawl', 'g-front'])
  assert.deepEqual(state.groups.map((group) => group.order), [0, 1])
})

test('collapse state is kept only for existing groups', () => {
  let state = seeded()
  state = setCollapsed(state, 'g-front', true)
  assert.equal(buildView(state, WORKSPACES).groups[0].collapsed, true)

  const normalized = normalizeState({ ...state, collapse: { 'g-front': true, 'g-gone': true } }, WORKSPACES)
  assert.deepEqual(Object.keys(normalized.collapse), ['g-front'])
})

test('read/write roundtrip persists to disk atomically and leaves no temp files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wsg-'))
  const file = join(dir, 'workspace-groups.json')

  assert.equal(readGroupsFile(file), null)

  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  writeGroupsFile(file, state)

  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(onDisk.assignments['w-a'], { groupId: 'g-front', order: 0 })
  assert.ok(!existsSync(join(dir, `.${process.pid}-x.tmp`)))

  const reloaded = normalizeState(readGroupsFile(file), WORKSPACES)
  assert.deepEqual(reloaded.groups.map((group) => group.id), ['g-front', 'g-crawl'])
})

test('the store never writes workspace paths', () => {
  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  const serialized = JSON.stringify(state)
  assert.ok(!serialized.includes('C:\\'))
  assert.ok(!serialized.includes('/Users/'))
})

test('moveWorkspace inserts at the requested index in one transition', () => {
  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  state = assign(state, 'w-b', 'g-front', 1)

  state = moveWorkspace(state, 'w-b', 'g-front', 0)
  assert.deepEqual(groupMembersFromAssignments(state, 'g-front'), ['w-b', 'w-a'])
  assert.deepEqual(buildView(state, WORKSPACES).groups.find((g) => g.id === 'g-front').members, ['w-b', 'w-a'])
})

test('moveWorkspace moves across groups and leaves no duplicate behind', () => {
  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  state = assign(state, 'w-b', 'g-crawl', 0)

  state = moveWorkspace(state, 'w-a', 'g-crawl', 1)
  assert.deepEqual(groupMembersFromAssignments(state, 'g-front'), [])
  assert.deepEqual(groupMembersFromAssignments(state, 'g-crawl'), ['w-b', 'w-a'])
  assert.equal(Object.keys(state.assignments).length, 2, 'no duplicated membership')
})

test('moveWorkspace clamps an out-of-range index instead of leaving a hole', () => {
  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  state = moveWorkspace(state, 'w-b', 'g-front', 999)
  state = moveWorkspace(state, 'w-c', 'g-front', -5)

  const members = groupMembersFromAssignments(state, 'g-front')
  assert.deepEqual(members, ['w-c', 'w-a', 'w-b'])
  assert.deepEqual(
    members.map((id) => state.assignments[id].order),
    [0, 1, 2],
    'orders stay dense, which keeps later drags predictable',
  )
})

test('moveWorkspace to the ungrouped bucket just drops the assignment', () => {
  let state = seeded()
  state = assign(state, 'w-a', 'g-front', 0)
  state = moveWorkspace(state, 'w-a', null, 0)
  assert.deepEqual(state.assignments, {})
  assert.deepEqual(buildView(state, WORKSPACES).ungrouped, ['w-a', 'w-b', 'w-c'])
})

test('moveWorkspace refuses an unknown group', () => {
  const state = seeded()
  assert.throws(() => moveWorkspace(state, 'w-a', 'g-missing', 0), /unknown group/)
})

test('project-level collapse keys survive a reload while dead group keys do not', () => {
  let state = seeded()
  state = setCollapsed(state, 'ws:w-a', true)
  assert.equal(state.collapse['ws:w-a'], true)

  const reloaded = normalizeState(state, WORKSPACES)
  assert.equal(reloaded.collapse['ws:w-a'], true, 'a collapsed project must stay collapsed after a restart')

  const withJunk = { ...state, collapse: { ...state.collapse, 'g-gone': true, 'ws:w-b': false } }
  const normalized = normalizeState(withJunk, WORKSPACES)
  assert.ok(!('g-gone' in normalized.collapse), 'a deleted group key is dropped')
  assert.equal(normalized.collapse['ws:w-b'], false)

  state = assign(state, 'w-a', 'g-front', 0)
  const afterDelete = deleteGroup(state, 'g-front')
  assert.equal(afterDelete.collapse['ws:w-a'], true, 'deleting a group leaves project keys alone')
})

test('the sidebar mode is stored, defaults to groups, and survives a reload', () => {
  assert.equal(emptyState().sidebar, 'groups')

  let state = seeded()
  state = setSidebarMode(state, 'native')
  assert.equal(state.sidebar, 'native')
  assert.equal(normalizeState(state, WORKSPACES).sidebar, 'native', 'the switch must survive a restart')
  assert.equal(normalizeState({}, WORKSPACES).sidebar, 'groups')
  assert.equal(normalizeState({ sidebar: 'garbage' }, WORKSPACES).sidebar, 'groups')
})
