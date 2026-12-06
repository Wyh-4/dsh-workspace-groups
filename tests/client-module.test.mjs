/**
 * Loads the real browser half the way the host does (`window.__ModuleLoader__.load`)
 * with a React stub, then drives `apply` against a fake slots service. This catches
 * module-scope mistakes and wrong slot names without a browser.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const SOURCE = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')

function loadClientModule() {
  let definition
  const window = {
    __ModuleLoader__: {
      load(def) {
        definition = def
      },
    },
  }
  runInNewContext(SOURCE, { window, fetch: () => Promise.reject(new Error('offline')) })
  assert.ok(definition, 'the module should register itself through __ModuleLoader__.load')
  assert.equal(definition.id, 'dsh-workspace-groups')
  return definition
}

function reactStub() {
  const element = (type, props, ...children) => ({ type, props: props ?? {}, children })
  return {
    createElement: element,
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useReducer: (reducer, initial) => [initial, () => {}],
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
    useMemo: (factory) => factory(),
  }
}

test('the client module exposes apply/inject and registers nothing until applied', () => {
  const definition = loadClientModule()
  const exports = definition.factory((name) => {
    assert.equal(name, 'react')
    return reactStub()
  })
  assert.equal(typeof exports.apply, 'function')
  // Arrays from the VM realm have a different prototype, so compare serialized form.
  assert.equal(JSON.stringify(exports.inject), JSON.stringify(['slots', 'uiWorkspace']))
})

test('apply registers the sidebar row and the main page under one id', () => {
  const definition = loadClientModule()
  const exports = definition.factory(() => reactStub())

  const registrations = []
  const ctx = {
    get(name) {
      return name === 'uiWorkspace' ? { workspaces: { list: {} }, openWorkspace: async () => {} } : undefined
    },
    slots: {
      inject(name, callback) {
        assert.equal(typeof name, 'string')
        callback()
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }

  exports.apply(ctx)

  assert.equal(registrations.length, 3, 'sidebar takeover + sidebar row + main page')

  const takeover = registrations.find((entry) => entry.options.name === 'sidebar.workspaces')
  assert.ok(takeover, 'the left sidebar workspace list is taken over')
  assert.equal(takeover.options.priority, -1, 'must sit below the host entry (priority 0) to shadow it')
  assert.equal(typeof takeover.component, 'function')
  const takeoverProps = takeover.options.inject()
  assert.ok(takeoverProps.controller)
  assert.ok(takeoverProps.uiWorkspace)

  const row = registrations.find((entry) => entry.options.name === 'sidebar.panellist')
  assert.ok(row, 'sidebar row registration')
  assert.equal(row.options.id, 'workspace-groups')
  assert.equal(typeof row.options.order, 'number')
  assert.equal(typeof row.component, 'function')

  const page = registrations.find((entry) => entry.options.name === 'main')
  assert.ok(page, 'main page registration')
  assert.equal(page.options.key, 'workspace-groups')
  assert.equal(typeof page.options.inject, 'function')
  const injected = page.options.inject()
  assert.ok(injected.controller, 'the page receives the controller')
  assert.ok(injected.uiWorkspace, 'the page receives the workspace service')

  const controller = injected.controller
  assert.equal(typeof controller.subscribe, 'function')
  assert.equal(typeof controller.getSnapshot, 'function')
  assert.equal(typeof controller.dispatch, 'function')
  const snapshot = controller.getSnapshot()
  assert.equal(snapshot.phase, 'loading')
  // The module runs in its own VM realm, so compare shapes rather than prototypes.
  assert.equal(Object.keys(snapshot.state.assignments).length, 0)
})

test('the row order sits after the shipped panel rows (Plugins 0, Schedule 10, Task board 20)', () => {
  const definition = loadClientModule()
  const exports = definition.factory(() => reactStub())
  const rows = []
  exports.apply({
    get: () => undefined,
    slots: {
      inject: (name, callback) => callback(),
      register: (options) => {
        if (options.name === 'sidebar.panellist') rows.push(options)
        return () => {}
      },
    },
  })
  assert.equal(rows[0].order, 30)
})

test('config sidebar:"native" keeps the host workspace list (no takeover registration)', () => {
  const definition = loadClientModule()
  const exports = definition.factory(() => reactStub())
  const names = []
  exports.apply(
    {
      get: () => undefined,
      slots: {
        inject: (name, callback) => callback(),
        register: (options) => {
          names.push(options.name)
          return () => {}
        },
      },
    },
    { sidebar: 'native' },
  )
  assert.ok(!names.includes('sidebar.workspaces'), 'native mode must not shadow the host entry')
  assert.equal(names.length, 2, 'the panel row and the main page still register')
})

test('a throwing host registration cannot escape apply (the app must not crash)', () => {
  const definition = loadClientModule()
  const exports = definition.factory(() => reactStub())
  exports.apply({
    get: () => undefined,
    slots: {
      inject: () => {
        throw new Error('single slot "sidebar.workspaces" already has a registration')
      },
      register: () => () => {},
    },
  })
  // Reaching here at all is the assertion: apply swallowed the failure.
  assert.ok(true)
})

//#region render smoke tests
/** Walk the element tree produced by the React stub and collect text nodes. */
function collectText(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out)
    return out
  }
  // A function component is not rendered by the stub, so render it here: that is what
  // makes these tests exercise the real child components instead of their element shells.
  if (typeof node.type === 'function') {
    collectText(node.type({ ...node.props, children: node.children }), out)
    return out
  }
  for (const child of node.children ?? []) collectText(child, out)
  if (typeof node.props?.children === 'string') out.push(node.props.children)
  return out
}

