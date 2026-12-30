import { useEffect, useMemo, useRef, useState } from "react"
import { Columns2, LayoutGrid, List, Moon, Search, Sun } from "lucide-react"
import {
  api,
  groupsOf,
  nodeSparkHistory,
  speedHistory,
  useNodes,
  type Me,
  type Node,
} from "@/lib/api"
import { defaultConfig, loadConfig, type ThemeConfig } from "@/lib/config"
import {
  baseOf,
  bytes,
  cycleLabel,
  deployed,
  expiresIn,
  expiryLabel,
  money,
  nodeUsedTraffic,
  offlineAgo,
  osShort,
  percent,
  rate,
  sinceSeen,
} from "@/lib/format"
import { Flag } from "@/components/Flag"
import { Sparkline } from "@/components/Charts"
import { NodeDetail } from "@/components/NodeDetail"
import { Select } from "@/components/Select"
import { FullBleedMap, groupRegions, NodeGlobe } from "@/components/NodeGlobe"
import { StatsTicker } from "@/components/StatsTicker"

type ViewMode = "cards" | "table" | "split"
type Accent = "zinc" | "blue" | "emerald" | "amber"
type SortKey = "default" | "cpu" | "mem" | "disk" | "rate" | "traffic" | "expiry"

const ACCENTS: { id: Accent; label: string }[] = [
  { id: "zinc", label: "锌灰" },
  { id: "blue", label: "晴蓝" },
  { id: "emerald", label: "翠绿" },
  { id: "amber", label: "琥珀" },
]

const levelCls = (pct: number) => (pct >= 80 ? "bad" : pct >= 60 ? "warn" : "")

function parseNodeRoute(pathname: string): number | null {
  const m = /^\/node\/(\d+)\/?$/.exec(pathname)
  return m ? Number(m[1]) : null
}

function memSpecText(node: Node): string {
  if (node.cpu_cores <= 0 && node.mem_total <= 0) return ""
  const gb = node.mem_total / 1024 ** 3
  const mem = gb >= 0.9 ? `${Math.round(gb * 10) / 10}G` : `${Math.round(node.mem_total / 1024 ** 2)}M`
  return `${node.cpu_cores}C${mem}`
}

