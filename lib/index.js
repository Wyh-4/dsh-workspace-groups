/**
 * Host half of dsh-workspace-groups.
 *
 * Owns the groups file and every mutation. The browser half is a dumb view: it reads
 * the current state and posts actions, so the grouping rules (single membership,
 * ungrouped fallback, orphan cleanup, atomic writes) live in exactly one place.
 *
 * Routes are registered lazily because a headless profile mounts no web server; the
 * plugin then stays inert instead of blocking boot.
 */

import { join } from 'node:path'
import { homedir } from 'node:os'
import { renameSync } from 'node:fs'

import {
  SCHEMA,
  emptyState,
  normalizeShape,
  readGroupsFile,
  writeGroupsFile,
  buildView,
  createGroup,
  renameGroup,
  deleteGroup,
  assign,
  moveWorkspace,
  reorderGroup,
  reorderGroups,
  setCollapsed,
  setSidebarMode,
} from './groups-store.js'

export const name = 'workspace-groups'

/** Service names the host may mount its HTTP server under. */
const WEB_SERVER_KEYS = ['webServer', 'httpServer']
/** Exact route the browser half talks to. */
const ROUTE = '/plugins/dsh-workspace-groups/state'
/** Bound the request body: the whole grouping state is small. */
const MAX_BODY_BYTES = 512 * 1024

function resolveDshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return join(homedir(), '.dsh')
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  await new Promise((resolve, reject) => {
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body is too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.once('end', resolve)
    req.once('error', () => reject(Object.assign(new Error('invalid request body'), { status: 400 })))
  })
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (raw === '') return {}
  const value = JSON.parse(raw)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw Object.assign(new Error('body must be an object'), { status: 400 })
  }
  return value
}

function sendJson(res, status, value) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(value))
}

/** Apply one client action to the current state. Unknown actions are refused loudly. */
function reduce(state, action) {
  const payload = action.payload ?? {}
  switch (action.type) {
    case 'createGroup':
      return createGroup(state, payload.name)
    case 'renameGroup':
      return renameGroup(state, payload.id, payload.name)
    case 'deleteGroup':
      return deleteGroup(state, payload.id)
    case 'assign':
      return assign(state, payload.workspaceId, payload.groupId ?? null, payload.order ?? 0)
    case 'move':
      return moveWorkspace(state, payload.workspaceId, payload.groupId ?? null, payload.index)
    case 'reorderGroup':
      return reorderGroup(state, payload.groupId ?? null, payload.workspaceIds ?? [])
    case 'reorderGroups':
      return reorderGroups(state, payload.groupIds ?? [])
    case 'setCollapsed':
      return setCollapsed(state, payload.id, payload.collapsed)
    case 'setSidebarMode':
      return setSidebarMode(state, payload.sidebar)
    case 'hello':
      // The browser half reports its build once per load so an operator can verify the
      // window is running current code. Purely diagnostic.
      return {
        ...state,
        lastClient: {
          build: String(payload.build ?? '').slice(0, 60),
          at: new Date().toISOString(),
        },
      }
    default:
      throw Object.assign(new Error(`unknown action ${JSON.stringify(action.type)}`), { status: 400 })
  }
}

export function apply(ctx, config = {}) {
  const groupsFile = typeof config.groupsFile === 'string' && config.groupsFile.trim() !== ''
    ? config.groupsFile.trim()
    : 'workspace-groups.json'
  // 'groups' replaces the sidebar's flat workspace list; 'native' keeps the host's own
  // list and leaves grouping to the dedicated panel. The profile config can pin 'native';
  // otherwise the stored state decides, so the panel can switch it at runtime.
  const settingsOf = (state) => ({
    sidebar: config.sidebar === 'native' || state.sidebar === 'native' ? 'native' : 'groups',
  })
  const filePath = join(resolveDshHome(), 'storages', groupsFile)

  const loadState = () => {
    try {
      return normalizeShape(readGroupsFile(filePath) ?? emptyState())
    } catch (error) {
      // A hand-edited or truncated file must not wedge the panel forever: move it aside
      // once, then continue from an empty state the user can rebuild by dragging.
      const target = `${filePath}.corrupt-${Date.now()}`
      try {
        renameSync(filePath, target)
        ctx.logger?.warn?.(`workspace-groups: unreadable groups file moved to ${target}: ${error.message}`)
      } catch (renameError) {
        ctx.logger?.warn?.(`workspace-groups: cannot quarantine groups file: ${renameError.message}`)
      }
      return emptyState()
    }
  }
  const saveState = (next) => {
    writeGroupsFile(filePath, next)
    return next
  }

  // One read-modify-write at a time: two overlapping drags must not interleave and
  // silently drop the first one's assignment.
  let writeChain = Promise.resolve()
  const serialize = (task) => {
    const run = writeChain.then(task, task)
    writeChain = run.then(() => undefined, () => undefined)
    return run
  }

  const handler = async (req, res) => {
    const connection = ctx.get('connection')
    const rejection = connection === undefined ? 503 : connection.requestRejection(req)
    if (rejection !== undefined) {
      sendJson(res, rejection, {
        error: rejection === 503 ? 'authentication unavailable' : rejection === 401 ? 'unauthorized' : 'forbidden',
      })
      return
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      const state = loadState()
      sendJson(res, 200, { schema: SCHEMA, state, view: viewOf(state), settings: settingsOf(state) })
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'GET, HEAD, POST', 'cache-control': 'no-store' })
      res.end()
      return
    }

    let action
    try {
      action = await readJsonBody(req)
    } catch (error) {
      sendJson(res, error.status ?? 400, { error: error.message })
      return
    }

    try {
      const next = await serialize(() => saveState(reduce(loadState(), action)))
      sendJson(res, 200, { schema: SCHEMA, state: next, view: viewOf(next), settings: settingsOf(next) })
    } catch (error) {
      sendJson(res, error.status ?? 400, { error: error.message })
    }
  }

  // buildView needs the host workspace ids; without the registry the client buckets on its own.
  const viewOf = (state) => ({ groups: state.groups, assignments: state.assignments, collapse: state.collapse })

  let mounted = false
  const mount = (server) => {
    if (mounted || server === undefined || typeof server.register !== 'function') return
    mounted = true
    ctx.effect(() => server.register({ kind: 'exact', path: ROUTE, handler }), 'workspace-groups: state route')
    ctx.logger?.info?.(`workspace-groups: ${ROUTE} -> ${filePath}`)
  }

  for (const key of WEB_SERVER_KEYS) {
    try {
      ctx.inject([key], (scoped) => mount(scoped.get(key)))
    } catch {
      // A composition without this service simply keeps the plugin inert.
    }
  }

  // Expose the store helpers for other host plugins and for tests.
  return { filePath, loadState, saveState, buildView }
}
