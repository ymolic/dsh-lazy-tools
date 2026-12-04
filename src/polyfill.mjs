/**
 * Zero-patch runtime support for `ToolsService.activationFilter()` on official
 * DeepSeek Harness releases, plus a lightweight registration observer so the
 * Plugin Detail Page can list both global and preset/MCP-scoped tools.
 *
 * When a host build already provides a native `activationFilter()`, this module
 * uses the native implementation directly without wrapping `resolve()` or
 * `executable()`. When the last consumer unloads, all wrapped methods are
 * restored to their original descriptors.
 */
import { AnonymousEntries, ScopedLayers } from '@deepseek-ai/dsh-scope'
import { ToolActivationError } from '@deepseek-ai/dsh-tools'

const HOOK_STATE = new WeakMap()

/** Walk Cordis `Object.create(parentService)` prototypes to the root ToolsService singleton. */
export function rootToolsOf(tools) {
  let current = tools
  while (current && typeof current === 'object') {
    const proto = Object.getPrototypeOf(current)
    if (!proto || typeof proto.resolve !== 'function' || !Object.hasOwn(proto, 'ctx')) {
      return current
    }
    current = proto
  }
  return tools
}

class FilterLayer {
  constructor() {
    this.filters = new AnonymousEntries()
  }

  isEmpty() {
    return this.filters.isEmpty()
  }
}

export function installToolsRuntime(ctx, onToolObserved) {
  const rootTools = rootToolsOf(ctx.tools)
  if (
    !rootTools
    || typeof rootTools.register !== 'function'
    || typeof rootTools.resolve !== 'function'
    || typeof rootTools.executable !== 'function'
    || typeof rootTools.definitions !== 'function'
  ) {
    throw new Error('dsh-lazy-tools: incompatible ToolsService contract on ctx.tools')
  }

  let state = HOOK_STATE.get(rootTools)
  if (!state) {
    const nativeActivationFilter = typeof rootTools.activationFilter === 'function'
    const origRegister = rootTools.register
    const origResolve = rootTools.resolve
    const origExecutable = rootTools.executable
    const observers = new Set()

    state = {
      refCount: 0,
      nativeActivationFilter,
      observers,
      restore() {
        if (Object.hasOwn(rootTools, 'register')) delete rootTools.register
        else rootTools.register = origRegister
        if (!nativeActivationFilter) {
          if (Object.hasOwn(rootTools, 'resolve')) delete rootTools.resolve
          else rootTools.resolve = origResolve
          if (Object.hasOwn(rootTools, 'executable')) delete rootTools.executable
          else rootTools.executable = origExecutable
          delete rootTools.activationFilter
        }
      },
    }

    rootTools.register = function wrappedRegister(definition, options) {
      const dispose = origRegister.call(this, definition, options)
      if (definition && typeof definition.name === 'string') {
        for (const notify of observers) {
          try {
            notify(definition)
          } catch {}
        }
      }
      return dispose
    }

    if (!nativeActivationFilter) {
      const activationFilters = new ScopedLayers(() => new FilterLayer(), () => {})
      const filtersFor = scope => [
        activationFilters.global,
        ...activationFilters.chainLayers(scope),
      ].flatMap(layer => [...layer.filters.values()])

      rootTools.activationFilter = function activationFilter(filter) {
        if (
          !filter
          || typeof filter.matches !== 'function'
          || typeof filter.when !== 'function'
        ) {
          throw new TypeError('tools.activationFilter({ matches, when }) requires classifier and condition functions')
        }
        return activationFilters.effect(
          this.ctx,
          layer => layer.filters.append({ filter }),
          { label: 'tools.activationFilter()' },
        )
      }

      rootTools.executable = function wrappedExecutable(name, scope, toolSet) {
        if (toolSet !== undefined) return origExecutable.call(this, name, scope, toolSet)
        const definition = origExecutable.call(this, name, scope, undefined)
        if (definition === undefined) return undefined
        try {
          return filtersFor(scope).some(({ filter }) => filter.matches(definition)) ? undefined : definition
        } catch (cause) {
          throw new ToolActivationError(name, cause)
        }
      }

      rootTools.resolve = async function wrappedResolve(context) {
        const { agent, signal } = context
        signal.throwIfAborted()
        const filters = filtersFor(agent)
        const baseSet = await origResolve.call(this, context)
        try {
          signal.throwIfAborted()
          const admitted = new Map()
          for (const [name, definition] of baseSet.view(agent)) {
            let enabled = true
            let matching
            try {
              matching = filters.filter(({ filter }) => filter.matches(definition))
              for (const { filter } of matching) {
                if (!enabled) break
                enabled = Boolean(await filter.when(context, definition))
                signal.throwIfAborted()
              }
            } catch (cause) {
              signal.throwIfAborted()
              throw new ToolActivationError(name, cause)
            }
            signal.throwIfAborted()
            if (enabled) admitted.set(name, { definition, filters: matching })
          }
          let closed = false
          return Object.freeze({
            dispose: () => {
              closed = true
              baseSet.dispose()
            },
            view: (scope) => {
              const visible = new Map()
              if (closed || scope !== agent) return visible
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
                if (
                  matching.length === original.length
                  && matching.every((entry, index) => entry === original[index])
                ) {
                  visible.set(name, definition)
                }
              }
              return visible
            },
          })
        } catch (error) {
          baseSet.dispose()
          throw error
        }
      }
    }

    HOOK_STATE.set(rootTools, state)
  }

  state.refCount += 1
  if (typeof onToolObserved === 'function') {
    state.observers.add(onToolObserved)
    try {
      for (const def of rootTools.definitions()) onToolObserved(def)
    } catch {}
  }

  let disposed = false
  return {
    mode: state.nativeActivationFilter ? 'native' : 'polyfill',
    rootTools,
    snapshotGlobalDefinitions() {
      try {
        return [...rootTools.definitions()]
      } catch {
        return []
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      if (typeof onToolObserved === 'function') state.observers.delete(onToolObserved)
      state.refCount -= 1
      if (state.refCount <= 0) {
        state.restore()
        HOOK_STATE.delete(rootTools)
      }
    },
  }
}
