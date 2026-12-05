import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile, rm, symlink, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, symbols } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope } from '@deepseek-ai/dsh-scope'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { ToolActivationError, ToolsService, defineTool } from '@deepseek-ai/dsh-tools'
import { apply as applyLazyTools } from '../src/index.mjs'
import { TEST_IO } from '../src/discovery.mjs'
import { installToolsRuntime, rootToolsOf } from '../src/polyfill.mjs'

const keys = ['register', 'resolve', 'executable', 'activationFilter']
const snapshot = root => Object.fromEntries(keys.map(k => [k, Object.getOwnPropertyDescriptor(root, k)]))
const protoSnapshot = root => Object.fromEntries(keys.map(k => [k, Object.getOwnPropertyDescriptor(Object.getPrototypeOf(root), k)]))
const definition = (name, value = `executed:${name}`) => defineTool({
  name,
  description: `Fixture ${name}`,
  parameters: {},
  output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
  async execute() { return value },
})
const admission = (agent, signal = new AbortController().signal) => ({
  agent,
  modelSelection: { provider: 'fixture', model: 'fixture' },
  signal,
})
const later = () => {
  let done
  const promise = new Promise(r => { done = r })
  return { promise, done }
}

let callSeq = 0
async function executeTool(ctx, owner, name, args = {}, toolSet) {
  const batch = await ctx.tools.execute({
    agent: owner,
    signal: new AbortController().signal,
    ...(toolSet === undefined ? {} : { toolSet }),
    calls: [{ type: 'tool-call', id: ToolCallId(`host-call-${++callSeq}`), name, arguments: JSON.stringify(args) }],
  })
  return batch.results[0].result
}

