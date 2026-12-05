import test from 'node:test'
import assert from 'node:assert/strict'
import { symbols } from '@deepseek-ai/cordis'
import { ToolActivationError } from '@deepseek-ai/dsh-tools'
import { installToolsRuntime, rootToolsOf } from '../src/polyfill.mjs'

const keys = ['register', 'resolve', 'executable', 'activationFilter']
const snapshot = root => Object.fromEntries(keys.map(k => [k, Object.getOwnPropertyDescriptor(root, k)]))
const context = agent => ({ agent, modelSelection: {}, signal: new AbortController().signal })
const def = name => ({ name })
const later = () => { let done; const promise = new Promise(resolve => { done = resolve }); return { promise, done } }

// ScopedLayers.effect uses a synchronous generator effect; these tests isolate
// the hook lifecycle, not the actual Cordis fiber or scope implementation.
function fakeCtx() {
  return { effect(callback) {
    const body = callback()
    const undo = typeof body === 'function' ? [body] : [...body]
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      for (const fn of undo.reverse()) fn()
    }
  } }
}

class FakeTools {
  constructor() {
    this.ctx = fakeCtx()
    this.data = { entries: new Map(), disposedSets: 0, registers: 0, lastCtx: null, lastOptions: null, lastArgCount: 0 }
  }
  register(definition, options) {
    this.data.registers++
    this.data.lastCtx = this.ctx
    this.data.lastOptions = options
    this.data.lastArgCount = arguments.length
    const item = { definition, options }
    this.data.entries.set(definition.name, item)
    return () => { if (this.data.entries.get(definition.name) === item) this.data.entries.delete(definition.name) }
  }
  definitions(scope, toolSet) {
    return toolSet ? [...toolSet.view(scope).values()] : [...this.data.entries.values()].map(x => x.definition)
  }
  executable(name, scope, toolSet) {
    if (toolSet !== undefined) return toolSet.view(scope).get(name)
    const item = this.data.entries.get(name)
    return item?.options?.when === undefined ? item?.definition : undefined
  }
  async resolve({ agent, signal }) {
    signal.throwIfAborted()
    const admitted = new Map()
    for (const [name, item] of this.data.entries) {
      if (!item.options?.when || await item.options.when()) admitted.set(name, item)
    }
    let closed = false
    return {
      dispose: () => { this.data.disposedSets++; closed = true },
      view: scope => new Map(closed || scope !== agent ? [] : [...admitted]
        .filter(([name, item]) => this.data.entries.get(name) === item)
        .map(([name, item]) => [name, item.definition])),
    }
  }
}

// Model Cordis 4.1.0's identity trap and caller-bound method proxy.
function traced(root, caller = fakeCtx()) {
  const receiver = Object.create(root, { ctx: { value: caller } })
  return new Proxy(root, {
    get(target, key, proxy) {
      if (key === symbols.original) return target
      if (key === 'ctx') return caller
      const value = Reflect.get(target, key, receiver)
      if (typeof value !== 'function') return value
      return new Proxy(value, { apply(fn, self, args) {
        return Reflect.apply(fn, self === proxy ? receiver : self, args)
      } })
    },
  })
}

function install(root, observer) { return installToolsRuntime({ tools: root }, observer) }

for (const own of [false, true]) {
  test(`exact descriptor restore and 20 enable/disable cycles (own=${own})`, async () => {
    const root = new FakeTools()
    if (own) {
      for (const [i, key] of keys.slice(0, 3).entries()) {
        Object.defineProperty(root, key, { value: FakeTools.prototype[key],
          configurable: true, writable: i !== 1, enumerable: i === 0 })
      }
      Object.defineProperty(root, 'activationFilter', { value: undefined, configurable: true,
        writable: false, enumerable: true })
    }
    const before = snapshot(root)
    const original = keys.slice(0, 3).map(k => root[k])
    let observed = 0
    for (let i = 0; i < 20; i++) {
      const runtime = install(root, () => observed++)
      assert.equal(runtime.mode, 'polyfill')
      const dispose = root.register(def('demo'))
      const agent = {}
      const set = await root.resolve(context(agent))
      assert.equal(root.executable('demo', agent, set)?.name, 'demo')
      set.dispose(); set.dispose()
      runtime.dispose(); runtime.dispose()
      assert.deepEqual(snapshot(root), before)
      assert.deepEqual(keys.slice(0, 3).map(k => root[k]), original)
      assert.equal(root.executable('demo', agent)?.name, 'demo')
      const after = await root.resolve(context(agent)); assert.ok(after.view(agent).has('demo')); after.dispose()
      dispose()
    }
    assert.equal(observed, 20)
  })
}