function fakeStores() {
  const workspaces = [
    { workspaceId: 'w-1', path: 'E:\\ocr', title: 'ocr', sessionIds: ['s-1', 's-2'] },
    { workspaceId: 'w-2', path: 'E:\\web', title: 'web', sessionIds: [] },
    { workspaceId: 'w-3', path: 'E:\\doc', title: 'doc', sessionIds: [] },
  ]
  const sessions = {
    byId: {
      's-1': { id: 's-1', title: '重构解析器', cwd: 'E:\\ocr' },
      's-2': { id: 's-2', title: '修个 bug', cwd: 'E:\\ocr' },
    },
  }
  return { workspaces, sessions }
}

function fakeServices({ state, settings = { sidebar: 'groups' }, phase = 'ready', error } = {}) {
  const { workspaces, sessions } = fakeStores()
  const list = (snapshot) => ({ subscribe: () => () => {}, getSnapshot: () => snapshot })
  const controller = {
    subscribe: () => () => {},
    getSnapshot: () => ({ state, phase, error, settings }),
    load: () => Promise.resolve(),
    dispatch: () => Promise.resolve(),
  }
  const uiWorkspace = {
    workspaces: { list: list({ items: workspaces }) },
    sessions: { list: list(sessions) },
    openSession() {},
    openWorkspace() {},
  }
  return { controller, uiWorkspace }
}

const READY_STATE = {
  schema: 1,
  groups: [
    { id: 'g-1', name: '自学', order: 0 },
    { id: 'g-2', name: '比赛类', order: 1 },
  ],
  assignments: { 'w-1': { groupId: 'g-1', order: 0 }, 'w-2': { groupId: 'g-2', order: 0 } },
  collapse: {},
}

function registerAll() {
  const definition = loadClientModule()
  const exports = definition.factory(() => reactStub())
  const registrations = []
  exports.apply({
    get: () => undefined,
    slots: {
      inject: (name, callback) => callback(),
      register: (options, component) => {
        registrations.push({ options, component })
        return () => {}
      },
    },
  })
  return registrations
}

test('the sidebar takeover renders groups, workspaces and sessions', () => {
  const takeover = registerAll().find((entry) => entry.options.name === 'sidebar.workspaces')
  const services = fakeServices({ state: READY_STATE })
  const element = takeover.component(services)
  assert.ok(element, 'the takeover must render something, not fall into its failure path')

  const text = collectText(element).join(' ')
  assert.ok(text.includes('自学'), `group name missing from the sidebar: ${text}`)
  assert.ok(text.includes('比赛类'), 'second group missing')
  assert.ok(text.includes('ocr'), 'workspace title missing')
  assert.ok(text.includes('重构解析器'), 'session title missing under its workspace')
  assert.ok(text.includes('未分组'), 'the ungrouped bucket is always present')
  assert.ok(text.includes('doc'), 'an unassigned workspace shows up in 未分组')
})

