# Contributing to dsh-lazy-tools

Bug reports, documentation improvements, and focused pull requests are welcome in English or Simplified Chinese.

## Design invariants

Please preserve these core boundaries in every change:

1. **Zero-patch host compatibility**: `dsh-lazy-tools` must work out of the box on official DeepSeek Harness releases via `src/polyfill.mjs` while cleanly restoring original `ToolsService` descriptors on unload.
2. **No generic `invoke(name, args)` proxy**: Managed tools must always execute through DeepSeek Harness's native registry, validation, `tools/pre-execute` approvals, guards, and cancellation pipeline.
3. **Bounded context footprint**: Keep default catalog prompt text, `capabilities` schema descriptions, and `search` candidate payloads small and deterministic; when 0 tools are checked, inject 0 tools and 0 prompt sections.
4. **Zero machine-specific paths or secrets**: Never commit credentials, tokens, private hostnames, personal file paths, or raw session logs in code, tests, examples, or commit messages.

## Local verification

```sh
node scripts/link-harness.mjs /absolute/path/to/deepseek-harness
npm run build:client
npm run check
npm test
npm run pack:check
```

## Pull requests

- Keep each pull request focused on a single concern and include verification output in the PR description.
- Rebuild `lib/client.js` (`npm run build:client`) whenever `src/client/index.jsx` changes, and update both [`README.md`](README.md) and [`README.zh-CN.md`](README.zh-CN.md) when user-facing behavior changes.
- Contributions are licensed under the [MIT License](LICENSE).