async function setupHost(t, options = {}) {
  const { includeLazy = false, lazyConfig, lazyDisabled = true, customToolsService } = typeof options === 'boolean'
    ? { includeLazy: options }
    : options
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lazy-lifecycle-'))
  const ctx = new Context()
  t.after(async () => { try { await ctx.fiber.dispose() } finally { await rm(dir, { recursive: true, force: true }) } })
  const errors = []
  ctx.logger.exporter({ export(message) { if (message.type === 'error') errors.push(message.args) } })
  ctx.baseUrl = pathToFileURL(resolve(import.meta.dirname, '..')).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  if (customToolsService) ctx.loader.builtins.customTools = customToolsService
  await symlink(resolve(import.meta.dirname, '../node_modules'), join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  const configPath = join(dir, 'cordis.yml')
  const lazyPath = pathToFileURL(resolve(import.meta.dirname, '../src/index.mjs')).href
  const entries = [
    { name: '@deepseek-ai/dsh-system-prompt' },
    { name: customToolsService ? 'cordis:customTools' : '@deepseek-ai/dsh-tools' },
    { name: '@deepseek-ai/dsh-tool-executor-native' },
    { name: '@deepseek-ai/dsh-session-projection' },
    { name: pathToFileURL(resolve(import.meta.dirname, 'fixtures/tools.mjs')).href },
    ...(includeLazy ? [{
      id: 'lazy-tools-entry',
      name: lazyPath,
      disabled: lazyDisabled,
      config: lazyConfig ?? {
        groups: [{ id: 'demo', description: 'Demo', prefixes: ['mcp__demo__'], initialTools: ['mcp__demo__inspect'] }],
      },
    }] : []),
  ]
  await writeFile(configPath, JSON.stringify(entries))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await().catch(() => {})
  assert.ok(ctx.get('tools'))
  const root = ctx.tools[symbols.original]
  assert.ok(root, 'expected the official Cordis traceable proxy')
  let scopedParent
  const consumer = ctx.plugin({
    name: 'lazy-lifecycle-test-consumer',
    inject: ['tools', 'systemPrompt', 'sessionProjections'],
    apply(c) { scopedParent = c },
  })
  await consumer.await()
  assert.ok(scopedParent)
  const agent = (id, parentScopeKey) => {
    const owner = { id: SessionId(id), session: Session.create(SessionId(id), []) }
    const scope = createScope(scopedParent, owner, parentScopeKey ? { parent: parentScopeKey } : undefined)
    owner.scope = scope
    owner.ctx = scope.ctx
    return owner
  }
  const preset = (id) => {
    const key = { kind: 'preset', id }
    const scope = createScope(scopedParent, key)
    return { key, scope, ctx: scope.ctx }
  }
  return { ctx, dir, root, scopedParent, errors, lazyPath, agent, preset }
}

test('official ToolsService: descriptor sampling, distinct Cordis proxies, shared observer refcount, preset/agent scope isolation and A/B release orders', async t => {
  const { ctx, root, scopedParent, agent, preset, errors } = await setupHost(t)

  // 1. Official ToolsService raw instance & prototype descriptor sampling
  assert.notEqual(ctx.tools, ctx.tools)
  assert.notEqual(scopedParent.tools, ctx.tools)
  assert.equal(rootToolsOf(ctx.tools), root)
  assert.equal(rootToolsOf(scopedParent.tools), root)
  assert.equal(root instanceof ToolsService, true)

  const before = snapshot(root)
  assert.deepEqual(before, {
    register: undefined,
    resolve: undefined,
    executable: undefined,
    activationFilter: undefined,
  })
  const beforeProto = protoSnapshot(root)
  for (const methodName of ['register', 'resolve', 'executable']) {
    assert.equal(typeof beforeProto[methodName]?.value, 'function')
    assert.equal(beforeProto[methodName]?.writable, true)
    assert.equal(beforeProto[methodName]?.enumerable, false)
    assert.equal(beforeProto[methodName]?.configurable, true)
  }
  assert.equal(beforeProto.activationFilter, undefined)
  assert.equal(typeof root.activationFilter, 'undefined')

  const p = preset('preset-alpha')
  const a = agent('lifecycle-a', p.key)
  const aSibling = agent('lifecycle-a-sibling', p.key)
  const b = agent('lifecycle-b')

  assert.notEqual(p.ctx.tools, a.ctx.tools)
  assert.notEqual(a.ctx.tools, b.ctx.tools)
  assert.equal(rootToolsOf(p.ctx.tools), root)
  assert.equal(rootToolsOf(a.ctx.tools), root)
  assert.equal(rootToolsOf(b.ctx.tools), root)

  // 2. Both release orders (A then B, B then A), shared observer refcount, and preset/agent scope isolation
  for (const first of [0, 1]) {
    const seen = [[], []]
    const sharedObserved = []
    const sharedObserver = d => sharedObserved.push(d.name)

    const handles = [
      installToolsRuntime(a.ctx, d => seen[0].push(d.name)),
      installToolsRuntime(b.ctx, d => seen[1].push(d.name)),
    ]
    const sharedA = installToolsRuntime(p.ctx, sharedObserver)
    const sharedB = installToolsRuntime(b.ctx, sharedObserver)

    assert.equal(handles[0].rootTools, root)
    assert.equal(handles[1].rootTools, root)
    assert.equal(sharedA.rootTools, root)
    assert.deepEqual(handles.map(h => h.mode), ['polyfill', 'polyfill'])
    const patched = snapshot(root)

    // Preset-scoped tool: visible to preset & its child agents, NOT global and NOT unrelated agent `b`
    const offPreset = p.ctx.tools.register(definition('preset_scoped_tool'))
    // Agent-scoped tool: visible ONLY to agent `a`, NOT global, NOT preset, NOT sibling under same preset, NOT `b`
    const offAgent = a.ctx.tools.register(definition('agent_scoped_tool'), { when: () => true })

    assert.equal(ctx.tools.definitions().some(d => d.name === 'preset_scoped_tool' || d.name === 'agent_scoped_tool'), false, 'must NOT leak to global')
    assert.equal(p.ctx.tools.definitions(p.key).some(d => d.name === 'preset_scoped_tool'), true)
    assert.equal(p.ctx.tools.definitions(p.key).some(d => d.name === 'agent_scoped_tool'), false)
    assert.equal(a.ctx.tools.definitions(a).some(d => d.name === 'preset_scoped_tool'), true)
    assert.equal(a.ctx.tools.definitions(a).some(d => d.name === 'agent_scoped_tool'), true)
    assert.equal(aSibling.ctx.tools.definitions(aSibling).some(d => d.name === 'preset_scoped_tool'), true)
    assert.equal(aSibling.ctx.tools.definitions(aSibling).some(d => d.name === 'agent_scoped_tool'), false)
    assert.equal(b.ctx.tools.definitions(b).some(d => d.name === 'preset_scoped_tool' || d.name === 'agent_scoped_tool'), false)

    assert.equal(seen[0].filter(n => n === 'agent_scoped_tool').length, 1)
    assert.equal(seen[1].filter(n => n === 'agent_scoped_tool').length, 1)

    // Disposing one consumer sharing `sharedObserver` keeps `sharedObserver` alive for the remaining consumer
    sharedA.dispose(); sharedA.dispose()
    const countBefore = sharedObserved.length
    const offExtra = b.ctx.tools.register(definition('shared_obs_probe'))
    assert.equal(sharedObserved.length, countBefore + 1)
    await offExtra()
    sharedB.dispose(); sharedB.dispose()

    const filter = a.ctx.tools.activationFilter({ matches: d => d.name === 'agent_scoped_tool', when: () => false })
    handles[first].dispose(); handles[first].dispose()
    assert.deepEqual(snapshot(root), patched)

    const denied = await ctx.tools.resolve(admission(a))
    assert.equal(ctx.tools.executable('agent_scoped_tool', a, denied), undefined)
    assert.ok(ctx.tools.executable('preset_scoped_tool', a, denied))
    denied.dispose()

    await filter()
    const allowed = await ctx.tools.resolve(admission(a))
    assert.ok(ctx.tools.executable('agent_scoped_tool', a, allowed))

    handles[1 - first].dispose(); handles[1 - first].dispose()
    assert.deepEqual(snapshot(root), before)
    assert.deepEqual(protoSnapshot(root), beforeProto)
    assert.equal('activationFilter' in root, false)
    assert.equal(allowed.view(a).size, 0)
    allowed.dispose(); allowed.dispose()

    // Conditional registration (`when: () => true`) still obeys native ToolsService rules after restore
    assert.equal(ctx.tools.executable('agent_scoped_tool', a), undefined)
    assert.ok(ctx.tools.executable('preset_scoped_tool', a))
    const postRestoreSet = await ctx.tools.resolve(admission(a))
    assert.equal((await executeTool(ctx, a, 'agent_scoped_tool', {}, postRestoreSet)).value, 'executed:agent_scoped_tool')
    assert.equal((await executeTool(ctx, a, 'preset_scoped_tool', {}, postRestoreSet)).value, 'executed:preset_scoped_tool')
    postRestoreSet.dispose()

    await offAgent()
    await offPreset()
  }
  assert.deepEqual(errors, [])
})

test('real Loader: disable/re-enable actual lazy-tools plugin 12 times; re-register, resolve and execute tools after every unload', async t => {
  const { ctx, root, errors, lazyPath, agent } = await setupHost(t, true)
  const entry = [...ctx.loader.entries()].find(e => e.options.name === lazyPath)
  assert.ok(entry, 'disabled lazy-tools entry must remain in loader tree')
  const before = snapshot(root)
  const beforeProto = protoSnapshot(root)
  const originalMethods = keys.slice(0, 3).map(k => root[k])
  const a = agent('hot-toggle')

  // Host-issued ToolSet created before plugin installation remains valid
  const preInstallSet = await ctx.tools.resolve(admission(a))
  assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, preInstallSet)).value, 'executed:mcp__demo__inspect')

  let prevCycleAdmittedSet = null
  for (let i = 0; i < 12; i++) {
    await entry.update({ disabled: false })
    await ctx.loader.await(); await entry.fiber?.await()
    assert.equal(ctx.tools[symbols.original], root)
    assert.equal(typeof root.activationFilter, 'function')

    // Previous cycle's retired ToolSet stays permanently empty even after plugin re-enable & capability enable
    if (prevCycleAdmittedSet !== null) {
      assert.equal(prevCycleAdmittedSet.view(a).size, 0)
      assert.equal((await executeTool(ctx, a, 'read_local', {}, prevCycleAdmittedSet)).error?.info?.code, 'UNKNOWN_TOOL')
    }

    // Host-issued pre-install ToolSet is intentionally not invalidated
    assert.equal((await executeTool(ctx, a, 'read_local', {}, preInstallSet)).value, 'executed:read_local')

    // A fresh session starts dormant in every cycle
    const freshSessionAgent = agent(`hot-toggle-dormant-${i}`)
    const dormantSet = await ctx.tools.resolve(admission(freshSessionAgent))
    assert.equal(ctx.tools.executable('mcp__demo__inspect', freshSessionAgent, dormantSet), undefined)
    assert.ok(ctx.tools.executable('read_local', freshSessionAgent, dormantSet))
    assert.equal((await executeTool(ctx, freshSessionAgent, 'read_local', {}, dormantSet)).value, 'executed:read_local')
    dormantSet.dispose()

    const active = await ctx.tools.resolve(admission(a))
    if (i === 0) {
      assert.equal(ctx.tools.executable('mcp__demo__inspect', a, active), undefined)
      const en = await executeTool(ctx, a, 'capabilities', { action: 'enable', groups: ['demo'] }, active)
      assert.equal(en.isError, false)
    } else {
      // Session preference replays cleanly on the new ToolSet while `prevCycleAdmittedSet` from cycle i-1 stays dead
      assert.ok(ctx.tools.executable('mcp__demo__inspect', a, active))
    }
    const unlockedSet = await ctx.tools.resolve(admission(a))
    assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, unlockedSet)).value, 'executed:mcp__demo__inspect')

    await entry.update({ disabled: true })
    await ctx.loader.await(); await entry.fiber?.await()
    assert.equal(ctx.tools[symbols.original], root)
    assert.deepEqual(snapshot(root), before)
    assert.deepEqual(protoSnapshot(root), beforeProto)
    assert.deepEqual(keys.slice(0, 3).map(k => root[k]), originalMethods)
    assert.equal('activationFilter' in root, false)

    assert.equal(active.view(a).size, 0)
    assert.equal(unlockedSet.view(a).size, 0)
    assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, unlockedSet)).error?.info?.code, 'UNKNOWN_TOOL')
    active.dispose(); active.dispose()
    prevCycleAdmittedSet = unlockedSet

    // Re-register a tool, resolve ToolSet, and execute both normal and newly registered tools after EVERY unload
    const name = `after_unload_${i}`
    const off = a.ctx.tools.register(definition(name, `ok:${name}`))
    const fresh = await ctx.tools.resolve(admission(a))
    assert.ok(ctx.tools.executable('mcp__demo__inspect', a, fresh))
    assert.ok(ctx.tools.executable(name, a, fresh))
    assert.equal(ctx.tools.definitions(a).some(d => d.name === 'capabilities'), false)

    const normalRes = await executeTool(ctx, a, 'read_local', {}, fresh)
    assert.equal(normalRes.isError, false)
    assert.equal(normalRes.value, 'executed:read_local')

    const formerlyLazyRes = await executeTool(ctx, a, 'mcp__demo__inspect', {}, fresh)
    assert.equal(formerlyLazyRes.isError, false)
    assert.equal(formerlyLazyRes.value, 'executed:mcp__demo__inspect')

    const dynamicRes = await executeTool(ctx, a, name, {}, fresh)
    assert.equal(dynamicRes.isError, false)
    assert.equal(dynamicRes.value, `ok:${name}`)

    fresh.dispose()
    await off()
  }

  preInstallSet.dispose()
  prevCycleAdmittedSet?.dispose()
  assert.deepEqual(errors, [])
})

