# Security Policy

## Scope and security model

`dsh-lazy-tools` is a **token-visibility optimization**, not an authorization boundary or sandbox:

- Hiding a dormant tool omits its schema from un-enabled steps and rejects un-admitted calls as `UNKNOWN_TOOL`, but enabling a capability group never grants permission to mutate external systems.
- Authorization, user approvals (`tools/pre-execute`), and sandbox enforcement remain the responsibility of DeepSeek Harness and each underlying tool plugin.
- Session state records (`plugin:dsh-lazy-tools/state`) store exposure preferences only and must never be treated as authorization grants.

## Reporting a vulnerability

If you discover a filter bypass, cross-session state leak, prompt/schema injection vector, or credential exposure issue in `dsh-lazy-tools`, please report it privately through [GitHub Security Advisories](https://github.com/ymolic/dsh-lazy-tools/security/advisories/new) rather than opening a public issue.

Please include:

- The affected commit SHA and DeepSeek Harness version/commit;
- Minimal reproduction steps in an authorized test environment;
- Expected vs. actual behavior, with any sensitive tokens, paths, or session data removed.
