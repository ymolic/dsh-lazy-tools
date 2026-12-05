/** Zero-patch ToolsService hooks; restore the exact pre-install descriptors. */
import { symbols } from '@deepseek-ai/cordis'
import { AnonymousEntries, ScopedLayers } from '@deepseek-ai/dsh-scope'
import { ToolActivationError } from '@deepseek-ai/dsh-tools'

const HOOK_STATE = new WeakMap()

function isObjectLike(value) {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
}

/** Normalize Cordis traceable proxies to the underlying service instance. */
export function rootToolsOf(tools) {
  let current = tools
  const seen = new Set()
  while (isObjectLike(current)) {
    if (seen.has(current)) throw new Error('dsh-lazy-tools: cyclic ToolsService identity')
    seen.add(current)
    const original = current[symbols.original]
    if (isObjectLike(original) && original !== current) {
      current = original
      continue
    }
    // Compatibility with older Object.create(service) context overlays.
    const proto = Object.getPrototypeOf(current)
    if (!proto || typeof proto.resolve !== 'function' || !Object.hasOwn(proto, 'ctx')) return current
    current = proto
  }
  return tools
}

function sameDescriptor(a, b) {
  if (!a || !b) return a === b
  return a.configurable === b.configurable && a.enumerable === b.enumerable
    && ('value' in a) === ('value' in b)
    && ('value' in a
      ? a.writable === b.writable && Object.is(a.value, b.value)
      : a.get === b.get && a.set === b.set)
}

/** Own data descriptors preserve flags; configurable accessors are temporarily
 * shadowed by data descriptors, then restored verbatim. Never invoke setters.
 * Failed writes throw; the caller rolls back earlier successful writes. */
function installMethod(target, key, value, patches) {
  const before = Object.getOwnPropertyDescriptor(target, key)
  const installed = before && 'value' in before
    ? { ...before, value }
    : { value, writable: true, configurable: true, enumerable: before?.enumerable ?? false }
  Object.defineProperty(target, key, installed)
  patches.push({ key, before, installed })
}

function restoreMethods(target, patches) {
  const errors = []
  for (const { key, before, installed } of [...patches].reverse()) {
    try {
      const current = Object.getOwnPropertyDescriptor(target, key)
      if (sameDescriptor(current, before)) continue
      if (!sameDescriptor(current, installed)) {
        throw new Error(`dsh-lazy-tools: ${key} changed by another owner; refusing to overwrite`)
      }
      if (before === undefined) {
        if (!Reflect.deleteProperty(target, key)) throw new Error(`cannot delete ${key}`)
      } else {
        Object.defineProperty(target, key, before)
      }
    } catch (error) { errors.push(error) }
  }
  if (errors.length) throw new AggregateError(errors, 'dsh-lazy-tools: ToolsService restore incomplete; restart host')
}

class FilterLayer {
  constructor() { this.filters = new AnonymousEntries() }
  isEmpty() { return this.filters.isEmpty() }
}

function assertLive(state, signal) {
  signal.throwIfAborted()
  if (state.retired) throw new Error('dsh-lazy-tools: runtime unloaded during tool admission')
}

function cleanupAfterFailure(baseSet, error) {
  try { baseSet.dispose() } catch (cleanupError) {
    throw new AggregateError([error, cleanupError], 'dsh-lazy-tools: admission and cleanup failed')
  }
  throw error
}

