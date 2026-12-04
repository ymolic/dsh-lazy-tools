/**
 * @ymolic/dsh-lazy-tools — generated client module; source in src/client/index.jsx.
 */
window.__ModuleLoader__.load({
  id: "@ymolic/dsh-lazy-tools",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    if (typeof document !== "undefined" && document.querySelector("style[data-dsh-lazy-tools]") === null) {
      var styleTag = document.createElement("style");
      styleTag.dataset.dshLazyTools = "";
      styleTag.textContent = ".dsh-lt-root {\n  margin: 12px 0 18px;\n  padding: 16px;\n  border-radius: 12px;\n  border: 1px solid rgba(128, 128, 128, 0.22);\n  background: rgba(128, 128, 128, 0.05);\n  color: inherit;\n  font-size: 13px;\n  line-height: 1.5;\n}\n.dsh-lt-title {\n  font-size: 14px;\n  font-weight: 600;\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  flex-wrap: wrap;\n}\n.dsh-lt-badge {\n  font-size: 11px;\n  font-weight: 500;\n  padding: 2px 8px;\n  border-radius: 999px;\n  background: rgba(16, 185, 129, 0.14);\n  color: #10b981;\n  border: 1px solid rgba(16, 185, 129, 0.3);\n}\n.dsh-lt-subtitle {\n  margin-top: 4px;\n  font-size: 12px;\n  opacity: 0.72;\n}\n.dsh-lt-stats {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));\n  gap: 10px;\n  margin-top: 14px;\n}\n.dsh-lt-stat {\n  padding: 10px 12px;\n  border-radius: 8px;\n  border: 1px solid rgba(128, 128, 128, 0.18);\n  background: rgba(128, 128, 128, 0.04);\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n.dsh-lt-stat-label {\n  font-size: 11px;\n  opacity: 0.68;\n}\n.dsh-lt-stat-val {\n  font-size: 16px;\n  font-weight: 600;\n}\n.dsh-lt-stat-sub {\n  font-size: 11px;\n  font-weight: 400;\n  opacity: 0.75;\n}\n.dsh-lt-accent {\n  color: #3b82f6;\n}\n.dsh-lt-toolbar {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px;\n  align-items: center;\n  margin-top: 14px;\n}\n.dsh-lt-search {\n  flex: 1 1 220px;\n  min-width: 180px;\n  padding: 6px 10px;\n  border-radius: 8px;\n  border: 1px solid rgba(128, 128, 128, 0.28);\n  background: transparent;\n  color: inherit;\n  font-size: 13px;\n  outline: none;\n}\n.dsh-lt-search:focus {\n  border-color: #3b82f6;\n}\n.dsh-lt-actions {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n}\n.dsh-lt-btn {\n  padding: 5px 10px;\n  border-radius: 7px;\n  border: 1px solid rgba(128, 128, 128, 0.28);\n  background: rgba(128, 128, 128, 0.08);\n  color: inherit;\n  font-size: 12px;\n  cursor: pointer;\n  transition: opacity 0.15s, background 0.15s;\n}\n.dsh-lt-btn:hover:not(:disabled) {\n  background: rgba(128, 128, 128, 0.16);\n}\n.dsh-lt-btn:disabled {\n  opacity: 0.48;\n  cursor: default;\n}\n.dsh-lt-btn-primary.dsh-lt-dirty {\n  background: #2563eb;\n  border-color: #2563eb;\n  color: #ffffff;\n  font-weight: 600;\n}\n.dsh-lt-btn-primary.dsh-lt-dirty:hover:not(:disabled) {\n  background: #1d4ed8;\n}\n.dsh-lt-alert {\n  margin-top: 10px;\n  padding: 8px 12px;\n  border-radius: 8px;\n  font-size: 12px;\n}\n.dsh-lt-alert-err {\n  background: rgba(239, 68, 68, 0.14);\n  border: 1px solid rgba(239, 68, 68, 0.35);\n  color: #ef4444;\n}\n.dsh-lt-alert-ok {\n  background: rgba(16, 185, 129, 0.13);\n  border: 1px solid rgba(16, 185, 129, 0.32);\n  color: #10b981;\n}\n.dsh-lt-groups {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  margin-top: 14px;\n}\n.dsh-lt-group {\n  border-radius: 9px;\n  border: 1px solid rgba(128, 128, 128, 0.2);\n  overflow: hidden;\n}\n.dsh-lt-group-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  padding: 9px 12px;\n  background: rgba(128, 128, 128, 0.06);\n}\n.dsh-lt-group-check {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  cursor: pointer;\n  font-weight: 600;\n}\n.dsh-lt-group-meta {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  font-size: 12px;\n}\n.dsh-lt-count {\n  opacity: 0.72;\n}\n.dsh-lt-count-active {\n  color: #3b82f6;\n  opacity: 1;\n  font-weight: 600;\n}\n.dsh-lt-tok {\n  font-size: 11px;\n  opacity: 0.62;\n  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\n}\n.dsh-lt-expand {\n  border: none;\n  background: transparent;\n  color: inherit;\n  opacity: 0.75;\n  font-size: 12px;\n  cursor: pointer;\n  padding: 2px 6px;\n}\n.dsh-lt-expand:hover {\n  opacity: 1;\n}\n.dsh-lt-tool-list {\n  max-height: 300px;\n  overflow-y: auto;\n  border-top: 1px solid rgba(128, 128, 128, 0.15);\n}\n.dsh-lt-tool-row {\n  display: flex;\n  align-items: flex-start;\n  justify-content: space-between;\n  gap: 10px;\n  padding: 7px 12px;\n  border-bottom: 1px solid rgba(128, 128, 128, 0.1);\n}\n.dsh-lt-tool-row:last-child {\n  border-bottom: none;\n}\n.dsh-lt-tool-checked {\n  background: rgba(59, 130, 246, 0.05);\n}\n.dsh-lt-tool-main {\n  display: flex;\n  align-items: flex-start;\n  gap: 8px;\n  flex: 1;\n  min-width: 0;\n  cursor: pointer;\n}\n.dsh-lt-checkbox {\n  margin-top: 3px;\n  cursor: pointer;\n}\n.dsh-lt-tool-body {\n  min-width: 0;\n  flex: 1;\n}\n.dsh-lt-tool-line1 {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  flex-wrap: wrap;\n}\n.dsh-lt-tool-name {\n  font-size: 12px;\n  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\n  word-break: break-all;\n}\n.dsh-lt-tool-desc {\n  font-size: 11.5px;\n  opacity: 0.68;\n  margin-top: 2px;\n  display: -webkit-box;\n  -webkit-line-clamp: 2;\n  -webkit-box-orient: vertical;\n  overflow: hidden;\n}\n.dsh-lt-starter {\n  flex-shrink: 0;\n  padding: 2px 7px;\n  font-size: 11px;\n  border-radius: 999px;\n  border: 1px solid rgba(128, 128, 128, 0.25);\n  background: transparent;\n  color: inherit;\n  opacity: 0.7;\n  cursor: pointer;\n}\n.dsh-lt-starter-on {\n  opacity: 1;\n  border-color: rgba(245, 158, 11, 0.55);\n  background: rgba(245, 158, 11, 0.14);\n  color: #f59e0b;\n}\n.dsh-lt-empty, .dsh-lt-muted {\n  margin-top: 12px;\n  font-size: 12px;\n  opacity: 0.7;\n}";
      document.head.appendChild(styleTag);
    }
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.jsx
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);
var import_react = __toESM(require("react"), 1);
var import_jsx_runtime = require("react/jsx-runtime");
var BRIDGE_BASE = "api/dsh-lazy-tools";
async function callBridge(endpoint, body) {
  const response = await fetch(`${BRIDGE_BASE}/${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === void 0 ? "{}" : JSON.stringify(body)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `HTTP ${response.status}`);
  }
  return data.value;
}
function detectZh() {
  if (typeof document !== "undefined") {
    const htmlLang = (document.documentElement?.lang || "").toLowerCase();
    if (htmlLang.startsWith("zh")) return true;
    if (htmlLang.startsWith("en")) return false;
  }
  if (typeof navigator !== "undefined") {
    return String(navigator.language || "").toLowerCase().startsWith("zh");
  }
  return true;
}
function formatTokens(chars) {
  const tok = Math.ceil((chars || 0) / 4);
  return tok >= 1e3 ? `~${(tok / 1e3).toFixed(1)}k tok` : `~${tok} tok`;
}
function TriStateCheckbox({ checked, indeterminate, onChange, disabled, ariaLabel }) {
  const ref = (0, import_react.useRef)(null);
  (0, import_react.useEffect)(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate && !checked);
  }, [checked, indeterminate]);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
    "input",
    {
      ref,
      type: "checkbox",
      className: "dsh-lt-checkbox",
      checked,
      disabled,
      "aria-label": ariaLabel,
      onChange: (e) => onChange(e.target.checked)
    }
  );
}
function LazyToolsConfigPanel() {
  const zh = (0, import_react.useMemo)(() => detectZh(), []);
  const [loading, setLoading] = (0, import_react.useState)(true);
  const [saving, setSaving] = (0, import_react.useState)(false);
  const [refreshing, setRefreshing] = (0, import_react.useState)(false);
  const [error, setError] = (0, import_react.useState)("");
  const [notice, setNotice] = (0, import_react.useState)("");
  const [serverState, setServerState] = (0, import_react.useState)(null);
  const [draftLazy, setDraftLazy] = (0, import_react.useState)(() => /* @__PURE__ */ new Set());
  const [draftStarters, setDraftStarters] = (0, import_react.useState)(() => /* @__PURE__ */ new Set());
  const [query, setQuery] = (0, import_react.useState)("");
  const [expandedIds, setExpandedIds] = (0, import_react.useState)(() => /* @__PURE__ */ new Set());
  const applyServerPayload = (0, import_react.useCallback)((value, syncDraft = true) => {
    setServerState(value);
    if (syncDraft) {
      setDraftLazy(new Set(value.lazyTools || []));
      setDraftStarters(new Set(value.starterTools || []));
      const autoExpand = /* @__PURE__ */ new Set();
      for (const cat of value.categories || []) {
        if (cat.kind !== "builtin" && cat.tools.length <= 10) autoExpand.add(cat.id);
      }
      setExpandedIds((prev) => prev.size > 0 ? prev : autoExpand);
    }
  }, []);
  (0, import_react.useEffect)(() => {
    let alive = true;
    setLoading(true);
    callBridge("state").then((val) => {
      if (!alive) return;
      applyServerPayload(val, true);
      setError("");
    }).catch((err) => {
      if (!alive) return;
      setError(err.message || String(err));
    }).finally(() => {
      if (alive) setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [applyServerPayload]);
  const isDirty = (0, import_react.useMemo)(() => {
    if (!serverState) return false;
    const a = [...draftLazy].sort().join("\n");
    const b = [...serverState.lazyTools || []].sort().join("\n");
    if (a !== b) return true;
    const sa = [...draftStarters].filter((x) => draftLazy.has(x)).sort().join("\n");
    const sb = [...serverState.starterTools || []].filter((x) => (serverState.lazyTools || []).includes(x)).sort().join("\n");
    return sa !== sb;
  }, [draftLazy, draftStarters, serverState]);
  const categories = serverState?.categories || [];
  const liveMetrics = (0, import_react.useMemo)(() => {
    const allTools = categories.flatMap((c) => c.tools);
    let savedChars = 0;
    let lazyCount = 0;
    for (const tool of allTools) {
      if (draftLazy.has(tool.name)) {
        lazyCount += 1;
        savedChars += tool.schemaChars || 0;
      }
    }
    return {
      totalTools: allTools.length,
      lazyCount,
      residentCount: Math.max(0, allTools.length - lazyCount),
      savedChars,
      savedTokens: Math.ceil(savedChars / 4)
    };
  }, [categories, draftLazy]);
  const filteredCategories = (0, import_react.useMemo)(() => {
    const q = query.trim().toLowerCase();
    if (!q) return categories;
    return categories.map((cat) => {
      const catMatches = cat.id.toLowerCase().includes(q) || cat.titleZh.toLowerCase().includes(q) || cat.titleEn.toLowerCase().includes(q);
      const tools = catMatches ? cat.tools : cat.tools.filter((t) => t.name.toLowerCase().includes(q) || (t.description || "").toLowerCase().includes(q));
      return tools.length > 0 ? { ...cat, tools } : null;
    }).filter(Boolean);
  }, [categories, query]);
  const toggleTool = (name, checked) => {
    setNotice("");
    setDraftLazy((prev) => {
      const next = new Set(prev);
      if (checked) next.add(name);
      else next.delete(name);
      return next;
    });
  };
  const toggleStarter = (name) => {
    setNotice("");
    setDraftStarters((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
  const toggleGroup = (tools, checked) => {
    setNotice("");
    setDraftLazy((prev) => {
      const next = new Set(prev);
      for (const tool of tools) {
        if (checked) next.add(tool.name);
        else next.delete(tool.name);
      }
      return next;
    });
  };
  const selectAllNonBuiltin = (mcpOnly) => {
    setNotice("");
    setDraftLazy(() => {
      const next = /* @__PURE__ */ new Set();
      for (const cat of categories) {
        if (mcpOnly ? cat.kind === "mcp" : cat.kind !== "builtin") {
          for (const tool of cat.tools) next.add(tool.name);
        }
      }
      return next;
    });
  };
  const clearAll = () => {
    setNotice("");
    setDraftLazy(/* @__PURE__ */ new Set());
    setDraftStarters(/* @__PURE__ */ new Set());
  };
  const handleRefresh = async () => {
    setRefreshing(true);
    setError("");
    setNotice("");
    try {
      const val = await callBridge("refresh");
      applyServerPayload(val, false);
      setNotice(zh ? `\u5DF2\u5237\u65B0\uFF0C\u5F53\u524D\u5171\u53D1\u73B0 ${val.summary?.totalTools ?? 0} \u4E2A\u73B0\u6709\u5DE5\u5177` : `Refreshed (${val.summary?.totalTools ?? 0} tools found)`);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setRefreshing(false);
    }
  };
  const handleSave = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const cleanLazy = [...draftLazy].sort();
      const cleanStarters = [...draftStarters].filter((x) => draftLazy.has(x)).sort();
      const val = await callBridge("save", {
        lazyTools: cleanLazy,
        starterTools: cleanStarters
      });
      applyServerPayload(val, true);
      setNotice(
        zh ? `\u5DF2\u4FDD\u5B58\u751F\u6548\uFF1A\u5DF2\u6258\u7BA1 ${cleanLazy.length} \u4E2A\u6309\u9700\u4F11\u7720\u5DE5\u5177\uFF08\u4E0B\u4E00\u6B65\u8BF7\u6C42\u8D77\u7ACB\u5373\u751F\u6548\uFF0C\u65E0\u9700\u91CD\u542F\uFF09` : `Saved: ${cleanLazy.length} tools set to on-demand dormant mode (effective immediately on next step)`
      );
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setSaving(false);
    }
  };
  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  if (loading) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-root", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-muted", children: zh ? "\u6B63\u5728\u8BFB\u53D6\u5DF2\u5B89\u88C5\u5DE5\u5177\u76EE\u5F55..." : "Loading installed tool inventory..." }) });
  }
  const modeBadge = serverState?.mode === "native" ? zh ? "\u539F\u751F\u63A5\u53E3" : "Native API" : zh ? "\u514D\u8865\u4E01\u62E6\u622A\u5DF2\u5C31\u7EEA" : "Zero-Patch Runtime Active";
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-root", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-header", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-title", children: [
        zh ? "\u6309\u9700\u66B4\u9732\u5DE5\u5177\u52FE\u9009\uFF08\u52FE\u9009 = \u9ED8\u8BA4\u4F11\u7720\uFF0C\u6A21\u578B\u9700\u8981\u65F6\u6309\u9700\u89E3\u9501\uFF09" : "On-Demand Dormant Tool Selection (Checked = Dormant until needed)",
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-badge", children: modeBadge })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-subtitle", children: zh ? "\u9ED8\u8BA4\u5168\u4E0D\u52FE\u9009\uFF08\u4E0D\u62E6\u622A\u4EFB\u4F55\u5DE5\u5177\uFF09\u3002\u52FE\u9009\u540E\u7684\u5DE5\u5177\u5E73\u65F6\u4E0D\u5411\u6A21\u578B\u53D1\u9001\u5E9E\u5927 Schema\uFF0C\u4EC5\u5728\u4EFB\u52A1\u9700\u8981\u65F6\u7531 capabilities \u5DE5\u5177\u89E3\u9501\u3002" : "Empty by default. Checked tools omit their schemas from requests until enabled via capabilities." })
    ] }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-stats", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-stat", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-stat-label", children: zh ? "\u73B0\u6709\u5DE5\u5177\u603B\u6570" : "Discovered Tools" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-stat-val", children: liveMetrics.totalTools })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-stat", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-stat-label", children: zh ? "\u5DF2\u52FE\u9009\u4F11\u7720" : "Checked (Dormant)" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-stat-val dsh-lt-accent", children: liveMetrics.lazyCount })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-stat", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-stat-label", children: zh ? "\u5E38\u9A7B\u66B4\u9732" : "Always Resident" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-stat-val", children: liveMetrics.residentCount })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-stat", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-stat-label", children: zh ? "\u9884\u8BA1\u6BCF\u8F6E\u8282\u7701" : "Est. Schema Saved" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dsh-lt-stat-val dsh-lt-accent", children: [
          "~",
          liveMetrics.savedTokens.toLocaleString(),
          " tok",
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dsh-lt-stat-sub", children: [
            " (",
            (liveMetrics.savedChars / 1024).toFixed(1),
            " KB)"
          ] })
        ] })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-toolbar", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "input",
        {
          type: "search",
          className: "dsh-lt-search",
          value: query,
          onChange: (e) => setQuery(e.target.value),
          placeholder: zh ? "\u641C\u7D22\u5DE5\u5177\u540D\u79F0\u3001MCP \u670D\u52A1\u6216\u63CF\u8FF0..." : "Filter tools by name, MCP server, or description..."
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-actions", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-lt-btn", onClick: () => selectAllNonBuiltin(true), children: zh ? "\u5168\u9009 MCP" : "Select All MCP" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-lt-btn", onClick: () => selectAllNonBuiltin(false), children: zh ? "\u5168\u9009\u975E\u6838\u5FC3\u6269\u5C55" : "Select All Extensions" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-lt-btn", onClick: clearAll, children: zh ? "\u6E05\u7A7A\u52FE\u9009" : "Clear All" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-lt-btn", disabled: refreshing, onClick: handleRefresh, children: refreshing ? zh ? "\u5237\u65B0\u4E2D..." : "Refreshing..." : zh ? "\u5237\u65B0\u5DE5\u5177" : "Refresh" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "button",
          {
            type: "button",
            className: `dsh-lt-btn dsh-lt-btn-primary${isDirty ? " dsh-lt-dirty" : ""}`,
            disabled: !isDirty || saving,
            onClick: handleSave,
            children: saving ? zh ? "\u4FDD\u5B58\u4E2D..." : "Saving..." : isDirty ? zh ? "\u4FDD\u5B58\u66F4\u6539" : "Save Changes" : zh ? "\u5DF2\u4FDD\u5B58" : "Saved"
          }
        )
      ] })
    ] }),
    error ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-alert dsh-lt-alert-err", children: error }) : null,
    notice ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-alert dsh-lt-alert-ok", children: notice }) : null,
    filteredCategories.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-empty", children: categories.length === 0 ? zh ? "\u6682\u672A\u53D1\u73B0\u5DE5\u5177\u8BB0\u5F55\u3002\u53EF\u5148\u6253\u5F00\u4EFB\u610F\u5BF9\u8BDD\u8BA9\u9884\u8BBE/MCP \u5DE5\u5177\u5B8C\u6210\u9996\u6B21\u6CE8\u518C\uFF0C\u518D\u70B9\u201C\u5237\u65B0\u5DE5\u5177\u201D\u3002" : "No tools discovered yet. Start a session to initialize MCP/preset tools, then click Refresh." : zh ? "\u6CA1\u6709\u5339\u914D\u5F53\u524D\u641C\u7D22\u8BCD\u7684\u5DE5\u5177\u3002" : "No tools match your filter." }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-groups", children: filteredCategories.map((cat) => {
      const checkedInCat = cat.tools.filter((t) => draftLazy.has(t.name)).length;
      const allChecked = cat.tools.length > 0 && checkedInCat === cat.tools.length;
      const partial = checkedInCat > 0 && !allChecked;
      const expanded = query.trim().length > 0 || expandedIds.has(cat.id);
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-group", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-group-head", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dsh-lt-group-check", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              TriStateCheckbox,
              {
                checked: allChecked,
                indeterminate: partial,
                ariaLabel: zh ? cat.titleZh : cat.titleEn,
                onChange: (checked) => toggleGroup(cat.tools, checked)
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-group-title", children: zh ? cat.titleZh : cat.titleEn })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-group-meta", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `dsh-lt-count${checkedInCat > 0 ? " dsh-lt-count-active" : ""}`, children: zh ? `\u5DF2\u52FE\u9009 ${checkedInCat} / ${cat.tools.length}` : `${checkedInCat} / ${cat.tools.length} checked` }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-tok", children: formatTokens(cat.totalChars) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "button",
              {
                type: "button",
                className: "dsh-lt-expand",
                onClick: () => toggleExpand(cat.id),
                children: expanded ? zh ? "\u6536\u8D77 \u25B4" : "Collapse \u25B4" : zh ? "\u5C55\u5F00 \u25BE" : "Expand \u25BE"
              }
            )
          ] })
        ] }),
        expanded ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-tool-list", children: cat.tools.map((tool) => {
          const isChecked = draftLazy.has(tool.name);
          const isStarter = draftStarters.has(tool.name);
          return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: `dsh-lt-tool-row${isChecked ? " dsh-lt-tool-checked" : ""}`, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "dsh-lt-tool-main", children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "input",
                {
                  type: "checkbox",
                  className: "dsh-lt-checkbox",
                  checked: isChecked,
                  onChange: (e) => toggleTool(tool.name, e.target.checked)
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-tool-body", children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "dsh-lt-tool-line1", children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("code", { className: "dsh-lt-tool-name", children: tool.name }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "dsh-lt-tok", children: formatTokens(tool.schemaChars) })
                ] }),
                tool.description ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "dsh-lt-tool-desc", children: tool.description }) : null
              ] })
            ] }),
            isChecked ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "button",
              {
                type: "button",
                className: `dsh-lt-starter${isStarter ? " dsh-lt-starter-on" : ""}`,
                title: zh ? "\u8BBE\u4E3A\u8BE5\u7EC4\u542F\u7528\u65F6\u7684\u9ED8\u8BA4\u8D77\u59CB\u5DE5\u5177" : "Pin as starter tool when enabling this group",
                onClick: () => toggleStarter(tool.name),
                children: isStarter ? zh ? "\u2605 \u8D77\u59CB" : "\u2605 Starter" : zh ? "\u2606 \u8D77\u59CB" : "\u2606 Starter"
              }
            ) : null
          ] }, tool.name);
        }) }) : null
      ] }, cat.id);
    }) })
  ] });
}
var inject = ["slots"];
var PACKAGE_KEYS = ["@ymolic/dsh-lazy-tools", "dsh-lazy-tools"];
function apply(ctx) {
  for (const pkgKey of PACKAGE_KEYS) {
    ctx.slots.inject(
      "plugins.bundle.config",
      () => ctx.slots.register(
        { name: "plugins.bundle.config", key: pkgKey },
        (slotProps) => slotProps?.view === "summary" ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LazyToolsConfigPanel, {})
      )
    );
    ctx.slots.inject(
      "plugins.row.config",
      () => ctx.slots.register(
        { name: "plugins.row.config", key: `${pkgKey}#dsh-lazy-tools` },
        (slotProps) => slotProps?.view === "summary" ? null : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(LazyToolsConfigPanel, {})
      )
    );
  }
}

    return module.exports;
  },
});