test('the sidebar takeover renders its error state instead of throwing', () => {
  const takeover = registerAll().find((entry) => entry.options.name === 'sidebar.workspaces')
  const services = fakeServices({ state: READY_STATE, phase: 'error', error: 'HTTP 401' })
  const element = takeover.component(services)
  assert.ok(element, 'an error must render a message, not blank the sidebar')
  assert.ok(collectText(element).join(' ').includes('HTTP 401'))
})

test('the main panel renders the group tree and the counts', () => {
  const panel = registerAll().find((entry) => entry.options.name === 'main')
  const services = fakeServices({ state: READY_STATE })
  const element = panel.component(services)
  assert.ok(element, 'the panel must render')

  const text = collectText(element).join(' ')
  assert.ok(text.includes('项目分组'), 'panel heading missing')
  assert.ok(text.includes('自学'))
  assert.ok(text.includes('比赛类'))
  assert.ok(text.includes('ocr'))
})

//#region workspace operations (rename / delete) capability detection
/** Collect every element in the tree whose props satisfy the predicate. */
function findElements(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out)
    return out
  }
  if (typeof node.type === 'function') {
    findElements(node.type({ ...node.props, children: node.children }), predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  for (const child of node.children ?? []) findElements(child, predicate, out)
  return out
}

function takeoverWith(uiWorkspace, state = READY_STATE, extra = {}) {
  const takeover = registerAll().find((entry) => entry.options.name === 'sidebar.workspaces')
  const services = fakeServices({ state })
  return takeover.component({ controller: services.controller, uiWorkspace, ...extra })
}

test('every group row carries a folder glyph, and rows expose a context menu', () => {
  const { workspaces, sessions } = fakeStores()
  const store = (snapshot) => ({ subscribe: () => () => {}, getSnapshot: () => snapshot })
  const uiWorkspace = {
    workspaces: { list: store({ items: workspaces }), rename() {}, delete() {} },
    sessions: { list: store(sessions) },
  }
  const element = takeoverWith(uiWorkspace)

  const folders = findElements(element, (el) => String(el.props?.className ?? '').includes('wsg-folder'))
  assert.equal(
    folders.length,
    READY_STATE.groups.length + 1,
    'one folder glyph per group, plus the 未分组 bucket which is a container too',
  )

  const heads = findElements(element, (el) => String(el.props?.className ?? '').includes('wsg-side-head'))
  assert.ok(heads.length >= READY_STATE.groups.length, 'group headers render')
  for (const head of heads) {
    assert.equal(typeof head.props.onContextMenu, 'function', 'right-click must open a menu on every header')
  }

  const workspaceHeads = findElements(element, (el) => String(el.props?.className ?? '').includes('wsg-sw-head'))
  assert.ok(workspaceHeads.length > 0, 'workspace rows render')
  for (const head of workspaceHeads) {
    assert.equal(typeof head.props.onContextMenu, 'function', 'right-click works on project rows too')
  }
})

test('a project row can collapse its own sessions (remembered per workspace)', () => {
  const withSessions = takeoverWith(fakeServices({ state: READY_STATE }).uiWorkspace)
  assert.ok(collectText(withSessions).join(' ').includes('重构解析器'), 'sessions show by default')

  const collapsedState = { ...READY_STATE, collapse: { 'ws:w-1': true } }
  const { workspaces, sessions } = fakeStores()
  const store = (snapshot) => ({ subscribe: () => () => {}, getSnapshot: () => snapshot })
  const folded = takeoverWith(
    { workspaces: { list: store({ items: workspaces }) }, sessions: { list: store(sessions) } },
    collapsedState,
  )
  const text = collectText(folded).join(' ')
  assert.ok(text.includes('ocr'), 'the project row itself stays visible')
  assert.ok(!text.includes('重构解析器'), 'its sessions are hidden while collapsed')
})

test('an expanded project row still shows a count of its sessions', () => {
  const element = takeoverWith(fakeServices({ state: READY_STATE }).uiWorkspace)
  const text = collectText(element).join(' ')
  assert.ok(text.includes('ocr'))
  assert.ok(text.includes('2'), 'ocr has two conversations')
})

test('session rows expose archive / pin / delete actions when the host provides them', () => {
  const { workspaces, sessions } = fakeStores()
  const store = (snapshot) => ({ subscribe: () => () => {}, getSnapshot: () => snapshot })
  const TITLES = ['归档会话', '置顶会话', '删除会话']

  const withOps = takeoverWith({
    workspaces: { list: store({ items: workspaces }), archiveSession() {}, pinSession() {} },
    sessions: { list: store(sessions), delete() {} },
  })
  const shown = findElements(withOps, (el) => TITLES.includes(el.props?.title)).map((el) => el.props.title)
  assert.ok(shown.includes('归档会话'), 'archive must be reachable from the row')
  assert.ok(shown.includes('置顶会话'), 'pin must be reachable from the row')

  // Without the code paths, no dead buttons are rendered.
  const bare = takeoverWith({
    workspaces: { list: store({ items: workspaces }) },
    sessions: { list: store(sessions) },
  })
  assert.equal(findElements(bare, (el) => TITLES.includes(el.props?.title)).length, 0)
})

test('the takeover never calls renderSlot (a shadowing entry may not render foreign children)', () => {
  const { workspaces, sessions } = fakeStores()
  const store = (snapshot) => ({ subscribe: () => () => {}, getSnapshot: () => snapshot })
  let called = false
  takeoverWith(
    {
      workspaces: { list: store({ items: workspaces }), archiveSession() {}, pinSession() {} },
      sessions: { list: store(sessions) },
    },
    READY_STATE,
    { renderSlot: () => { called = true; throw new Error('renderSlot must not be called') } },
  )
  assert.equal(called, false, 'calling renderSlot for host-declared children throws SlotOwnershipError')
})

test('group blocks are hit-test targets for the pointer drag, and rows start it on mousedown', () => {
  const element = takeoverWith(fakeServices({ state: READY_STATE }).uiWorkspace)

  const groups = findElements(element, (el) => String(el.props?.className ?? '').includes('wsg-side-group'))
  assert.ok(groups.length >= READY_STATE.groups.length)
  for (const group of groups) {
    assert.equal(
      typeof group.props['data-wsg-group'],
      'string',
      'each group block carries the id the pointer hit-test resolves',
    )
  }

  const rows = findElements(element, (el) => String(el.props?.className ?? '').includes('wsg-sw-head'))
  assert.ok(rows.length > 0)
  for (const row of rows) {
    assert.equal(typeof row.props.onMouseDown, 'function', 'a project row starts the pointer drag')
    assert.equal(row.props.draggable, undefined, 'HTML5 drag is gone: it silently fails in the webview')
  }
})

test('session rows keep a right-click menu (archive / pin / rename live there)', () => {
  const { workspaces, sessions } = fakeStores()
  const store = (snapshot) => ({ subscribe: () => () => {}, getSnapshot: () => snapshot })
  const element = takeoverWith({
    workspaces: { list: store({ items: workspaces }), archiveSession() {}, pinSession() {} },
    sessions: { list: store(sessions), using: async () => ({ ok: true }) },
  })
  const rows = findElements(element, (el) => String(el.props?.className ?? '').includes('wsg-ss-row'))
  assert.ok(rows.length > 0, 'session rows render')
  for (const row of rows) {
    assert.equal(typeof row.props.onContextMenu, 'function', 'every session row must open its operation menu')
  }
})

test('the add-project affordance appears only when the host can create a workspace', () => {
  const { workspaces, sessions } = fakeStores()
  const store = (snapshot) => ({ subscribe: () => () => {}, getSnapshot: () => snapshot })

  const withCreate = takeoverWith({
    workspaces: { list: store({ items: workspaces }), create() {} },
    sessions: { list: store(sessions) },
  })
  assert.equal(
    findElements(withCreate, (el) => el.props?.title === '添加项目').length > 0,
    true,
    'the ＋ 项目 button needs a host create() to call',
  )

  const withoutCreate = takeoverWith({
    workspaces: { list: store({ items: workspaces }) },
    sessions: { list: store(sessions) },
  })
  assert.equal(
    findElements(withoutCreate, (el) => el.props?.title === '添加项目').length,
    0,
    'no dead button when the host cannot create workspaces',
  )
})
//#endregion
//#endregion
