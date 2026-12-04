/** On-demand exposure of existing native tools; never proxies or invokes managed tool bodies. */
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { configSchema, fingerprint, managed, matches, searchTools } from './catalog.mjs'
import { registerState, stateFor, commitState } from './state.mjs'
import { installToolsRuntime } from './polyfill.mjs'
import {
  RESERVED_TOOLS,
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

  const catalogMap = new Map()
  let cacheWriteTimer = null
  const scheduleCatalogFlush = () => {
    if (isStaticMode) return
    if (cacheWriteTimer !== null) clearTimeout(cacheWriteTimer)
    cacheWriteTimer = setTimeout(() => {
      cacheWriteTimer = null
      writeCatalogCache(catalogCacheFile, catalogMap).catch(() => {})
    }, 400)
    cacheWriteTimer.unref?.()
  }

  const recordTool = (definition, persist = true) => {
    if (!definition || typeof definition.name !== 'string') return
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
  const runtime = installToolsRuntime(ctx, def => recordTool(def, true))
  ctx.effect(() => () => {
    if (cacheWriteTimer !== null) {
      clearTimeout(cacheWriteTimer)
      cacheWriteTimer = null
    }
    runtime.dispose()
  }, 'dsh-lazy-tools: runtime hook')

  let uiSelection = null
  let activeConfig
  if (isStaticMode) {
    const rawConfig = input.configFile !== undefined
      ? JSON.parse(await readFile(resolve(input.configFile), 'utf8'))
      : input
    activeConfig = configSchema.parse(rawConfig)
  } else {
    for (const cached of await readCatalogCache(catalogCacheFile)) recordTool(cached, false)
    if (catalogMap.size === 0) {
      for (const seeded of await seedToolsFromRecentSessions(join(dshHome, 'sessions'))) {
        recordTool(seeded, false)
      }
      if (catalogMap.size > 0) scheduleCatalogFlush()
    }
    uiSelection = await readUiSelection(selectionFile)
    activeConfig = compileUiSelection(uiSelection, catalogMap)
  }

  let activeHash = fingerprint(activeConfig)
  const handle = await registerState(ctx)
  const state = session => stateFor(handle, session, activeHash, activeConfig.inheritOnFork)
  const inventory = agent => ctx.tools.definitions(agent)

  let disposeFilter = null
  const mountActiveFilter = () => {
    if (disposeFilter !== null) {
      disposeFilter()
      disposeFilter = null
    }
    disposeFilter = ctx.tools.activationFilter({
      matches: tool => managed(activeConfig.groups, tool.name),
      when: ({ agent }, tool) => state(agent.session).enabled.includes(tool.name),
    })
  }
  mountActiveFilter()
  ctx.effect(() => () => {
    if (disposeFilter !== null) {
      disposeFilter()
      disposeFilter = null
    }
  }, 'dsh-lazy-tools: activation filter')

  ctx.systemPrompt.section({
    name: 'dsh-lazy-tools:catalog',
    order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'),
    interpolate: false,
    text: () => renderCatalogSection(activeConfig),
  })

  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const result = await next()
    if (activeConfig.groups.length === 0) {
      return {
        ...result,
        sections: result.sections.filter(s => !(s.name === 'dsh-lazy-tools:catalog' && s.text === '')),
      }
    }
    const admitted = context.toolSet === undefined ? [] : ctx.tools.definitions(context.scope, context.toolSet)
    const names = new Set(admitted.map(tool => tool.name))
    const sectionNames = new Set(activeConfig.groups.flatMap(group => group.promptSections))
    const hidden = new Set([...sectionNames].filter(sectionName => !activeConfig.groups.some(group =>
      group.promptSections.includes(sectionName) && [...names].some(name => matches(group, name)))))
    const sections = result.sections.filter(section =>
      !hidden.has(section.name) && !(section.name === 'dsh-lazy-tools:catalog' && section.text === ''),
    )
    for (const group of activeConfig.groups) {
      if (group.instructions && [...names].some(name => matches(group, name))) {
        sections.push({ name: `dsh-lazy-tools:instructions:${group.id}`, text: group.instructions, interpolate: false })
      }
    }
    return { ...result, sections }
  })

  function bounded(value) {
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > activeConfig.maxResultBytes) {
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
      if (!exec.agent) throw new Error('capabilities requires an owning agent session')
      // Record any live agent-scoped tools seen during a capabilities call as well.
      const definitions = inventory(exec.agent)
      for (const def of definitions) recordTool(def, true)

      const config = activeConfig
      const owner = exec.agent
      const current = state(owner.session)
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
      if (args.action === 'status') return bounded({ revision: current.revision, groups: status(current.enabled) })
      if (args.action === 'search') {
        return bounded({ revision: current.revision, candidates: searchTools(definitions, config.groups, args.query ?? '', config.searchLimit) })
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
      const response = bounded({ revision, changed, effective: 'next-step', enabled })
      exec.signal.throwIfAborted()
      if (changed) commitState(owner.session, activeHash, enabled, revision)
      return response
    },
    presentCall: args => ({ card: 'generic', title: 'Manage optional tools', kind: 'other', rawInput: args }),
  })

  let disposeCapabilities = null
  const syncCapabilitiesRegistration = () => {
    const shouldRegister = activeConfig.groups.length > 0
    if (shouldRegister && disposeCapabilities === null) {
      disposeCapabilities = ctx.tools.register(capabilitiesDefinition)
    } else if (!shouldRegister && disposeCapabilities !== null) {
      disposeCapabilities()
      disposeCapabilities = null
    }
  }
  syncCapabilitiesRegistration()
  ctx.effect(() => () => {
    if (disposeCapabilities !== null) {
      disposeCapabilities()
      disposeCapabilities = null
    }
  }, 'dsh-lazy-tools: capabilities registration')

  if (!isStaticMode) {
    const buildUiPayload = () => {
      for (const def of runtime.snapshotGlobalDefinitions()) recordTool(def, false)
      const categories = categorizeTools([...catalogMap.values()])
      const lazySet = new Set(uiSelection.lazyTools)
      const allTools = categories.flatMap(c => c.tools)
      const savedChars = allTools
        .filter(t => lazySet.has(t.name))
        .reduce((sum, t) => sum + (t.schemaChars || 0), 0)
      const totalChars = allTools.reduce((sum, t) => sum + (t.schemaChars || 0), 0)
      return {
        mode: runtime.mode,
        selectionFile,
        lazyTools: uiSelection.lazyTools,
        starterTools: uiSelection.starterTools,
        maxEnabledTools: uiSelection.maxEnabledTools,
        searchLimit: uiSelection.searchLimit,
        inheritOnFork: uiSelection.inheritOnFork,
        activeGroupsCount: activeConfig.groups.length,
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

    mountSettingsBridge(ctx, {
      async getState() {
        return buildUiPayload()
      },
      async refresh() {
        for (const def of runtime.snapshotGlobalDefinitions()) recordTool(def, false)
        for (const seeded of await seedToolsFromRecentSessions(join(dshHome, 'sessions'))) {
          recordTool(seeded, false)
        }
        await writeCatalogCache(catalogCacheFile, catalogMap).catch(() => {})
        return buildUiPayload()
      },
      async save(payload) {
        const merged = {
          ...uiSelection,
          ...(Array.isArray(payload?.lazyTools) ? { lazyTools: [...new Set(payload.lazyTools)] } : {}),
          ...(Array.isArray(payload?.starterTools) ? { starterTools: [...new Set(payload.starterTools)] } : {}),
          ...(typeof payload?.maxEnabledTools === 'number' ? { maxEnabledTools: payload.maxEnabledTools } : {}),
          ...(typeof payload?.searchLimit === 'number' ? { searchLimit: payload.searchLimit } : {}),
          ...(typeof payload?.inheritOnFork === 'boolean' ? { inheritOnFork: payload.inheritOnFork } : {}),
        }
        const saved = await writeUiSelection(selectionFile, merged)
        uiSelection = saved
        activeConfig = compileUiSelection(uiSelection, catalogMap)
        activeHash = fingerprint(activeConfig)
        syncCapabilitiesRegistration()
        mountActiveFilter()
        return buildUiPayload()
      },
    })
  }
}