test('real Host: next-step semantics, batch stability, native guard, and tool unregister invalidation', async t => {
  const { ctx, lazyPath, agent, errors } = await setupHost(t, { includeLazy: true, lazyDisabled: false })
  const entry = [...ctx.loader.entries()].find(e => e.options.name === lazyPath)
  assert.ok(entry)
  const a = agent('batch-guard-a')
  const b = agent('batch-guard-b')

  // Register a managed tool dynamically so we can also test unregister/re-register invalidation
  const dynamicDef = definition('mcp__demo__ephemeral', 'ephemeral-v1')
  const offDynamic = a.ctx.tools.register(dynamicDef)

  // Step 1: dormant; enabling takes effect NEXT step, not in the same step
  const step1 = await ctx.tools.resolve(admission(a))
  assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, step1)).error?.info?.code, 'UNKNOWN_TOOL')
  const enableOut = await executeTool(ctx, a, 'capabilities', {
    action: 'enable',
    groups: ['demo'],
    tools: ['mcp__demo__ephemeral'],
  }, step1)
  assert.equal(enableOut.isError, false)
  assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, step1)).error?.info?.code, 'UNKNOWN_TOOL', 'next-step semantics preserved')
  step1.dispose()

  // Step 2: admitted for `a`, still dormant for `b`
  const step2 = await ctx.tools.resolve(admission(a))
  const step2B = await ctx.tools.resolve(admission(b))
  assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, step2)).value, 'executed:mcp__demo__inspect')
  assert.equal((await executeTool(ctx, a, 'mcp__demo__ephemeral', {}, step2)).value, 'ephemeral-v1')
  assert.equal((await executeTool(ctx, b, 'mcp__demo__inspect', {}, step2B)).error?.info?.code, 'UNKNOWN_TOOL')
  step2B.dispose()

  // Batch stability: disabling via capabilities affects step 3, while already-admitted `step2` batch stays executable
  const disableOut = await executeTool(ctx, a, 'capabilities', { action: 'disable', groups: ['demo'] }, step2)
  assert.equal(disableOut.isError, false)
  const step3 = await ctx.tools.resolve(admission(a))
  assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, step3)).error?.info?.code, 'UNKNOWN_TOOL')
  assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, step2)).value, 'executed:mcp__demo__inspect', 'admitted batch stays stable across capability disable')
  step3.dispose()

  // Native guard enforcement: guard denies execution even inside an admitted batch
  const offGuard = a.ctx.tools.guard(exec => exec.name === 'mcp__demo__inspect' ? 'Blocked by native scoped guard' : undefined)
  const guardedRes = await executeTool(ctx, a, 'mcp__demo__inspect', {}, step2)
  assert.equal(guardedRes.isError, true)
  assert.match(JSON.stringify(guardedRes), /Blocked by native scoped guard/)
  await offGuard()
  assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, step2)).value, 'executed:mcp__demo__inspect')

  // Unregistering a tool immediately invalidates its admission in `step2`, and re-registering the same definition cannot revive `step2`
  await offDynamic()
  assert.equal(ctx.tools.executable('mcp__demo__ephemeral', a, step2), undefined)
  assert.equal((await executeTool(ctx, a, 'mcp__demo__ephemeral', {}, step2)).error?.info?.code, 'UNKNOWN_TOOL')
  const offDynamic2 = a.ctx.tools.register(dynamicDef)
  assert.equal(ctx.tools.executable('mcp__demo__ephemeral', a, step2), undefined)
  await offDynamic2()

  step2.dispose()
  assert.deepEqual(errors, [])
})

