import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { configSchema, matches, managed, fingerprint, searchTools } from '../src/catalog.mjs'

test('shipped example configuration validates cleanly', async () => {
  const raw = JSON.parse(await readFile(resolve(import.meta.dirname, '../examples/capabilities.json'), 'utf8'))
  const parsed = configSchema.parse(raw)
  assert.ok(parsed.groups.length >= 3)
  assert.equal(managed(parsed.groups, 'capabilities'), false)
})

test('configuration validates groups, identifiers, selectors and budgets', () => {
  const good = { groups: [{ id: 'docs', description: 'Documentation', prefixes: ['mcp__docs__'], initialTools: ['mcp__docs__read'] }] }
  const parsed = configSchema.parse(good)
  assert.equal(matches(parsed.groups[0], 'mcp__docs__read'), true)
  assert.equal(matches(parsed.groups[0], 'mcp__other__read'), false)
  assert.equal(managed(parsed.groups, 'read'), false)
  assert.equal(fingerprint(parsed), fingerprint(configSchema.parse(good)))
  for (const bad of [
    { groups: [{ id: 'docs', description: 'Empty' }] },
    { groups: [{ id: 'docs', description: 'Bad starter', names: ['read'], initialTools: ['write'] }] },
    { groups: [{ id: 'docs', description: 'Locks bootstrap', prefixes: ['cap'] }] },
    { groups: [...good.groups, ...good.groups] },
    { searchLimit: 0 }, { maxEnabledTools: 201 }, { maxResultBytes: 100 }, { unexpected: true },
  ]) assert.equal(configSchema.safeParse(bad).success, false, JSON.stringify(bad))
})

test('search returns only matching managed tool summaries, stable and bounded', () => {
  const groups = configSchema.parse({ groups: [{ id: 'docs', description: 'Documentation', prefixes: ['mcp__docs__'] }] }).groups
  const tools = [
    { name: 'mcp__docs__write', description: 'Write documentation', parameters: { secret: 'not copied' } },
    { name: 'mcp__docs__read', description: 'Read documentation', parameters: {} },
    { name: 'read_local', description: 'Read documentation', parameters: {} },
  ]
  assert.equal(searchTools(tools, groups, 'read', 1)[0].name, 'mcp__docs__read')
  assert.equal(searchTools(tools, groups, 'Documentation', 9).length, 2)
  assert.equal('parameters' in searchTools(tools, groups, 'Documentation', 9)[0], false)
  assert.deepEqual(searchTools(tools, groups, 'nomatch', 9), [])
  assert.throws(() => searchTools(tools, groups, '', 9), /non-empty/)
})
