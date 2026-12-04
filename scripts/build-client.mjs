#!/usr/bin/env node
/**
 * Bundle `src/client/index.jsx` into `lib/client.js` using DSH's client-module
 * wrapper `window.__ModuleLoader__.load({ id, factory(require) })`.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const ENTRY = resolve(ROOT, 'src/client/index.jsx')
const OUT = resolve(ROOT, 'lib/client.js')
const pkg = JSON.parse(await readFile(resolve(ROOT, 'package.json'), 'utf8'))

const req = createRequire(import.meta.url)
const esbuild = req('esbuild')

const CSS = `
.dsh-lt-root {
  margin: 12px 0 18px;
  padding: 16px;
  border-radius: 12px;
  border: 1px solid rgba(128, 128, 128, 0.22);
  background: rgba(128, 128, 128, 0.05);
  color: inherit;
  font-size: 13px;
  line-height: 1.5;
}
.dsh-lt-title {
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-lt-badge {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(16, 185, 129, 0.14);
  color: #10b981;
  border: 1px solid rgba(16, 185, 129, 0.3);
}
.dsh-lt-subtitle {
  margin-top: 4px;
  font-size: 12px;
  opacity: 0.72;
}
.dsh-lt-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 10px;
  margin-top: 14px;
}
.dsh-lt-stat {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid rgba(128, 128, 128, 0.18);
  background: rgba(128, 128, 128, 0.04);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-lt-stat-label {
  font-size: 11px;
  opacity: 0.68;
}
.dsh-lt-stat-val {
  font-size: 16px;
  font-weight: 600;
}
.dsh-lt-stat-sub {
  font-size: 11px;
  font-weight: 400;
  opacity: 0.75;
}
.dsh-lt-accent {
  color: #3b82f6;
}
.dsh-lt-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 14px;
}
.dsh-lt-search {
  flex: 1 1 220px;
  min-width: 180px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid rgba(128, 128, 128, 0.28);
  background: transparent;
  color: inherit;
  font-size: 13px;
  outline: none;
}
.dsh-lt-search:focus {
  border-color: #3b82f6;
}
.dsh-lt-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-lt-btn {
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid rgba(128, 128, 128, 0.28);
  background: rgba(128, 128, 128, 0.08);
  color: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: opacity 0.15s, background 0.15s;
}
.dsh-lt-btn:hover:not(:disabled) {
  background: rgba(128, 128, 128, 0.16);
}
.dsh-lt-btn:disabled {
  opacity: 0.48;
  cursor: default;
}
.dsh-lt-btn-primary.dsh-lt-dirty {
  background: #2563eb;
  border-color: #2563eb;
  color: #ffffff;
  font-weight: 600;
}
.dsh-lt-btn-primary.dsh-lt-dirty:hover:not(:disabled) {
  background: #1d4ed8;
}
.dsh-lt-alert {
  margin-top: 10px;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
}
.dsh-lt-alert-err {
  background: rgba(239, 68, 68, 0.14);
  border: 1px solid rgba(239, 68, 68, 0.35);
  color: #ef4444;
}
.dsh-lt-alert-ok {
  background: rgba(16, 185, 129, 0.13);
  border: 1px solid rgba(16, 185, 129, 0.32);
  color: #10b981;
}
.dsh-lt-groups {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}
.dsh-lt-group {
  border-radius: 9px;
  border: 1px solid rgba(128, 128, 128, 0.2);
  overflow: hidden;
}
.dsh-lt-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  background: rgba(128, 128, 128, 0.06);
}
.dsh-lt-group-check {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-weight: 600;
}
.dsh-lt-group-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}
.dsh-lt-count {
  opacity: 0.72;
}
.dsh-lt-count-active {
  color: #3b82f6;
  opacity: 1;
  font-weight: 600;
}
.dsh-lt-tok {
  font-size: 11px;
  opacity: 0.62;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.dsh-lt-expand {
  border: none;
  background: transparent;
  color: inherit;
  opacity: 0.75;
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
}
.dsh-lt-expand:hover {
  opacity: 1;
}
.dsh-lt-tool-list {
  max-height: 300px;
  overflow-y: auto;
  border-top: 1px solid rgba(128, 128, 128, 0.15);
}
.dsh-lt-tool-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 12px;
  border-bottom: 1px solid rgba(128, 128, 128, 0.1);
}
.dsh-lt-tool-row:last-child {
  border-bottom: none;
}
.dsh-lt-tool-checked {
  background: rgba(59, 130, 246, 0.05);
}
.dsh-lt-tool-main {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  flex: 1;
  min-width: 0;
  cursor: pointer;
}
.dsh-lt-checkbox {
  margin-top: 3px;
  cursor: pointer;
}
.dsh-lt-tool-body {
  min-width: 0;
  flex: 1;
}
.dsh-lt-tool-line1 {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-lt-tool-name {
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  word-break: break-all;
}
.dsh-lt-tool-desc {
  font-size: 11.5px;
  opacity: 0.68;
  margin-top: 2px;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.dsh-lt-starter {
  flex-shrink: 0;
  padding: 2px 7px;
  font-size: 11px;
  border-radius: 999px;
  border: 1px solid rgba(128, 128, 128, 0.25);
  background: transparent;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
}
.dsh-lt-starter-on {
  opacity: 1;
  border-color: rgba(245, 158, 11, 0.55);
  background: rgba(245, 158, 11, 0.14);
  color: #f59e0b;
}
.dsh-lt-empty, .dsh-lt-muted {
  margin-top: 12px;
  font-size: 12px;
  opacity: 0.7;
}
`.trim()

const built = await esbuild.build({
  entryPoints: [ENTRY],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis'],
  write: false,
})

const cjsBody = built.outputFiles[0].text
const output = `/**
 * ${pkg.name} — generated client module; source in src/client/index.jsx.
 */
window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    if (typeof document !== "undefined" && document.querySelector("style[data-dsh-lazy-tools]") === null) {
      var styleTag = document.createElement("style");
      styleTag.dataset.dshLazyTools = "";
      styleTag.textContent = ${JSON.stringify(CSS)};
      document.head.appendChild(styleTag);
    }
${cjsBody}
    return module.exports;
  },
});
`

await mkdir(dirname(OUT), { recursive: true })
await writeFile(OUT, output, 'utf8')
console.log(`Built lib/client.js (${output.length} bytes)`)