test('real Host: plugin initialization failures leave zero residual ToolsService wrappers or leaked effects', async t => {
  const { ctx, dir, root, scopedParent, agent } = await setupHost(t)
  const before = snapshot(root)
  const a = agent('init-failure-agent')

  // Case 1: Direct apply() with invalid schema after runtime hook installation
  await assert.rejects(
    () => applyLazyTools(scopedParent, { groups: [{ id: 'INVALID_UPPERCASE', description: 'bad', names: ['read_local'] }] }),
  )
  assert.deepEqual(snapshot(root), before)
  assert.equal('activationFilter' in root, false)

  // Case 2: Direct apply() with missing configFile
  await assert.rejects(
    () => applyLazyTools(scopedParent, { configFile: join(dir, 'does-not-exist.json') }),
  )
  assert.deepEqual(snapshot(root), before)
  assert.equal('activationFilter' in root, false)

  // Case 3: Real Loader / Fiber mid-initialization failure AFTER activationFilter & prompt section registered
  // Pre-occupy tool name `capabilities` so `ctx.tools.register(capabilitiesDefinition)` throws at the final setup step!
  const offConflict = ctx.tools.register(definition('capabilities', 'foreign-capabilities'))
  const lazyModule = await import('../src/index.mjs')
  const failedFiber = ctx.plugin(lazyModule, {
    groups: [{ id: 'demo', description: 'Demo', prefixes: ['mcp__demo__'], initialTools: ['mcp__demo__inspect'] }],
  })
  await assert.rejects(() => failedFiber.await(), /already registered/)
  await failedFiber.dispose()

  assert.deepEqual(snapshot(root), before)
  assert.equal('activationFilter' in root, false)
  assert.equal(ctx.tools.definitions().filter(d => d.name === 'capabilities').length, 1)

  // Normal host resolution and execution still work cleanly
  const checkSet = await ctx.tools.resolve(admission(a))
  assert.equal((await executeTool(ctx, a, 'mcp__demo__inspect', {}, checkSet)).value, 'executed:mcp__demo__inspect')
  checkSet.dispose()

  // Removing the conflict allows lazy-tools to initialize and unload cleanly afterwards
  await offConflict()
  const okFiber = ctx.plugin(lazyModule, {
    groups: [{ id: 'demo', description: 'Demo', prefixes: ['mcp__demo__'], initialTools: ['mcp__demo__inspect'] }],
  })
  await okFiber.await()
  assert.equal(typeof root.activationFilter, 'function')
  await okFiber.dispose()
  assert.deepEqual(snapshot(root), before)
})

test('real Host: in-flight async resolve handles unload, abort and filter failure cleanly; sequential module reload leaves clean descriptors', async t => {
  const { ctx, root, scopedParent, agent, errors } = await setupHost(t)
  const before = snapshot(root)
  const a = agent('async-host-agent')

  for (const action of ['retire', 'abort', 'throw']) {
    const gate = later()
    const started = later()
    const controller = new AbortController()
    const rt = installToolsRuntime(scopedParent)
    const offFilter = scopedParent.tools.activationFilter({
      matches: d => d.name === 'mcp__demo__inspect',
      async when() {
        started.done()
        await gate.promise
        if (action === 'throw') throw new Error('boom in host filter')
        return true
      },
    })

    const resolving = ctx.tools.resolve(admission(a, controller.signal))
    await started.promise
    const expectation = action === 'retire'
      ? assert.rejects(resolving, /runtime unloaded/)
      : action === 'abort'
        ? assert.rejects(resolving, err => err === controller.signal.reason)
        : assert.rejects(resolving, ToolActivationError)

    if (action === 'retire') rt.dispose()
    if (action === 'abort') controller.abort(new Error('step cancelled'))
    gate.done()
    await expectation

    await offFilter()
    rt.dispose()
    assert.deepEqual(snapshot(root), before)
  }

  // Sequential distinct module-instance reload (mirrors @deepseek-ai/dsh-hmr stopPlanned -> re-import lifecycle)
  const modUrl1 = `${pathToFileURL(resolve(import.meta.dirname, '../src/polyfill.mjs')).href}?hmr=1`
  const modUrl2 = `${pathToFileURL(resolve(import.meta.dirname, '../src/polyfill.mjs')).href}?hmr=2`
  const mod1 = await import(modUrl1)
  const mod2 = await import(modUrl2)
  assert.notEqual(mod1.installToolsRuntime, mod2.installToolsRuntime)

  const h1 = mod1.installToolsRuntime(scopedParent)
  assert.equal(typeof root.activationFilter, 'function')
  h1.dispose()
  assert.deepEqual(snapshot(root), before)

  const h2 = mod2.installToolsRuntime(scopedParent)
  assert.equal(typeof root.activationFilter, 'function')
  h2.dispose()
  assert.deepEqual(snapshot(root), before)

  assert.deepEqual(errors, [])
})

test('real Host: native activationFilter subclass wraps only register and leaves resolve/executable/activationFilter untouched', async t => {
  class NativeFilterToolsService extends ToolsService {
    activationFilter(_filter) {
      return () => {}
    }
  }
  const { root, scopedParent, errors } = await setupHost(t, { customToolsService: NativeFilterToolsService })
  const before = snapshot(root)
  const beforeProto = protoSnapshot(root)
  assert.equal(typeof root.activationFilter, 'function')

  const seen = []
  const observer = d => seen.push(d.name)
  const h1 = installToolsRuntime(scopedParent, observer)
  const h2 = installToolsRuntime(scopedParent, observer)
  assert.equal(h1.mode, 'native')
  assert.equal(h2.mode, 'native')

  // Only `register` has an own descriptor on `root`; `resolve`, `executable`, and `activationFilter` are untouched!
  const during = snapshot(root)
  assert.equal(typeof during.register?.value, 'function')
  assert.equal(during.resolve, undefined)
  assert.equal(during.executable, undefined)
  assert.equal(during.activationFilter, undefined)
  assert.deepEqual(protoSnapshot(root), beforeProto)

  const off1 = scopedParent.tools.register(definition('native_obs_1'))
  h1.dispose()
  const off2 = scopedParent.tools.register(definition('native_obs_2'))
  assert.equal(seen.includes('native_obs_1'), true)
  assert.equal(seen.includes('native_obs_2'), true)

  h2.dispose()
  assert.deepEqual(snapshot(root), before)
  assert.deepEqual(protoSnapshot(root), beforeProto)
  await off1()
  await off2()
  assert.deepEqual(errors, [])
})

