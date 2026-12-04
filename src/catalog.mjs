/** Validated, deterministic capability inventory. No tool bodies or credentials are copied. */
import { z } from 'zod'
import { createHash } from 'node:crypto'

const text = z.string().trim().min(1)
const groupSchema = z.object({
  id: text.regex(/^[a-z][a-z0-9-]*$/).max(64),
  description: text.max(500),
  names: z.array(text.max(256)).max(1000).default([]),
  prefixes: z.array(text.max(256)).max(128).default([]),
  initialTools: z.array(text.max(256)).max(64).default([]),
  promptSections: z.array(text.max(256)).max(64).default([]),
  instructions: z.string().max(8000).default(''),
}).strict().superRefine((group, ctx) => {
  if (!group.names.length && !group.prefixes.length) ctx.addIssue({ code: 'custom', message: 'A group needs names or prefixes.' })
  for (const name of group.initialTools) {
    if (!matches(group, name)) ctx.addIssue({ code: 'custom', message: `initialTools entry ${name} is outside its group.` })
  }
  if (matches(group, 'capabilities') || matches(group, 'run_code')) {
    ctx.addIssue({ code: 'custom', message: 'The capabilities and run_code tools must remain available.' })
  }
})

export const configSchema = z.object({
  groups: z.array(groupSchema).max(128).default([]),
  searchLimit: z.number().int().min(1).max(30).default(8),
  maxEnabledTools: z.number().int().min(1).max(200).default(40),
  maxResultBytes: z.number().int().min(2048).max(131072).default(16384),
  inheritOnFork: z.boolean().default(false),
}).strict().superRefine((config, ctx) => {
  const ids = config.groups.map(group => group.id)
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'Group IDs must be unique.' })
})

/** Exact names or literal prefixes; never regex or model-supplied code. */
export function matches(group, name) {
  return group.names.includes(name) || group.prefixes.some(prefix => name.startsWith(prefix))
}

export function managed(groups, name) {
  return groups.some(group => matches(group, name))
}

export function fingerprint(config) {
  return createHash('sha256').update(JSON.stringify(config)).digest('hex')
}

/** Short candidates only. Complete parameter schemas join the next native request after enabling. */
export function searchTools(definitions, groups, query, limit) {
  const terms = query.toLowerCase().trim().split(/\s+/u).filter(Boolean)
  if (!terms.length) throw new Error('Search requires a non-empty query; use status for group IDs.')
  return definitions.filter(tool => managed(groups, tool.name)).map(tool => {
    const owners = groups.filter(group => matches(group, tool.name))
    const haystack = `${tool.name} ${tool.description} ${owners.map(group => `${group.id} ${group.description}`).join(' ')}`.toLowerCase()
    const score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0) + (tool.name.toLowerCase().includes(term) ? 2 : 0), 0)
    return { tool, owners, score }
  }).filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || (a.tool.name < b.tool.name ? -1 : a.tool.name > b.tool.name ? 1 : 0))
    .slice(0, limit)
    .map(({ tool, owners }) => ({ name: tool.name, description: (tool.description ?? '').slice(0, 240), groups: owners.map(group => group.id) }))
}