test('accessor descriptors restored without invoking a setter (including nonconfigurable accessor rollback)', () => {
  const root = new FakeTools()
  let sets = 0
  const get = () => FakeTools.prototype.register
  Object.defineProperty(root, 'register', { get, set: () => sets++, configurable: true, enumerable: true })
  Object.defineProperty(root, 'activationFilter', { get: () => undefined, set: () => sets++, configurable: true })
  const before = snapshot(root)
  const r = install(root)
  r.dispose()
  assert.equal(sets, 0)
  assert.deepEqual(snapshot(root), before)

  // Non-configurable accessor on a later step throws TypeError without invoking its setter and rolls back earlier patches
  const root2 = new FakeTools()
  let sets2 = 0
  Object.defineProperty(root2, 'resolve', {
    get: () => FakeTools.prototype.resolve,
    set: () => sets2++,
    configurable: false,
  })
  const before2 = snapshot(root2)
  assert.throws(() => install(root2), TypeError)
  assert.equal(sets2, 0)
  assert.deepEqual(snapshot(root2), before2)
})

test('nonconfigurable but writable own property and read-only prototype method can be patched and restored', () => {
  const root = new FakeTools()
  Object.defineProperty(root, 'register', { value: root.register, configurable: false, writable: true })
  const before = snapshot(root)
  install(root).dispose()
  assert.deepEqual(snapshot(root), before)

  // Read-only prototype method (assignment `target.register = fn` would throw TypeError in strict mode)
  class ReadOnlyProtoTools extends FakeTools {}
  Object.defineProperty(ReadOnlyProtoTools.prototype, 'register', {
    value: FakeTools.prototype.register,
    configurable: true,
    writable: false,
    enumerable: false,
  })
  const roInstance = new ReadOnlyProtoTools()
  const roBefore = snapshot(roInstance)
  const rt = install(roInstance)
  const off = roInstance.register(def('ro_ok'))
  off()
  rt.dispose()
  assert.deepEqual(snapshot(roInstance), roBefore)
  assert.equal('activationFilter' in roInstance, false)
})

for (const first of ['a', 'b']) {
  test(`Cordis-like proxy identity, observer ownership, disposal order ${first}`, () => {
    const root = new FakeTools()
    const a = traced(root), b = traced(root)
    assert.notEqual(a, b)
    assert.equal(rootToolsOf(a), root)
    assert.equal(rootToolsOf(b), root)
    assert.equal(rootToolsOf(Object.create(root)), root)
    const before = snapshot(root)
    const calls = []
    const cbA = d => calls.push(`a:${d.name}`)
    const cbB = d => calls.push(`b:${d.name}`)
    const handles = { a: install(a, cbA), b: null }
    const patched = snapshot(root)
    handles.b = install(b, cbB)
    assert.equal(handles.b.mode, 'polyfill')
    assert.equal(handles.a.rootTools, handles.b.rootTools)
    assert.deepEqual(snapshot(root), patched)
    const opts = { when: () => true }
    const remove1 = b.register(def('one'), opts)
    assert.equal(root.data.lastCtx, b.ctx)
    assert.equal(root.data.lastOptions, opts)
    assert.equal(root.data.lastArgCount, 2)
    assert.deepEqual(calls, ['a:one', 'b:one'])
    handles[first].dispose(); handles[first].dispose()
    assert.deepEqual(snapshot(root), patched)
    const other = first === 'a' ? 'b' : 'a'
    const remove2 = a.register(def('two'))
    assert.equal(root.data.lastArgCount, 1)
    assert.deepEqual(calls, ['a:one', 'b:one', `${other}:two`])
    handles[other].dispose()
    assert.deepEqual(snapshot(root), before)
    const remove3 = b.register(def('three'))
    assert.equal(calls.length, 3)
    assert.equal(root.data.registers, 3)
    remove1(); remove2(); remove3()
  })
}

test('native mode leaves activationFilter, resolve and executable untouched; same observer reference survives one release', () => {
  const root = new FakeTools()
  Object.defineProperty(root, 'activationFilter', { value: () => () => {}, configurable: false, writable: false })
  const before = snapshot(root)
  let seen = 0
  const observer = () => seen++
  const a = install(traced(root), observer), b = install(traced(root), observer)
  assert.equal(a.mode, 'native'); assert.equal(b.mode, 'native')
  for (const k of keys.slice(1)) assert.deepEqual(snapshot(root)[k], before[k])
  const off1 = root.register(def('one')); assert.equal(seen, 1)
  a.dispose()
  const off2 = root.register(def('two')); assert.equal(seen, 2)
  b.dispose()
  assert.deepEqual(snapshot(root), before)
  off1(); off2()
})

test('installation failure rolls back earlier patches exactly', () => {
  const root = new FakeTools()
  Object.defineProperty(root, 'resolve', { value: root.resolve, configurable: false, writable: false })
  const before = snapshot(root)
  for (let i = 0; i < 2; i++) {
    assert.throws(() => install(root), TypeError)
    assert.deepEqual(snapshot(root), before)
  }
})

