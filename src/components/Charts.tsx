import { useEffect, useId, useState, type PointerEvent } from "react"
import { formatFullTime, formatTime } from "@/lib/format"

/* 全局互斥激活控制器：同时只高亮一个图表，点击/滑动另一个图表时自动取消上一个 */
let activeChartId: string | null = null
const listeners = new Set<(id: string | null) => void>()

function setGlobalActiveChart(id: string | null) {
  activeChartId = id
  for (const fn of listeners) fn(id)
}

export function Sparkline({
  values,
  color = "var(--accent)",
  height = 28,
}: {
  values: number[]
  color?: string
  height?: number
}) {
  if (values.length < 2) {
    return (
      <svg viewBox={`0 0 140 ${height}`} style={{ width: "100%", height, display: "block" }}>
        <line x1="0" y1={height - 3} x2="140" y2={height - 3} stroke="var(--border)" strokeDasharray="3 3" />
      </svg>
    )
  }
  const w = 140
  const h = height
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w
    const y = h - 3 - ((v - min) / span) * (h - 6)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const area = `M0,${h} L${pts.join(" L")} L${w},${h} Z`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: "100%", height: h, display: "block" }}>
      <path d={area} fill={color} opacity="0.14" />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

export type ChartSeries = {
  name: string
  color: string
  values: (number | null)[]
  loss?: number[]
  area?: boolean
  dashed?: boolean
}