export function installToolsRuntime(ctx, onToolObserved) {
  const rootTools = rootToolsOf(ctx.tools)
  if (!rootTools || typeof rootTools.register !== 'function'
    || typeof rootTools.resolve !== 'function' || typeof rootTools.executable !== 'function'
    || typeof rootTools.definitions !== 'function') {
    throw new Error('dsh-lazy-tools: incompatible ToolsService contract on ctx.tools')
  }

  let state = HOOK_STATE.get(rootTools)
  if (state?.retired) throw new Error('dsh-lazy-tools: previous restore incomplete; restart host')
  if (!state) {
    const nativeActivationFilter = typeof rootTools.activationFilter === 'function'
    // Read the raw functions from rootTools, not a caller-context-bound Cordis method proxy.
    const origRegister = rootTools.register
    const observers = new Map()
    const patches = []
    state = {
      refCount: 0,
      retired: false,
      nativeActivationFilter,
      observers,
      restore() {
        state.retired = true
        observers.clear()
        restoreMethods(rootTools, patches)
      },
    }
    const patch = (key, value) => installMethod(rootTools, key, value, patches)

    try {
      patch('register', function wrappedRegister(definition, _options) {
        const dispose = Reflect.apply(origRegister, this, arguments)
        if (!state.retired && definition && typeof definition.name === 'string') {
          for (const notify of [...observers.keys()]) {
            if (!observers.has(notify)) continue
            try { notify(definition) } catch {}
          }
        }
        return dispose
      })

      if (!nativeActivationFilter) {
        const origResolve = rootTools.resolve
        const origExecutable = rootTools.executable
        const activationFilters = new ScopedLayers(() => new FilterLayer(), () => {})
        const filtersFor = scope => [
          activationFilters.global,
          ...activationFilters.chainLayers(scope),
        ].flatMap(layer => [...layer.filters.values()])

        patch('activationFilter', function activationFilter(filter) {
          if (state.retired) throw new Error('dsh-lazy-tools: runtime already unloaded')
          if (!filter || typeof filter.matches !== 'function' || typeof filter.when !== 'function') {
            throw new TypeError('tools.activationFilter({ matches, when }) requires classifier and condition functions')
          }
          return activationFilters.effect(
            this.ctx,
            layer => layer.filters.append({ filter }),
            { label: 'tools.activationFilter()' },
          )
        })

        patch('executable', function wrappedExecutable(name, scope, toolSet) {
          if (state.retired || toolSet !== undefined) return Reflect.apply(origExecutable, this, arguments)
          const definition = origExecutable.call(this, name, scope, undefined)
          if (definition === undefined) return undefined
          try {
            return filtersFor(scope).some(({ filter }) => filter.matches(definition)) ? undefined : definition
          } catch (cause) {
            throw new ToolActivationError(name, cause)
          }
        })

        patch('resolve', async function wrappedResolve(context) {
          if (state.retired) return Reflect.apply(origResolve, this, arguments)
          const { agent, signal } = context
          signal.throwIfAborted()
          const filters = filtersFor(agent)
          const baseSet = await Reflect.apply(origResolve, this, arguments)
          try {
            assertLive(state, signal)
            const admitted = new Map()
            for (const [name, definition] of baseSet.view(agent)) {
              let enabled = true
              let matching
              try {
                matching = filters.filter(({ filter }) => filter.matches(definition))
                assertLive(state, signal)
                for (const { filter } of matching) {
                  if (!enabled) break
                  enabled = Boolean(await filter.when(context, definition))
                  signal.throwIfAborted()
                  if (state.retired) break
                }
              } catch (cause) {
                assertLive(state, signal)
                throw new ToolActivationError(name, cause)
              }
              assertLive(state, signal)
              if (enabled) admitted.set(name, { definition, filters: matching })
            }
            assertLive(state, signal)
            let closed = false
            return Object.freeze({
              dispose: () => {
                if (closed) return
                closed = true
                baseSet.dispose()
              },
              view: (scope) => {
                const visible = new Map()
                if (closed || state.retired || scope !== agent) return visible
                const currentBase = baseSet.view(scope)
                const currentFilters = filtersFor(agent)
                for (const [name, { definition, filters: original }] of admitted) {
                  if (currentBase.get(name) !== definition) continue
                  let matching
                  try {
                    matching = currentFilters.filter(({ filter }) => filter.matches(definition))
                  } catch (cause) {
                    throw new ToolActivationError(name, cause)
                  }
                  if (matching.length === original.length
                    && matching.every((entry, index) => entry === original[index])) {
                    visible.set(name, definition)
                  }
                }
                // A user-supplied classifier may synchronously retire the runtime.
                return closed || state.retired ? new Map() : visible
              },
            })
          } catch (error) {
            cleanupAfterFailure(baseSet, error)
          }
        })
      }
    } catch (installError) {
      try { state.restore() } catch (restoreError) {
        // Keep the retired marker so a new installation cannot stack on damaged hooks.
        HOOK_STATE.set(rootTools, state)
        throw new AggregateError([installError, restoreError], 'dsh-lazy-tools: installation and rollback failed')
      }
      throw installError
    }
    HOOK_STATE.set(rootTools, state)
  }

  state.refCount += 1
  const observing = typeof onToolObserved === 'function'
  if (observing) {
    state.observers.set(onToolObserved, (state.observers.get(onToolObserved) ?? 0) + 1)
    try {
      for (const def of rootTools.definitions()) {
        try { onToolObserved(def) } catch {}
      }
    } catch {}
  }

  let disposed = false
  return {
    mode: state.nativeActivationFilter ? 'native' : 'polyfill',
    rootTools,
    snapshotGlobalDefinitions() {
      try { return [...rootTools.definitions()] } catch { return [] }
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (observing) {
        const count = state.observers.get(onToolObserved) ?? 0
        if (count <= 1) state.observers.delete(onToolObserved)
        else state.observers.set(onToolObserved, count - 1)
      }
      state.refCount -= 1
      if (state.refCount === 0) {
        // Delete only on success. A failed restore remains retired and blocks
        // reinstall in this module instance, instead of concealing corruption.
        state.restore()
        HOOK_STATE.delete(rootTools)
      }
    },
  }
}
