import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, symlink, stat } from 'node:fs/promises'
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
