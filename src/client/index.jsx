import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const BRIDGE_BASE = 'api/dsh-lazy-tools'

async function callBridge(endpoint, body) {
  const response = await fetch(`${BRIDGE_BASE}/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? '{}' : JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || `HTTP ${response.status}`)
  }
  return data.value
}

function detectZh() {
  if (typeof document !== 'undefined') {
    const htmlLang = (document.documentElement?.lang || '').toLowerCase()
    if (htmlLang.startsWith('zh')) return true
    if (htmlLang.startsWith('en')) return false
  }
  if (typeof navigator !== 'undefined') {
    return String(navigator.language || '').toLowerCase().startsWith('zh')
  }
  return true
}

function formatTokens(chars) {
  const tok = Math.ceil((chars || 0) / 4)
  return tok >= 1000 ? `~${(tok / 1000).toFixed(1)}k tok` : `~${tok} tok`
}

function TriStateCheckbox({ checked, indeterminate, onChange, disabled, ariaLabel }) {
  const ref = useRef(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate && !checked)
  }, [checked, indeterminate])
  return (
    <input
      ref={ref}
      type="checkbox"
      className="dsh-lt-checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={e => onChange(e.target.checked)}
    />
  )
}

function LazyToolsConfigPanel() {
  const zh = useMemo(() => detectZh(), [])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [serverState, setServerState] = useState(null)

  const [draftLazy, setDraftLazy] = useState(() => new Set())
  const [draftStarters, setDraftStarters] = useState(() => new Set())
  const [query, setQuery] = useState('')
  const [expandedIds, setExpandedIds] = useState(() => new Set())

  const applyServerPayload = useCallback((value, syncDraft = true) => {
    setServerState(value)
    if (syncDraft) {
      setDraftLazy(new Set(value.lazyTools || []))
      setDraftStarters(new Set(value.starterTools || []))
      // Auto-expand small non-builtin groups initially
      const autoExpand = new Set()
      for (const cat of value.categories || []) {
        if (cat.kind !== 'builtin' && cat.tools.length <= 10) autoExpand.add(cat.id)
      }
      setExpandedIds(prev => (prev.size > 0 ? prev : autoExpand))
    }
  }, [])

  useEffect(() => {
    let alive = true
    setLoading(true)
    callBridge('state')
      .then(val => {
        if (!alive) return
        applyServerPayload(val, true)
        setError('')
      })
      .catch(err => {
        if (!alive) return
        setError(err.message || String(err))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [applyServerPayload])

  const isDirty = useMemo(() => {
    if (!serverState) return false
    const a = [...draftLazy].sort().join('\n')
    const b = [...(serverState.lazyTools || [])].sort().join('\n')
    if (a !== b) return true
    const sa = [...draftStarters].filter(x => draftLazy.has(x)).sort().join('\n')
    const sb = [...(serverState.starterTools || [])].filter(x => (serverState.lazyTools || []).includes(x)).sort().join('\n')
    return sa !== sb
  }, [draftLazy, draftStarters, serverState])

  const categories = serverState?.categories || []

  const liveMetrics = useMemo(() => {
    const allTools = categories.flatMap(c => c.tools)
    let savedChars = 0
    let lazyCount = 0
    for (const tool of allTools) {
      if (draftLazy.has(tool.name)) {
        lazyCount += 1
        savedChars += tool.schemaChars || 0
      }
    }
    return {
      totalTools: allTools.length,
      lazyCount,
      residentCount: Math.max(0, allTools.length - lazyCount),
      savedChars,
      savedTokens: Math.ceil(savedChars / 4),
    }
  }, [categories, draftLazy])

  const filteredCategories = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return categories
    return categories
      .map(cat => {
        const catMatches = cat.id.toLowerCase().includes(q)
          || cat.titleZh.toLowerCase().includes(q)
          || cat.titleEn.toLowerCase().includes(q)
        const tools = catMatches
          ? cat.tools
          : cat.tools.filter(t =>
            t.name.toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q))
        return tools.length > 0 ? { ...cat, tools } : null
      })
      .filter(Boolean)
  }, [categories, query])

  const toggleTool = (name, checked) => {
    setNotice('')
    setDraftLazy(prev => {
      const next = new Set(prev)
      if (checked) next.add(name)
      else next.delete(name)
      return next
    })
  }

  const toggleStarter = (name) => {
    setNotice('')
    setDraftStarters(prev => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const toggleGroup = (tools, checked) => {
    setNotice('')
    setDraftLazy(prev => {
      const next = new Set(prev)
      for (const tool of tools) {
        if (checked) next.add(tool.name)
        else next.delete(tool.name)
      }
      return next
    })
  }

  const selectAllNonBuiltin = (mcpOnly) => {
    setNotice('')
    setDraftLazy(() => {
      const next = new Set()
      for (const cat of categories) {
        if (mcpOnly ? cat.kind === 'mcp' : cat.kind !== 'builtin') {
          for (const tool of cat.tools) next.add(tool.name)
        }
      }
      return next
    })
  }

  const clearAll = () => {
    setNotice('')
    setDraftLazy(new Set())
    setDraftStarters(new Set())
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    setError('')
    setNotice('')
    try {
      const val = await callBridge('refresh')
      applyServerPayload(val, false)
      setNotice(zh ? `已刷新，当前共发现 ${val.summary?.totalTools ?? 0} 个现有工具` : `Refreshed (${val.summary?.totalTools ?? 0} tools found)`)
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setRefreshing(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const cleanLazy = [...draftLazy].sort()
      const cleanStarters = [...draftStarters].filter(x => draftLazy.has(x)).sort()
      const val = await callBridge('save', {
        lazyTools: cleanLazy,
        starterTools: cleanStarters,
      })
      applyServerPayload(val, true)
      setNotice(
        zh
          ? `已保存生效：已托管 ${cleanLazy.length} 个按需休眠工具（下一步请求起立即生效，无需重启）`
          : `Saved: ${cleanLazy.length} tools set to on-demand dormant mode (effective immediately on next step)`,
      )
    } catch (err) {
      setError(err.message || String(err))
    } finally {
      setSaving(false)
    }
  }

  const toggleExpand = id => {
    setExpandedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (loading) {
    return (
      <div className="dsh-lt-root">
        <div className="dsh-lt-muted">{zh ? '正在读取已安装工具目录...' : 'Loading installed tool inventory...'}</div>
      </div>
    )
  }

  const modeBadge = serverState?.mode === 'native'
    ? (zh ? '原生接口' : 'Native API')
    : (zh ? '免补丁拦截已就绪' : 'Zero-Patch Runtime Active')

  return (
    <div className="dsh-lt-root">
      <div className="dsh-lt-header">
        <div>
          <div className="dsh-lt-title">
            {zh ? '按需暴露工具勾选（勾选 = 默认休眠，模型需要时按需解锁）' : 'On-Demand Dormant Tool Selection (Checked = Dormant until needed)'}
            <span className="dsh-lt-badge">{modeBadge}</span>
          </div>
          <div className="dsh-lt-subtitle">
            {zh
              ? '默认全不勾选（不拦截任何工具）。勾选后的工具平时不向模型发送庞大 Schema，仅在任务需要时由 capabilities 工具解锁。'
              : 'Empty by default. Checked tools omit their schemas from requests until enabled via capabilities.'}
          </div>
        </div>
      </div>

      <div className="dsh-lt-stats">
        <div className="dsh-lt-stat">
          <span className="dsh-lt-stat-label">{zh ? '现有工具总数' : 'Discovered Tools'}</span>
          <span className="dsh-lt-stat-val">{liveMetrics.totalTools}</span>
        </div>
        <div className="dsh-lt-stat">
          <span className="dsh-lt-stat-label">{zh ? '已勾选休眠' : 'Checked (Dormant)'}</span>
          <span className="dsh-lt-stat-val dsh-lt-accent">{liveMetrics.lazyCount}</span>
        </div>
        <div className="dsh-lt-stat">
          <span className="dsh-lt-stat-label">{zh ? '常驻暴露' : 'Always Resident'}</span>
          <span className="dsh-lt-stat-val">{liveMetrics.residentCount}</span>
        </div>
        <div className="dsh-lt-stat">
          <span className="dsh-lt-stat-label">{zh ? '预计每轮节省' : 'Est. Schema Saved'}</span>
          <span className="dsh-lt-stat-val dsh-lt-accent">
            ~{liveMetrics.savedTokens.toLocaleString()} tok
            <span className="dsh-lt-stat-sub"> ({(liveMetrics.savedChars / 1024).toFixed(1)} KB)</span>
          </span>
        </div>
      </div>

      <div className="dsh-lt-toolbar">
        <input
          type="search"
          className="dsh-lt-search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={zh ? '搜索工具名称、MCP 服务或描述...' : 'Filter tools by name, MCP server, or description...'}
        />
        <div className="dsh-lt-actions">
          <button type="button" className="dsh-lt-btn" onClick={() => selectAllNonBuiltin(true)}>
            {zh ? '全选 MCP' : 'Select All MCP'}
          </button>
          <button type="button" className="dsh-lt-btn" onClick={() => selectAllNonBuiltin(false)}>
            {zh ? '全选非核心扩展' : 'Select All Extensions'}
          </button>
          <button type="button" className="dsh-lt-btn" onClick={clearAll}>
            {zh ? '清空勾选' : 'Clear All'}
          </button>
          <button type="button" className="dsh-lt-btn" disabled={refreshing} onClick={handleRefresh}>
            {refreshing ? (zh ? '刷新中...' : 'Refreshing...') : (zh ? '刷新工具' : 'Refresh')}
          </button>
          <button
            type="button"
            className={`dsh-lt-btn dsh-lt-btn-primary${isDirty ? ' dsh-lt-dirty' : ''}`}
            disabled={!isDirty || saving}
            onClick={handleSave}
          >
            {saving
              ? (zh ? '保存中...' : 'Saving...')
              : isDirty
                ? (zh ? '保存更改' : 'Save Changes')
                : (zh ? '已保存' : 'Saved')}
          </button>
        </div>
      </div>

      {error ? <div className="dsh-lt-alert dsh-lt-alert-err">{error}</div> : null}
      {notice ? <div className="dsh-lt-alert dsh-lt-alert-ok">{notice}</div> : null}

      {filteredCategories.length === 0 ? (
        <div className="dsh-lt-empty">
          {categories.length === 0
            ? (zh ? '暂未发现工具记录。可先打开任意对话让预设/MCP 工具完成首次注册，再点“刷新工具”。' : 'No tools discovered yet. Start a session to initialize MCP/preset tools, then click Refresh.')
            : (zh ? '没有匹配当前搜索词的工具。' : 'No tools match your filter.')}
        </div>
      ) : (
        <div className="dsh-lt-groups">
          {filteredCategories.map(cat => {
            const checkedInCat = cat.tools.filter(t => draftLazy.has(t.name)).length
            const allChecked = cat.tools.length > 0 && checkedInCat === cat.tools.length
            const partial = checkedInCat > 0 && !allChecked
            const expanded = query.trim().length > 0 || expandedIds.has(cat.id)
            return (
              <div key={cat.id} className="dsh-lt-group">
                <div className="dsh-lt-group-head">
                  <label className="dsh-lt-group-check">
                    <TriStateCheckbox
                      checked={allChecked}
                      indeterminate={partial}
                      ariaLabel={zh ? cat.titleZh : cat.titleEn}
                      onChange={checked => toggleGroup(cat.tools, checked)}
                    />
                    <span className="dsh-lt-group-title">{zh ? cat.titleZh : cat.titleEn}</span>
                  </label>
                  <div className="dsh-lt-group-meta">
                    <span className={`dsh-lt-count${checkedInCat > 0 ? ' dsh-lt-count-active' : ''}`}>
                      {zh ? `已勾选 ${checkedInCat} / ${cat.tools.length}` : `${checkedInCat} / ${cat.tools.length} checked`}
                    </span>
                    <span className="dsh-lt-tok">{formatTokens(cat.totalChars)}</span>
                    <button
                      type="button"
                      className="dsh-lt-expand"
                      onClick={() => toggleExpand(cat.id)}
                    >
                      {expanded ? (zh ? '收起 ▴' : 'Collapse ▴') : (zh ? '展开 ▾' : 'Expand ▾')}
                    </button>
                  </div>
                </div>
                {expanded ? (
                  <div className="dsh-lt-tool-list">
                    {cat.tools.map(tool => {
                      const isChecked = draftLazy.has(tool.name)
                      const isStarter = draftStarters.has(tool.name)
                      return (
                        <div key={tool.name} className={`dsh-lt-tool-row${isChecked ? ' dsh-lt-tool-checked' : ''}`}>
                          <label className="dsh-lt-tool-main">
                            <input
                              type="checkbox"
                              className="dsh-lt-checkbox"
                              checked={isChecked}
                              onChange={e => toggleTool(tool.name, e.target.checked)}
                            />
                            <div className="dsh-lt-tool-body">
                              <div className="dsh-lt-tool-line1">
                                <code className="dsh-lt-tool-name">{tool.name}</code>
                                <span className="dsh-lt-tok">{formatTokens(tool.schemaChars)}</span>
                              </div>
                              {tool.description ? (
                                <div className="dsh-lt-tool-desc">{tool.description}</div>
                              ) : null}
                            </div>
                          </label>
                          {isChecked ? (
                            <button
                              type="button"
                              className={`dsh-lt-starter${isStarter ? ' dsh-lt-starter-on' : ''}`}
                              title={zh ? '设为该组启用时的默认起始工具' : 'Pin as starter tool when enabling this group'}
                              onClick={() => toggleStarter(tool.name)}
                            >
                              {isStarter ? (zh ? '★ 起始' : '★ Starter') : (zh ? '☆ 起始' : '☆ Starter')}
                            </button>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export const inject = ['slots']

const PACKAGE_KEYS = ['@ymolic/dsh-lazy-tools', 'dsh-lazy-tools']

export function apply(ctx) {
  for (const pkgKey of PACKAGE_KEYS) {
    ctx.slots.inject('plugins.bundle.config', () =>
      ctx.slots.register(
        { name: 'plugins.bundle.config', key: pkgKey },
        slotProps => (slotProps?.view === 'summary' ? null : <LazyToolsConfigPanel />),
      ),
    )
    ctx.slots.inject('plugins.row.config', () =>
      ctx.slots.register(
        { name: 'plugins.row.config', key: `${pkgKey}#dsh-lazy-tools` },
        slotProps => (slotProps?.view === 'summary' ? null : <LazyToolsConfigPanel />),
      ),
    )
  }
}
