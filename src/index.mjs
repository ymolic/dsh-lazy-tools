/** On-demand exposure of existing native tools; never proxies or invokes managed tool bodies. */
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { configSchema, fingerprint, managed, matches, searchTools } from './catalog.mjs'
import { registerState, stateFor, commitState } from './state.mjs'
import { installToolsRuntime } from './polyfill.mjs'
import {
  RESERVED_TOOLS,
  TEST_IO,
  categorizeTools,
  compileUiSelection,
  estimateDefinitionChars,
  readCatalogCache,
  readUiSelection,
  resolveDshHome,
  seedToolsFromRecentSessions,
  writeCatalogCache,
  writeUiSelection,
} from './discovery.mjs'
import { mountSettingsBridge } from './bridge.mjs'

export const name = 'lazy-tools'
export const inject = ['tools', 'systemPrompt', 'sessionProjections']
const ACTIONS = ['status', 'search', 'enable', 'disable', 'reset']

function renderCatalogSection(config) {
  if (!config.groups.length) return ''
  return 'Optional capabilities are installed but their tools are dormant. Use capabilities(action="enable", groups=[...]) '
    + 'to enable a small starter set directly; use search only for an unfamiliar tool. Changes take effect next step; '
    + 'do not call newly enabled tools in the same batch. Keep tools enabled throughout the task phase, then disable or reset. '
    + 'Enabling never grants permissions and does not execute a managed operation.\n'
    + config.groups.map(group => `${group.id}: ${group.description}`).join('\n')
}

function freezeConfig(config) {
  for (const group of config.groups) {
    Object.freeze(group.names)
    Object.freeze(group.prefixes)
    Object.freeze(group.initialTools)
    Object.freeze(group.promptSections)
    Object.freeze(group)
  }
  Object.freeze(config.groups)
  return Object.freeze(config)
}

function createConfigSnapshot(config) {
  const frozen = freezeConfig(config)
  return Object.freeze({
    config: frozen,
    hash: fingerprint(frozen),
  })
}

