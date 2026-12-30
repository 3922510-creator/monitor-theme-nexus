import { useEffect, useMemo, useState, type PointerEvent } from "react"
import { X } from "lucide-react"
import { api, type HistoryResponse, type Node } from "@/lib/api"
import {
  baseOf,
  bytes,
  cpuShort,
  cycleLabel,
  deployed,
  despike,
  expiresIn,
  expiryLabel,
  formatTime,
  money,
  nodeUsedTraffic,
  offlineAgo,
  osShort,
  pair,
  percent,
  rate,
  sinceSeen,
  uptime,
  windows,
} from "@/lib/format"
import { Flag } from "@/components/Flag"
import { LineChart, type ChartSeries } from "@/components/Charts"

const PING_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
]

const levelCls = (pct: number) => (pct >= 80 ? "bad" : pct >= 60 ? "warn" : "")

export function NodeDetail({
  node,
  historyDays,
  showPrice,
  showRemark,
  inDrawer,
  onClose,
}: {
  node: Node
  historyDays: number
  showPrice: boolean
  showRemark: boolean
  inDrawer?: boolean
  onClose?: () => void
}) {
  const timeWindows = useMemo(() => windows(historyDays), [historyDays])
  const [hours, setHours] = useState<number>(() => (timeWindows.some((w) => w.hours === 6) ? 6 : timeWindows[0]?.hours ?? 6))
  const [tab, setTab] = useState<"sys" | "net">("sys")
  const [smooth, setSmooth] = useState(true)
  const [adaptive, setAdaptive] = useState({ cpu: true, mem: true, disk: true })
  const [hiddenPings, setHiddenPings] = useState<Set<number>>(new Set())

  const [history, setHistory] = useState<HistoryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [histErr, setHistErr] = useState<string | null>(null)
  const [activeUptimeIdx, setActiveUptimeIdx] = useState<number | null>(null)

  useEffect(() => {
    if (!timeWindows.some((w) => w.hours === hours)) {
      setHours(timeWindows[timeWindows.length - 1]?.hours ?? 6)
    }
  }, [timeWindows, hours])

  useEffect(() => {
    let active = true
    setLoading(true)
    setHistErr(null)
    api<HistoryResponse>(`/nodes/${node.id}/metrics?hours=${hours}&points=240`)
      .then((res) => {
        if (!active) return
        setHistory(res)
        setLoading(false)
      })
      .catch((e: Error) => {
        if (!active) return
        setHistErr(e.message)
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [node.id, hours])

  const m = node.metrics
  const base = baseOf(node)
  const usedTraffic = nodeUsedTraffic(node)
  const quotaPct = node.traffic_limit > 0 ? percent(usedTraffic, node.traffic_limit) : 0
  const exp = expiryLabel(expiresIn(node))
  const isDeployed = deployed(node)

  const metricRows = history?.metrics ?? []
  const metricTs = useMemo(() => metricRows.map((r) => r.ts * 1000), [metricRows])
  const maybeSmooth = (vals: (number | null)[]) => (smooth ? despike(vals) : vals)

  useEffect(() => {
    setActiveUptimeIdx(null)
  }, [node.id, hours])

  // 服务可用性跟随当前所选时间窗口，聚合为最多 48 个可滑动查看的时段
  const uptimeInfo = useMemo(() => {
    type UptimeSlot = {
      status: "ok" | "warn" | "bad" | "none"
      startTs: number
      endTs: number
      ratio: number
      isLast: boolean
    }
    const rows = history?.metrics ?? []
    const step = history?.step ? Math.max(1, history.step / 60) : 1
    if (rows.length === 0) return { pct: node.online ? 100 : 0, slots: [] as UptimeSlot[] }
    const hasMinutes = rows.some((r) => typeof r.minutes === "number")
    if (!hasMinutes) return { pct: null, slots: [] as UptimeSlot[] }

    let got = 0
    let expTotal = 0
    rows.forEach((r, i) => {
      if (i === rows.length - 1) return // 最后一个时段尚未结束
      got += Math.min(r.minutes ?? 0, step)
      expTotal += step
    })

    const bucketCount = Math.min(48, rows.length)
    const size = rows.length / bucketCount
    const slots: UptimeSlot[] = []
    for (let b = 0; b < bucketCount; b++) {
      const start = Math.floor(b * size)
      const end = Math.min(rows.length, Math.floor((b + 1) * size))
      const chunk = rows.slice(start, Math.max(start + 1, end))
      const isLast = b === bucketCount - 1
      let bGot = 0
      let bExp = 0
      for (const r of chunk) {
        bGot += Math.min(r.minutes ?? 0, step)
        bExp += step
      }
      const ratio = bExp > 0 ? Math.min(1, bGot / bExp) : 1
      let status: UptimeSlot["status"]
      if (bGot <= 0) status = "bad"
      else if (ratio >= 0.95 || isLast) status = "ok"
      else status = ratio >= 0.5 ? "warn" : "bad"
      slots.push({
        status,
        startTs: chunk[0].ts * 1000,
        endTs: chunk[chunk.length - 1].ts * 1000,
        ratio,
        isLast,
      })
    }
    return { pct: expTotal > 0 ? Math.min(100, (got / expTotal) * 100) : null, slots }
  }, [history, node.online])

  // Ping series grouped in first-seen task_id order (matches panel order)
  const pingData = useMemo(() => {
    const rawPing = history?.ping ?? []
    const probes = history?.probes ?? {}
    const losses = history?.loss ?? {}
    const ids = [...new Set(rawPing.map((p) => p.task_id))]
    const tsSet = [...new Set(rawPing.map((p) => p.ts * 1000))].sort((a, b) => a - b)

    const byTask = ids.map((taskId, idx) => {
      const map = new Map<number, { latency: number | null; loss: number }>()
      for (const p of rawPing) {
        if (p.task_id === taskId) {
          map.set(p.ts * 1000, { latency: p.latency, loss: p.loss ?? 0 })
        }
      }
      const rawVals = tsSet.map((t) => map.get(t)?.latency ?? null)
      const vals = smooth ? despike(rawVals) : rawVals
      const lossSlots = tsSet.map((t) => map.get(t)?.loss ?? 0)
      const valid = rawVals.filter((v): v is number => v !== null && Number.isFinite(v))
      const latest = valid.length ? valid[valid.length - 1] : null
      return {
        id: taskId,
        name: probes[String(taskId)] ?? `线路 #${taskId}`,
        color: PING_COLORS[idx % PING_COLORS.length],
        values: vals,
        lossSlots,
        lossPct: losses[String(taskId)] ?? 0,
        latest,
      }
    })
    return { timestamps: tsSet, series: byTask }
  }, [history, smooth])

  const activePings = pingData.series.filter((p) => !hiddenPings.has(p.id))

  const togglePing = (id: number) => {
    setHiddenPings((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAllPings = () => {
    if (activePings.length > 0) setHiddenPings(new Set(pingData.series.map((p) => p.id)))
    else setHiddenPings(new Set())
  }

  const cpuPct = m ? m.cpu : 0
  const memPct = m ? percent(m.mem_used, m.mem_total) : 0
  const swapPct = m && m.swap_total > 0 ? percent(m.swap_used, m.swap_total) : 0
  const diskPct = m ? percent(m.disk_used, m.disk_total) : 0

  return (
    <div>
      {/* Header */}
      <div className="detail-header">
        <div style={{ minWidth: 0 }}>
          <div className="detail-title">
            <Flag code={node.country} size="lg" />
            <h2>{node.name}</h2>
            {node.online ? (
              <span className={`status-pill ${m ? "" : "warn"}`}>
                <i className="dot" />
                {m ? "在线" : "已连接·等待上报"}
              </span>
            ) : (
              <span className={`status-pill ${isDeployed ? "bad" : "muted"}`}>
                <i className="dot" />
                {isDeployed ? offlineAgo(sinceSeen(node)) : "未接入"}
              </span>
            )}
            {node.group && <span className="tag">{node.group}</span>}
            {node.agent_version && <span className="tag mono">Agent {node.agent_version}</span>}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 5 }} className="mono">
            {osShort(node.os)}
            {node.cpu_cores > 0 ? ` · ${node.cpu_cores} 核` : ""}
            {node.virt ? ` (${node.virt.toUpperCase()})` : ""}
            {m ? ` · 已运行 ${uptime(m.uptime)}` : ""}
          </div>
          {showRemark && node.public_remark && (
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 6 }}>{node.public_remark}</div>
          )}
        </div>
        {inDrawer && onClose && (
          <button className="icon-btn" onClick={onClose} title="关闭详情 (Esc)" aria-label="关闭">
            <X size={16} />
          </button>
        )}
      </div>

      {/* 4 KPI Summary Cards */}
      <div className="detail-kpis">
        <div className="dkpi">
          <span className="dkpi-label">CPU</span>
          <span className="dkpi-val">{m ? `${cpuPct.toFixed(1)}%` : "—"}</span>
          <div className="mini-progress">
            <i className={levelCls(cpuPct)} style={{ width: `${Math.min(100, cpuPct)}%` }} />
          </div>
          <span className="dkpi-foot">
            {node.cpu_cores > 0 ? `${node.cpu_cores} 核` : "—"}
            {m ? ` · 负载 ${m.load[0].toFixed(2)}` : ""}
          </span>
        </div>

        <div className="dkpi">
          <span className="dkpi-label">内存</span>
          <span className="dkpi-val">{m ? `${memPct.toFixed(1)}%` : "—"}</span>
          <div className="mini-progress">
            <i className={levelCls(memPct)} style={{ width: `${Math.min(100, memPct)}%` }} />
          </div>
          <span className="dkpi-foot">{m ? pair(m.mem_used, m.mem_total) : bytes(node.mem_total)}</span>
        </div>

        <div className="dkpi">
          <span className="dkpi-label">磁盘</span>
          <span className="dkpi-val">{m ? `${diskPct.toFixed(1)}%` : "—"}</span>
          <div className="mini-progress">
            <i className={levelCls(diskPct)} style={{ width: `${Math.min(100, diskPct)}%` }} />
          </div>
          <span className="dkpi-foot">{m ? pair(m.disk_used, m.disk_total) : bytes(node.disk_total)}</span>
        </div>

        <div className="dkpi">
          <span className="dkpi-label">实时网络</span>
          <span className="dkpi-val" style={{ fontSize: 17 }}>
            {m ? `↓ ${rate(m.net_rx)}` : "—"}
          </span>
          <span className="dkpi-foot" style={{ color: "var(--chart-2)" }}>
            {m ? `↑ ${rate(m.net_tx)}` : "—"}
          </span>
          <span className="dkpi-foot">
            累计 {bytes(node.total_rx, undefined, base)} / {bytes(node.total_tx, undefined, base)}
          </span>
        </div>
      </div>

      {/* Availability Strip */}
      {uptimeInfo.slots.length > 0 && (() => {
        const activeSlot = activeUptimeIdx !== null ? uptimeInfo.slots[activeUptimeIdx] : null
        const pickSlot = (ev: PointerEvent<HTMLDivElement>) => {
          const rect = ev.currentTarget.getBoundingClientRect()
          if (rect.width <= 0) return
          const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width))
          const idx = Math.min(uptimeInfo.slots.length - 1, Math.floor(ratio * uptimeInfo.slots.length))
          setActiveUptimeIdx(idx)
        }
        const statusColor = activeSlot
          ? activeSlot.status === "bad"
            ? "var(--status-bad)"
            : activeSlot.status === "warn"
              ? "var(--status-warn)"
              : "var(--status-ok)"
          : uptimeInfo.pct !== null && uptimeInfo.pct < 99
            ? "var(--status-warn)"
            : "var(--status-ok)"
        const statusText = activeSlot
          ? activeSlot.status === "bad"
            ? `${(activeSlot.ratio * 100).toFixed(0)}% 离线`
            : activeSlot.status === "warn"
              ? `${(activeSlot.ratio * 100).toFixed(0)}% 波动`
              : activeSlot.isLast
                ? "当前时段正常"
                : `${(activeSlot.ratio * 100).toFixed(0)}% 正常`
          : uptimeInfo.pct !== null
            ? `${uptimeInfo.pct.toFixed(1)}% 正常`
            : "—"
        const firstTs = uptimeInfo.slots[0].startTs
        const lastTs = uptimeInfo.slots[uptimeInfo.slots.length - 1].endTs
        const activeRange = activeSlot
          ? activeSlot.startTs === activeSlot.endTs
            ? formatTime(activeSlot.startTs, hours)
            : `${formatTime(activeSlot.startTs, hours)} – ${formatTime(activeSlot.endTs, hours)}`
          : null

        return (
          <div className="uptime-box">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12, marginBottom: 7 }}>
              <span style={{ color: "var(--text-secondary)", fontWeight: 550, whiteSpace: "nowrap" }}>
                {activeRange ? (
                  <>
                    时段 <span className="mono" style={{ color: "var(--text-primary)" }}>{activeRange}</span>
                  </>
                ) : (
                  <>服务可用性（过去 {timeWindows.find((w) => w.hours === hours)?.label ?? `${hours} 小时`}）</>
                )}
              </span>
              <span className="mono" style={{ color: statusColor, fontWeight: 600, whiteSpace: "nowrap" }}>
                {statusText}
              </span>
            </div>
            <div
              className={`uptime-bars-lg ${activeUptimeIdx !== null ? "has-active" : ""}`}
              onPointerDown={(ev) => {
                if (ev.pointerType === "touch") ev.currentTarget.setPointerCapture?.(ev.pointerId)
                pickSlot(ev)
              }}
              onPointerMove={(ev) => {
                if (ev.pointerType === "touch" && ev.buttons === 0 && !ev.currentTarget.hasPointerCapture?.(ev.pointerId)) return
                pickSlot(ev)
              }}
              onPointerUp={(ev) => {
                if (ev.pointerType === "touch") ev.currentTarget.releasePointerCapture?.(ev.pointerId)
              }}
              onPointerLeave={(ev) => {
                if (ev.pointerType === "mouse") setActiveUptimeIdx(null)
              }}
            >
              {uptimeInfo.slots.map((slot, idx) => (
                <span
                  key={idx}
                  className={`${slot.status} ${activeUptimeIdx === idx ? "is-active" : ""}`}
                />
              ))}
            </div>
            <div className="uptime-foot">
              <span>{formatTime(firstTs, hours)}</span>
              <span>{activeSlot ? "拖动或移出切换时段" : "滑动或悬停查看时段"}</span>
              <span>{formatTime(lastTs, hours)}</span>
            </div>
          </div>
        )
      })()}

      {/* Tabs + Controls */}
      <div className="detail-controls">
        <div className="seg-tabs detail-ctrl-tabs">
          <button className={`seg-btn ${tab === "sys" ? "active" : ""}`} onClick={() => setTab("sys")}>
            系统资源
          </button>
          <button className={`seg-btn ${tab === "net" ? "active" : ""}`} onClick={() => setTab("net")}>
            网络/Ping
          </button>
        </div>

        <button className={`scale-btn detail-ctrl-smooth ${smooth ? "on" : ""}`} onClick={() => setSmooth((v) => !v)}>
          削峰平滑: {smooth ? "开" : "关"}
        </button>

        <div className="seg-tabs detail-ctrl-range">
          {timeWindows.map((w) => (
            <button
              key={w.hours}
              className={`seg-btn ${hours === w.hours ? "active" : ""}`}
              onClick={() => setHours(w.hours)}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {histErr && <div className="error-banner" style={{ marginBottom: 12 }}>{histErr}</div>}

      {loading && !history ? (
        <div className="empty-state" style={{ padding: 36 }}>正在加载历史曲线…</div>
      ) : tab === "sys" ? (
        <>
          <div className="chart-grid">
            <div className="chart-card">
              <div className="chart-head">
                <div>
                  <div className="chart-title">CPU 占用</div>
                  <div className="chart-stat">
                    平均{" "}
                    {metricRows.length
                      ? (metricRows.reduce((s, r) => s + r.cpu, 0) / metricRows.length).toFixed(1)
                      : "—"}
                    %
                    {metricRows.some((r) => typeof r.cpu_max === "number") &&
                      ` · 峰值 ${Math.max(...metricRows.map((r) => r.cpu_max ?? r.cpu)).toFixed(1)}%`}
                  </div>
                </div>
                <button
                  className="scale-btn"
                  onClick={() => setAdaptive((a) => ({ ...a, cpu: !a.cpu }))}
                >
                  {adaptive.cpu ? "自适应" : "0-100%"}
                </button>
              </div>
              <LineChart
                timestamps={metricTs}
                hours={hours}
                forceFull={!adaptive.cpu}
                formatY={(v) => `${v.toFixed(0)}%`}
                formatVal={(v) => `${v.toFixed(1)}%`}
                series={[
                  {
                    name: "CPU 平均",
                    color: "var(--chart-1)",
                    values: maybeSmooth(metricRows.map((r) => r.cpu)),
                    area: true,
                  },
                  ...(metricRows.some((r) => typeof r.cpu_max === "number")
                    ? [
                        {
                          name: "CPU 峰值",
                          color: "var(--chart-5)",
                          values: maybeSmooth(metricRows.map((r) => r.cpu_max ?? null)),
                          dashed: true,
                        },
                      ]
                    : []),
                ]}
              />
            </div>

            <div className="chart-card">
              <div className="chart-head">
                <div>
                  <div className="chart-title">内存与交换分区</div>
                  <div className="chart-stat">
                    {m ? `内存 ${memPct.toFixed(1)}% · 交换 ${swapPct.toFixed(1)}%` : "—"}
                  </div>
                </div>
                <button
                  className="scale-btn"
                  onClick={() => setAdaptive((a) => ({ ...a, mem: !a.mem }))}
                >
                  {adaptive.mem ? "自适应" : "0-100%"}
                </button>
              </div>
              <LineChart
                timestamps={metricTs}
                hours={hours}
                forceFull={!adaptive.mem}
                formatY={(v) => `${v.toFixed(0)}%`}
                formatVal={(v) => `${v.toFixed(1)}%`}
                series={[
                  {
                    name: "内存",
                    color: "var(--chart-2)",
                    values: maybeSmooth(metricRows.map((r) => (node.mem_total > 0 ? percent(r.mem_used, node.mem_total) : 0))),
                    area: true,
                  },
                  ...(node.swap_total > 0 && metricRows.some((r) => typeof r.swap_used === "number")
                    ? [
                        {
                          name: "Swap",
                          color: "var(--chart-3)",
                          values: maybeSmooth(
                            metricRows.map((r) =>
                              typeof r.swap_used === "number" ? percent(r.swap_used, node.swap_total) : null,
                            ),
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </div>

            <div className="chart-card">
              <div className="chart-head">
                <div>
                  <div className="chart-title">磁盘使用率</div>
                  <div className="chart-stat">总容量 {bytes(node.disk_total)}</div>
                </div>
                <button
                  className="scale-btn"
                  onClick={() => setAdaptive((a) => ({ ...a, disk: !a.disk }))}
                >
                  {adaptive.disk ? "自适应" : "0-100%"}
                </button>
              </div>
              <LineChart
                timestamps={metricTs}
                hours={hours}
                forceFull={!adaptive.disk}
                formatY={(v) => `${v.toFixed(0)}%`}
                formatVal={(v) => `${v.toFixed(1)}%`}
                series={[
                  {
                    name: "磁盘",
                    color: "var(--chart-3)",
                    values: maybeSmooth(metricRows.map((r) => (node.disk_total > 0 ? percent(r.disk_used, node.disk_total) : 0))),
                    area: true,
                  },
                ]}
              />
            </div>

            <div className="chart-card">
              <div className="chart-head">
                <div>
                  <div className="chart-title">连接数与进程数</div>
                  <div className="chart-stat">
                    {m ? `TCP ${m.tcp} · UDP ${m.udp} · 进程 ${m.procs}` : "—"}
                  </div>
                </div>
              </div>
              <LineChart
                timestamps={metricTs}
                hours={hours}
                formatY={(v) => `${Math.round(v)}`}
                formatVal={(v) => `${Math.round(v)}`}
                series={
                  metricRows.some((r) => typeof r.tcp === "number" || typeof r.procs === "number")
                    ? ([
                        { name: "进程", color: "var(--chart-4)", values: maybeSmooth(metricRows.map((r) => r.procs ?? null)) },
                        { name: "TCP", color: "var(--chart-1)", values: maybeSmooth(metricRows.map((r) => r.tcp ?? null)) },
                        { name: "UDP", color: "var(--chart-2)", values: maybeSmooth(metricRows.map((r) => r.udp ?? null)) },
                      ] as ChartSeries[])
                    : []
                }
              />
            </div>
          </div>

          <div className="spec-grid">
            <div className="spec-row"><span className="k">系统</span><span className="v" title={node.os}>{node.os || "—"}</span></div>
            <div className="spec-row"><span className="k">内核</span><span className="v">{node.kernel || "—"}</span></div>
            <div className="spec-row"><span className="k">架构 / 虚拟化</span><span className="v">{node.arch || "—"} / {node.virt || "—"}</span></div>
            <div className="spec-row"><span className="k">处理器</span><span className="v" title={node.cpu_name}>{cpuShort(node.cpu_name)}</span></div>
            <div className="spec-row"><span className="k">在线时长</span><span className="v">{m ? uptime(m.uptime) : "—"}</span></div>
            <div className="spec-row"><span className="k">系统负载</span><span className="v">{m ? m.load.map((x) => x.toFixed(2)).join(" / ") : "—"}</span></div>
            <div className="spec-row">
              <span className="k">交换分区</span>
              <span className="v">{node.swap_total > 0 && m ? `${swapPct.toFixed(1)}% · ${pair(m.swap_used, m.swap_total)}` : "未启用"}</span>
            </div>
            <div className="spec-row">
              <span className="k">到期时间</span>
              <span className="v" style={{ color: exp.tone === "bad" ? "var(--status-bad)" : exp.tone === "warn" ? "var(--status-warn)" : undefined }}>
                {exp.text}
                {showPrice && node.price > 0 ? ` · ${money(node.price, node.currency)}/${cycleLabel(node.billing_cycle)}` : ""}
              </span>
            </div>
            {node.hostname && (
              <div className="spec-row"><span className="k">主机名 (管理员)</span><span className="v">{node.hostname}</span></div>
            )}
            {node.ip && (
              <div className="spec-row"><span className="k">IP 地址 (管理员)</span><span className="v">{node.ip}</span></div>
            )}
            {node.remark && (
              <div className="spec-row" style={{ gridColumn: "1 / -1" }}><span className="k">私有备注 (管理员)</span><span className="v">{node.remark}</span></div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="chart-grid">
            <div className="chart-card full">
              <div className="chart-head">
                <div>
                  <div className="chart-title">带宽与网络速率</div>
                  <div className="chart-stat">{m ? `实时 ↓ ${rate(m.net_rx)} · ↑ ${rate(m.net_tx)}` : "—"}</div>
                </div>
              </div>
              <LineChart
                timestamps={metricTs}
                hours={hours}
                height={165}
                formatY={(v) => bytes(v, 0)}
                formatVal={(v) => rate(v)}
                series={[
                  { name: "下行", color: "var(--chart-1)", values: maybeSmooth(metricRows.map((r) => r.net_rx)), area: true },
                  { name: "上行", color: "var(--chart-2)", values: maybeSmooth(metricRows.map((r) => r.net_tx)), area: true },
                  ...(metricRows.some((r) => typeof r.net_rx_max === "number")
                    ? [
                        { name: "下行峰值", color: "var(--chart-4)", values: maybeSmooth(metricRows.map((r) => r.net_rx_max ?? null)), dashed: true },
                        { name: "上行峰值", color: "var(--chart-3)", values: maybeSmooth(metricRows.map((r) => r.net_tx_max ?? null)), dashed: true },
                      ]
                    : []),
                ]}
              />
            </div>

            <div className="chart-card full">
              <div className="chart-head">
                <div>
                  <div className="chart-title">线路延迟与丢包 (Ping)</div>
                  <div className="chart-stat">
                    {pingData.series.length > 0 ? "点击下方图例切换单条线路" : "暂未配置延迟监控"}
                  </div>
                </div>
                {pingData.series.length > 1 && (
                  <button className="scale-btn" onClick={toggleAllPings}>
                    {activePings.length > 0 ? "全不选" : "全选"}
                  </button>
                )}
              </div>
              {pingData.series.length > 0 && (
                <>
                  <div className="ping-legend">
                    {pingData.series.map((p) => {
                      const off = hiddenPings.has(p.id)
                      return (
                        <button key={p.id} className={`ping-chip ${off ? "off" : ""}`} onClick={() => togglePing(p.id)}>
                          <i className="swatch-dot" style={{ background: p.color }} />
                          <span>{p.name}</span>
                          <strong className="mono">{p.latest !== null ? `${p.latest.toFixed(0)} ms` : "—"}</strong>
                          <span className={`loss-tag ${p.lossPct > 0 ? "warn" : "ok"}`}>
                            {p.lossPct > 0 ? `丢包 ${p.lossPct.toFixed(2)}%` : "无丢包"}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  {activePings.length > 0 ? (
                    <LineChart
                      timestamps={pingData.timestamps}
                      hours={hours}
                      height={216}
                      formatY={(v) => `${Math.round(v)}ms`}
                      formatVal={(v) => `${v.toFixed(1)} ms`}
                      series={activePings.map((p) => ({
                        name: p.name,
                        color: p.color,
                        values: p.values,
                        loss: p.lossSlots,
                      }))}
                    />
                  ) : (
                    <div style={{ padding: 26, textAlign: "center", fontSize: 12.5, color: "var(--text-muted)" }}>
                      请至少选择一条 Ping 线路
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="quota-card">
            <div className="chart-head">
              <div className="chart-title">流量统计</div>
              <div className="chart-stat">
                下 {bytes(node.month_rx, undefined, base)} · 上 {bytes(node.month_tx, undefined, base)}
                {node.traffic_reset_day > 0 ? ` · 每月 ${node.traffic_reset_day} 日重置` : ""}
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }} className="mono">
              <span>
                本月已用 <strong>{bytes(usedTraffic, undefined, base)}</strong>
                {node.traffic_limit > 0 ? ` / ${bytes(node.traffic_limit, undefined, base)}` : " (不限量)"}
              </span>
              <span style={{ color: "var(--text-muted)" }}>
                今日 {bytes(node.day_rx + node.day_tx, undefined, base)}
              </span>
            </div>
            {node.traffic_limit > 0 && (
              <div className="mini-progress" style={{ height: 7 }}>
                <i className={levelCls(quotaPct)} style={{ width: `${Math.max(2, Math.min(100, quotaPct))}%` }} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
