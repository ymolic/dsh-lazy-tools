/** Recoverable exposure preferences, not authorization. Unknown records reset managed tools to dormant. */
import { z } from 'zod'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session'

export const RECORD_TYPE = 'plugin:dsh-lazy-tools/state'
const recordSchema = z.object({
  version: z.literal(1),
  sessionId: z.string(),
  configHash: z.string().regex(/^[a-f0-9]{64}$/),
  enabled: z.array(z.string().min(1).max(256)).max(200),
  revision: z.number().int().positive(),
}).strict()

export async function registerState(ctx) {
  return ctx.sessionProjections.register({
    key: 'dshLazyTools',
    stateVersion: 1,
    stateSchema: recordSchema.nullable(),
    init: () => null,
    apply(state, event) {
      const record = pluginRecordOf(event)
      if (record?.type !== RECORD_TYPE) return state
      const parsed = recordSchema.safeParse(record.data)
      return parsed.success ? parsed.data : null
    },
  })
}

export function stateFor(handle, session, configHash, inheritOnFork) {
  const state = handle.stateOf(session)
  if (state === null || state.configHash !== configHash || (!inheritOnFork && state.sessionId !== session.id)) {
    return { enabled: [], revision: 0 }
  }
  return { enabled: state.enabled, revision: state.revision }
}

export function commitState(session, configHash, enabled, revision) {
  appendPluginRecord(session, RECORD_TYPE, { version: 1, sessionId: session.id, configHash, enabled, revision })
}