test('real Host: concurrent UI save, catalog flush timer and plugin unload clean up without leaked timers or inactive-context errors', async t => {
  const { ctx, dir, root, scopedParent, errors } = await setupHost(t)
  const before = snapshot(root)
  const routes = new Map()
  await ctx.plugin({
    name: 'fixture-connection-fetch',
    apply(c) {
      c.provide('connection')
      c.connection = {
        fetch: {
          register(route) {
            routes.set(route.path, route)
            return async () => {
              await Promise.resolve()
              routes.delete(route.path)
            }
          },
        },
      }
    },
  }).await()

  const lazyModule = await import('../src/index.mjs')
  const fiber = ctx.plugin(lazyModule, { dshHome: dir })
  await fiber.await()
  assert.equal(routes.size, 3)

  // Trigger live tool registration to arm the 400ms catalog flush timer
  const offProbe = scopedParent.tools.register(definition('timer_probe_tool'))

  // Fire concurrent save requests while immediately unloading the plugin fiber
  const saveRoute = routes.get('/api/dsh-lazy-tools/save')
  const saveReq1 = saveRoute.fetch(new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lazyTools: ['mcp__demo__inspect'] }),
  }))
  const saveReq2 = saveRoute.fetch(new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lazyTools: ['mcp__demo__inspect', 'server_check'] }),
  }))
  const disposePromise = fiber.dispose()
  const [res1, res2] = await Promise.all([saveReq1, saveReq2, disposePromise])
  assert.ok([200, 400].includes(res1.status))
  assert.ok([200, 400].includes(res2.status))

  assert.equal(routes.size, 0)
  assert.deepEqual(snapshot(root), before)
  assert.equal(ctx.tools.definitions().some(d => d.name === 'capabilities'), false)

  // Wait past the 400ms debounce window and verify no timer wrote the catalog cache after unload
  await new Promise(r => setTimeout(r, 460))
  await assert.rejects(() => stat(join(dir, 'dsh-lazy-tools-catalog.json')), { code: 'ENOENT' })

  await offProbe()
  assert.deepEqual(errors, [])
})

test('real Host: async resolve during real plugin unload succeeds when multiple runtime consumers coexist', async t => {
  const { ctx, root, scopedParent, agent, errors } = await setupHost(t)
  const before = snapshot(root)
  const a = agent('multi-consumer-unload-a')
  const b = agent('multi-consumer-unload-b')

  const peerRuntime = installToolsRuntime(scopedParent)
  const enteredA = later()
  const enteredB = later()
  const releaseResolve = later()
  let pauseReadLocal = false
  const offPeerFilter = scopedParent.tools.activationFilter({
    matches: tool => tool.name === 'read_local',
    async when({ agent: owner }) {
      if (pauseReadLocal) {
        if (owner === a) enteredA.done()
        if (owner === b) enteredB.done()
        await releaseResolve.promise
      }
      return true
    },
  })

  const lazyModule = await import('../src/index.mjs')
  const fiber = ctx.plugin(lazyModule, {
    groups: [{ id: 'demo', description: 'Demo', prefixes: ['mcp__demo__'], initialTools: ['mcp__demo__inspect'] }],
  })
  await fiber.await()

  const enabled = await executeTool(ctx, a, 'capabilities', { action: 'enable', groups: ['demo'] })
  assert.equal(enabled.isError, false)
  assert.deepEqual(enabled.value.enabled, ['mcp__demo__inspect'])

  // Deterministically pause two in-flight admissions AFTER filtersFor() captured lazy-tools's filter,
  // but BEFORE lazyFilter.when() runs on `mcp__demo__inspect`.
  pauseReadLocal = true
  const resA = ctx.tools.resolve(admission(a))
  const resB = ctx.tools.resolve(admission(b))
  await Promise.all([enteredA.promise, enteredB.promise])

  // Unload lazy-tools completely while peerRuntime keeps polyfill refCount === 1 (state.retired === false).
  await fiber.dispose()

  releaseResolve.done()
  const [setA, setB] = await Promise.all([resA, resB])

  assert.equal(setA.view(a).has('read_local'), true)
  assert.equal(setA.view(a).has('server_check'), true)
  assert.equal(setB.view(b).has('read_local'), true)
  assert.equal(setB.view(b).has('mcp__demo__deep'), false)
  assert.equal((await executeTool(ctx, a, 'read_local', {}, setA)).value, 'executed:read_local')

  setA.dispose()
  setB.dispose()
  pauseReadLocal = false

  // Subsequent admissions observe full resident restoration after lazy-tools unloaded.
  const setAfter = await ctx.tools.resolve(admission(b))
  assert.equal(setAfter.view(b).has('mcp__demo__inspect'), true)
  assert.equal(setAfter.view(b).has('mcp__demo__deep'), true)
  setAfter.dispose()

  offPeerFilter()
  peerRuntime.dispose()
  assert.deepEqual(snapshot(root), before)
  assert.deepEqual(errors, [])
})

test('real Host: async resolve during single-consumer slow plugin teardown never dereferences null stateHandle', async t => {
  let onBaseResolve = null
  class BarrierToolsService extends ToolsService {
    async resolve(context) {
      const baseSet = await super.resolve(context)
      if (onBaseResolve) await onBaseResolve(context)
      return baseSet
    }
  }

  const { ctx, dir, root, agent, errors } = await setupHost(t, { customToolsService: BarrierToolsService })
  const before = snapshot(root)
  const a = agent('single-consumer-slow-teardown-a')

  const bridgeDisposeEntered = later()
  const releaseBridgeDispose = later()
  let pauseBridgeDispose = false
  await ctx.plugin({
    name: 'fixture-slow-bridge-connection',
    apply(c) {
      c.provide('connection')
      c.connection = {
        fetch: {
          register() {
            return async () => {
              if (pauseBridgeDispose) {
                bridgeDisposeEntered.done()
                await releaseBridgeDispose.promise
              }
            }
          },
        },
      }
    },
  }).await()

  await writeFile(join(dir, 'dsh-lazy-tools.json'), JSON.stringify({
    version: 1,
    lazyTools: ['mcp__demo__inspect'],
    starterTools: ['mcp__demo__inspect'],
  }))

  const lazyModule = await import('../src/index.mjs')
  const fiber = ctx.plugin(lazyModule, { dshHome: dir })
  await fiber.await()
  await executeTool(ctx, a, 'capabilities', { action: 'enable', groups: ['mcp-demo'] })

  const baseResolveEntered = later()
  const releaseBaseResolve = later()
  onBaseResolve = async () => {
    baseResolveEntered.done()
    await releaseBaseResolve.promise
  }

  const pendingResolve = ctx.tools.resolve(admission(a))
  await baseResolveEntered.promise

  // Enter teardownPlugin() and pause inside releaseBridge() BEFORE runtime.dispose() retires hooks.
  pauseBridgeDispose = true
  const pendingDispose = fiber.dispose()
  await bridgeDisposeEntered.promise

  // Resume resolve() while teardown is mid-flight; lazyFilter.when() must read retained stateHandle cleanly.
  onBaseResolve = null
  releaseBaseResolve.done()
  const setA = await pendingResolve
  assert.equal(setA.view(a).has('read_local'), true)

  releaseBridgeDispose.done()
  await pendingDispose
  assert.equal(setA.view(a).size, 0)
  setA.dispose()

  assert.deepEqual(snapshot(root), before)
  assert.deepEqual(errors, [])
})

