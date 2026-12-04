import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { Context, Service } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope } from '@deepseek-ai/dsh-scope'
import { defineTool } from '@deepseek-ai/dsh-tools'

const modelSelection = { provider: 'fixture', model: 'fixture' }

/** Fake minimal webServer + connection services matching DSH's exact route & admission contract. */
class FixtureWebServer extends Service {
  constructor(ctx) {
    super(ctx, 'webServer')
    this.routes = new Map()
  }

  register(route) {
    this.routes.set(route.path, route.handler)
    return () => {
      this.routes.delete(route.path)
    }
  }
}

class FixtureConnection extends Service {
  constructor(ctx) {
    super(ctx, 'connection')
    this.allow = true
  }

  admit() {
    return this.allow ? { peer: { id: 'local-owner' } } : { rejection: 401 }
  }
}

function fixtureToolsPlugin(ctx) {
  const specs = [
    ['read', 'Read a workspace file'],
    ['edit', 'Edit a workspace file'],
    ['mcp__github__get_me', 'Read current GitHub user'],
    ['mcp__github__create_pull_request', 'Create a GitHub pull request'],
    ['mcp__rea__open_binary', 'Open binary target'],
    ['mcp__rea__analyze_function', 'Decompile procedure'],
    ['server_list', 'List managed remote hosts'],
    ['server_bash', 'Execute remote command'],
  ]
  for (const [toolName, description] of specs) {
    ctx.tools.register(defineTool({
      name: toolName,
      description,
      parameters: {},
      output: { schema: { type: 'string' }, render: (_a, text) => [{ type: 'text', text }] },
      async execute() { return `ok:${toolName}` },
    }))
  }
  ctx.systemPrompt.section({ name: 'mcp:github', order: 3100, interpolate: false, text: 'GitHub MCP guidance.' })
}