export default function App() {
  const { nodes, error, closed, conn } = useNodes()
  const [me, setMe] = useState<Me>({})
  const [cfg, setCfg] = useState<ThemeConfig>(defaultConfig)

  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      const saved = localStorage.getItem("nexus.theme")
      if (saved === "dark" || saved === "light") return saved
    } catch { /* ignore */ }
    return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  })

  const [accent, setAccent] = useState<Accent>(() => {
    try {
      const saved = localStorage.getItem("nexus.accent") as Accent | null
      if (saved && ACCENTS.some((a) => a.id === saved)) return saved
    } catch { /* ignore */ }
    return "emerald"
  })

  const [view, setView] = useState<ViewMode>(() => {
    try {
      const saved = localStorage.getItem("nexus.view") as ViewMode | null
      if (saved === "cards" || saved === "table" || saved === "split") return saved
    } catch { /* ignore */ }
    return "cards"
  })

  // null = 全部; "" = 未分组; 其他字符串 = 具体分组名（与任意分组名完全隔离）
  const [activeGroup, setActiveGroup] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [sortKey, setSortKey] = useState<SortKey>("default")
  const [sortDir, setSortDir] = useState<1 | -1>(-1)
  const [selectedId, setSelectedId] = useState<number | null>(() => parseNodeRoute(location.pathname))
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => parseNodeRoute(location.pathname) !== null)
  const [globeFocusCode, setGlobeFocusCode] = useState<string | null>(null)

  const searchRef = useRef<HTMLInputElement>(null)
  const drawerScrollRef = useRef<HTMLDivElement>(null)
  const splitMainRef = useRef<HTMLDivElement>(null)

  // 启动时并行拉取 /api/me 与主题设置
  useEffect(() => {
    api<Me>("/me")
      .then((data) => {
        setMe(data)
        const siteTitle = data.title || data.site_name
        if (siteTitle) document.title = siteTitle
      })
      .catch(() => { /* 静默兼容 */ })

    loadConfig().then((loaded) => {
      setCfg(loaded)
      try {
        if (!localStorage.getItem("nexus.view")) setView(loaded.default_view)
        if (!localStorage.getItem("nexus.accent")) setAccent(loaded.default_accent)
      } catch {
        setView(loaded.default_view)
        setAccent(loaded.default_accent)
      }
    })
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme)
    try { localStorage.setItem("nexus.theme", theme) } catch { /* ignore */ }
  }, [theme])

  useEffect(() => {
    document.documentElement.setAttribute("data-accent", accent)
    try { localStorage.setItem("nexus.accent", accent) } catch { /* ignore */ }
  }, [accent])

  useEffect(() => {
    const onPop = () => {
      const id = parseNodeRoute(location.pathname)
      setSelectedId(id)
      setDrawerOpen(id !== null && view !== "split")
    }
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [view])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drawerOpen) closeDrawer()
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  useEffect(() => {
    if (!drawerOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = prev
    }
  }, [drawerOpen])

  const openNode = (id: number) => {
    setSelectedId(id)
    if (location.pathname !== `/node/${id}`) {
      history.pushState(null, "", `/node/${id}`)
    }
    if (view === "split") {
      if (splitMainRef.current && splitMainRef.current.getBoundingClientRect().top < 64) {
        splitMainRef.current.scrollIntoView({ behavior: "smooth", block: "start" })
      }
    } else {
      setDrawerOpen(true)
      requestAnimationFrame(() => {
        if (drawerScrollRef.current) drawerScrollRef.current.scrollTop = 0
      })
    }
  }

  const closeDrawer = () => {
    setDrawerOpen(false)
    if (parseNodeRoute(location.pathname) !== null) {
      history.pushState(null, "", "/")
    }
  }

  const switchView = (next: ViewMode) => {
    setView(next)
    try { localStorage.setItem("nexus.view", next) } catch { /* ignore */ }
    if (next === "split") setDrawerOpen(false)
  }

  const allNodes = nodes ?? []
  const namedGroups = useMemo(() => groupsOf(allNodes), [allNodes])
  const hasUngrouped = useMemo(() => allNodes.some((n) => !(n.group ?? "")), [allNodes])
  const showGroupBar = namedGroups.length > 0

  // 分组过滤后的节点（汇总卡片严格跟随当前分组计算）
  const groupNodes = useMemo(() => {
    if (activeGroup === null) return allNodes
    if (activeGroup === "") return allNodes.filter((n) => !(n.group ?? ""))
    return allNodes.filter((n) => n.group === activeGroup)
  }, [allNodes, activeGroup])

  // 搜索与排序
  const visibleNodes = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = groupNodes.filter((n) => {
      if (!q) return true
      const hay = `${n.name} ${n.os} ${n.group ?? ""} ${n.country} ${n.public_remark ?? ""}`.toLowerCase()
      return hay.includes(q)
    })
    const copy = [...filtered]
    copy.sort((a, b) => {
      if (sortKey === "default") return a.sort - b.sort || a.id - b.id
      let diff = 0
      if (sortKey === "cpu") diff = (b.metrics?.cpu ?? -1) - (a.metrics?.cpu ?? -1)
      else if (sortKey === "mem") {
        const am = a.metrics ? percent(a.metrics.mem_used, a.metrics.mem_total) : -1
        const bm = b.metrics ? percent(b.metrics.mem_used, b.metrics.mem_total) : -1
        diff = bm - am
      } else if (sortKey === "disk") {
        const ad = a.metrics ? percent(a.metrics.disk_used, a.metrics.disk_total) : -1
        const bd = b.metrics ? percent(b.metrics.disk_used, b.metrics.disk_total) : -1
        diff = bd - ad
      } else if (sortKey === "rate") {
        const ar = a.metrics ? a.metrics.net_rx + a.metrics.net_tx : -1
        const br = b.metrics ? b.metrics.net_rx + b.metrics.net_tx : -1
        diff = br - ar
      } else if (sortKey === "traffic") {
        diff = nodeUsedTraffic(b) - nodeUsedTraffic(a)
      } else if (sortKey === "expiry") {
        const ae = expiresIn(a) ?? 999999
        const be = expiresIn(b) ?? 999999
        diff = ae - be
      }
      return sortDir === -1 ? diff : -diff
    })
    return copy
  }, [groupNodes, search, sortKey, sortDir])

  // 集群/当前分组汇总统计（跨节点总流量统一按 1024 进制）
  const stats = useMemo(() => {
    const online = groupNodes.filter((n) => n.online).length
    const offline = groupNodes.filter((n) => !n.online && deployed(n)).length
    const pending = groupNodes.filter((n) => !n.online && !deployed(n)).length
    let rx = 0, tx = 0, monthSum = 0, daySum = 0
    let busiest: Node | null = null
    for (const n of groupNodes) {
      monthSum += nodeUsedTraffic(n)
      daySum += (n.day_rx ?? 0) + (n.day_tx ?? 0)
      if (n.online && n.metrics) {
        rx += n.metrics.net_rx
        tx += n.metrics.net_tx
        if (!busiest || n.metrics.cpu > (busiest.metrics?.cpu ?? -1)) busiest = n
      }
    }
    const capped = groupNodes.filter((n) => n.traffic_limit > 0)
    const capUsed = capped.reduce((s, n) => s + nodeUsedTraffic(n), 0)
    const capTotal = capped.reduce((s, n) => s + n.traffic_limit, 0)
    return {
      total: groupNodes.length,
      online,
      offline,
      pending,
      rx,
      tx,
      monthSum,
      daySum,
      busiest,
      capCount: capped.length,
      capPct: capTotal > 0 ? percent(capUsed, capTotal) : 0,
    }
  }, [groupNodes])

  const regions = useMemo(() => groupRegions(groupNodes), [groupNodes])

  const siteTitle = me.title || me.site_name || "Monitor"
  const activeNode = allNodes.find((n) => n.id === selectedId) ?? visibleNodes[0] ?? null
  const fleetSpark = (speedHistory.get(activeGroup) ?? []).map((p) => p.rx + p.tx)

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <button
            className="brand"
            onClick={() => {
              closeDrawer()
              setActiveGroup(null)
              setSearch("")
              window.scrollTo({ top: 0, behavior: "smooth" })
            }}
          >
            <img className="brand-logo" src="/favicon.svg" alt="" />
            <h1>{siteTitle}</h1>
          </button>

          <div className="topbar-actions">
            <span className={`live-badge ${conn === "polling" ? "polling" : conn === "error" ? "error" : ""}`}>
              <i className="live-dot" />
              {conn === "live" ? "实时推送" : conn === "polling" ? "轮询更新" : conn === "error" ? "连接受限" : "连接中…"}
            </span>

            <div className="accent-picker" role="group" aria-label="强调色">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  className={`swatch s-${a.id} ${accent === a.id ? "active" : ""}`}
                  title={a.label}
                  aria-label={a.label}
                  onClick={() => setAccent(a.id)}
                />
              ))}
            </div>

            <button
              className="icon-btn"
              title={theme === "dark" ? "切换为浅色" : "切换为深色"}
              aria-label="切换深浅色"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
        </div>
      </header>

      <main className="container">
        {cfg.notice.trim() !== "" && (
          <div className="notice-banner" role="note">{cfg.notice}</div>
        )}

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            {closed && (
              <a href="/admin" style={{ marginLeft: "auto", color: "inherit", textDecoration: "underline" }}>
                前往登录
              </a>
            )}
          </div>
        )}

        {/* Overview Hero: Open editorial telemetry + Interactive 3D Globe */}
        {cfg.show_summary && nodes && (() => {
          const onlinePct = stats.total ? `${Math.round((stats.online / stats.total) * 100)}%` : "—"
          const onlineStatus =
            stats.offline > 0
              ? `${stats.offline} 台离线`
              : stats.pending > 0
                ? `${stats.pending} 台未接入`
                : "全部在线"

          const mobileTickerItems = [
            {
              key: "online",
              content: (
                <>
                  <span className="t-label">
                    {activeGroup === null ? "节点在线率" : activeGroup === "" ? "未分组在线" : `${activeGroup}在线`}
                  </span>
                  <div className="t-val mono">
                    {stats.online}
                    <span className="t-slash"> / {stats.total}</span>
                  </div>
                  <span className="t-sub" style={{ color: stats.offline > 0 ? "var(--status-bad)" : "var(--status-ok)" }}>
                    <i className="t-dot" style={{ background: stats.offline > 0 ? "var(--status-bad)" : "var(--status-ok)" }} />
                    {onlineStatus} · {onlinePct}
                  </span>
                </>
              ),
            },
            {
              key: "bw",
              content: (
                <>
                  <span className="t-label">实时聚合带宽</span>
                  <div className="t-val mono">{rate(stats.rx + stats.tx)}</div>
                  <span className="t-sub mono">
                    <span className="arrow-down">↓ {rate(stats.rx)}</span>
                    <span style={{ opacity: 0.4 }}>·</span>
                    <span className="arrow-up">↑ {rate(stats.tx)}</span>
                  </span>
                </>
              ),
            },
            {
              key: "traffic",
              content: (
                <>
                  <span className="t-label">本月累计流量</span>
                  <div className="t-val mono">{bytes(stats.monthSum)}</div>
                  <span className="t-sub mono">
                    今日 {bytes(stats.daySum)}
                    {stats.capCount > 0 ? ` · 配额 ${stats.capPct.toFixed(1)}%` : ""}
                  </span>
                </>
              ),
            },
            {
              key: "busy",
              content: (
                <>
                  <span className="t-label">当前最忙节点</span>
                  <div className="t-val mono">
                    {stats.busiest?.metrics ? `${stats.busiest.metrics.cpu.toFixed(1)}%` : "—"}
                  </div>
                  <span className="t-sub" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {stats.busiest ? stats.busiest.name : "等待上报"}
                  </span>
                </>
              ),
            },
          ]

          const isFullBleed = cfg.map_style !== "globe"
          const activeRegionObj = globeFocusCode ? regions.find((r) => r.code === globeFocusCode) : null
          const toggleRegionFocus = (code: string | null) => {
            setGlobeFocusCode((prev) => (code === null || prev === code ? null : code))
          }

          return (
            <section
              className={`overview-hero ${isFullBleed ? "is-fullbleed-map" : ""}`}
              aria-label="汇总概览与节点分布"
            >
              {isFullBleed ? (
                <>
                  <div className="overview-stage">
                    <FullBleedMap
                      regions={regions}
                      themeKey={`${theme}-${accent}`}
                      focusCode={globeFocusCode}
                      style={cfg.map_style === "dot" ? "dot" : "flat"}
                      onSelectRegion={(reg) => {
                        if (!reg) {
                          setGlobeFocusCode(null)
                          return
                        }
                        toggleRegionFocus(reg.code)
                      }}
                    />
                    <div className="map-edge-blur" aria-hidden="true" />
                    <div className="map-edge-scrim" aria-hidden="true" />

                    <div className="overview-stage-content">
                      <div className="overview-left">
                        <div className="hero-primary-row">
                          <div className="hero-lead-metric">
                            <span className="hero-eyebrow">
                              {activeGroup === null ? "节点在线" : activeGroup === "" ? "未分组在线" : `${activeGroup}在线`}
                              <em className="hero-pct mono">{onlinePct}</em>
                            </span>
                            <div className="hero-big-num mono">
                              {stats.online}
                              <span className="hero-big-total"> / {stats.total}</span>
                            </div>
                            <span className="hero-status" style={{ color: stats.offline > 0 ? "var(--status-bad)" : "var(--status-ok)" }}>
                              <i className="t-dot" style={{ background: stats.offline > 0 ? "var(--status-bad)" : "var(--status-ok)" }} />
                              {onlineStatus}
                            </span>
                          </div>

                          <div className="hero-divider-v" aria-hidden="true" />

                          <div className="hero-bw-block">
                            <div className="hero-bw-head">
                              <span className="hero-eyebrow">实时聚合带宽</span>
                              <span className="hero-bw-split mono">
                                <b className="arrow-down">↓ {rate(stats.rx)}</b>
                                <b className="arrow-up">↑ {rate(stats.tx)}</b>
                              </span>
                            </div>
                            <div className="hero-mid-num mono">{rate(stats.rx + stats.tx)}</div>
                            <div className="hero-spark">
                              <Sparkline values={fleetSpark} color="var(--accent)" height={24} />
                            </div>
                          </div>
                        </div>

                        <div className="hero-divider-h" aria-hidden="true" />

                        <div className="hero-meta-strip">
                          <div className="hero-meta-cell">
                            <span className="hero-eyebrow">本月流量</span>
                            <strong className="hero-meta-val mono">{bytes(stats.monthSum)}</strong>
                            {stats.capCount > 0 ? (
                              <div className="hero-meta-quota">
                                <div className="mini-progress" style={{ height: 3 }}>
                                  <i className={levelCls(stats.capPct)} style={{ width: `${Math.max(4, Math.min(100, stats.capPct))}%` }} />
                                </div>
                                <span className="mono">{stats.capPct.toFixed(1)}%</span>
                              </div>
                            ) : (
                              <span className="hero-meta-sub">跨节点 1024 进制</span>
                            )}
                          </div>

                          <div className="hero-meta-cell">
                            <span className="hero-eyebrow">今日流量</span>
                            <strong className="hero-meta-val mono">{bytes(stats.daySum)}</strong>
                            <span className="hero-meta-sub">实时累计</span>
                          </div>

                          <div className="hero-meta-cell">
                            <span className="hero-eyebrow">最忙节点</span>
                            <strong className="hero-meta-val mono">
                              {stats.busiest?.metrics ? `${stats.busiest.metrics.cpu.toFixed(1)}%` : "—"}
                            </strong>
                            <span className="hero-meta-sub" title={stats.busiest?.name ?? ""}>
                              {stats.busiest ? stats.busiest.name : "暂无数据"}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="overview-stats-mobile">
                        <StatsTicker items={mobileTickerItems} />
                      </div>

                      <button
                        type="button"
                        className="map-focus-pill"
                        onClick={() => setGlobeFocusCode(null)}
                        title={activeRegionObj ? "点击重置为全球视角" : "全球节点在线汇总"}
                      >
                        <span
                          className="globe-pin-dot"
                          style={{
                            background:
                              (activeRegionObj ? activeRegionObj.online < activeRegionObj.count : stats.offline > 0)
                                ? "var(--status-bad)"
                                : "var(--accent)",
                          }}
                        />
                        <span>{activeRegionObj ? activeRegionObj.label : "全球"}</span>
                        <strong className="mono">
                          {activeRegionObj
                            ? `${activeRegionObj.online}/${activeRegionObj.count}`
                            : `${stats.online}/${stats.total}`}
                        </strong>
                      </button>
                    </div>
                  </div>

                  {regions.length > 0 && (
                    <div className="overview-regions-bar" aria-label="地区分布">
                      <button
                        type="button"
                        className={`region-chip ${globeFocusCode === null ? "active" : ""}`}
                        onClick={() => toggleRegionFocus(null)}
                      >
                        <span>全球</span>
                        <strong className="mono">{stats.total}</strong>
                      </button>
                      {regions.map((r) => (
                        <button
                          key={r.code}
                          type="button"
                          className={`region-chip ${globeFocusCode === r.code ? "active" : ""}`}
                          onClick={() => toggleRegionFocus(r.code)}
                        >
                          <Flag code={r.code} />
                          <span>{r.label}</span>
                          <strong className="mono">{r.count}</strong>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="overview-ambient" aria-hidden="true" />
                  <div className="overview-top">
                    {/* Desktop Open Editorial Layout (Zero nested boxes) */}
                    <div className="overview-left">
                      <div className="hero-primary-row">
                        <div className="hero-lead-metric">
                          <span className="hero-eyebrow">
                            {activeGroup === null ? "节点在线" : activeGroup === "" ? "未分组在线" : `${activeGroup}在线`}
                            <em className="hero-pct mono">{onlinePct}</em>
                          </span>
                          <div className="hero-big-num mono">
                            {stats.online}
                            <span className="hero-big-total"> / {stats.total}</span>
                          </div>
                          <span className="hero-status" style={{ color: stats.offline > 0 ? "var(--status-bad)" : "var(--status-ok)" }}>
                            <i className="t-dot" style={{ background: stats.offline > 0 ? "var(--status-bad)" : "var(--status-ok)" }} />
                            {onlineStatus}
                          </span>
                        </div>

                        <div className="hero-divider-v" aria-hidden="true" />

                        <div className="hero-bw-block">
                          <div className="hero-bw-head">
                            <span className="hero-eyebrow">实时聚合带宽</span>
                            <span className="hero-bw-split mono">
                              <b className="arrow-down">↓ {rate(stats.rx)}</b>
                              <b className="arrow-up">↑ {rate(stats.tx)}</b>
                            </span>
                          </div>
                          <div className="hero-mid-num mono">{rate(stats.rx + stats.tx)}</div>
                          <div className="hero-spark">
                            <Sparkline values={fleetSpark} color="var(--accent)" height={24} />
                          </div>
                        </div>
                      </div>

                      <div className="hero-divider-h" aria-hidden="true" />

                      <div className="hero-meta-strip">
                        <div className="hero-meta-cell">
                          <span className="hero-eyebrow">本月流量</span>
                          <strong className="hero-meta-val mono">{bytes(stats.monthSum)}</strong>
                          {stats.capCount > 0 ? (
                            <div className="hero-meta-quota">
                              <div className="mini-progress" style={{ height: 3 }}>
                                <i className={levelCls(stats.capPct)} style={{ width: `${Math.max(4, Math.min(100, stats.capPct))}%` }} />
                              </div>
                              <span className="mono">{stats.capPct.toFixed(1)}%</span>
                            </div>
                          ) : (
                            <span className="hero-meta-sub">跨节点 1024 进制</span>
                          )}
                        </div>

                        <div className="hero-meta-cell">
                          <span className="hero-eyebrow">今日流量</span>
                          <strong className="hero-meta-val mono">{bytes(stats.daySum)}</strong>
                          <span className="hero-meta-sub">实时累计</span>
                        </div>

                        <div className="hero-meta-cell">
                          <span className="hero-eyebrow">最忙节点</span>
                          <strong className="hero-meta-val mono">
                            {stats.busiest?.metrics ? `${stats.busiest.metrics.cpu.toFixed(1)}%` : "—"}
                          </strong>
                          <span className="hero-meta-sub" title={stats.busiest?.name ?? ""}>
                            {stats.busiest ? stats.busiest.name : "暂无数据"}
                          </span>
                        </div>
                      </div>

                      {regions.length > 0 && (
                        <div className="overview-regions desktop-regions" aria-label="地区分布">
                          {regions.map((r) => (
                            <button
                              key={r.code}
                              type="button"
                              className={`region-chip ${globeFocusCode === r.code ? "active" : ""}`}
                              onClick={() => setGlobeFocusCode(r.code)}
                            >
                              <Flag code={r.code} />
                              <span>{r.label}</span>
                              <strong className="mono">{r.count}</strong>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Mobile Borderless Single-Focus Rolling Readout */}
                    <div className="overview-stats-mobile">
                      <StatsTicker items={mobileTickerItems} />
                    </div>

                    {/* Right Interactive 3D Globe */}
                    <div className="overview-globe-col map-mode-globe">
                      <NodeGlobe
                        regions={regions}
                        themeKey={`${theme}-${accent}`}
                        focusCode={globeFocusCode}
                        style="globe"
                        onSelectRegion={(reg) => {
                          setGlobeFocusCode(reg.code)
                          if (reg.nodeIds.length === 1) {
                            openNode(reg.nodeIds[0])
                          } else {
                            setSearch(reg.code)
                          }
                        }}
                      />
                    </div>
                  </div>

                  {regions.length > 0 && (
                    <div className="overview-regions mobile-regions" aria-label="地区分布">
                      {regions.map((r) => (
                        <button
                          key={r.code}
                          type="button"
                          className={`region-chip ${globeFocusCode === r.code ? "active" : ""}`}
                          onClick={() => setGlobeFocusCode(r.code)}
                        >
                          <Flag code={r.code} />
                          <span>{r.label}</span>
                          <strong className="mono">{r.count}</strong>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          )
        })()}

        {/* Toolbar: Group Tabs + Search / Sort / View Switcher */}
        <section className="toolbar" aria-label="筛选与视图">
          {showGroupBar ? (
            <div className="tab-strip" role="tablist">
              <button
                className={`group-tab ${activeGroup === null ? "active" : ""}`}
                onClick={() => setActiveGroup(null)}
                role="tab"
              >
                全部<span className="tab-count">{allNodes.length}</span>
              </button>
              {namedGroups.map((g) => (
                <button
                  key={g}
                  className={`group-tab ${activeGroup === g ? "active" : ""}`}
                  onClick={() => setActiveGroup(g)}
                  role="tab"
                >
                  {g}<span className="tab-count">{allNodes.filter((n) => n.group === g).length}</span>
                </button>
              ))}
              {hasUngrouped && (
                <button
                  className={`group-tab ${activeGroup === "" ? "active" : ""}`}
                  onClick={() => setActiveGroup("")}
                  role="tab"
                >
                  未分组<span className="tab-count">{allNodes.filter((n) => !(n.group ?? "")).length}</span>
                </button>
              )}
            </div>
          ) : (
            <div style={{ fontSize: 12.5, color: "var(--text-muted)" }} className="mono">
              共 {visibleNodes.length} 台节点
            </div>
          )}

          <div className="toolbar-right">
            <div className="search-wrap">
              <Search size={14} />
              <input
                ref={searchRef}
                className="search-input"
                type="text"
                placeholder="搜索节点 / 系统 / 地区"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <span className="search-kbd">/</span>
            </div>

            <Select<SortKey>
              value={sortKey}
              ariaLabel="排序方式"
              onChange={(next) => {
                setSortKey(next)
                setSortDir(-1)
              }}
              options={[
                { value: "default", label: "默认排序" },
                { value: "cpu", label: "CPU 占用" },
                { value: "mem", label: "内存占用" },
                { value: "disk", label: "磁盘占用" },
                { value: "rate", label: "实时速率" },
                { value: "traffic", label: "月流量" },
                { value: "expiry", label: "到期时间" },
              ]}
            />

            <div className="view-switch" role="group" aria-label="布局视图">
              <button className={`view-btn ${view === "cards" ? "active" : ""}`} onClick={() => switchView("cards")} title="卡片总览">
                <LayoutGrid size={14} /><span className="lbl">卡片</span>
              </button>
              <button className={`view-btn ${view === "table" ? "active" : ""}`} onClick={() => switchView("table")} title="对比表格">
                <List size={14} /><span className="lbl">表格</span>
              </button>
              <button className={`view-btn ${view === "split" ? "active" : ""}`} onClick={() => switchView("split")} title="分栏观测">
                <Columns2 size={14} /><span className="lbl">分栏</span>
              </button>
            </div>
          </div>
        </section>

        {/* Main View */}
        {!nodes ? (
          <div className="empty-state">{closed ? "公开状态页已关闭，需要登录后查看。" : "正在加载节点状态…"}</div>
        ) : visibleNodes.length === 0 ? (
          <div className="empty-state">没有匹配的节点，请调整分组或搜索关键词。</div>
        ) : view === "cards" ? (
          <section className="cards-grid" style={{ ["--cols" as string]: cfg.columns }}>
            {visibleNodes.map((n) => {
              const m = n.metrics
              const isDep = deployed(n)
              const base = baseOf(n)
              const used = nodeUsedTraffic(n)
              const qPct = n.traffic_limit > 0 ? percent(used, n.traffic_limit) : 0
              const memPct = m ? percent(m.mem_used, m.mem_total) : 0
              const diskPct = m ? percent(m.disk_used, m.disk_total) : 0
              const exp = expiryLabel(expiresIn(n))
              const spark = nodeSparkHistory.get(n.id) ?? []

              return (
                <button
                  key={n.id}
                  className={`node-card ${n.online ? "" : "offline"}`}
                  onClick={() => openNode(n.id)}
                >
                  <div className="nc-head">
                    <div className="nc-title-wrap">
                      <Flag code={n.country} />
                      <div style={{ minWidth: 0 }}>
                        <div className="nc-name">{n.name}</div>
                        <div className="nc-meta">
                          {[osShort(n.os), n.virt?.toUpperCase(), memSpecText(n), n.group].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                    </div>
                    {n.online ? (
                      <span className={`status-pill ${m ? "" : "warn"}`}>
                        <i className="dot" />
                        {m ? "在线" : "待上报"}
                      </span>
                    ) : (
                      <span className={`status-pill ${isDep ? "bad" : "muted"}`}>
                        <i className="dot" />
                        {isDep ? offlineAgo(sinceSeen(n)) : "未接入"}
                      </span>
                    )}
                  </div>

                  {cfg.show_remark && n.public_remark && (
                    <div className="nc-remark" title={n.public_remark}>{n.public_remark}</div>
                  )}

                  {m ? (
                    <>
                      <div className="nc-metrics">
                        <div className="metric-cell">
                          <div className="metric-label"><span>CPU</span><strong>{m.cpu.toFixed(1)}%</strong></div>
                          <div className="mini-progress"><i className={levelCls(m.cpu)} style={{ width: `${Math.min(100, m.cpu)}%` }} /></div>
                        </div>
                        <div className="metric-cell">
                          <div className="metric-label"><span>内存</span><strong>{memPct.toFixed(0)}%</strong></div>
                          <div className="mini-progress"><i className={levelCls(memPct)} style={{ width: `${Math.min(100, memPct)}%` }} /></div>
                        </div>
                        <div className="metric-cell">
                          <div className="metric-label"><span>磁盘</span><strong>{diskPct.toFixed(0)}%</strong></div>
                          <div className="mini-progress"><i className={levelCls(diskPct)} style={{ width: `${Math.min(100, diskPct)}%` }} /></div>
                        </div>
                      </div>

                      <div className="nc-net-row">
                        <div className="nc-speeds">
                          <span><b className="arrow-down">↓</b> {rate(m.net_rx)}</span>
                          <span><b className="arrow-up">↑</b> {rate(m.net_tx)}</span>
                        </div>
                        <div className="nc-spark">
                          <Sparkline values={spark} />
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className="nc-empty-mid">
                      {!n.online && !isDep ? "尚未安装或接入 Agent" : !n.online ? "节点当前离线，暂无实时数据" : "已连接，等待首次指标上报…"}
                    </div>
                  )}

                  <div className="nc-foot">
                    <div className="nc-line">
                      <span>月流量</span>
                      <span className="mono">
                        {bytes(used, undefined, base)}
                        {n.traffic_limit > 0 ? ` / ${bytes(n.traffic_limit, undefined, base)}` : " (∞)"}
                      </span>
                    </div>
                    <div className="mini-progress" style={{ height: 3.5, opacity: n.traffic_limit > 0 ? 1 : 0.32 }}>
                      <i className={levelCls(qPct)} style={{ width: n.traffic_limit > 0 ? `${Math.max(2, Math.min(100, qPct))}%` : "0%" }} />
                    </div>
                    <div className="nc-line">
                      <span style={{ color: exp.tone === "bad" ? "var(--status-bad)" : exp.tone === "warn" ? "var(--status-warn)" : undefined }} className="mono">
                        {exp.text}
                      </span>
                      {cfg.show_price && n.price > 0 && (
                        <span className="mono">{money(n.price, n.currency)}/{cycleLabel(n.billing_cycle)}</span>
                      )}
                    </div>
                  </div>
                </button>
              )
            })}
          </section>
        ) : view === "table" ? (
          <div className="table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th onClick={() => { setSortKey("default"); setSortDir((d) => (d === 1 ? -1 : 1)) }}>节点</th>
                  <th>状态</th>
                  <th>分组</th>
                  <th onClick={() => { setSortKey("cpu"); setSortDir((d) => (sortKey === "cpu" && d === -1 ? 1 : -1)) }}>CPU</th>
                  <th onClick={() => { setSortKey("mem"); setSortDir((d) => (sortKey === "mem" && d === -1 ? 1 : -1)) }}>内存</th>
                  <th onClick={() => { setSortKey("disk"); setSortDir((d) => (sortKey === "disk" && d === -1 ? 1 : -1)) }}>磁盘</th>
                  <th>负载 (1m)</th>
                  <th onClick={() => { setSortKey("rate"); setSortDir((d) => (sortKey === "rate" && d === -1 ? 1 : -1)) }}>实时速率</th>
                  <th onClick={() => { setSortKey("traffic"); setSortDir((d) => (sortKey === "traffic" && d === -1 ? 1 : -1)) }}>月流量</th>
                  <th onClick={() => { setSortKey("expiry"); setSortDir((d) => (sortKey === "expiry" && d === -1 ? 1 : -1)) }}>到期</th>
                </tr>
              </thead>
              <tbody>
                {visibleNodes.map((n) => {
                  const m = n.metrics
                  const base = baseOf(n)
                  const used = nodeUsedTraffic(n)
                  const memPct = m ? percent(m.mem_used, m.mem_total) : 0
                  const diskPct = m ? percent(m.disk_used, m.disk_total) : 0
                  const exp = expiryLabel(expiresIn(n))
                  const isDep = deployed(n)
                  return (
                    <tr key={n.id} onClick={() => openNode(n.id)}>
                      <td>
                        <div className="nc-title-wrap">
                          <Flag code={n.country} />
                          <div>
                            <div style={{ fontWeight: 600 }}>{n.name}</div>
                            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{osShort(n.os)} {memSpecText(n)}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={`status-pill ${n.online ? (m ? "" : "warn") : isDep ? "bad" : "muted"}`}>
                          <i className="dot" />
                          {n.online ? (m ? "在线" : "待上报") : isDep ? offlineAgo(sinceSeen(n)) : "未接入"}
                        </span>
                      </td>
                      <td>{n.group ? <span className="tag">{n.group}</span> : <span style={{ color: "var(--text-muted)" }}>—</span>}</td>
                      <td className="td-bar">
                        {m ? (
                          <>
                            <div className="mono" style={{ fontSize: 11.5 }}>{m.cpu.toFixed(1)}%</div>
                            <div className="mini-progress"><i className={levelCls(m.cpu)} style={{ width: `${Math.min(100, m.cpu)}%` }} /></div>
                          </>
                        ) : "—"}
                      </td>
                      <td className="td-bar">
                        {m ? (
                          <>
                            <div className="mono" style={{ fontSize: 11.5 }}>{memPct.toFixed(1)}%</div>
                            <div className="mini-progress"><i className={levelCls(memPct)} style={{ width: `${Math.min(100, memPct)}%` }} /></div>
                          </>
                        ) : "—"}
                      </td>
                      <td className="td-bar">
                        {m ? (
                          <>
                            <div className="mono" style={{ fontSize: 11.5 }}>{diskPct.toFixed(1)}%</div>
                            <div className="mini-progress"><i className={levelCls(diskPct)} style={{ width: `${Math.min(100, diskPct)}%` }} /></div>
                          </>
                        ) : "—"}
                      </td>
                      <td className="mono">{m ? m.load[0].toFixed(2) : "—"}</td>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        {m ? (<><span className="arrow-down">↓{rate(m.net_rx)}</span> <span className="arrow-up">↑{rate(m.net_tx)}</span></>) : "—"}
                      </td>
                      <td className="mono">
                        {bytes(used, undefined, base)}
                        {n.traffic_limit > 0 ? ` / ${bytes(n.traffic_limit, undefined, base)}` : " (∞)"}
                      </td>
                      <td className="mono" style={{ color: exp.tone === "bad" ? "var(--status-bad)" : exp.tone === "warn" ? "var(--status-warn)" : undefined }}>
                        {exp.text}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="split-layout">
            <aside className="split-sidebar" aria-label="节点列表">
              {visibleNodes.map((n) => {
                const m = n.metrics
                const active = activeNode?.id === n.id
                return (
                  <button key={n.id} className={`split-item ${active ? "active" : ""}`} onClick={() => openNode(n.id)}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <span className="nc-title-wrap">
                        <Flag code={n.country} />
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{n.name}</span>
                      </span>
                      <span style={{ width: 7, height: 7, borderRadius: "50%", background: n.online ? "var(--status-ok)" : "var(--status-bad)", flexShrink: 0 }} />
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--text-muted)" }} className="mono">
                      <span>{m ? `C ${m.cpu.toFixed(0)}% · M ${percent(m.mem_used, m.mem_total).toFixed(0)}% · D ${percent(m.disk_used, m.disk_total).toFixed(0)}%` : n.online ? "待上报" : "离线"}</span>
                      <span>{m ? `↓${rate(m.net_rx)}` : ""}</span>
                    </div>
                  </button>
                )
              })}
            </aside>
            <div className="split-main" ref={splitMainRef}>
              {activeNode && (
                <NodeDetail
                  key={activeNode.id}
                  node={activeNode}
                  historyDays={me.history_days ?? 7}
                  showPrice={cfg.show_price}
                  showRemark={cfg.show_remark}
                />
              )}
            </div>
          </div>
        )}
      </main>

      {/* Centered Detail Modal */}
      {drawerOpen && activeNode && (
        <div className="modal-backdrop" onClick={closeDrawer}>
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={activeNode.name}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-scroll" ref={drawerScrollRef}>
              <NodeDetail
                key={activeNode.id}
                node={activeNode}
                historyDays={me.history_days ?? 7}
                showPrice={cfg.show_price}
                showRemark={cfg.show_remark}
                inDrawer
                onClose={closeDrawer}
              />
            </div>
          </div>
        </div>
      )}

      <footer className="footer">
        <span>{conn === "live" ? "实时推送中" : conn === "polling" ? "轮询模式 (5s)" : "正在同步"}</span>
        <span className="mono">共 {allNodes.length} 台，在线 {allNodes.filter((n) => n.online).length} 台</span>
      </footer>
    </>
  )
}