test('real Host: UI save swaps activationFilter gaplessly and binds each filter to an immutable config/hash snapshot', async t => {
  // Part A: Native activationFilter host with async prevDispose barrier + direct filter closure inspection
  {
    const installed = []
    let pausePrevDispose = false
    const prevDisposeEntered = later()
    const releasePrevDispose = later()

    class InspectableFilterToolsService extends ToolsService {
      activationFilter(filter) {
        const record = { filter, active: true }
        installed.push(record)
        return async () => {
          record.active = false
          if (pausePrevDispose) {
            pausePrevDispose = false
            prevDisposeEntered.done()
            await releasePrevDispose.promise
          }
        }
      }
    }

    const { ctx, dir, root, agent, errors } = await setupHost(t, { customToolsService: InspectableFilterToolsService })
    const before = snapshot(root)
    const a = agent('snapshot-inspect-a')
    const routes = new Map()
    await ctx.plugin({
      name: 'fixture-connection-inspect',
      apply(c) {
        c.provide('connection')
        c.connection = {
          fetch: {
            register(route) {
              routes.set(route.path, route)
              return () => { routes.delete(route.path) }
            },
          },
        }
      },
    }).await()

    await writeFile(join(dir, 'dsh-lazy-tools.json'), JSON.stringify({
      version: 1,
      lazyTools: ['mcp__demo__inspect', 'mcp__demo__deep'],
      starterTools: ['mcp__demo__inspect'],
      maxEnabledTools: 40,
    }))

    const lazyModule = await import('../src/index.mjs')
    const fiber = ctx.plugin(lazyModule, { dshHome: dir })
    await fiber.await()
    assert.equal(installed.length, 1)
    const filter1 = installed[0].filter

    await executeTool(ctx, a, 'capabilities', { action: 'enable', groups: ['mcp-demo'] })
    assert.equal(filter1.matches({ name: 'mcp__demo__inspect' }), true)
    assert.equal(filter1.matches({ name: 'server_check' }), false)
    assert.equal(filter1.when({ agent: a }, { name: 'mcp__demo__inspect' }), true)

    pausePrevDispose = true
    const savePromise = routes.get('/api/dsh-lazy-tools/save').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lazyTools: ['server_check'], maxEnabledTools: 12 }),
      }),
    )

    // At the exact moment prevDispose() runs, filter2 must ALREADY be installed and active.
    await prevDisposeEntered.promise
    assert.equal(installed.length, 2)
    assert.equal(installed.filter(entry => entry.active).length, 1)
    assert.equal(installed[1].active, true)

    releasePrevDispose.done()
    const saveRes = await savePromise
    assert.equal(saveRes.status, 200)

    const filter2 = installed[1].filter
    // filter1 retains its frozen (config1, hash1) snapshot; filter2 uses independent (config2, hash2).
    assert.equal(filter1.matches({ name: 'mcp__demo__inspect' }), true)
    assert.equal(filter1.matches({ name: 'server_check' }), false)
    assert.equal(filter1.when({ agent: a }, { name: 'mcp__demo__inspect' }), true)

    assert.equal(filter2.matches({ name: 'mcp__demo__inspect' }), false)
    assert.equal(filter2.matches({ name: 'server_check' }), true)
    assert.equal(filter2.when({ agent: a }, { name: 'server_check' }), false)

    await fiber.dispose()
    assert.deepEqual(snapshot(root), before)
    assert.deepEqual(errors, [])
  }

  // Part B: Official polyfill Host deterministic microtask-by-microtask executable() + concurrent resolve() across save()
  {
    const { ctx, dir, root, scopedParent, agent, errors } = await setupHost(t)
    const before = snapshot(root)
    const a = agent('polyfill-save-race-a')
    const b = agent('polyfill-save-race-b')

    const routes = new Map()
    await ctx.plugin({
      name: 'fixture-connection-polyfill-save',
      apply(c) {
        c.provide('connection')
        c.connection = {
          fetch: {
            register(route) {
              routes.set(route.path, route)
              return () => { routes.delete(route.path) }
            },
          },
        }
      },
    }).await()

    await writeFile(join(dir, 'dsh-lazy-tools.json'), JSON.stringify({
      version: 1,
      lazyTools: ['mcp__demo__inspect', 'mcp__demo__deep'],
      starterTools: ['mcp__demo__inspect'],
    }))

    const saveWriteEntered = later()
    const releaseSaveWrite = later()
    const selectionRenamed = later()
    let interceptSelectionWrite = false
    let interceptSelectionRename = false
    const fsOps = {
      mkdir,
      rm,
      async writeFile(filePath, content, encoding) {
        await writeFile(filePath, content, encoding)
        if (interceptSelectionWrite && String(filePath).includes('dsh-lazy-tools.json')) {
          interceptSelectionWrite = false
          saveWriteEntered.done()
          await releaseSaveWrite.promise
        }
      },
      async rename(from, to) {
        const out = await rename(from, to)
        if (interceptSelectionRename && String(to).includes('dsh-lazy-tools.json')) {
          interceptSelectionRename = false
          selectionRenamed.done()
        }
        return out
      },
    }

    const lazyModule = await import('../src/index.mjs')
    const fiber = ctx.plugin(lazyModule, { dshHome: dir, [TEST_IO]: { fsOps } })
    await fiber.await()

    const inFlightEntered = later()
    const releaseInFlight = later()
    let pauseInFlightA = false
    const offBarrierFilter = scopedParent.tools.activationFilter({
      matches: tool => tool.name === 'read_local',
      async when({ agent: owner }) {
        if (pauseInFlightA && owner === a) {
          pauseInFlightA = false
          inFlightEntered.done()
          await releaseInFlight.promise
        }
        return true
      },
    })

    await executeTool(ctx, a, 'capabilities', { action: 'enable', groups: ['mcp-demo'] })
    assert.equal(scopedParent.tools.executable('mcp__demo__inspect', b), undefined)

    // Start an in-flight resolve(a) that captures filter1 BEFORE UI save() runs.
    pauseInFlightA = true
    const inFlightResolveA = ctx.tools.resolve(admission(a))
    await inFlightEntered.promise

    interceptSelectionWrite = true
    interceptSelectionRename = true
    let saveFinished = false
    const savePromise = routes.get('/api/dsh-lazy-tools/save').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          lazyTools: ['mcp__demo__inspect', 'mcp__demo__deep', 'server_check'],
          maxEnabledTools: 15,
        }),
      }),
    ).finally(() => { saveFinished = true })
    await saveWriteEntered.promise

    const midSaveResolves = [ctx.tools.resolve(admission(b))]
    assert.equal(scopedParent.tools.executable('mcp__demo__inspect', b), undefined)

    // Release writeFile, wait for fs.rename() I/O completion, then probe executable() on EVERY
    // microtask tick across syncCapabilitiesRegistration() + mountActiveFilter().
    releaseSaveWrite.done()
    await selectionRenamed.promise

    let probes = 0
    let gapDetected = null
    const microtaskProbe = (async () => {
      while (!saveFinished && probes < 256) {
        probes += 1
        if (scopedParent.tools.executable('mcp__demo__inspect', b) !== undefined) {
          gapDetected = `mcp__demo__inspect leaked at microtask ${probes}`
          break
        }
        if (scopedParent.tools.executable('mcp__demo__deep', b) !== undefined) {
          gapDetected = `mcp__demo__deep leaked at microtask ${probes}`
          break
        }
        await Promise.resolve()
      }
    })()

    for (let step = 0; step < 6; step += 1) {
      midSaveResolves.push(ctx.tools.resolve(admission(b)))
      await Promise.resolve()
    }

    const saveRes = await savePromise
    await microtaskProbe
    assert.equal(saveRes.status, 200)
    assert.ok(probes > 0 && probes < 256)
    assert.equal(gapDetected, null)

    const midSets = await Promise.all(midSaveResolves)
    for (const set of midSets) {
      const names = [...set.view(b).keys()]
      assert.equal(names.includes('mcp__demo__inspect'), false)
      assert.equal(names.includes('mcp__demo__deep'), false)
      set.dispose()
    }

    // Release the pre-save in-flight resolve(a): must finish cleanly without torn state or errors.
    releaseInFlight.done()
    const setInFlightA = await inFlightResolveA
    assert.equal(setInFlightA.view(a).has('read_local'), true)
    assert.equal((await executeTool(ctx, a, 'read_local', {}, setInFlightA)).value, 'executed:read_local')
    // Filter replacement invalidates filter-matched entries from pre-save ToolSet views.
    assert.equal(setInFlightA.view(a).has('mcp__demo__inspect'), false)
    setInFlightA.dispose()

    // Fresh admission uses snapshot2 (`server_check` is now dormant too).
    const postSaveSetB = await ctx.tools.resolve(admission(b))
    assert.equal(postSaveSetB.view(b).has('server_check'), false)
    assert.equal(postSaveSetB.view(b).has('mcp__demo__inspect'), false)
    postSaveSetB.dispose()

    offBarrierFilter()
    await fiber.dispose()
    assert.deepEqual(snapshot(root), before)
    assert.deepEqual(errors, [])
  }
})

