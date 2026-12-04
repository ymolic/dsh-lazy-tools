/**
 * Read one local DSH session log (`session.v4.jsonl.zstd`) and print metrics
 * for before/after comparison: first-request usage, latest usage, and
 * tool-definition counts/sizes grouped by MCP namespace (plus optional
 * capability-group breakdown when `--config <capabilities.json>` is passed).
 *
 * Local diagnostic only: never executes tool calls or contacts a model.
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

function printUsage() {
  console.log(`Usage:
  node scripts/session-metrics.mjs [--root <sessions-dir>] [--config <capabilities.json>] [session.v4.jsonl.zstd]`)
}

function frames(buffer) {
  const rows = []
  let offset = 0
  while (offset < buffer.length) {
    const decoded = zstdDecompressSync(buffer.subarray(offset), { info: true })
    offset += decoded.engine.bytesWritten
    for (const line of decoded.buffer.toString('utf8').trim().split('\n')) {
      if (line) rows.push(JSON.parse(line))
    }
  }
  return rows
}

async function latestSession(root) {
  const found = []
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) await walk(fullPath)
      else if (entry.name === 'session.v4.jsonl.zstd') {
        found.push({ path: fullPath, mtime: (await stat(fullPath)).mtimeMs })
      }
    }
  }
  await walk(root)
  found.sort((a, b) => b.mtime - a.mtime)
  return found[0]?.path
}

function countByNamespace(tools) {
  const counts = new Map()
  for (const tool of tools) {
    const mcpMatch = /^mcp__([^_]+)__/.exec(tool.name)
    const key = mcpMatch ? `mcp:${mcpMatch[1]}` : 'non-mcp'
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Object.fromEntries(
    [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  )
}

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  printUsage()
  process.exit(0)
}

let root = join(homedir(), '.dsh', 'sessions')
let configPath = null
let selected = null

for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--root') {
    root = args[++i]
    if (!root) throw new Error('--root requires a directory path')
  } else if (arg === '--config') {
    configPath = args[++i]
    if (!configPath) throw new Error('--config requires a JSON file path')
  } else if (arg.startsWith('--')) {
    throw new Error(`Unknown option: ${arg}`)
  } else {
    selected = arg
  }
}

const sessionPath = selected ? resolve(selected) : await latestSession(resolve(root))
if (!sessionPath) throw new Error(`No session.v4.jsonl.zstd found under ${root}`)

const rows = frames(await readFile(sessionPath))
const title = rows.find(row => row.type === 'session/title')?.data?.title ?? null
const header = rows.find(row => row.type === 'request/header')?.data?.header
const firstAssistant = rows.find(row => row.type === 'assistant/message' && row.data?.usage)
const latestAssistant = rows.filter(row => row.type === 'assistant/message' && row.data?.usage).at(-1)
const tools = header?.tools ?? []
const serializedTools = JSON.stringify(tools)

let byGroup
if (configPath) {
  const { configSchema, managed, matches } = await import('../src/catalog.mjs')
  const config = configSchema.parse(JSON.parse(await readFile(resolve(configPath), 'utf8')))
  byGroup = Object.fromEntries([
    ...config.groups.map(group => [group.id, tools.filter(tool => matches(group, tool.name)).length]),
    ['unmanaged', tools.filter(tool => !managed(config.groups, tool.name)).length],
  ])
}

const result = {
  session: sessionPath,
  title,
  firstRequest: firstAssistant?.data?.usage ?? null,
  latestRequest: latestAssistant?.data?.usage ?? {},
  toolDefinitions: {
    count: tools.length,
    jsonChars: serializedTools.length,
    localEstimateTokens: Math.ceil(serializedTools.length / 4),
    byNamespace: countByNamespace(tools),
    ...(byGroup === undefined ? {} : { byGroup }),
  },
}
console.log(JSON.stringify(result, null, 2))
