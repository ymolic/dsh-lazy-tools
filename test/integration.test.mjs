import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createScope } from '@deepseek-ai/dsh-scope'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { apply as applyLazyTools } from '../src/index.mjs'

const groups = [{ id: 'demo', description: 'Inspect demo artifacts', prefixes: ['mcp__demo__'], initialTools: ['mcp__demo__inspect'], promptSections: ['mcp:demo'], instructions: 'Read only the selected artifact.' }, { id: 'server', description: 'Server health', names: ['server_check'], initialTools: ['server_check'] }]
const modelSelection = { provider: 'fixture', model: 'fixture' }
async function setup(t, overrides = {}, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lazy-'))
  const ctx = new Context()
  t.after(async () => { await ctx.fiber.dispose(); await rm(dir, { recursive: true, force: true }) })
  ctx.logger.exporter({ export(message) { if (message.type === 'error') console.error(...message.args) } })
  ctx.baseUrl = pathToFileURL(resolve(import.meta.dirname, '..')).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  await symlink(resolve(import.meta.dirname, '../node_modules'), join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  const configPath = join(dir, 'cordis.yml')
  const entries = [
    { name: '@deepseek-ai/dsh-system-prompt' },
    { name: '@deepseek-ai/dsh-tools' },
    { name: '@deepseek-ai/dsh-tool-executor-native' },
    { name: '@deepseek-ai/dsh-session-projection' },
    { name: pathToFileURL(resolve(import.meta.dirname, 'fixtures/tools.mjs')).href },
    { name: pathToFileURL(resolve(import.meta.dirname, '../src/index.mjs')).href, config: options.configFile === undefined ? { groups, ...overrides } : { configFile: options.configFile } },
  ]
  // JSON is valid YAML; real Loader resolves the published package exports under plain Node.
  await writeFile(configPath, JSON.stringify(entries))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  assert.ok(ctx.get('tools'), JSON.stringify([...ctx.loader.entries()].map(entry => ({ name: entry.options?.name, status: entry.fiber?.status }))))
  const tools = ctx.get('tools')
  function agent(id, events) {
    const owner = { id: SessionId(id), session: Session.create(SessionId(id), events) }
    const scope = createScope(ctx, owner)
    owner.ctx = scope.ctx
    return owner
  }
  const a = agent('a'), b = agent('b')
  async function admit(owner = a) { return ctx.tools.resolve({ agent: owner, modelSelection, signal: new AbortController().signal }) }
  let seq = 0
  async function call(name, args = {}, owner = a, toolSet) {
    const result = await ctx.tools.execute({ agent: owner, signal: new AbortController().signal,
      ...(toolSet === undefined ? {} : { toolSet }),
      calls: [{ type: 'tool-call', id: ToolCallId(`call-${++seq}`), name, arguments: JSON.stringify(args) }],
    })
    return result.results[0].result
  }
  const names = set => ctx.tools.schemas(a, set).map(tool => tool.name)
  return { ctx, a, b, agent, admit, call, names }
}
function value(result) { assert.equal(result.isError, false, JSON.stringify(result)); return result.value }

test('real Loader: dormant -> one starter -> native execution -> disable, with isolated sessions', async t => {
  const h = await setup(t)
  const first = await h.admit()
  const firstPrompt = await h.ctx.systemPrompt.assemble({ scope: h.a, toolSet: first })
  assert.deepEqual(firstPrompt.tools.map(tool => tool.name).sort(), ['capabilities', 'read_local'], 'dormant schemas are absent from the actual prompt assembly')
  assert.deepEqual(h.names(first).sort(), ['capabilities', 'read_local'])
  assert.equal((await h.call('mcp__demo__inspect', {}, h.a, first)).error.info.code, 'UNKNOWN_TOOL')
  assert.equal((await h.call('mcp__demo__inspect')).error.info.code, 'UNKNOWN_TOOL')
  assert.doesNotMatch(renderPrompt(await h.ctx.systemPrompt.assemble({ scope: h.a, toolSet: first })), /Demo instructions|selected artifact/)
  const enable = value(await h.call('capabilities', { action: 'enable', groups: ['demo'] }, h.a, first))
  assert.equal(enable.changed, true)
  assert.deepEqual(enable.enabled, ['mcp__demo__inspect'])
  assert.equal((await h.call('mcp__demo__inspect', {}, h.a, first)).isError, true, 'cannot activate sibling call in the same step')
  const second = await h.admit()
  assert.deepEqual(h.names(second).sort(), ['capabilities', 'mcp__demo__inspect', 'read_local'])
  assert.equal(value(await h.call('mcp__demo__inspect', {}, h.a, second)), 'executed:mcp__demo__inspect')
  assert.match(renderPrompt(await h.ctx.systemPrompt.assemble({ scope: h.a, toolSet: second })), /Demo instructions \{\{literal\}\}/)
  assert.match(renderPrompt(await h.ctx.systemPrompt.assemble({ scope: h.a, toolSet: second })), /selected artifact/)
  assert.deepEqual(h.ctx.tools.schemas(h.b, await h.admit(h.b)).map(x => x.name).sort(), ['capabilities', 'read_local'])
  value(await h.call('capabilities', { action: 'disable', groups: ['demo'] }))
  assert.equal((await h.call('mcp__demo__inspect', {}, h.a, await h.admit())).isError, true)
  assert.equal(value(await h.call('mcp__demo__inspect', {}, h.a, second)), 'executed:mcp__demo__inspect', 'already-admitted batch remains stable')
})

test('discovery is bounded and does not enable tools; additions validate atomically', async t => {
  const h = await setup(t, { searchLimit: 1, maxEnabledTools: 2 })
  const found = value(await h.call('capabilities', { action: 'search', query: 'demo' }))
  assert.equal(found.candidates.length, 1)
  assert.equal('parameters' in found.candidates[0], false)
  assert.equal((await h.call('mcp__demo__inspect', {}, h.a, await h.admit())).isError, true)
  const rejected = await h.call('capabilities', { action: 'enable', tools: ['mcp__demo__inspect', 'mcp__demo__missing'] })
  assert.equal(rejected.isError, true)
  assert.deepEqual(value(await h.call('capabilities', { action: 'status' })).groups.flatMap(g => g.enabled), [])
  value(await h.call('capabilities', { action: 'enable', groups: ['demo'], tools: ['server_check'] }))
  assert.equal((await h.call('capabilities', { action: 'enable', tools: ['mcp__demo__deep'] })).isError, true)
  assert.equal((await h.call('capabilities', { action: 'reset', expected_revision: 0 })).isError, true)
  const reset = value(await h.call('capabilities', { action: 'reset', expected_revision: 1 }))
  assert.equal(reset.changed, true)
  assert.deepEqual(reset.enabled, [])
})

test('native policy denial remains effective after enabling', async t => {
  const h = await setup(t)
  value(await h.call('capabilities', { action: 'enable', groups: ['demo'] }))
  h.ctx.tools.guard(exec => exec.name === 'mcp__demo__inspect' ? 'Fixture policy denies this operation' : undefined)
  const result = await h.call('mcp__demo__inspect', {}, h.a, await h.admit())
  assert.equal(result.isError, true)
  assert.match(JSON.stringify(result), /Fixture policy denies/)
})

test('loads settings from one JSON configuration file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-lazy-config-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const configFile = join(dir, 'capabilities.json')
  await writeFile(configFile, JSON.stringify({ groups }))
  const h = await setup(t, {}, { configFile })
  assert.deepEqual(h.names(await h.admit()).sort(), ['capabilities', 'read_local'])
  value(await h.call('capabilities', { action: 'enable', groups: ['demo'] }))
  assert.deepEqual(h.names(await h.admit()).sort(), ['capabilities', 'mcp__demo__inspect', 'read_local'])
})

test('cancelled activation does not commit preferences', async t => {
  const h = await setup(t)
  const signal = AbortSignal.abort()
  await h.ctx.tools.execute({ agent: h.a, signal, calls: [{ type: 'tool-call', id: ToolCallId('cancelled'), name: 'capabilities', arguments: JSON.stringify({ action: 'enable', groups: ['demo'] }) }] })
  assert.deepEqual(value(await h.call('capabilities', { action: 'status' })).groups.flatMap(g => g.enabled), [])
})

test('rejects invalid ToolsService contracts or conflicting configFile options', async () => {
  await assert.rejects(
    () => applyLazyTools({ tools: {}, systemPrompt: {}, sessionProjections: {} }, { groups }),
    /incompatible ToolsService contract/,
  )
  await assert.rejects(
    () => applyLazyTools({ tools: {}, systemPrompt: {}, sessionProjections: {} }, { configFile: 'a.json', groups }),
    /configFile cannot be combined with inline capability settings/,
  )
})
