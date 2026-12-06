/**
 * Group store for dsh-workspace-groups.
 *
 * Pure data layer: no DSH imports, no I/O beyond explicit read/write helpers, so it
 * can be unit-tested with plain node.
 *
 * Invariants (see docs/design.md):
 *  - assignments are keyed by the host's workspace UUID; paths are never stored here.
 *  - one workspace belongs to at most one group (single membership, never duplicated).
 *  - a workspace without an assignment falls back to the implicit "ungrouped" bucket.
 *  - assignments pointing at unknown workspaces or unknown groups are dropped on read.
 *  - deleting a group returns its members to the ungrouped bucket; it never deletes work.
 */

import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export const SCHEMA = 1
export const MAX_GROUP_NAME_LENGTH = 60
/** Prefix for workspace-row collapse keys, so one map holds both tree levels. */
export const WORKSPACE_KEY_PREFIX = 'ws:'

/** @typedef {{ id: string, name: string, order: number }} Group */
/** @typedef {{ groupId: string, order: number }} Assignment */
/** @typedef {{ schema: number, groups: Group[], assignments: Record<string, Assignment>, collapse: Record<string, boolean> }} GroupState */

export function emptyState() {
  return { schema: SCHEMA, groups: [], assignments: {}, collapse: {}, sidebar: 'groups' }
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanName(name) {
  const text = String(name ?? '').replace(/\s+/g, ' ').trim()
  if (text === '') throw new Error('group name must not be blank')
  if (text.length > MAX_GROUP_NAME_LENGTH) {
    throw new Error(`group name must be at most ${MAX_GROUP_NAME_LENGTH} characters`)
  }
  return text
}

/**
 * Turn whatever is on disk into a valid state, dropping anything that no longer
 * matches the host's workspace list.
 *
 * @param {unknown} raw parsed JSON from the groups file
 * @param {Iterable<string>} workspaceIds ids the host currently knows about
 * @returns {GroupState}
 */
export function normalizeState(raw, workspaceIds) {
  const known = workspaceIds && typeof workspaceIds.has === 'function'
    ? workspaceIds
    : new Set(workspaceIds ?? [])
  const state = emptyState()
  if (!isPlainObject(raw)) return state

  const seenIds = new Set()
  const groups = Array.isArray(raw.groups) ? raw.groups : []
  for (const entry of groups) {
    if (!isPlainObject(entry)) continue
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (id === '' || seenIds.has(id)) continue
    let name
    try {
      name = cleanName(entry.name)
    } catch {
      continue
    }
    const order = Number.isFinite(entry.order) ? Number(entry.order) : seenIds.size
    seenIds.add(id)
    state.groups.push({ id, name, order })
  }
  state.groups.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))

  const assignments = isPlainObject(raw.assignments) ? raw.assignments : {}
  for (const [workspaceId, value] of Object.entries(assignments)) {
    if (!known.has(workspaceId)) continue // host forgot this workspace: drop the entry
    if (!isPlainObject(value)) continue
    const groupId = typeof value.groupId === 'string' ? value.groupId : ''
    if (!seenIds.has(groupId)) continue // dangling group reference: fall back to ungrouped
    const order = Number.isFinite(value.order) ? Number(value.order) : 0
    state.assignments[workspaceId] = { groupId, order }
  }

  const collapse = isPlainObject(raw.collapse) ? raw.collapse : {}
  for (const [key, value] of Object.entries(collapse)) {
    // Groups keep their own id; workspace rows use a `ws:` prefix so one map can hold both
    // levels without letting a deleted group's leftovers survive.
    if (seenIds.has(key) || key.startsWith(WORKSPACE_KEY_PREFIX)) state.collapse[key] = value === true
  }

  // Runtime switch for the sidebar takeover; the profile config can force it too.
  state.sidebar = raw.sidebar === 'native' ? 'native' : 'groups'

  // Which browser build last talked to this profile. Diagnostic only: it is how an
  // operator can tell whether a window is running current code, and it never affects
  // grouping behaviour.
  if (isPlainObject(raw.lastClient) && typeof raw.lastClient.build === 'string') {
    state.lastClient = { build: raw.lastClient.build.slice(0, 60), at: String(raw.lastClient.at ?? '').slice(0, 40) }
  }

  return state
}

/**
 * Choose between the grouped tree and the host's own workspace list.
 * `native` from either source wins: a deployment that pins native must not be
 * flipped back by a stale file.
 */
export function setSidebarMode(state, mode) {
  return { ...state, sidebar: mode === 'groups' ? 'groups' : 'native' }
}

/**
 * Shape-only normalization for the host half: it keeps every workspace key because the
 * workspace list belongs to the host's own registry, not to this store. The client prunes
 * entries whose workspace no longer exists before it renders or saves.
 */
export function normalizeShape(raw) {
  return normalizeState(raw, { has: () => true })
}

export function readGroupsFile(filePath) {  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
}

/** Atomic write: temp file in the same directory, then rename over the target. */
export function writeGroupsFile(filePath, state) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = join(dirname(filePath), `.${process.pid}-${randomUUID()}.tmp`)
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  renameSync(tmp, filePath)
}

/** Members of one group, ordered by their in-group order. Ungrouped uses groupId === null. */
export function membersOf(state, groupId, workspaceIds) {
  const order = new Map()
  ;[...workspaceIds].forEach((id, index) => order.set(id, index))
  const members = []
  for (const workspaceId of workspaceIds) {
    const assignment = state.assignments[workspaceId]
    const assignedGroup = assignment ? assignment.groupId : null
    if (assignedGroup !== groupId) continue
    members.push({ workspaceId, order: assignment ? assignment.order : Number.MAX_SAFE_INTEGER })
  }
  members.sort((a, b) => a.order - b.order || (order.get(a.workspaceId) ?? 0) - (order.get(b.workspaceId) ?? 0))
  return members.map((entry) => entry.workspaceId)
}

