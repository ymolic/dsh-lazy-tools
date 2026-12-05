# dsh-lazy-tools

[![npm version](https://img.shields.io/npm/v/@ymolic/dsh-lazy-tools?style=flat-square)](https://www.npmjs.com/package/@ymolic/dsh-lazy-tools)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)
[![LINUX DO](https://img.shields.io/badge/LINUX%20DO-%E7%A4%BE%E5%8C%BA%E8%AE%A4%E5%8F%AF-000000?style=flat-square)](https://linux.do)

[English](README.md) | 简体中文

**零侵入免改源码**的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 会话级工具按需暴露插件，自带**插件详情页可视化工具勾选面板**。保留大型 MCP 服务与运维插件的安装状态，不再把数百个工具 schema 塞进每一次模型请求。

> [!NOTE]
> **官方原版 DSH（`>=0.2.2-rc.5 <0.2.3-0`）直接安装即用**——无需修改任何 DSH 核心源码，无需打补丁或本地重编译（基于官方 DSH `0.2.2-rc.5`、`@deepseek-ai/cordis` `~4.1.0` 与 Node.js `>=24.9.0` 验证）。当宿主尚未内置原生 `ToolsService.activationFilter()` 时，插件会自动通过引用计数在根 `ToolsService` 实例上挂载等价运行时过滤器，并在停用或卸载插件时完整还原。
>
> **包名说明**：官方发布包名为作用域包 **`@ymolic/dsh-lazy-tools`**（公共 npm 源上的无作用域同名裸包 `dsh-lazy-tools` 为第三方无关项目，请认准 `@ymolic/dsh-lazy-tools`）。

## 核心特性

- **官方原版零改动可用**：直接运行在官方发布的 DSH 客户端与 CLI 上。
- **默认全空 + 详情页可视化勾选**：初次安装默认**不勾选任何工具**（0 拦截、0 额外开销）；打开 **插件 → `dsh-lazy-tools`** 详情页即可浏览你当前已安装的现有工具（自动按 `MCP · <服务名>`、扩展插件、内置核心工具分组并显示预估 Token），按需勾选休眠。
- **开关与勾选即时生效**：在详情页点击「保存更改」或在插件列表切换启停开关后，下一步请求/新会话立即生效，无需重启 DSH。
- **完整保留原生执行与审批安全链**：解锁后的工具依然 100% 走 DSH 原生注册表、参数校验、`tools/pre-execute` 审批、沙箱权限与取消信号，不提供 `invoke(name, args)` 代理旁路。

## 实测省量参考

同时安装多个 MCP 服务（如逆向分析套件、GitHub 工具集、服务器运维工具）时，哪怕只发送一句无需任何工具的普通对话，首轮请求也会携带数百个工具定义：

| 指标 | 插件关闭（全量常驻） | 插件开启（勾选 257 个工具） | 变化 |
|---|---:|---:|---:|
| 暴露工具定义数量 | 316 | 60 | -256（-81.0%） |
| 工具定义 JSON 字符数 | 300,620 | 53,530 | -247,090（-82.2%） |
| 未缓存 `inputTokens`（同一问题、同为 0 缓存） | 61,922 | 17,740 | -44,182（-71.4%） |

*实际计费节省幅度取决于服务商真实 tokenizer 与缓存命中规则；会话中途切换启用集合会改变工具前缀，紧随其后的单轮请求缓存命中率可能变化，建议按任务阶段成组复用。*

## 安装与可视化配置

1. **安装 `@ymolic/dsh-lazy-tools` 到目标 DSH Profile**：

   ```sh
   dsh plugin --profile desktop add @ymolic/dsh-lazy-tools
   # 或从 GitHub / 本地目录安装：
   dsh plugin --profile desktop add github:ymolic/dsh-lazy-tools
   dsh plugin --profile desktop add link:/absolute/path/to/dsh-lazy-tools
   ```

2. **在 DSH「插件 → `dsh-lazy-tools`」详情页勾选工具**：
   - 默认状态下**勾选数为 0**，所有现有工具保持常驻，`capabilities` 自身也不会注入提示词。
   - 勾选需要按需休眠的 MCP 服务或单个工具（可选点击 `★ 起始` 指定启用该组时的默认起始工具），点击**保存更改**即可生效。
   - 随时关闭插件总开关即可一键恢复全部工具常驻暴露。

## 无界面 / 配置文件模式（可选）

若在无浏览器的 Headless 环境使用，仍支持通过内联 `groups` 或 `configFile` 静态配置（见 [`examples/capabilities.json`](examples/capabilities.json)）：

```yaml
- id: tool-lazy-capabilities
  name: '@ymolic/dsh-lazy-tools'
  config:
    configFile: /absolute/path/to/capabilities.json
```

## `capabilities` 工具动作

```js
capabilities({ action: 'status' })
capabilities({ action: 'enable', groups: ['mcp-github'] })
capabilities({ action: 'search', query: 'create pull request' })
capabilities({ action: 'enable', tools: ['mcp__github__create_pull_request'] })
capabilities({ action: 'disable', groups: ['mcp-github'] })
capabilities({ action: 'reset', expected_revision: 2 })
```

## 前后效果测量脚本

```sh
node scripts/session-metrics.mjs --root ~/.dsh/sessions
node scripts/session-metrics.mjs --config examples/capabilities.json /path/to/session.v4.jsonl.zstd
```

## 本地开发与测试

```sh
node scripts/link-harness.mjs /absolute/path/to/deepseek-harness
npm run build:client
npm run check
npm test
npm run pack:check
```

## 致谢与友链

- 感谢 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供开放、可扩展的 Agent 工程架构
- 感谢 [LINUX DO](https://linux.do) 社区提供真诚、友善、专业的技术交流平台

## 许可证

[MIT](LICENSE)
