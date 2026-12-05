/**
 * Tool inventory discovery, UI selection persistence, and automatic compilation
 * of user-checked tools into deterministic capability groups.
 */
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { z } from 'zod'
import { configSchema } from './catalog.mjs'

export const RESERVED_TOOLS = new Set(['capabilities', 'run_code'])

const CORE_BUILTIN_TOOLS = new Set([
  'read', 'write', 'edit', 'str_replace_editor', 'read_image',
  'glob', 'grep', 'bash', 'pwsh',
  'todo_write', 'ask_user_question', 'working_directory', 'create_worktree',
  'skill', 'enter_plan_mode', 'exit_plan_mode',
  'subagent_spawn', 'subagent_status', 'subagent_send', 'subagent_cancel',
  'schedule_create', 'schedule_list', 'schedule_delete',
])

const STARTER_HINT_RE = /(?:^|_|-)(?:list|get|read|search|status|overview|info|inspect|describe|whoami|ping|query|check)(?:_|-|$)/i

export const uiSelectionSchema = z.object({
  version: z.literal(1).default(1),
  lazyTools: z.array(z.string().trim().min(1).max(256)).max(2000).default([]),
  starterTools: z.array(z.string().trim().min(1).max(256)).max(500).default([]),
  searchLimit: z.number().int().min(1).max(30).default(8),
  maxEnabledTools: z.number().int().min(1).max(200).default(40),
  maxResultBytes: z.number().int().min(2048).max(131072).default(16384),
  inheritOnFork: z.boolean().default(false),
})

const catalogCacheSchema = z.object({
  version: z.literal(1),
  tools: z.array(z.object({
    name: z.string().min(1).max(256),
    description: z.string().max(1000).default(''),
    schemaChars: z.number().int().nonnegative().default(120),
  })).max(3000),
})

export function resolveDshHome(override) {
  if (typeof override === 'string' && override.trim().length > 0) return resolve(override)
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim().length > 0) {
    return resolve(process.env.DSH_HOME)
  }
  return join(homedir(), '.dsh')
}

export function estimateDefinitionChars(definition) {
  try {
    const projected = {
      name: definition.name,
      description: definition.description ?? '',
      parameters: definition.parameters ?? {},
    }
    return JSON.stringify(projected).length
  } catch {
    return 160
  }
}

function sanitizeGroupId(raw, fallback = 'tools') {
  const cleaned = String(raw)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
  const prefixed = /^[a-z]/.test(cleaned) ? cleaned : `g-${cleaned}`
  return (prefixed || fallback).slice(0, 60)
}

/** Assign every tool in the catalog to a stable UI & capability category. */
export function categorizeTools(toolEntries) {
  const nonMcpPrefixCounts = new Map()
  for (const item of toolEntries) {
    if (RESERVED_TOOLS.has(item.name) || CORE_BUILTIN_TOOLS.has(item.name)) continue
    if (/^mcp__([^_]+)__/.test(item.name)) continue
    const prefixMatch = /^([a-zA-Z][a-zA-Z0-9]{1,24})_/.exec(item.name)
    if (prefixMatch) {
      const key = prefixMatch[1].toLowerCase()
      nonMcpPrefixCounts.set(key, (nonMcpPrefixCounts.get(key) ?? 0) + 1)
    }
  }

  const buckets = new Map()
  for (const item of toolEntries) {
    if (RESERVED_TOOLS.has(item.name)) continue
    let id
    let titleZh
    let titleEn
    let kind
    let mcpServer = null

    const mcpMatch = /^mcp__([^_]+)__/.exec(item.name)
    if (mcpMatch) {
      mcpServer = mcpMatch[1]
      id = sanitizeGroupId(`mcp-${mcpServer}`, 'mcp-tools')
      titleZh = `MCP · ${mcpServer}`
      titleEn = `MCP · ${mcpServer}`
      kind = 'mcp'
    } else if (CORE_BUILTIN_TOOLS.has(item.name)) {
      id = 'core-builtin'
      titleZh = '内置核心工具（建议保持常驻）'
      titleEn = 'Built-in Core Tools (recommended resident)'
      kind = 'builtin'
    } else {
      const prefixMatch = /^([a-zA-Z][a-zA-Z0-9]{1,24})_/.exec(item.name)
      const prefix = prefixMatch ? prefixMatch[1].toLowerCase() : null
      if (prefix && (nonMcpPrefixCounts.get(prefix) ?? 0) >= 2) {
        id = sanitizeGroupId(`plugin-${prefix}`, 'plugin-tools')
        titleZh = `插件工具 · ${prefix}`
        titleEn = `Plugin · ${prefix}`
        kind = 'plugin'
      } else {
        id = 'other-tools'
        titleZh = '其他扩展工具'
        titleEn = 'Other Extension Tools'
        kind = 'other'
      }
    }

    let bucket = buckets.get(id)
    if (!bucket) {
      bucket = { id, titleZh, titleEn, kind, mcpServer, tools: [] }
      buckets.set(id, bucket)
    }
    bucket.tools.push(item)
  }

  const kindOrder = { mcp: 0, plugin: 1, other: 2, builtin: 3 }
  return [...buckets.values()]
    .map(bucket => {
      bucket.tools.sort((a, b) => a.name.localeCompare(b.name))
      const totalChars = bucket.tools.reduce((sum, t) => sum + (t.schemaChars || 0), 0)
      return {
        ...bucket,
        totalChars,
        estTokens: Math.ceil(totalChars / 4),
      }
    })
    .sort((a, b) =>
      (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9)
      || b.tools.length - a.tools.length
      || a.id.localeCompare(b.id),
    )
}