test('real Host: already-started catalog cache and UI selection writes are tracked and cannot overwrite a restarted plugin instance', async t => {
  const { ctx, dir, root, scopedParent, errors } = await setupHost(t)
  const before = snapshot(root)
  const routes = new Map()
  await ctx.plugin({
    name: 'fixture-connection-write-tracking',
    apply(c) {
      c.provide('connection')
      c.connection = {
        fetch: {
          register(route) {
            routes.set(route.path, route)
            return () => {
              if (routes.get(route.path) === route) routes.delete(route.path)
            }
          },
        },
      }
    },
  }).await()

  const lazyModule = await import('../src/index.mjs')
  const freshPlugin = () => ({
    name: lazyModule.name,
    inject: lazyModule.inject,
    apply: lazyModule.apply,
  })

  // Stage A: Both timer-fired writeCatalogCache AND save()-triggered writeUiSelection have ALREADY started
  // and written their `.tmp` files when Instance 1 unloads and Instance 2 starts.
  {
    const catalogWriteStarted = later()
    const releaseCatalogWrite = later()
    const selectionWriteStarted = later()
    const releaseSelectionWrite = later()
    t.after(() => {
      releaseCatalogWrite.done()
      releaseSelectionWrite.done()
    })
    const renamedByInstance1 = []
    let interceptWrites = false

    const fsOps1 = {
      mkdir,
      rm,
      async writeFile(filePath, content, encoding) {
        await writeFile(filePath, content, encoding)
        if (!interceptWrites) return
        const target = String(filePath)
        if (target.includes('dsh-lazy-tools-catalog.json')) {
          catalogWriteStarted.done()
          await releaseCatalogWrite.promise
        } else if (target.includes('dsh-lazy-tools.json')) {
          selectionWriteStarted.done()
          await releaseSelectionWrite.promise
        }
      },
      async rename(from, to) {
        if (interceptWrites) renamedByInstance1.push(String(to))
        return rename(from, to)
      },
    }

    const fiber1 = ctx.plugin(freshPlugin(), {
      dshHome: dir,
      [TEST_IO]: { flushDelayMs: 5, fsOps: fsOps1 },
    })
    await fiber1.await()
    interceptWrites = true

    // 1. Trigger live tool registration and deterministically wait until the timer HAS FIRED and writeCatalogCache is inside writeFile.
    const offStaleTool = scopedParent.tools.register(definition('stale_tool_instance_1'))
    await catalogWriteStarted.promise

    // 2. Trigger UI save and deterministically wait until writeUiSelection is inside writeFile.
    const staleSavePromise = routes.get('/api/dsh-lazy-tools/save').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lazyTools: ['stale_lazy_from_instance_1'] }),
      }),
    )
    await selectionWriteStarted.promise

    const tmpDuringWrite = (await readdir(dir)).filter(name => name.endsWith('.tmp'))
    assert.ok(tmpDuringWrite.length >= 2)

    // 3. Unload Instance 1: dispose() must stay pending while the already-started writes are still in flight.
    let dispose1Settled = false
    const dispose1Promise = fiber1.dispose().then(() => { dispose1Settled = true })
    for (let i = 0; i < 10; i += 1) await Promise.resolve()
    assert.equal(dispose1Settled, false)

    // 4. Start Instance 2 even before Instance 1's stalled writeFile operations return, and persist fresh files.
    const fiber2 = ctx.plugin(freshPlugin(), { dshHome: dir })
    await fiber2.await()
    const offFreshTool = scopedParent.tools.register(definition('fresh_tool_instance_2'))

    const refresh2Res = await routes.get('/api/dsh-lazy-tools/refresh').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/refresh', { method: 'POST' }),
    )
    assert.equal(refresh2Res.status, 200)

    const save2Res = await routes.get('/api/dsh-lazy-tools/save').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lazyTools: ['fresh_lazy_from_instance_2'] }),
      }),
    )
    assert.equal(save2Res.status, 200)

    // 5. Release Instance 1's stalled writes: Instance 1 must abort rename, unlink `.tmp`, and preserve Instance 2's files.
    releaseCatalogWrite.done()
    releaseSelectionWrite.done()
    const [staleSaveRes] = await Promise.all([staleSavePromise, dispose1Promise])
    assert.equal(dispose1Settled, true)
    assert.equal(staleSaveRes.status, 400)
    assert.deepEqual(renamedByInstance1, [])

    const savedSelection = JSON.parse(await readFile(join(dir, 'dsh-lazy-tools.json'), 'utf8'))
    assert.deepEqual(savedSelection.lazyTools, ['fresh_lazy_from_instance_2'])

    const savedCatalog = JSON.parse(await readFile(join(dir, 'dsh-lazy-tools-catalog.json'), 'utf8'))
    assert.equal(savedCatalog.tools.some(item => item.name === 'fresh_tool_instance_2'), true)
    assert.deepEqual((await readdir(dir)).filter(name => name.endsWith('.tmp')), [])

    await offFreshTool()
    await offStaleTool()
    await fiber2.dispose()
  }

  // Stage B: Writes have ALREADY entered fsOps.rename() right before Instance 1b unloads.
  // Verify both dispose() tracking of in-flight rename() AND serialized commit protection if Instance 2b overlaps.
  {
    const catalogRenameEntered = later()
    const releaseCatalogRename = later()
    const selectionRenameEntered = later()
    const releaseSelectionRename = later()
    t.after(() => {
      releaseCatalogRename.done()
      releaseSelectionRename.done()
    })
    let interceptRenames = false

    const fsOps1b = {
      mkdir,
      writeFile,
      rm,
      async rename(from, to) {
        if (interceptRenames) {
          const target = String(to)
          if (target.includes('dsh-lazy-tools-catalog.json')) {
            catalogRenameEntered.done()
            await releaseCatalogRename.promise
          } else if (target.includes('dsh-lazy-tools.json')) {
            selectionRenameEntered.done()
            await releaseSelectionRename.promise
          }
        }
        return rename(from, to)
      },
    }

    const fiber1b = ctx.plugin(freshPlugin(), { dshHome: dir, [TEST_IO]: { fsOps: fsOps1b } })
    await fiber1b.await()
    interceptRenames = true

    const refresh1b = routes.get('/api/dsh-lazy-tools/refresh').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/refresh', { method: 'POST' }),
    )
    const save1b = routes.get('/api/dsh-lazy-tools/save').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lazyTools: ['old_rename_stage_selection'] }),
      }),
    )
    await Promise.all([catalogRenameEntered.promise, selectionRenameEntered.promise])

    let dispose1bSettled = false
    const dispose1bPromise = fiber1b.dispose().then(() => { dispose1bSettled = true })
    for (let i = 0; i < 10; i += 1) await Promise.resolve()
    assert.equal(dispose1bSettled, false)

    // Overlap Instance 2b writes while Instance 1b is still paused inside rename().
    const fiber2b = ctx.plugin(freshPlugin(), { dshHome: dir })
    await fiber2b.await()
    const offFinalTool = scopedParent.tools.register(definition('final_tool_instance_2b'))

    const save2b = routes.get('/api/dsh-lazy-tools/save').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lazyTools: ['final_selection_instance_2b'] }),
      }),
    )
    const refresh2b = routes.get('/api/dsh-lazy-tools/refresh').fetch(
      new Request('https://dsh.invalid/api/dsh-lazy-tools/refresh', { method: 'POST' }),
    )

    releaseCatalogRename.done()
    releaseSelectionRename.done()
    const [, , resSave2b, resRefresh2b] = await Promise.all([
      refresh1b,
      save1b,
      save2b,
      refresh2b,
      dispose1bPromise,
    ])
    assert.equal(dispose1bSettled, true)
    assert.equal(resSave2b.status, 200)
    assert.equal(resRefresh2b.status, 200)

    const finalSelection = JSON.parse(await readFile(join(dir, 'dsh-lazy-tools.json'), 'utf8'))
    assert.deepEqual(finalSelection.lazyTools, ['final_selection_instance_2b'])

    const finalCatalog = JSON.parse(await readFile(join(dir, 'dsh-lazy-tools-catalog.json'), 'utf8'))
    assert.equal(finalCatalog.tools.some(item => item.name === 'final_tool_instance_2b'), true)
    assert.deepEqual((await readdir(dir)).filter(name => name.endsWith('.tmp')), [])

    await offFinalTool()
    await fiber2b.dispose()
  }

  assert.deepEqual(snapshot(root), before)
  assert.deepEqual(errors, [])
})

