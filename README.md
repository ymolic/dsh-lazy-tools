# dsh-lazy-tools

[![npm version](https://img.shields.io/npm/v/@ymolic/dsh-lazy-tools?style=flat-square)](https://www.npmjs.com/package/@ymolic/dsh-lazy-tools)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)
[![LINUX DO](https://img.shields.io/badge/LINUX%20DO-Community-000000?style=flat-square)](https://linux.do)

English | [简体中文](README.zh-CN.md)

Zero-patch, session-scoped on-demand exposure of installed [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) tools—with a built-in **Plugin Detail Page visual tool picker**. Keep large MCP servers and operational plugins installed without sending hundreds of tool schemas on every model request.

> [!NOTE]
> **Works out of the box on official DeepSeek Harness (`>=0.2.2-rc.5 <0.2.3-0`)** — no core source modifications or custom builds required (verified on official DSH `0.2.2-rc.5`, `@deepseek-ai/cordis` `~4.1.0`, and Node.js `>=24.9.0`). On hosts that do not yet provide a native `ToolsService.activationFilter()`, `@ymolic/dsh-lazy-tools` automatically attaches a ref-counted runtime filter on `ToolsService` and cleanly restores it when disabled or uninstalled.
>
> **Package name note**: Always install the scoped package **`@ymolic/dsh-lazy-tools`** (the unscoped `dsh-lazy-tools` package on npm is an unrelated third-party project).

## Highlights

- **Zero-patch & safe**: Works directly on official DeepSeek Harness releases without modifying DSH source code.
- **Empty by default + visual tool picker**: Fresh installations intercept **0 tools** until you check the tools or MCP groups you want to make dormant on the **Plugins → `dsh-lazy-tools`** detail page.
- **Instant toggle & hot save**: Saving checked tools or flipping the bundle switch in the **Plugins** page takes effect immediately on the next step/session without restarting DSH.
- **Native execution & approvals preserved**: Unlocked tools still run through Harness's native registry, schema validation, `tools/pre-execute` approvals, sandbox policies, and cancellation pipeline—no generic `invoke(name, args)` proxy bypass.

## Real-world impact

When several MCP integrations (reverse-engineering suites, GitHub tools, server ops plugins) are installed together, every first turn can carry hundreds of tool schemas even for a trivial prompt:

| Metric | Plugin Off (All Resident) | Plugin On (257 Tools Checked) | Delta |
|---|---:|---:|---:|
| Exposed tool definitions | 316 | 60 | -256 (-81.0%) |
| Tool schema JSON payload | 300,620 chars | 53,530 chars | -247,090 chars (-82.2%) |
| Uncached `inputTokens` (same prompt, 0 cache) | 61,922 | 17,740 | -44,182 (-71.4%) |

*Actual billing savings depend on your provider's tokenizer and prompt-cache hit rate; changing enabled tool sets mid-session alters the tool prefix for the step immediately following a mutation.*

## Installation & visual setup

1. **Install `@ymolic/dsh-lazy-tools` into your DSH profile**:

   ```sh
   dsh plugin --profile desktop add @ymolic/dsh-lazy-tools
   # or from GitHub / a local clone:
   dsh plugin --profile desktop add github:ymolic/dsh-lazy-tools
   dsh plugin --profile desktop add link:/absolute/path/to/dsh-lazy-tools
   ```

2. **Open Plugins → `dsh-lazy-tools` in DSH**:
   - By default, **0 tools are checked** (all tools remain resident and `capabilities` itself stays hidden).
   - Check entire MCP servers (e.g. `MCP · github`, `MCP · rea`) or individual extension tools, optionally star `★ Starter` tools, and click **Save Changes**.
   - Flip the bundle switch **Off** anytime to immediately restore full resident tool exposure.

## Headless / preset configuration (optional)

For headless profiles or explicit preset-scoped configurations without the UI, pass `groups` inline or via `configFile` (see [`examples/capabilities.json`](examples/capabilities.json)):

```yaml
- id: tool-lazy-capabilities
  name: '@ymolic/dsh-lazy-tools'
  config:
    configFile: /absolute/path/to/capabilities.json
```

## `capabilities` tool actions

```js
capabilities({ action: 'status' })
capabilities({ action: 'enable', groups: ['mcp-github'] })
capabilities({ action: 'search', query: 'create pull request' })
capabilities({ action: 'enable', tools: ['mcp__github__create_pull_request'] })
capabilities({ action: 'disable', groups: ['mcp-github'] })
capabilities({ action: 'reset', expected_revision: 2 })
```

## Measuring before/after impact

```sh
node scripts/session-metrics.mjs --root ~/.dsh/sessions
node scripts/session-metrics.mjs --config examples/capabilities.json /path/to/session.v4.jsonl.zstd
```

## Development & testing

```sh
node scripts/link-harness.mjs /absolute/path/to/deepseek-harness
npm run build:client
npm run check
npm test
npm run pack:check
```

## Acknowledgements

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) for its extensible plugin architecture
- [LINUX DO](https://linux.do) community for an open, friendly technical exchange space

## License

[MIT](LICENSE)