test('foreign replacement is not overwritten, other methods restore, reinstall is blocked', () => {
  const root = new FakeTools()
  const before = snapshot(root)
  const runtime = install(root)
  const retained = root.register
  const foreign = function (...args) { return retained.apply(this, args) }
  root.register = foreign
  assert.throws(() => runtime.dispose(), /restore incomplete/)
  assert.equal(root.register, foreign)
  for (const k of keys.slice(1)) assert.deepEqual(snapshot(root)[k], before[k])
  assert.throws(() => install(root), /previous restore incomplete/)
  // Retained wrapper is passive even if an external plugin still calls it.
  const off = root.register(def('after')); off()
})

test('base conditions, explicit step set, scope, changed filter and retired generation', async () => {
  const root = new FakeTools()
  const agent = {}, other = {}
  const one = def('lazy'), two = def('resident'), three = def('native-denied')
  const unregister = [root.register(one), root.register(two), root.register(three, { when: () => false })]
  const r = install(root)
  let enabled = false
  const filter = { matches: d => d === one, when: () => enabled }
  const off = root.activationFilter(filter)
  const denied = await root.resolve(context(agent))
  assert.deepEqual([...denied.view(agent).keys()], ['resident'])
  assert.equal(root.executable('lazy', agent), undefined)
  assert.equal(root.executable('resident', agent), two)
  enabled = true
  const admitted = await root.resolve(context(agent))
  assert.equal(root.executable('lazy', agent, admitted), one)
  assert.equal(root.executable('lazy', other, admitted), undefined)
  assert.equal(root.executable('native-denied', agent, admitted), undefined)
  assert.equal(root.executable('lazy', agent, denied), undefined)
  enabled = false // ordinary capability toggle affects only the next step
  assert.equal(root.executable('lazy', agent, admitted), one)
  off() // removing the actual filter changes its registration identity
  assert.equal(root.executable('lazy', agent, admitted), undefined)
  assert.equal(root.executable('resident', agent, admitted), two)
  r.dispose()
  assert.equal(admitted.view(agent).size, 0)
  assert.equal(root.executable('resident', agent, admitted), undefined)
  assert.equal(root.executable('lazy', agent), one)
  const r2 = install(root)
  const off2 = root.activationFilter({ matches: () => true, when: () => false })
  const fresh = await root.resolve(context(agent))
  assert.equal(fresh.view(agent).size, 0)
  assert.equal(admitted.view(agent).size, 0)
  admitted.dispose(); admitted.dispose(); denied.dispose(); fresh.dispose()
  assert.equal(root.data.disposedSets, 3)
  off2(); r2.dispose(); unregister.forEach(fn => fn())
})

test('a stale admission cannot revive an unregister/re-register of the same definition', async () => {
  const root = new FakeTools(), agent = {}, definition = def('same')
  const off = root.register(definition)
  const r = install(root)
  const set = await root.resolve(context(agent))
  off()
  const off2 = root.register(definition)
  assert.equal(root.executable('same', agent, set), undefined)
  set.dispose(); off2(); r.dispose()
})

for (const action of ['retire', 'abort', 'throw']) {
  test(`in-flight admission ${action}: dispose base set exactly once`, async () => {
    const root = new FakeTools(), agent = {}, gate = later(), started = later()
    root.register(def('demo'))
    const r = install(root)
    const controller = new AbortController()
    const off = root.activationFilter({ matches: () => true, async when() {
      started.done()
      await gate.promise
      if (action === 'throw') throw new Error('classifier condition failed')
      return true
    } })
    const promise = root.resolve({ ...context(agent), signal: controller.signal })
    await started.promise
    const rejected = action === 'retire'
      ? assert.rejects(promise, /runtime unloaded/)
      : action === 'abort'
        ? assert.rejects(promise, error => error === controller.signal.reason)
        : assert.rejects(promise, ToolActivationError)
    if (action === 'retire') r.dispose()
    if (action === 'abort') controller.abort()
    gate.done()
    await rejected
    assert.equal(root.data.disposedSets, 1)
    off(); r.dispose()
  })
}

test('throwing classifier fails closed in executable, resolve and existing view', async () => {
  const root = new FakeTools(), agent = {}
  root.register(def('demo'))
  const r = install(root)
  let fail = false
  const cause = new Error('classifier failed')
  const off = root.activationFilter({ matches() { if (fail) throw cause; return true }, when: () => true })
  const set = await root.resolve(context(agent))
  fail = true
  const verify = error => error instanceof ToolActivationError && error.cause === cause
  assert.throws(() => root.executable('demo', agent), verify)
  assert.throws(() => set.view(agent), verify)
  await assert.rejects(root.resolve(context(agent)), verify)
  assert.equal(root.data.disposedSets, 1)
  set.dispose(); off(); r.dispose()
  assert.equal(root.data.disposedSets, 2)
})
