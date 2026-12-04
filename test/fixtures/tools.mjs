import { defineTool } from '@deepseek-ai/dsh-tools'
export const name = 'lazy-test-operations'
export const inject = ['tools', 'systemPrompt']
export function apply(ctx) {
  for (const toolName of ['read_local', 'mcp__demo__inspect', 'mcp__demo__deep', 'server_check']) {
    ctx.tools.register(defineTool({
      name: toolName, description: `Fixture ${toolName}`, parameters: {},
      output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
      async execute() { return `executed:${toolName}` },
    }))
  }
  ctx.systemPrompt.section({ name: 'mcp:demo', order: 3100, interpolate: false, text: 'Demo instructions {{literal}}.' })
}