export async function apply(ctx, input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Capability settings must be an object')
  }
  if (input.configFile !== undefined) {
    const allowedWithConfigFile = Object.keys(input).filter(k => k !== 'configFile')
    if (allowedWithConfigFile.length > 0) {
      throw new Error('configFile cannot be combined with inline capability settings')
    }
    if (typeof input.configFile !== 'string' || input.configFile.length === 0) {
      throw new Error('configFile must be a non-empty path')
    }
  }

  // Decide between static config mode (configFile / explicit inline settings) and UI-managed mode.
  const dshHome = resolveDshHome(input.dshHome)
  const selectionFile = input.selectionFile ? resolve(input.selectionFile) : join(dshHome, 'dsh-lazy-tools.json')
  const catalogCacheFile = input.catalogCacheFile ? resolve(input.catalogCacheFile) : join(dshHome, 'dsh-lazy-tools-catalog.json')
  const isStaticMode = input.configFile !== undefined
    || (Array.isArray(input.groups) && input.groups.length > 0)
    || Object.keys(input).some(key => !['dshHome', 'selectionFile', 'catalogCacheFile'].includes(key))

  const testIo = input[TEST_IO]
  const fsOps = testIo?.fsOps
  const flushDelayMs = typeof testIo?.flushDelayMs === 'number' ? testIo.flushDelayMs : 400

  const catalogMap = new Map()
  let closing = false
  let cacheWriteTimer = null
  const pendingWrites = new Set()
  const pendingDisposals = new Set()
  const writeOptions = () => ({
    shouldCommit: () => !closing,
    ...(fsOps ? { fsOps } : {}),
  })
  const trackInSet = (set, promise) => {
    const tracked = Promise.resolve(promise)
    set.add(tracked)
    tracked.finally(() => {
      set.delete(tracked)
    }).catch(() => {})
    return tracked
  }
  const drainSet = async (set) => {
    while (set.size > 0) {
      await Promise.allSettled([...set])
    }
  }
  const trackWrite = promise => trackInSet(pendingWrites, promise)
  const trackDisposal = fn => trackInSet(pendingDisposals, (async () => fn())())
  const drainPendingWrites = () => drainSet(pendingWrites)
  const drainPendingDisposals = () => drainSet(pendingDisposals)
  const flushCatalogToDisk = () => trackWrite(
    writeCatalogCache(catalogCacheFile, catalogMap, writeOptions()),
  )
  const clearFlushTimer = () => {
    if (cacheWriteTimer !== null) {
      clearTimeout(cacheWriteTimer)
      cacheWriteTimer = null
    }
  }
  const scheduleCatalogFlush = () => {
    if (closing || isStaticMode) return
    clearFlushTimer()
    cacheWriteTimer = setTimeout(() => {
      cacheWriteTimer = null
      if (closing) return
      flushCatalogToDisk().catch(() => {})
    }, flushDelayMs)
    cacheWriteTimer.unref?.()
  }

  const recordTool = (definition, persist = true) => {
    if (closing || !definition || typeof definition.name !== 'string') return
    if (RESERVED_TOOLS.has(definition.name)) return
    const schemaChars = typeof definition.schemaChars === 'number'
      ? definition.schemaChars
      : estimateDefinitionChars(definition)
    const prev = catalogMap.get(definition.name)
    const next = {
      name: definition.name,
      description: String(definition.description ?? prev?.description ?? '').slice(0, 400),
      schemaChars: schemaChars || prev?.schemaChars || 120,
    }
    if (!prev || prev.description !== next.description || prev.schemaChars !== next.schemaChars) {
      catalogMap.set(definition.name, next)
      if (persist) scheduleCatalogFlush()
    }
  }

  // Install zero-patch runtime polyfill (or attach to native activationFilter) + live tool observer.
  let runtime = installToolsRuntime(ctx, def => recordTool(def, true))
  const { rootTools } = runtime

  let disposeState = null
  let disposeFilter = null
  let disposeSection = null
  let disposeAssemble = null
  let disposeCapabilities = null
  let disposeBridge = null
  let teardownPromise = null

  // Single idempotent teardown safe under concurrent Cordis fiber cleanup and mid-init rollback.
  const teardownPlugin = () => {
    if (teardownPromise !== null) return teardownPromise
    closing = true
    clearFlushTimer()

    const releaseBridge = disposeBridge
    disposeBridge = null
    const releaseCapabilities = disposeCapabilities
    disposeCapabilities = null
    const releaseFilter = disposeFilter
    disposeFilter = null
    const releaseAssemble = disposeAssemble
    disposeAssemble = null
    const releaseSection = disposeSection
    disposeSection = null
    const releaseState = disposeState
    disposeState = null
    const releaseRuntime = runtime
    runtime = null

    teardownPromise = (async () => {
      const errors = []
      for (const fn of [
        releaseBridge,
        drainPendingWrites,
        releaseCapabilities,
        releaseFilter,
        drainPendingDisposals,
        releaseAssemble,
        releaseSection,
        releaseState,
      ]) {
        if (typeof fn !== 'function') continue
        try {
          await fn()
        } catch (error) {
          errors.push(error)
        }
      }
      await drainPendingDisposals()
      await drainPendingWrites()
      if (releaseRuntime !== null) {
        try {
          releaseRuntime.dispose()
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length === 1) throw errors[0]
      if (errors.length > 1) throw new AggregateError(errors, 'dsh-lazy-tools: plugin teardown incomplete')
    })()
    return teardownPromise
  }

  try {
    ctx.effect(() => () => teardownPlugin(), 'dsh-lazy-tools: lifecycle')

    let uiSelection = null
    let initialConfig
    if (isStaticMode) {
      const rawConfig = input.configFile !== undefined
        ? JSON.parse(await readFile(resolve(input.configFile), 'utf8'))
        : input
      initialConfig = configSchema.parse(rawConfig)
    } else {
      for (const cached of await readCatalogCache(catalogCacheFile)) recordTool(cached, false)
      if (catalogMap.size === 0) {
        for (const seeded of await seedToolsFromRecentSessions(join(dshHome, 'sessions'))) {
          recordTool(seeded, false)
        }
        if (catalogMap.size > 0) scheduleCatalogFlush()
      }
      uiSelection = await readUiSelection(selectionFile)
      initialConfig = compileUiSelection(uiSelection, catalogMap)
    }

    if (closing) return

    let activeSnapshot = createConfigSnapshot(initialConfig)
    // Retain `stateHandle` permanently in closure scope: ProjectionHandle.stateOf() remains
    // valid after dispose(), preventing late in-flight filter.when() calls from dereferencing null.
    const stateHandle = await registerState(ctx)
    disposeState = () => stateHandle.dispose()
    if (closing) return
    const inventory = agent => rootTools.definitions(agent)

    // Gapless filter replacement: install the new immutable-snapshot filter BEFORE releasing
    // the previous filter so concurrent executable()/resolve() calls never observe an unfiltered window.
    const mountActiveFilter = async (snapshot) => {
      if (closing) return
      const { config: filterConfig, hash: filterHash } = snapshot
      const nextDispose = ctx.tools.activationFilter({
        matches: tool => managed(filterConfig.groups, tool.name),
        when: ({ agent }, tool) =>
          stateFor(stateHandle, agent.session, filterHash, filterConfig.inheritOnFork).enabled.includes(tool.name),
      })
      const prevDispose = disposeFilter
      disposeFilter = nextDispose
      activeSnapshot = snapshot
      if (closing) {
        if (disposeFilter === nextDispose) disposeFilter = null
        await Promise.allSettled([
          trackDisposal(nextDispose),
          ...(prevDispose !== null ? [trackDisposal(prevDispose)] : []),
        ])
        return
      }
      if (prevDispose !== null) {
        await trackDisposal(prevDispose)
      }
    }
    await mountActiveFilter(activeSnapshot)

    disposeSection = ctx.systemPrompt.section({
      name: 'dsh-lazy-tools:catalog',
      order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'),
      interpolate: false,
      text: () => closing ? '' : renderCatalogSection(activeSnapshot.config),
    })

    disposeAssemble = ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
      const result = await next()
      const { config } = activeSnapshot
      if (closing || config.groups.length === 0) {
        return {
          ...result,
          sections: result.sections.filter(s => s.name !== 'dsh-lazy-tools:catalog'),
        }
      }
      const admitted = context.toolSet === undefined ? [] : rootTools.definitions(context.scope, context.toolSet)
      const names = new Set(admitted.map(tool => tool.name))
      const sectionNames = new Set(config.groups.flatMap(group => group.promptSections))
      const hidden = new Set([...sectionNames].filter(sectionName => !config.groups.some(group =>
        group.promptSections.includes(sectionName) && [...names].some(name => matches(group, name)))))
      const sections = result.sections.filter(section =>
        !hidden.has(section.name) && !(section.name === 'dsh-lazy-tools:catalog' && section.text === ''),
      )
      for (const group of config.groups) {
        if (group.instructions && [...names].some(name => matches(group, name))) {
          sections.push({ name: `dsh-lazy-tools:instructions:${group.id}`, text: group.instructions, interpolate: false })
        }
      }
      return { ...result, sections }
    })

    function bounded(value, maxResultBytes) {
      if (Buffer.byteLength(JSON.stringify(value), 'utf8') > maxResultBytes) {
        throw new Error('Capability result exceeds maxResultBytes; narrow the search or increase the configured limit.')
      }
      return value
    }

    const capabilitiesDefinition = defineTool({
      name: 'capabilities',
      description: 'Discover or enable optional tools without loading entire integrations. Known group: enable directly once, reuse for the task phase. Search returns short candidates only; enable selected names for long-tail tools. Enable/disable/reset affect the NEXT model step, never sibling calls. Does not grant permissions or execute the tools.',
      parameters: {
        action: { type: 'string', enum: ACTIONS, required: true },
        groups: { type: 'array', items: { type: 'string' }, description: 'Group IDs. Enable adds their small configured starter set; disable removes their currently enabled tools.' },
        tools: { type: 'array', items: { type: 'string' }, description: 'Exact tool names from search; additions/removals, not the whole enabled list.' },
        query: { type: 'string', description: 'Required for search. Match tool names, short descriptions, or group descriptions.' },
        expected_revision: { type: 'integer', description: 'Optional optimistic revision from a previous result. A stale revision rejects without changing state.' },
      },
      output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        if (closing) throw new Error('dsh-lazy-tools: plugin is unloading')
        if (!exec.agent) throw new Error('capabilities requires an owning agent session')
        // Record any live agent-scoped tools seen during a capabilities call as well.
        const definitions = inventory(exec.agent)
        for (const def of definitions) recordTool(def, true)

        const { config, hash } = activeSnapshot
        const owner = exec.agent
        const current = stateFor(stateHandle, owner.session, hash, config.inheritOnFork)
        const byName = new Map(definitions.map(tool => [tool.name, tool]))
        const selectedGroups = args.groups ?? []
        const selectedTools = args.tools ?? []
        if (selectedGroups.length > 64 || selectedTools.length > config.maxEnabledTools) {
          throw new Error('Too many groups or tools in one request')
        }
        const groupById = id => {
          const group = config.groups.find(candidate => candidate.id === id)
          if (!group) throw new Error(`Unknown capability group: ${id}. Use capabilities status.`)
          return group
        }
        const groups = selectedGroups.map(groupById)
        const status = enabled => config.groups.map(group => ({
          id: group.id,
          description: group.description,
          available: definitions.filter(tool => matches(group, tool.name)).length,
          enabled: enabled.filter(name => matches(group, name)),
          starterTools: group.initialTools,
        }))
        if (args.action === 'status') {
          return bounded({ revision: current.revision, groups: status(current.enabled) }, config.maxResultBytes)
        }
        if (args.action === 'search') {
          return bounded({
            revision: current.revision,
            candidates: searchTools(definitions, config.groups, args.query ?? '', config.searchLimit),
          }, config.maxResultBytes)
        }
        if (!['enable', 'disable', 'reset'].includes(args.action)) throw new Error('Unsupported capability action')
        if (args.expected_revision !== undefined && args.expected_revision !== current.revision) {
          throw new Error('Stale capability revision; read status and retry intentionally.')
        }
        if (args.action === 'reset' && (selectedGroups.length || selectedTools.length)) {
          throw new Error('reset does not accept groups or tools')
        }
        if (args.action !== 'reset' && !selectedGroups.length && !selectedTools.length) {
          throw new Error('Select at least one group or tool')
        }
        const next = new Set(current.enabled)
        if (args.action === 'reset') next.clear()
        if (args.action === 'enable') {
          const additions = [...selectedTools, ...groups.flatMap(group => group.initialTools)]
          if (!additions.length) throw new Error('This group has no starter tools; search and enable exact tool names.')
          for (const toolName of additions) {
            if (!managed(config.groups, toolName)) throw new Error(`Tool is not managed by this plugin: ${toolName}`)
            if (!byName.has(toolName)) throw new Error(`Tool is currently unavailable: ${toolName}. No state changed.`)
            next.add(toolName)
          }
        } else if (args.action === 'disable') {
          for (const toolName of selectedTools) {
            if (!managed(config.groups, toolName)) throw new Error(`Tool is not managed by this plugin: ${toolName}`)
            next.delete(toolName)
          }
          for (const toolName of next) {
            if (groups.some(group => matches(group, toolName))) next.delete(toolName)
          }
        }
        if (next.size > config.maxEnabledTools) {
          throw new Error(`Enabled tool limit is ${config.maxEnabledTools}; disable unused tools first.`)
        }
        const enabled = [...next].sort()
        const changed = JSON.stringify(enabled) !== JSON.stringify([...current.enabled].sort())
        const revision = current.revision + (changed ? 1 : 0)
        const response = bounded({ revision, changed, effective: 'next-step', enabled }, config.maxResultBytes)
        exec.signal.throwIfAborted()
        if (closing) throw new Error('dsh-lazy-tools: plugin is unloading')
        if (changed) commitState(owner.session, hash, enabled, revision)
        return response
      },
      presentCall: args => ({ card: 'generic', title: 'Manage optional tools', kind: 'other', rawInput: args }),
    })

    const syncCapabilitiesRegistration = async (snapshot) => {
      const shouldRegister = !closing && snapshot.config.groups.length > 0
      if (shouldRegister && disposeCapabilities === null) {
        disposeCapabilities = ctx.tools.register(capabilitiesDefinition)
      } else if (!shouldRegister && disposeCapabilities !== null) {
        const prev = disposeCapabilities
        disposeCapabilities = null
        await trackDisposal(prev)
      }
    }
    await syncCapabilitiesRegistration(activeSnapshot)

    if (!isStaticMode && !closing) {
      const snapshotGlobalDefinitions = () => {
        try { return [...rootTools.definitions()] } catch { return [] }
      }
      const buildUiPayload = () => {
        if (!closing) {
          for (const def of snapshotGlobalDefinitions()) recordTool(def, false)
        }
        const { config } = activeSnapshot
        const categories = categorizeTools([...catalogMap.values()])
        const lazySet = new Set(uiSelection.lazyTools)
        const allTools = categories.flatMap(c => c.tools)
        const savedChars = allTools
          .filter(t => lazySet.has(t.name))
          .reduce((sum, t) => sum + (t.schemaChars || 0), 0)
        const totalChars = allTools.reduce((sum, t) => sum + (t.schemaChars || 0), 0)
        return {
          mode: runtime?.mode ?? (typeof rootTools.activationFilter === 'function' ? 'native' : 'polyfill'),
          selectionFile,
          lazyTools: uiSelection.lazyTools,
          starterTools: uiSelection.starterTools,
          maxEnabledTools: uiSelection.maxEnabledTools,
          searchLimit: uiSelection.searchLimit,
          inheritOnFork: uiSelection.inheritOnFork,
          activeGroupsCount: config.groups.length,
          categories,
          summary: {
            totalTools: allTools.length,
            lazyCount: allTools.filter(t => lazySet.has(t.name)).length,
            residentCount: allTools.filter(t => !lazySet.has(t.name)).length,
            totalChars,
            savedChars,
            savedEstTokens: Math.ceil(savedChars / 4),
          },
        }
      }

      let saveChain = Promise.resolve()
      disposeBridge = mountSettingsBridge(ctx, {
        async getState() {
          if (closing) throw new Error('dsh-lazy-tools: plugin is unloading')
          return buildUiPayload()
        },
        async refresh() {
          if (closing) throw new Error('dsh-lazy-tools: plugin is unloading')
          for (const def of snapshotGlobalDefinitions()) recordTool(def, false)
          for (const seeded of await seedToolsFromRecentSessions(join(dshHome, 'sessions'))) {
            if (closing) throw new Error('dsh-lazy-tools: plugin is unloading')
            recordTool(seeded, false)
          }
          if (closing) throw new Error('dsh-lazy-tools: plugin is unloading')
          clearFlushTimer()
          await flushCatalogToDisk().catch(() => {})
          if (closing) throw new Error('dsh-lazy-tools: plugin is unloading')
          return buildUiPayload()
        },
        save(payload) {
          const runSave = async () => {
            if (closing) throw new Error('dsh-lazy-tools: plugin is unloading')
            const merged = {
              ...uiSelection,
              ...(Array.isArray(payload?.lazyTools) ? { lazyTools: [...new Set(payload.lazyTools)] } : {}),
              ...(Array.isArray(payload?.starterTools) ? { starterTools: [...new Set(payload.starterTools)] } : {}),
              ...(typeof payload?.maxEnabledTools === 'number' ? { maxEnabledTools: payload.maxEnabledTools } : {}),
              ...(typeof payload?.searchLimit === 'number' ? { searchLimit: payload.searchLimit } : {}),
              ...(typeof payload?.inheritOnFork === 'boolean' ? { inheritOnFork: payload.inheritOnFork } : {}),
            }
            const saved = await trackWrite(writeUiSelection(selectionFile, merged, writeOptions()))
            if (closing || saved === null) throw new Error('dsh-lazy-tools: plugin unloaded during save')
            uiSelection = saved
            const nextSnapshot = createConfigSnapshot(compileUiSelection(saved, catalogMap))
            if (nextSnapshot.config.groups.length > 0) {
              await syncCapabilitiesRegistration(nextSnapshot)
              await mountActiveFilter(nextSnapshot)
            } else {
              await mountActiveFilter(nextSnapshot)
              await syncCapabilitiesRegistration(nextSnapshot)
            }
            return buildUiPayload()
          }
          const nextSave = saveChain.then(runSave, runSave)
          saveChain = nextSave.catch(() => {})
          return nextSave
        },
      })
    }
  } catch (initError) {
    try {
      await teardownPlugin()
    } catch (cleanupError) {
      throw new AggregateError([initError, cleanupError], 'dsh-lazy-tools: initialization and cleanup failed')
    }
    throw initError
  }
}