/** Every workspace the host knows about, bucketed into groups plus the ungrouped tail. */
export function buildView(state, workspaceIds) {
  const ids = [...workspaceIds]
  const groups = state.groups.map((group) => ({
    id: group.id,
    name: group.name,
    collapsed: state.collapse[group.id] === true,
    members: membersOf(state, group.id, ids),
  }))
  return { groups, ungrouped: membersOf(state, null, ids) }
}

/** Members of one group ordered by their stored order, derived from assignments alone. */
export function groupMembersFromAssignments(state, groupId) {
  const members = []
  for (const [workspaceId, assignment] of Object.entries(state.assignments)) {
    if (assignment.groupId === groupId) members.push({ workspaceId, order: assignment.order })
  }
  members.sort((a, b) => a.order - b.order)
  return members.map((entry) => entry.workspaceId)
}

/**
 * Move one workspace into a group at a given index, in a single state transition:
 * assign + renumber the target group. Doing both here is what keeps a drag from
 * exposing the half-applied order a two-request client would produce.
 *
 * `index` is clamped into range. `groupId === null` moves it out of every group, where
 * order is meaningless (the ungrouped bucket follows the host's own workspace order).
 */
export function moveWorkspace(state, workspaceId, groupId, index = Number.MAX_SAFE_INTEGER) {
  if (groupId === null) return assign(state, workspaceId, null, 0)
  if (!state.groups.some((group) => group.id === groupId)) {
    throw new Error(`unknown group ${groupId}`)
  }
  const members = groupMembersFromAssignments(state, groupId).filter((id) => id !== workspaceId)
  const at = Number.isFinite(index) ? Math.max(0, Math.min(Math.trunc(index), members.length)) : members.length
  members.splice(at, 0, workspaceId)
  const assignments = { ...state.assignments }
  members.forEach((id, order) => {
    assignments[id] = { groupId, order }
  })
  return { ...state, assignments }
}

export function createGroup(state, name, id = randomUUID()) {
  const cleanId = String(id).trim()
  if (cleanId === '') throw new Error('group id must not be blank')
  if (state.groups.some((group) => group.id === cleanId)) throw new Error(`group id ${cleanId} already exists`)
  const next = { ...state, groups: [...state.groups] }
  next.groups.push({ id: cleanId, name: cleanName(name), order: next.groups.length })
  return next
}

export function renameGroup(state, groupId, name) {
  const index = state.groups.findIndex((group) => group.id === groupId)
  if (index === -1) throw new Error(`unknown group ${groupId}`)
  const groups = state.groups.slice()
  groups[index] = { ...groups[index], name: cleanName(name) }
  return { ...state, groups }
}

/** Deleting a group moves its members back to the ungrouped bucket. Nothing else changes. */
export function deleteGroup(state, groupId) {
  if (!state.groups.some((group) => group.id === groupId)) throw new Error(`unknown group ${groupId}`)
  const assignments = {}
  for (const [workspaceId, assignment] of Object.entries(state.assignments)) {
    if (assignment.groupId !== groupId) assignments[workspaceId] = assignment
  }
  const collapse = { ...state.collapse }
  delete collapse[groupId]
  return { ...state, groups: state.groups.filter((group) => group.id !== groupId), assignments, collapse }
}

export function setCollapsed(state, groupId, collapsed) {
  const isWorkspaceKey = typeof groupId === 'string' && groupId.startsWith(WORKSPACE_KEY_PREFIX)
  if (!isWorkspaceKey && !state.groups.some((group) => group.id === groupId)) {
    throw new Error(`unknown group ${groupId}`)
  }
  return { ...state, collapse: { ...state.collapse, [groupId]: collapsed === true } }
}

/**
 * Assign a workspace to a group (or to the ungrouped bucket when groupId is null).
 * Single membership: any previous assignment is replaced, never duplicated.
 */
export function assign(state, workspaceId, groupId, order = 0) {
  if (groupId !== null && !state.groups.some((group) => group.id === groupId)) {
    throw new Error(`unknown group ${groupId}`)
  }
  const assignments = { ...state.assignments }
  if (groupId === null) delete assignments[workspaceId]
  else assignments[workspaceId] = { groupId, order: Number.isFinite(order) ? Number(order) : 0 }
  return { ...state, assignments }
}

/** Reorder the members of one group; ids not in the group are ignored. */
export function reorderGroup(state, groupId, workspaceIds) {
  const assignments = { ...state.assignments }
  let order = 0
  for (const workspaceId of workspaceIds) {
    const assignment = assignments[workspaceId]
    const current = assignment ? assignment.groupId : null
    if (current !== groupId) continue
    if (groupId === null) continue
    assignments[workspaceId] = { groupId, order: order++ }
  }
  return { ...state, assignments }
}

/** Move the whole group itself up or down in the group list. */
export function reorderGroups(state, groupIds) {
  const byId = new Map(state.groups.map((group) => [group.id, group]))
  const groups = []
  let order = 0
  for (const id of groupIds) {
    const group = byId.get(id)
    if (!group) continue
    groups.push({ ...group, order: order++ })
    byId.delete(id)
  }
  for (const leftover of byId.values()) groups.push({ ...leftover, order: order++ })
  return { ...state, groups }
}