test('package.json and READMEs declare verified DSH, Cordis and Node compatibility ranges', async () => {
  const rootDir = resolve(import.meta.dirname, '..')
  const pkg = JSON.parse(await readFile(join(rootDir, 'package.json'), 'utf8'))
  const readmeEn = await readFile(join(rootDir, 'README.md'), 'utf8')
  const readmeZh = await readFile(join(rootDir, 'README.zh-CN.md'), 'utf8')
  const dshToolsPkg = JSON.parse(
    await readFile(join(rootDir, 'node_modules/@deepseek-ai/dsh-tools/package.json'), 'utf8'),
  )
  const cordisPkg = JSON.parse(
    await readFile(join(rootDir, 'node_modules/@deepseek-ai/cordis/package.json'), 'utf8'),
  )

  assert.equal(pkg.engines.node, '>=24.9.0')
  assert.equal(pkg.engines.dsh, '>=0.2.2-rc.5 <0.2.3-0')
  assert.equal(pkg.peerDependencies['@deepseek-ai/cordis'], '~4.1.0')
  for (const peer of [
    '@deepseek-ai/dsh-scope',
    '@deepseek-ai/dsh-tools',
    '@deepseek-ai/dsh-session',
    '@deepseek-ai/dsh-session-projection',
    '@deepseek-ai/dsh-system-prompt',
  ]) {
    assert.equal(pkg.peerDependencies[peer], '>=0.2.2-rc.5 <0.2.3-0')
  }

  assert.match(dshToolsPkg.version, /^0\.2\.2(?:-rc\.(?:[5-9]|\d{2,}))?(?:\+.*)?$/)
  assert.match(cordisPkg.version, /^4\.1\.\d+/)

  assert.equal(readmeEn.includes('>=0.2.2-rc.5 <0.2.3-0'), true)
  assert.equal(readmeZh.includes('>=0.2.2-rc.5 <0.2.3-0'), true)
  assert.equal(readmeEn.includes('0.2.0-rc.1'), false)
  assert.equal(readmeZh.includes('0.2.0-rc.1'), false)
})
