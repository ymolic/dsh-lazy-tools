import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { Session, SessionId, appendPluginRecord } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import { registerState, stateFor, commitState, RECORD_TYPE } from '../src/state.mjs'

const hash = 'a'.repeat(64)
test('preferences replay on resume, fork starts dormant unless explicitly inherited', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(SessionProjections)
  const handle = await registerState(ctx)
  const session = Session.create(SessionId('original'))
  assert.deepEqual(stateFor(handle, session, hash, false), { enabled: [], revision: 0 })
  commitState(session, hash, ['tool_one'], 1)
  const seed = session.snapshotEvents()
  assert.deepEqual(stateFor(handle, Session.create(SessionId('original'), seed), hash, false), { enabled: ['tool_one'], revision: 1 })
  const fork = Session.create(SessionId('fork'), seed)
  assert.deepEqual(stateFor(handle, fork, hash, false), { enabled: [], revision: 0 })
  assert.deepEqual(stateFor(handle, fork, hash, true), { enabled: ['tool_one'], revision: 1 })
  assert.deepEqual(stateFor(handle, session, 'b'.repeat(64), false), { enabled: [], revision: 0 })
  assert.equal(seed[0].ignorable, true)
  assert.deepEqual(session.deriveMessages(), [])
  const otherContext = new Context()
  t.after(() => otherContext.fiber.dispose())
  await otherContext.plugin(SessionProjections)
  const recovered = await registerState(otherContext)
  assert.deepEqual(stateFor(recovered, Session.create(SessionId('original'), JSON.parse(JSON.stringify(seed))), hash, false), { enabled: ['tool_one'], revision: 1 })
})

test('unknown or malformed owner records reset to dormant without trusting old state', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(SessionProjections)
  const handle = await registerState(ctx)
  const session = Session.create(SessionId('invalid'))
  commitState(session, hash, ['tool_one'], 1)
  appendPluginRecord(session, RECORD_TYPE, { version: 99 })
  assert.deepEqual(stateFor(handle, session, hash, false), { enabled: [], revision: 0 })
})