test('UI mode: default empty -> discover existing tools -> check & hot-save -> toggle bundle off', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lazy-ui-'))
  const ctx = new Context()
  let server = null
  t.after(async () => {
    if (server) await new Promise(r => server.close(r))
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  })

  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  await ctx.plugin(FixtureWebServer)
  await ctx.plugin(FixtureConnection)
  await symlink(resolve(import.meta.dirname, '../node_modules'), join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')

  await ctx.plugin(await import('@deepseek-ai/dsh-system-prompt').then(m => m.default ?? m))
  await ctx.plugin(await import('@deepseek-ai/dsh-tools').then(m => m.default ?? m))
  await ctx.plugin(await import('@deepseek-ai/dsh-tool-executor-native'))
  await ctx.plugin(await import('@deepseek-ai/dsh-session-projection').then(m => m.default ?? m))
  await ctx.plugin({ name: 'fixture-tools', inject: ['tools', 'systemPrompt'], apply: fixtureToolsPlugin })

  const lazyPlugin = await import('../src/index.mjs')
  const lazyFiber = ctx.plugin(lazyPlugin, { dshHome: dir })
  await lazyFiber

  server = createServer((req, res) => {
    const handler = ctx.webServer.routes.get(req.url)
    if (!handler) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    handler(req, res)
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const post = async (path, body = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/api/dsh-lazy-tools/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: res.status, json: await res.json() }
  }

  const owner = { id: SessionId('s1'), session: Session.create(SessionId('s1')) }
  owner.ctx = createScope(ctx, owner).ctx
  const schemaNames = async () => {
    const set = await ctx.tools.resolve({ agent: owner, modelSelection, signal: new AbortController().signal })
    return ctx.tools.schemas(owner, set).map(x => x.name).sort()
  }

  // 1. Default empty: ALL 8 existing tools stay resident, and `capabilities` itself is NOT injected!
  assert.deepEqual(await schemaNames(), [
    'edit',
    'mcp__github__create_pull_request',
    'mcp__github__get_me',
    'mcp__rea__analyze_function',
    'mcp__rea__open_binary',
    'read',
    'server_bash',
    'server_list',
  ])

  // 2. Detail page state endpoint discovers all 8 existing tools grouped cleanly
  const initialState = await post('state')
  assert.equal(initialState.status, 200)
  assert.equal(initialState.json.value.summary.totalTools, 8)
  assert.equal(initialState.json.value.summary.lazyCount, 0)
  assert.deepEqual(
    initialState.json.value.categories.map(c => c.id),
    ['mcp-github', 'mcp-rea', 'plugin-server', 'core-builtin'],
  )

  // 3. Unauthorized bridge calls fail closed
  ctx.connection.allow = false
  assert.equal((await post('state')).status, 401)
  ctx.connection.allow = true

  // 4. User checks GitHub + REA + server_bash in Detail Page and clicks Save -> instant hot effect!
  const saved = await post('save', {
    lazyTools: [
      'mcp__github__get_me',
      'mcp__github__create_pull_request',
      'mcp__rea__open_binary',
      'mcp__rea__analyze_function',
      'server_bash',
    ],
    starterTools: ['mcp__github__get_me'],
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.json.value.summary.lazyCount, 5)

  // Immediately on next step (without restart!): checked tools are dormant, unchecked `server_list`/`read`/`edit` + `capabilities` remain!
  assert.deepEqual(await schemaNames(), ['capabilities', 'edit', 'read', 'server_list'])

  // Model enables `mcp-github` -> pinned starter `mcp__github__get_me` unlocks on next step!
  let seq = 0
  const setBefore = await ctx.tools.resolve({ agent: owner, modelSelection, signal: new AbortController().signal })
  const enableRes = await ctx.tools.execute({
    agent: owner,
    toolSet: setBefore,
    signal: new AbortController().signal,
    calls: [{ type: 'tool-call', id: ToolCallId(`c-${++seq}`), name: 'capabilities', arguments: JSON.stringify({ action: 'enable', groups: ['mcp-github'] }) }],
  })
  assert.equal(enableRes.results[0].result.isError, false)
  assert.deepEqual(await schemaNames(), ['capabilities', 'edit', 'mcp__github__get_me', 'read', 'server_list'])

  // 5. Toggling the plugin bundle switch OFF disposes the plugin fiber and immediately restores all 8 tools!
  await lazyFiber.dispose()
  assert.deepEqual(await schemaNames(), [
    'edit',
    'mcp__github__create_pull_request',
    'mcp__github__get_me',
    'mcp__rea__analyze_function',
    'mcp__rea__open_binary',
    'read',
    'server_bash',
    'server_list',
  ])
})

test('built client module registers both bundle and row config slots', async () => {
  const code = await readFile(resolve(import.meta.dirname, '../lib/client.js'), 'utf8')
  let loaded = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) { loaded = def },
      },
    },
  }
  vm.runInNewContext(code, sandbox)
  assert.equal(loaded?.id, '@ymolic/dsh-lazy-tools')
  const fakeReact = {
    createElement: (...args) => ({ args }),
    useCallback: fn => fn,
    useEffect: () => {},
    useMemo: fn => fn(),
    useRef: v => ({ current: v }),
    useState: v => [typeof v === 'function' ? v() : v, () => {}],
  }
  const mod = loaded.factory(spec => {
    if (spec === 'react') return fakeReact
    if (spec === 'react/jsx-runtime') return { jsx: (...args) => ({ args }), jsxs: (...args) => ({ args }) }
    throw new Error(`Unexpected external require: ${spec}`)
  })
  assert.deepEqual([...mod.inject], ['slots'])
  const registered = []
  mod.apply({
    slots: {
      inject(_name, cb) { cb() },
      register(meta, render) { registered.push({ meta, render }) },
    },
  })
  assert.deepEqual(JSON.parse(JSON.stringify(registered.map(r => r.meta))), [
    { name: 'plugins.bundle.config', key: '@ymolic/dsh-lazy-tools' },
    { name: 'plugins.row.config', key: '@ymolic/dsh-lazy-tools#dsh-lazy-tools' },
    { name: 'plugins.bundle.config', key: 'dsh-lazy-tools' },
    { name: 'plugins.row.config', key: 'dsh-lazy-tools#dsh-lazy-tools' },
  ])
})