export function pickStarterTools(groupToolNames, explicitStarterSet) {
  const explicit = groupToolNames.filter(name => explicitStarterSet.has(name))
  if (explicit.length > 0) return explicit.slice(0, 8)
  const hinted = groupToolNames.filter(name => {
    const shortName = name.replace(/^mcp__[^_]+__/, '')
    return STARTER_HINT_RE.test(shortName)
  })
  if (hinted.length > 0) return hinted.slice(0, 5)
  return groupToolNames.slice(0, Math.min(3, groupToolNames.length))
}

/** Compile persisted UI checkboxes into a validated `configSchema` object. */
export function compileUiSelection(rawSelection, catalogMap) {
  const selection = uiSelectionSchema.parse(rawSelection ?? {})
  const lazySet = new Set(selection.lazyTools.filter(name => !RESERVED_TOOLS.has(name)))
  const starterSet = new Set(selection.starterTools.filter(name => lazySet.has(name)))

  if (lazySet.size === 0) {
    return configSchema.parse({
      groups: [],
      searchLimit: selection.searchLimit,
      maxEnabledTools: selection.maxEnabledTools,
      maxResultBytes: selection.maxResultBytes,
      inheritOnFork: selection.inheritOnFork,
    })
  }

  // Include any checked tool even if it hasn't been seen live in this boot yet.
  const mergedEntries = new Map(catalogMap)
  for (const name of lazySet) {
    if (!mergedEntries.has(name)) {
      mergedEntries.set(name, { name, description: '', schemaChars: 160 })
    }
  }

  const buckets = categorizeTools([...mergedEntries.values()])
  const groups = []
  for (const bucket of buckets) {
    const selectedNames = bucket.tools.map(t => t.name).filter(name => lazySet.has(name))
    if (selectedNames.length === 0) continue
    const initialTools = pickStarterTools(selectedNames, starterSet)
    const allBucketChecked = selectedNames.length === bucket.tools.length
    const promptSections = bucket.mcpServer && allBucketChecked ? [`mcp:${bucket.mcpServer}`] : []
    const label = bucket.mcpServer ? `MCP "${bucket.mcpServer}"` : bucket.titleEn
    const description = `${label} (${selectedNames.length} on-demand tool${selectedNames.length > 1 ? 's' : ''}; enable group for starter tools or search for long-tail operations).`
    groups.push({
      id: bucket.id,
      description: description.slice(0, 500),
      names: selectedNames,
      prefixes: [],
      initialTools,
      promptSections,
      instructions: '',
    })
  }

  return configSchema.parse({
    groups,
    searchLimit: selection.searchLimit,
    maxEnabledTools: selection.maxEnabledTools,
    maxResultBytes: selection.maxResultBytes,
    inheritOnFork: selection.inheritOnFork,
  })
}

export const TEST_IO = Symbol('dsh-lazy-tools.testIo')

