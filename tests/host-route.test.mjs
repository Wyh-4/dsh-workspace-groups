/**
 * Integration test for the host half: drives the real route handler with a fake
 * cordis context, so the whole request path (auth gate -> JSON body -> action ->
 * atomic write -> response) is exercised without starting a web server.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { apply } = await import('../lib/index.js')

function makeHarness({ rejection } = {}) {
  // Each harness gets its own DSH_HOME: the routes read the file lazily, so tests
  // must not share persisted state.
  const home = mkdtempSync(join(tmpdir(), 'wsg-home-'))
  process.env.DSH_HOME = home
  const routes = []
  const server = { register: (route) => { routes.push(route); return () => {} } }
  const connection = { requestRejection: () => rejection }
  const ctx = {
    get(name) {
      if (name === 'webServer' || name === 'httpServer') return server
      if (name === 'connection') return connection
      return undefined
    },
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    inject(deps, callback) { callback(this) },
    logger: { info() {}, warn() {} },
  }
  apply(ctx, { groupsFile: 'workspace-groups.json' })
  assert.equal(routes.length, 1, 'exactly one route should register')
  const route = routes[0]
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, '/plugins/dsh-workspace-groups/state')
  return { route, home }
}

async function call(route, method, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.url = '/plugins/dsh-workspace-groups/state'
  req.headers = {}
  let status
  let payload
  const res = {
    writeHead(code) { status = code },
    end(text) { payload = text === undefined ? '' : text },
  }
  await route.handler(req, res)
  let json
  try { json = payload === '' ? undefined : JSON.parse(payload) } catch { json = payload }
  return { status, json }
}

const GROUP_FRONT = '\u524d\u7aef'      // 前端
const GROUP_CRAWL = '\u722c\u866b'      // 爬虫
const GROUP_REBUILD = '\u91cd\u5efa'    // 重建
const GROUP_PLAIN = '\u7ec4'            // 组

test('GET returns an empty state before anything is written', async () => {
  const { route } = makeHarness()
  const { status, json } = await call(route, 'GET')
  assert.equal(status, 200)
  assert.deepEqual(json.state.groups, [])
  assert.deepEqual(json.state.assignments, {})
  assert.equal(json.settings.sidebar, 'groups', 'the browser half needs the sidebar mode')
})

test('config sidebar:"native" is reported back to the browser half', async () => {
  const { apply } = await import('../lib/index.js')
  process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'wsg-home-'))
  const routes = []
  const ctx = {
    get: (name) => {
      if (name === 'webServer' || name === 'httpServer') {
        return { register: (route) => { routes.push(route); return () => {} } }
      }
      if (name === 'connection') return { requestRejection: () => undefined }
      return undefined
    },
    effect: (fn) => { fn(); return () => {} },
    inject: (deps, callback) => callback(ctx),
    logger: { info() {}, warn() {} },
  }
  apply(ctx, { sidebar: 'native' })
  const { status, json } = await call(routes[0], 'GET')
  assert.equal(status, 200)
  assert.equal(json.settings.sidebar, 'native')
})

test('POST createGroup persists it to $DSH_HOME/storages and returns the new state', async () => {
  const { route, home: h } = makeHarness()
  const created = await call(route, 'POST', { type: 'createGroup', payload: { name: GROUP_FRONT } })
  assert.equal(created.status, 200)
  assert.equal(created.json.state.groups.length, 1)
  assert.equal(created.json.state.groups[0].name, GROUP_FRONT)

  const file = join(h, 'storages', 'workspace-groups.json')
  assert.ok(existsSync(file), 'groups file should exist on disk')
  const onDisk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(onDisk.groups[0].name, GROUP_FRONT)
  assert.equal(onDisk.groups[0].name, created.json.state.groups[0].name, 'what was written equals what was returned')

  const reread = await call(route, 'GET')
  assert.equal(reread.json.state.groups.length, 1)
})

test('assign then deleteGroup round-trips through the file (single membership)', async () => {
  const { route } = makeHarness()
  const group = (await call(route, 'POST', { type: 'createGroup', payload: { name: GROUP_CRAWL } })).json.state.groups[0]

  await call(route, 'POST', { type: 'assign', payload: { workspaceId: 'w-1', groupId: group.id, order: 0 } })
  let view = await call(route, 'GET')
  assert.deepEqual(view.json.state.assignments['w-1'], { groupId: group.id, order: 0 })

  await call(route, 'POST', { type: 'deleteGroup', payload: { id: group.id } })
  view = await call(route, 'GET')
  assert.deepEqual(view.json.state.groups, [])
  assert.deepEqual(view.json.state.assignments, {}, 'deleting a group returns its members to ungrouped')
})

test('unknown actions and blank names are refused with 400 and change nothing', async () => {
  const { route } = makeHarness()
  const unknown = await call(route, 'POST', { type: 'nope' })
  assert.equal(unknown.status, 400)

  const blank = await call(route, 'POST', { type: 'createGroup', payload: { name: '   ' } })
  assert.equal(blank.status, 400)

  const after = await call(route, 'GET')
  assert.deepEqual(after.json.state.groups, [])
})

test('other methods are refused with 405', async () => {
  const { route } = makeHarness()
  const { status } = await call(route, 'DELETE')
  assert.equal(status, 405)
})

test('the auth gate short-circuits the route when the connection refuses', async () => {
  const { route } = makeHarness({ rejection: 403 })
  const { status, json } = await call(route, 'GET')
  assert.equal(status, 403)
  assert.equal(json.error, 'forbidden')
})

test('the state file never contains a project path', async () => {
  const { route, home: h } = makeHarness()
  const group = (await call(route, 'POST', { type: 'createGroup', payload: { name: GROUP_PLAIN } })).json.state.groups[0]
  await call(route, 'POST', { type: 'assign', payload: { workspaceId: 'uuid-only', groupId: group.id } })
  const raw = readFileSync(join(h, 'storages', 'workspace-groups.json'), 'utf8')
  assert.ok(!/[A-Za-z]:\\\\/.test(raw), 'no drive-letter paths')
  assert.ok(raw.includes('uuid-only'))
})

test('a corrupted state file is quarantined and the route keeps serving', async () => {
  const { route, home: h } = makeHarness()
  const storages = join(h, 'storages')
  mkdirSync(storages, { recursive: true })
  writeFileSync(join(storages, 'workspace-groups.json'), '{ this is not json', 'utf8')

  const { status, json } = await call(route, 'GET')
  assert.equal(status, 200, 'an unreadable file must not turn every request into a 500')
  assert.deepEqual(json.state.groups, [])

  const quarantined = readdirSync(storages).filter((name) => name.startsWith('workspace-groups.json.corrupt-'))
  assert.equal(quarantined.length, 1, 'the broken file is preserved once, not deleted')

  const created = await call(route, 'POST', { type: 'createGroup', payload: { name: GROUP_REBUILD } })
  assert.equal(created.status, 200)
  assert.equal(created.json.state.groups[0].name, GROUP_REBUILD)
})

test('two overlapping writes are serialized instead of overwriting each other', async () => {
  const { route } = makeHarness()
  const [first, second] = await Promise.all([
    call(route, 'POST', { type: 'createGroup', payload: { name: 'A' } }),
    call(route, 'POST', { type: 'createGroup', payload: { name: 'B' } }),
  ])
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)

  const { json } = await call(route, 'GET')
  const names = json.state.groups.map((group) => group.name).sort()
  assert.deepEqual(names, ['A', 'B'], 'both concurrent groups survive')
})

test('the move action reorders inside a group in one request', async () => {  const { route, home: h } = makeHarness()
  const group = (await call(route, 'POST', { type: 'createGroup', payload: { name: GROUP_FRONT } })).json.state.groups[0]
  await call(route, 'POST', { type: 'move', payload: { workspaceId: 'w-a', groupId: group.id, index: 0 } })
  await call(route, 'POST', { type: 'move', payload: { workspaceId: 'w-b', groupId: group.id, index: 1 } })

  const moved = await call(route, 'POST', { type: 'move', payload: { workspaceId: 'w-b', groupId: group.id, index: 0 } })
  assert.equal(moved.status, 200)
  const assignments = moved.json.state.assignments
  assert.deepEqual(assignments['w-b'], { groupId: group.id, order: 0 })
  assert.deepEqual(assignments['w-a'], { groupId: group.id, order: 1 })

  const persisted = JSON.parse(readFileSync(join(h, 'storages', 'workspace-groups.json'), 'utf8'))
  assert.equal(persisted.assignments['w-b'].order, 0, 'the single move is what reached disk')
})

test('setSidebarMode switches the reported sidebar mode and persists it', async () => {  const { route } = makeHarness()
  const off = await call(route, 'POST', { type: 'setSidebarMode', payload: { sidebar: 'native' } })
  assert.equal(off.status, 200)
  assert.equal(off.json.settings.sidebar, 'native', 'the browser half needs this to retire the takeover')

  const reread = await call(route, 'GET')
  assert.equal(reread.json.settings.sidebar, 'native', 'the switch survives the next request')

  const back = await call(route, 'POST', { type: 'setSidebarMode', payload: { sidebar: 'groups' } })
  assert.equal(back.json.settings.sidebar, 'groups')
})

test('the browser half can report its build for staleness diagnosis', async () => {
  const { route, home: h } = makeHarness()
  const posted = await call(route, 'POST', { type: 'hello', payload: { build: 'test-build-1' } })
  assert.equal(posted.status, 200)
  assert.equal(posted.json.state.lastClient.build, 'test-build-1')

  const reread = await call(route, 'GET')
  assert.equal(reread.json.state.lastClient.build, 'test-build-1', 'the stamp survives so it can be inspected after the fact')

  const onDisk = JSON.parse(readFileSync(join(h, 'storages', 'workspace-groups.json'), 'utf8'))
  assert.equal(onDisk.lastClient.build, 'test-build-1')
})