test('runtime polyfill works identically on an unpatched ToolsService without native activationFilter', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lazy-unpatched-'))
  const ToolsMod = await import('@deepseek-ai/dsh-tools')
  const ToolsService = ToolsMod.ToolsService ?? ToolsMod.default
  const savedNative = ToolsService.prototype.activationFilter
  delete ToolsService.prototype.activationFilter

  const ctx = new Context()
  t.after(async () => {
    await ctx.fiber.dispose()
    if (savedNative !== undefined) ToolsService.prototype.activationFilter = savedNative
    await rm(dir, { recursive: true, force: true })
  })

  await ctx.plugin(await import('@deepseek-ai/dsh-system-prompt').then(m => m.default ?? m))
  await ctx.plugin(ToolsService)
  await ctx.plugin(await import('@deepseek-ai/dsh-tool-executor-native'))
  await ctx.plugin(await import('@deepseek-ai/dsh-session-projection').then(m => m.default ?? m))
  await ctx.plugin({ name: 'fixture-tools', inject: ['tools', 'systemPrompt'], apply: fixtureToolsPlugin })

  assert.equal(typeof ctx.tools.activationFilter, 'undefined', 'confirmed unpatched ToolsService before plugin load')

  const lazyPlugin = await import('../src/index.mjs')
  const fiber = ctx.plugin(lazyPlugin, {
    groups: [{
      id: 'github',
      description: 'GitHub tools',
      prefixes: ['mcp__github__'],
      initialTools: ['mcp__github__get_me'],
      promptSections: ['mcp:github'],
    }],
  })
  await fiber

  assert.equal(typeof ctx.tools.activationFilter, 'function', 'polyfill attached activationFilter at runtime')

  const owner = { id: SessionId('u1'), session: Session.create(SessionId('u1')) }
  owner.ctx = createScope(ctx, owner).ctx

  const set1 = await ctx.tools.resolve({ agent: owner, modelSelection, signal: new AbortController().signal })
  const names1 = ctx.tools.schemas(owner, set1).map(x => x.name).sort()
  assert.equal(names1.includes('mcp__github__get_me'), false)
  assert.equal(names1.includes('capabilities'), true)

  // Direct call without step admission is blocked by wrapped executable()
  const deniedDirect = await ctx.tools.execute({
    agent: owner,
    signal: new AbortController().signal,
    calls: [{ type: 'tool-call', id: ToolCallId('d1'), name: 'mcp__github__get_me', arguments: '{}' }],
  })
  assert.equal(deniedDirect.results[0].result.error?.info?.code, 'UNKNOWN_TOOL')

  // Enable via capabilities -> next step admits starter tool and executes natively
  await ctx.tools.execute({
    agent: owner,
    toolSet: set1,
    signal: new AbortController().signal,
    calls: [{ type: 'tool-call', id: ToolCallId('d2'), name: 'capabilities', arguments: JSON.stringify({ action: 'enable', groups: ['github'] }) }],
  })
  const set2 = await ctx.tools.resolve({ agent: owner, modelSelection, signal: new AbortController().signal })
  assert.equal(ctx.tools.schemas(owner, set2).some(x => x.name === 'mcp__github__get_me'), true)
  const okExec = await ctx.tools.execute({
    agent: owner,
    toolSet: set2,
    signal: new AbortController().signal,
    calls: [{ type: 'tool-call', id: ToolCallId('d3'), name: 'mcp__github__get_me', arguments: '{}' }],
  })
  assert.equal(okExec.results[0].result.isError, false)
  assert.equal(okExec.results[0].result.value, 'ok:mcp__github__get_me')

  // Disposing the plugin removes the polyfill cleanly
  await fiber.dispose()
  assert.equal(typeof ctx.tools.activationFilter, 'undefined', 'polyfill cleanly restored on dispose')
})