export function LineChart({
  timestamps,
  series,
  hours,
  height = 156,
  forceFull = false,
  formatY = (v: number) => `${v.toFixed(0)}`,
  formatVal = (v: number) => `${v.toFixed(1)}`,
}: {
  timestamps: number[]
  series: ChartSeries[]
  hours: number
  height?: number
  forceFull?: boolean
  formatY?: (v: number) => string
  formatVal?: (v: number) => string
}) {
  const chartId = useId()
  const [active, setActive] = useState<{
    idx: number
    x: number
    y: number
    isTouch: boolean
  } | null>(null)
  const [scrubbing, setScrubbing] = useState(false)

  // 当其他图表被激活时，立即清除本图表的选中框和游标
  useEffect(() => {
    const onGlobalChange = (nextId: string | null) => {
      if (nextId !== chartId) {
        setActive(null)
        setScrubbing(false)
      }
    }
    listeners.add(onGlobalChange)
    return () => {
      listeners.delete(onGlobalChange)
      if (activeChartId === chartId) activeChartId = null
    }
  }, [chartId])

  const count = timestamps.length
  if (count === 0) {
    return (
      <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "var(--text-muted)" }}>
        该时间段暂无数据
      </div>
    )
  }

  const hasLossBand = series.some((s) => Array.isArray(s.loss) && s.loss.length > 0)
  const w = 540
  const padL = 50
  const padR = 12
  const padT = 10
  const bandGap = hasLossBand ? 8 : 0
  const bandH = hasLossBand ? 16 : 0
  const padB = 24 + bandGap + bandH
  const plotW = w - padL - padR
  const plotH = height - padT - padB
  const bandY = padT + plotH + bandGap

  const allVals = series.flatMap((s) => s.values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)))
  if (allVals.length === 0) {
    return (
      <div style={{ height, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: "var(--text-muted)" }}>
        该时间段暂无有效采样
      </div>
    )
  }

  let yMin = forceFull ? 0 : Math.min(...allVals) * 0.85
  let yMax = forceFull ? 100 : Math.max(...allVals) * 1.15
  if (!forceFull && yMin < 0) yMin = 0
  if (yMax - yMin < 1) {
    yMin = Math.max(0, yMin - 1)
    yMax = yMin + 4
  }

  const tMin = timestamps[0]
  const tMax = timestamps[count - 1]
  const tSpan = tMax - tMin || 1

  const toX = (ts: number) => padL + ((ts - tMin) / tSpan) * plotW
  const toY = (v: number) => padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH

  const ticks = [0, 0.25, 0.5, 0.75, 1]

  const buildSegments = (vals: (number | null)[]) => {
    const segs: { x: number; y: number }[][] = []
    let cur: { x: number; y: number }[] = []
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i]
      if (v === null || !Number.isFinite(v)) {
        if (cur.length) segs.push(cur)
        cur = []
      } else {
        cur.push({ x: toX(timestamps[i]), y: toY(v) })
      }
    }
    if (cur.length) segs.push(cur)
    return segs
  }

  const pickIndex = (ev: PointerEvent<SVGSVGElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect()
    const relX = ((ev.clientX - rect.left) / rect.width) * w
    const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW))
    const targetTs = tMin + ratio * tSpan
    let best = 0
    let bestDist = Infinity
    for (let i = 0; i < count; i++) {
      const d = Math.abs(timestamps[i] - targetTs)
      if (d < bestDist) {
        bestDist = d
        best = i
      }
    }
    return best
  }

  const activate = (ev: PointerEvent<SVGSVGElement>, isTouch: boolean) => {
    setGlobalActiveChart(chartId)
    setActive({ idx: pickIndex(ev), x: ev.clientX, y: ev.clientY, isTouch })
  }

  const handlePointerDown = (ev: PointerEvent<SVGSVGElement>) => {
    const isTouch = ev.pointerType === "touch"
    if (isTouch) ev.currentTarget.setPointerCapture?.(ev.pointerId)
    setScrubbing(true)
    activate(ev, isTouch)
  }

  const handlePointerMove = (ev: PointerEvent<SVGSVGElement>) => {
    const isTouch = ev.pointerType === "touch"
    if (isTouch && !scrubbing) return
    activate(ev, isTouch)
  }

  const handlePointerEnd = (ev: PointerEvent<SVGSVGElement>) => {
    if (ev.pointerType === "touch") {
      ev.currentTarget.releasePointerCapture?.(ev.pointerId)
      setScrubbing(false)
    }
  }

  const handlePointerLeave = (ev: PointerEvent<SVGSVGElement>) => {
    if (ev.pointerType === "mouse") {
      setScrubbing(false)
      setActive(null)
      if (activeChartId === chartId) setGlobalActiveChart(null)
    }
  }

  const xLabelIdx =
    count <= 2
      ? [0, count - 1]
      : [0, Math.floor(count * 0.25), Math.floor(count * 0.5), Math.floor(count * 0.75), count - 1]

  const readoutIdx = active ? active.idx : count - 1
  const lossTickW = Math.max(2, plotW / Math.max(count, 1))

  return (
    <div className="chart-wrap">
      {/* 内联实时读数栏：手机滑动时手指不会遮挡数值，且同时仅高亮一个图表 */}
      <div className={`chart-readout ${active ? "is-active" : ""}`}>
        <span className="chart-readout-time mono">
          {active ? formatFullTime(timestamps[readoutIdx]) : "最新"}
        </span>
        <div className="chart-readout-items">
          {series.map((s) => {
            const v = s.values[readoutIdx]
            const lp = s.loss?.[readoutIdx] ?? 0
            return (
              <span key={s.name} className="chart-readout-item">
                <i className="swatch-dot" style={{ background: s.color }} />
                <span className="chart-readout-name">{s.name}</span>
                <strong className="mono">{v === null || v === undefined ? "超时" : formatVal(v)}</strong>
                {hasLossBand && lp > 0 && (
                  <span
                    className="mono"
                    style={{
                      fontSize: 10.5,
                      fontWeight: 600,
                      color: lp >= 5 ? "var(--status-bad)" : "var(--status-warn)",
                    }}
                  >
                    丢包 {lp.toFixed(0)}%
                  </span>
                )}
              </span>
            )
          })}
        </div>
      </div>

      <svg
        className="chart-svg"
        viewBox={`0 0 ${w} ${height}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerLeave={handlePointerLeave}
      >
        {ticks.map((f) => {
          const val = yMin + (yMax - yMin) * f
          const y = toY(val)
          return (
            <g key={f}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="var(--grid-line)" strokeWidth="1" />
              <text x={padL - 6} y={y + 3.5} textAnchor="end" fill="var(--text-muted)" fontSize="11" fontFamily="var(--font-mono)">
                {formatY(val)}
              </text>
            </g>
          )
        })}

        {series.map((s) => {
          const segs = buildSegments(s.values)
          return (
            <g key={s.name}>
              {segs.map((seg, idx) => {
                if (seg.length === 1) {
                  return <circle key={idx} cx={seg[0].x} cy={seg[0].y} r="2.2" fill={s.color} />
                }
                const pts = seg.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
                const base = padT + plotH
                const areaPath = `M${seg[0].x.toFixed(1)},${base} L${pts.replace(/ /g, " L")} L${seg[seg.length - 1].x.toFixed(1)},${base} Z`
                return (
                  <g key={idx}>
                    {s.area && <path d={areaPath} fill={s.color} opacity="0.14" />}
                    <polyline
                      points={pts}
                      fill="none"
                      stroke={s.color}
                      strokeWidth="1.9"
                      strokeDasharray={s.dashed ? "4 3" : undefined}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                  </g>
                )
              })}
            </g>
          )
        })}

        {/* 延迟丢包色带（对齐 stats.uske.cn/node/13 样式）：平铺浅绿底带，各线路丢包以对应线路颜色竖条叠加显示 */}
        {hasLossBand && (
          <g aria-label="延迟与丢包时间；色带颜色与线路一致，同一时段丢包会叠放">
            <text
              x={padL - 6}
              y={bandY + bandH / 2 + 3.5}
              textAnchor="end"
              fill="var(--text-muted)"
              fontSize="10.5"
              fontFamily="var(--font-sans)"
            >
              丢包
            </text>
            <rect
              x={padL}
              y={bandY}
              width={plotW}
              height={bandH}
              fill="var(--ping-loss-clear)"
            />
            {timestamps.map((ts, i) => {
              const losers = series.filter((s) => (s.loss?.[i] ?? 0) > 0)
              if (losers.length === 0) return null
              const segH = bandH / losers.length
              const rawX = toX(ts) - lossTickW / 2
              const x = Math.max(padL, Math.min(padL + plotW - lossTickW, rawX))
              return (
                <g key={i}>
                  {losers.map((s, li) => (
                    <rect
                      key={s.name}
                      x={x}
                      y={bandY + li * segH}
                      width={lossTickW}
                      height={segH}
                      fill={s.color}
                    />
                  ))}
                </g>
              )
            })}
          </g>
        )}

        {[...new Set(xLabelIdx)].map((idx, pos, arr) => {
          const x = toX(timestamps[idx])
          const anchor = pos === 0 ? "start" : pos === arr.length - 1 ? "end" : "middle"
          return (
            <text key={idx} x={x} y={height - 4} textAnchor={anchor} fill="var(--text-muted)" fontSize="10.5" fontFamily="var(--font-mono)">
              {formatTime(timestamps[idx], hours)}
            </text>
          )
        })}

        {active && (
          <g pointerEvents="none">
            <line
              x1={toX(timestamps[active.idx])}
              y1={padT}
              x2={toX(timestamps[active.idx])}
              y2={hasLossBand ? bandY + bandH : padT + plotH}
              stroke="var(--accent)"
              strokeWidth="1.25"
              strokeDasharray="3 2"
              opacity="0.85"
            />
            {series.map((s) => {
              const v = s.values[active.idx]
              if (v === null || !Number.isFinite(v)) return null
              return (
                <circle
                  key={s.name}
                  cx={toX(timestamps[active.idx])}
                  cy={toY(v)}
                  r="4"
                  fill="var(--bg-surface)"
                  stroke={s.color}
                  strokeWidth="2.2"
                />
              )
            })}
          </g>
        )}
      </svg>

      {/* 仅在桌面鼠标悬停时显示浮窗 */}
      {active && !active.isTouch && (
        <div
          className="chart-tip"
          style={{
            left: Math.min(window.innerWidth - 220, active.x + 14),
            top: Math.max(10, active.y - 24),
          }}
        >
          <div style={{ color: "rgba(255,255,255,0.68)", marginBottom: 4 }}>{formatFullTime(timestamps[active.idx])}</div>
          {series.map((s) => {
            const v = s.values[active.idx]
            const lp = s.loss?.[active.idx] ?? 0
            return (
              <div key={s.name} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <i className="swatch-dot" style={{ background: s.color }} />
                  {s.name}
                </span>
                <span>
                  <strong>{v === null || v === undefined ? "超时" : formatVal(v)}</strong>
                  {hasLossBand && lp > 0 && (
                    <span style={{ marginLeft: 5, fontSize: 11, color: lp >= 5 ? "#f87171" : "#fbbf24" }}>
                      (丢包 {lp.toFixed(0)}%)
                    </span>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