const defaultFsOps = { mkdir, writeFile, rename, rm }
const fileCommitChains = new Map()

let atomicWriteSeq = 0

async function runSerializedCommit(key, fn) {
  const prev = fileCommitChains.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  const settled = next.then(() => {}, () => {})
  fileCommitChains.set(key, settled)
  try {
    return await next
  } finally {
    if (fileCommitChains.get(key) === settled) {
      fileCommitChains.delete(key)
    }
  }
}

async function atomicWriteJson(filePath, data, options = {}) {
  const { shouldCommit, fsOps = defaultFsOps } = options
  if (shouldCommit && !shouldCommit()) return false
  const targetPath = resolve(filePath)
  await fsOps.mkdir(dirname(targetPath), { recursive: true })
  if (shouldCommit && !shouldCommit()) return false
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.${++atomicWriteSeq}.tmp`
  let renamed = false
  try {
    await fsOps.writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
    if (shouldCommit && !shouldCommit()) return false
    return await runSerializedCommit(targetPath, async () => {
      if (shouldCommit && !shouldCommit()) return false
      await fsOps.rename(tmp, targetPath)
      renamed = true
      return true
    })
  } finally {
    if (!renamed) {
      try {
        await (fsOps.rm ?? rm)(tmp, { force: true })
      } catch {}
    }
  }
}

export async function readUiSelection(filePath) {
  try {
    const raw = JSON.parse(await readFile(filePath, 'utf8'))
    return uiSelectionSchema.parse(raw)
  } catch (error) {
    if (error?.code === 'ENOENT') return uiSelectionSchema.parse({})
    return uiSelectionSchema.parse({})
  }
}

export async function writeUiSelection(filePath, nextSelection, options) {
  const parsed = uiSelectionSchema.parse(nextSelection)
  const committed = await atomicWriteJson(filePath, parsed, options)
  return committed ? parsed : null
}

export async function readCatalogCache(filePath) {
  try {
    const raw = JSON.parse(await readFile(filePath, 'utf8'))
    const parsed = catalogCacheSchema.safeParse(raw)
    return parsed.success ? parsed.data.tools : []
  } catch {
    return []
  }
}

export async function writeCatalogCache(filePath, toolsMap, options) {
  const tools = [...toolsMap.values()]
    .filter(item => !RESERVED_TOOLS.has(item.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 3000)
    .map(item => ({
      name: item.name,
      description: String(item.description ?? '').slice(0, 400),
      schemaChars: Math.max(0, Math.round(item.schemaChars || 120)),
    }))
  return atomicWriteJson(filePath, { version: 1, tools }, options)
}

/** Read only the first zstd frames of recent sessions until `request/header` is found. */
function extractHeaderToolsFromZstd(buffer) {
  let offset = 0
  while (offset < buffer.length) {
    const decoded = zstdDecompressSync(buffer.subarray(offset), { info: true })
    offset += decoded.engine.bytesWritten
    for (const line of decoded.buffer.toString('utf8').split('\n')) {
      if (!line.trim()) continue
      const row = JSON.parse(line)
      if (row?.type === 'request/header' && Array.isArray(row?.data?.header?.tools)) {
        return row.data.header.tools
      }
    }
  }
  return []
}

export async function seedToolsFromRecentSessions(sessionsRoot, maxFiles = 5) {
  const candidates = []
  async function walk(dir, depth = 0) {
    if (depth > 4) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) await walk(fullPath, depth + 1)
      else if (entry.name === 'session.v4.jsonl.zstd') {
        try {
          candidates.push({ path: fullPath, mtime: (await stat(fullPath)).mtimeMs })
        } catch {}
      }
    }
  }
  await walk(sessionsRoot)
  candidates.sort((a, b) => b.mtime - a.mtime)

  const discovered = []
  for (const item of candidates.slice(0, maxFiles)) {
    try {
      const tools = extractHeaderToolsFromZstd(await readFile(item.path))
      for (const tool of tools) {
        if (tool && typeof tool.name === 'string' && !RESERVED_TOOLS.has(tool.name)) {
          discovered.push({
            name: tool.name,
            description: String(tool.description ?? '').slice(0, 400),
            schemaChars: JSON.stringify(tool).length,
          })
        }
      }
    } catch {}
  }
  return discovered
}