test('settings bridge registers on connection.fetch for mobile remote FullCarrier and cleans up on dispose', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lazy-mobile-rpc-'))
  const ctx = new Context()
  t.after(async () => {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  })

  await ctx.plugin(await import('@deepseek-ai/dsh-system-prompt').then(m => m.default ?? m))
  await ctx.plugin(await import('@deepseek-ai/dsh-tools').then(m => m.ToolsService ?? m.default))
  await ctx.plugin(await import('@deepseek-ai/dsh-tool-executor-native'))
  await ctx.plugin(await import('@deepseek-ai/dsh-session-projection').then(m => m.default ?? m))
  await ctx.plugin({ name: 'fixture-tools', inject: ['tools', 'systemPrompt'], apply: fixtureToolsPlugin })

  // Mock HostConnectionService.fetch.register + createSharedFetchHandler('/api')
  const fetchRoutes = new Map()
  const webServerRoutes = []
  await ctx.plugin({
    name: 'mock-connection-and-webserver',
    apply(c) {
      c.provide('connection')
      c.provide('webServer')
      c.connection = {
        fetch: {
          register(route) {
            assert.equal(route.path.startsWith('/api/dsh-lazy-tools/'), true)
            assert.deepEqual(route.methods, ['POST'])
            assert.equal(route.requestBody, 'buffered')
            fetchRoutes.set(route.path, route)
            return () => { fetchRoutes.delete(route.path) }
          },
        },
        createSharedFetchHandler() {
          return {
            async fetch(request, peer) {
              if (peer?.principal?.kind !== 'owner') return new Response('forbidden', { status: 403 })
              const pathname = new URL(request.url).pathname
              const r = fetchRoutes.get(pathname)
              if (!r || !r.methods.includes(request.method)) return new Response('not found', { status: 404 })
              return r.fetch(request)
            },
          }
        },
      }
      c.webServer = {
        register(r) {
          webServerRoutes.push(r)
          return () => {}
        },
      }
    },
  })

  const lazyPlugin = await import('../src/index.mjs')
  const fiber = ctx.plugin(lazyPlugin, { dshHome: dir })
  await fiber

  // Should register on connection.fetch (3 routes) and NOT duplicate onto raw webServer
  assert.equal(fetchRoutes.size, 3)
  assert.equal(webServerRoutes.length, 0)

  const shared = ctx.connection.createSharedFetchHandler('/api')
  const ownerPeer = { principal: { kind: 'owner' } }

  // 1. Mobile FullCarrier POST /api/dsh-lazy-tools/state -> 200 OK
  const stateRes = await shared.fetch(new Request('https://dsh.invalid/api/dsh-lazy-tools/state', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  }), ownerPeer)
  assert.equal(stateRes.status, 200)
  const stateJson = await stateRes.json()
  assert.equal(stateJson.ok, true)
  assert.equal(stateJson.value.summary.lazyCount, 0)
  assert.equal(stateJson.value.summary.totalTools >= 6, true)

  // 2. Mobile FullCarrier POST /api/dsh-lazy-tools/save -> 200 OK & updates active config
  const saveRes = await shared.fetch(new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      lazyTools: ['mcp__github__get_me', 'mcp__github__create_pull_request'],
      starterTools: ['mcp__github__get_me'],
    }),
  }), ownerPeer)
  assert.equal(saveRes.status, 200)
  const saveJson = await saveRes.json()
  assert.equal(saveJson.ok, true)
  assert.equal(saveJson.value.summary.lazyCount, 2)

  // 3. Malformed JSON -> 400
  const badRes = await shared.fetch(new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{broken',
  }), ownerPeer)
  assert.equal(badRes.status, 400)

  // 4. Non-owner peer -> 403
  const guestRes = await shared.fetch(new Request('https://dsh.invalid/api/dsh-lazy-tools/state', {
    method: 'POST',
    body: '{}',
  }), { principal: { kind: 'guest' } })
  assert.equal(guestRes.status, 403)

  // 5. Dispose removes routes cleanly
  await fiber.dispose()
  assert.equal(fetchRoutes.size, 0)

  // 6. Verify localized bundle titles stay plain 'dsh-lazy-tools'
  const zhLocale = JSON.parse(await readFile(resolve(import.meta.dirname, '../locale/zh.json'), 'utf8'))
  const enLocale = JSON.parse(await readFile(resolve(import.meta.dirname, '../locale/en.json'), 'utf8'))
  assert.equal(zhLocale.meta.title, 'dsh-lazy-tools')
  assert.equal(enLocale.meta.title, 'dsh-lazy-tools')
})
