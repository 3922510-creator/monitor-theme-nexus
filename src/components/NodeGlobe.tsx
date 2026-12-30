import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { feature } from "topojson-client"
import landTopo from "world-atlas/land-110m.json"
import type { Topology, GeometryCollection } from "topojson-specification"
import type { FeatureCollection, MultiPolygon, Polygon, Position } from "geojson"
import type { Node } from "@/lib/api"
import type { MapStyle } from "@/lib/config"

/** 常见国家/地区 ISO alpha-2 到中心经纬度 (lat, lon) */
const COUNTRY_COORDS: Record<string, { lat: number; lon: number; label: string }> = {
  CN: { lat: 31.2, lon: 114.3, label: "中国" },
  HK: { lat: 22.3, lon: 114.2, label: "香港" },
  TW: { lat: 25.0, lon: 121.5, label: "台湾" },
  MO: { lat: 22.2, lon: 113.5, label: "澳门" },
  SG: { lat: 1.35, lon: 103.8, label: "新加坡" },
  JP: { lat: 35.7, lon: 139.7, label: "日本" },
  KR: { lat: 37.6, lon: 127.0, label: "韩国" },
  US: { lat: 36.8, lon: -108.0, label: "美国" },
  CA: { lat: 50.0, lon: -98.0, label: "加拿大" },
  GB: { lat: 51.5, lon: -0.1, label: "英国" },
  DE: { lat: 50.1, lon: 8.7, label: "德国" },
  FR: { lat: 48.9, lon: 2.3, label: "法国" },
  NL: { lat: 52.4, lon: 4.9, label: "荷兰" },
  FI: { lat: 60.2, lon: 24.9, label: "芬兰" },
  SE: { lat: 59.3, lon: 18.1, label: "瑞典" },
  CH: { lat: 47.4, lon: 8.5, label: "瑞士" },
  IT: { lat: 41.9, lon: 12.5, label: "意大利" },
  ES: { lat: 40.4, lon: -3.7, label: "西班牙" },
  RU: { lat: 55.7, lon: 37.6, label: "俄罗斯" },
  AU: { lat: -30.0, lon: 140.0, label: "澳大利亚" },
  NZ: { lat: -38.8, lon: 175.0, label: "新西兰" },
  IN: { lat: 20.5, lon: 78.9, label: "印度" },
  VN: { lat: 14.0, lon: 108.2, label: "越南" },
  TH: { lat: 15.2, lon: 101.0, label: "泰国" },
  MY: { lat: 3.1, lon: 101.7, label: "马来西亚" },
  PH: { lat: 14.6, lon: 121.0, label: "菲律宾" },
  ID: { lat: -4.2, lon: 112.0, label: "印度尼西亚" },
  AE: { lat: 25.2, lon: 55.3, label: "阿联酋" },
  TR: { lat: 40.0, lon: 32.8, label: "土耳其" },
  BR: { lat: -18.5, lon: -46.6, label: "巴西" },
  AR: { lat: -34.6, lon: -60.4, label: "阿根廷" },
  ZA: { lat: -26.2, lon: 28.0, label: "南非" },
  CZ: { lat: 50.1, lon: 14.4, label: "捷克" },
  PL: { lat: 52.2, lon: 21.0, label: "波兰" },
  UA: { lat: 50.4, lon: 30.5, label: "乌克兰" },
  IL: { lat: 32.1, lon: 34.8, label: "以色列" },
  MX: { lat: 21.4, lon: -101.1, label: "墨西哥" },
}

export type RegionSummary = {
  code: string
  label: string
  lat: number
  lon: number
  count: number
  online: number
  nodeIds: number[]
}

export function groupRegions(nodes: Node[]): RegionSummary[] {
  const map = new Map<string, RegionSummary>()
  for (const n of nodes) {
    const code = (n.country || "").toUpperCase()
    const info = COUNTRY_COORDS[code]
    if (!info) continue
    const existing = map.get(code)
    if (existing) {
      existing.count += 1
      if (n.online) existing.online += 1
      existing.nodeIds.push(n.id)
    } else {
      map.set(code, {
        code,
        label: info.label,
        lat: info.lat,
        lon: info.lon,
        count: 1,
        online: n.online ? 1 : 0,
        nodeIds: [n.id],
      })
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count)
}

type Vec3 = { x: number; y: number; z: number }
const DEG = Math.PI / 180

function latLonToVec(lat: number, lon: number): Vec3 {
  const phi = lat * DEG
  const lam = lon * DEG
  return {
    x: Math.cos(phi) * Math.sin(lam),
    y: Math.sin(phi),
    z: Math.cos(phi) * Math.cos(lam),
  }
}

function rotateVec(v: Vec3, rotLon: number, rotLat: number): Vec3 {
  const cosL = Math.cos(rotLon)
  const sinL = Math.sin(rotLon)
  const x1 = v.x * cosL - v.z * sinL
  const z1 = v.x * sinL + v.z * cosL
  const cosP = Math.cos(rotLat)
  const sinP = Math.sin(rotLat)
  return { x: x1, y: v.y * cosP - z1 * sinP, z: v.y * sinP + z1 * cosP }
}

/** 预处理 Natural Earth 110m 大陆矢量环（平面模式剔除南极洲，3D 模式保留全部） */
const RAW_RINGS: { coords: [number, number][]; isAntarctica: boolean; vecs: Vec3[] }[] = (() => {
  const topo = landTopo as unknown as Topology<{ land: GeometryCollection }>
  const fc = feature(topo, topo.objects.land) as unknown as FeatureCollection<Polygon | MultiPolygon>
  const rings: { coords: [number, number][]; isAntarctica: boolean; vecs: Vec3[] }[] = []
  const pushRing = (coords: Position[]) => {
    if (coords.length < 4) return
    let latSum = 0
    for (const [, lat] of coords) latSum += lat
    const pair: [number, number][] = coords.map(([lon, lat]) => [lon, lat])
    rings.push({
      coords: pair,
      isAntarctica: latSum / coords.length < -62,
      vecs: pair.map(([lon, lat]) => latLonToVec(lat, lon)),
    })
  }
  for (const f of fc.features) {
    const g = f.geometry
    if (!g) continue
    if (g.type === "Polygon") {
      for (const r of g.coordinates) pushRing(r)
    } else if (g.type === "MultiPolygon") {
      for (const poly of g.coordinates) {
        for (const r of poly) pushRing(r)
      }
    }
  }
  return rings
})()

/** 懒计算点阵世界地图陆地点位 */
let cachedDotPoints: [number, number][] | null = null
function getDotPoints(): [number, number][] {
  if (cachedDotPoints) return cachedDotPoints
  const pts: [number, number][] = []
  const w = 180
  const h = 90
  const off = document.createElement("canvas")
  off.width = w
  off.height = h
  const octx = off.getContext("2d")
  if (!octx) return pts
  octx.fillStyle = "#fff"
  for (const ring of RAW_RINGS) {
    if (ring.isAntarctica) continue
    octx.beginPath()
    ring.coords.forEach(([lon, lat], i) => {
      const x = ((lon + 180) / 360) * w
      const y = ((80 - lat) / 138) * h
      if (i === 0) octx.moveTo(x, y)
      else octx.lineTo(x, y)
    })
    octx.closePath()
    octx.fill()
  }
  const data = octx.getImageData(0, 0, w, h).data
  for (let gy = 2; gy < h - 2; gy += 3) {
    for (let gx = 2; gx < w - 2; gx += 3) {
      if (data[(gy * w + gx) * 4 + 3] > 90) {
        const lon = (gx / w) * 360 - 180
        const lat = 80 - (gy / h) * 138
        pts.push([lon, lat])
      }
    }
  }
  cachedDotPoints = pts
  return pts
}

/** 球面两点大圆弧采样 */
function buildArcPoints(from: Vec3, to: Vec3, steps = 34): Vec3[] {
  const pts: Vec3[] = []
  const dot = Math.max(-1, Math.min(1, from.x * to.x + from.y * to.y + from.z * to.z))
  const angle = Math.acos(dot)
  const liftMax = Math.min(0.3, 0.08 + angle * 0.14)
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const vx = from.x * (1 - t) + to.x * t
    const vy = from.y * (1 - t) + to.y * t
    const vz = from.z * (1 - t) + to.z * t
    const len = Math.hypot(vx, vy, vz) || 1
    const lift = 1 + Math.sin(t * Math.PI) * liftMax
    pts.push({ x: (vx / len) * lift, y: (vy / len) * lift, z: (vz / len) * lift })
  }
  return pts
}

/** 将 hex / rgb 颜色转为 rgba() 字符串 */
function withAlpha(color: string, alpha: number): string {
  const c = color.trim()
  if (c.startsWith("#")) {
    let hex = c.slice(1)
    if (hex.length === 3) hex = hex.split("").map((ch) => ch + ch).join("")
    const n = parseInt(hex, 16)
    if (!Number.isNaN(n)) {
      return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
    }
  }
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (m) return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha})`
  return c
}

/** 柔和平面投影（以大西洋居中，纬度裁切至 [-58, 80]） */
function projectFlat(lon: number, lat: number, w: number, h: number): [number, number] {
  const padX = Math.max(6, w * 0.025)
  const padY = Math.max(6, h * 0.04)
  const uw = w - padX * 2
  const uh = h - padY * 2
  const clampedLat = Math.max(-58, Math.min(80, lat))
  const x = padX + ((lon + 180) / 360) * uw
  const y = padY + ((80 - clampedLat) / 138) * uh
  return [x, y]
}

export function NodeGlobe({
  regions,
  themeKey,
  focusCode,
  style = "flat",
  onSelectRegion,
}: {
  regions: RegionSummary[]
  themeKey: string
  focusCode: string | null
  style?: MapStyle
  onSelectRegion?: (region: RegionSummary) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const globeStateRef = useRef({
    rotLon: 1.98, // 初始正对东亚/亚太
    rotLat: 0.36,
    targetLon: null as number | null,
    targetLat: null as number | null,
    velLon: 0,
    velLat: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
    moved: false,
  })
  const [activeRegion, setActiveRegion] = useState<RegionSummary | null>(null)
  const [hoverCode, setHoverCode] = useState<string | null>(null)
  const projectedPinsRef = useRef<{ region: RegionSummary; x: number; y: number; z?: number }[]>([])

  useEffect(() => {
    if (!activeRegion && regions.length > 0) setActiveRegion(regions[0])
    else if (activeRegion && !regions.some((r) => r.code === activeRegion.code)) {
      setActiveRegion(regions[0] ?? null)
    }
  }, [regions, activeRegion])

  useEffect(() => {
    if (!focusCode) return
    const target = regions.find((r) => r.code === focusCode)
    if (!target) return
    setActiveRegion(target)
    if (style === "globe") {
      globeStateRef.current.targetLon = target.lon * DEG
      globeStateRef.current.targetLat = Math.max(-0.85, Math.min(0.85, target.lat * DEG))
      globeStateRef.current.velLon = 0
      globeStateRef.current.velLat = 0
    }
  }, [focusCode, regions, style])

  const arcs3d = useMemo(() => {
    if (style !== "globe" || regions.length < 2) return []
    const hub = regions[0]
    const hubVec = latLonToVec(hub.lat, hub.lon)
    return regions.slice(1, 8).map((r) => buildArcPoints(hubVec, latLonToVec(r.lat, r.lon)))
  }, [regions, style])

  const displayCode = hoverCode ?? activeRegion?.code ?? null
  const displayRegion = useMemo(
    () => regions.find((r) => r.code === displayCode) ?? activeRegion,
    [regions, displayCode, activeRegion],
  )

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    let raf = 0

    const readPalette = () => {
      const s = getComputedStyle(document.documentElement)
      const isDark = document.documentElement.getAttribute("data-theme") !== "light"
      return {
        isDark,
        surface: s.getPropertyValue("--bg-surface").trim() || (isDark ? "#121417" : "#ffffff"),
        accent: s.getPropertyValue("--accent").trim() || (isDark ? "#34d399" : "#059669"),
        ok: s.getPropertyValue("--status-ok").trim() || "#10b981",
        bad: s.getPropertyValue("--status-bad").trim() || "#ef4444",
        land: isDark ? "#232a35" : "#dfe5ec",
        landStroke: isDark ? "#303a48" : "#cbd4df",
        dot: isDark ? "#313c4b" : "#c2ccd8",
        grid: isDark ? "rgba(255, 255, 255, 0.055)" : "rgba(15, 23, 42, 0.06)",
      }
    }

    const pal = readPalette()
    const dotPoints = style === "dot" ? getDotPoints() : []

    const render = (now: number) => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const cw = Math.max(120, Math.round(rect.width))
      const ch = Math.max(90, Math.round(rect.height))
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr)
        canvas.height = Math.round(ch * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cw, ch)

      const pulse = (now * 0.00125) % 1
      const compact = cw < 220
      const pins: { region: RegionSummary; x: number; y: number; z?: number }[] = []

      if (style === "flat" || style === "dot") {
        // 细微经纬网格
        ctx.strokeStyle = pal.grid
        ctx.lineWidth = 1
        for (const lat of [-30, 0, 30, 60]) {
          const [, y] = projectFlat(0, lat, cw, ch)
          ctx.beginPath()
          ctx.moveTo(6, y)
          ctx.lineTo(cw - 6, y)
          ctx.stroke()
        }
        for (const lon of [-120, -60, 0, 60, 120]) {
          const [x] = projectFlat(lon, 0, cw, ch)
          ctx.beginPath()
          ctx.moveTo(x, 6)
          ctx.lineTo(x, ch - 6)
          ctx.stroke()
        }

        if (style === "flat") {
          ctx.fillStyle = pal.land
          ctx.strokeStyle = pal.landStroke
          ctx.lineWidth = compact ? 0.5 : 0.65
          for (const ring of RAW_RINGS) {
            if (ring.isAntarctica) continue
            ctx.beginPath()
            for (let i = 0; i < ring.coords.length; i++) {
              const [x, y] = projectFlat(ring.coords[i][0], ring.coords[i][1], cw, ch)
              if (i === 0) ctx.moveTo(x, y)
              else ctx.lineTo(x, y)
            }
            ctx.closePath()
            ctx.fill()
            ctx.stroke()
          }
        } else {
          ctx.fillStyle = pal.dot
          const dotR = compact ? 1.0 : cw < 340 ? 1.4 : 1.75
          for (let i = 0; i < dotPoints.length; i++) {
            const [x, y] = projectFlat(dotPoints[i][0], dotPoints[i][1], cw, ch)
            ctx.beginPath()
            ctx.arc(x, y, dotR, 0, Math.PI * 2)
            ctx.fill()
          }
        }

        // 柔和连接弧线
        if (regions.length > 1) {
          const hub = regions[0]
          const [hx, hy] = projectFlat(hub.lon, hub.lat, cw, ch)
          ctx.strokeStyle = withAlpha(pal.accent, pal.isDark ? 0.42 : 0.45)
          ctx.lineWidth = compact ? 0.9 : 1.2
          ctx.setLineDash([3, 3])
          for (let i = 1; i < Math.min(regions.length, 10); i++) {
            const [tx, ty] = projectFlat(regions[i].lon, regions[i].lat, cw, ch)
            const mx = (hx + tx) / 2
            const lift = Math.min(ch * 0.24, Math.abs(tx - hx) * 0.22)
            const my = Math.max(6, Math.min(hy, ty) - lift)
            ctx.beginPath()
            ctx.moveTo(hx, hy)
            ctx.quadraticCurveTo(mx, my, tx, ty)
            ctx.stroke()
          }
          ctx.setLineDash([])
        }

        // 节点坐标点与脉冲环
        for (const r of regions) {
          const [x, y] = projectFlat(r.lon, r.lat, cw, ch)
          pins.push({ region: r, x, y, z: 1 })
          const isSel = r.code === displayCode
          const hasOffline = r.online < r.count
          const color = hasOffline ? pal.bad : isSel ? pal.accent : pal.ok

          if (isSel) {
            ctx.beginPath()
            ctx.arc(x, y, (compact ? 3.5 : 4.8) + pulse * (compact ? 8 : 13), 0, Math.PI * 2)
            ctx.strokeStyle = withAlpha(color, (1 - pulse) * 0.65)
            ctx.lineWidth = compact ? 1.1 : 1.4
            ctx.stroke()
          }

          ctx.beginPath()
          ctx.arc(x, y, isSel ? (compact ? 3.6 : 4.8) : (compact ? 2.4 : 3.3), 0, Math.PI * 2)
          ctx.fillStyle = color
          ctx.fill()
          ctx.strokeStyle = pal.surface
          ctx.lineWidth = compact ? 1.1 : 1.5
          ctx.stroke()
        }
      } else {
        // 3D 旋转地球模式
        const st = globeStateRef.current
        if (!st.dragging) {
          if (st.targetLon !== null && st.targetLat !== null) {
            let dLon = st.targetLon - st.rotLon
            while (dLon > Math.PI) dLon -= Math.PI * 2
            while (dLon < -Math.PI) dLon += Math.PI * 2
            const dLat = st.targetLat - st.rotLat
            st.rotLon += dLon * 0.08
            st.rotLat += dLat * 0.08
            if (Math.abs(dLon) < 0.004 && Math.abs(dLat) < 0.004) {
              st.targetLon = null
              st.targetLat = null
            }
          } else {
            st.rotLon += st.velLon + 0.0018
            st.rotLat = Math.max(-0.9, Math.min(0.9, st.rotLat + st.velLat))
            st.velLon *= 0.92
            st.velLat *= 0.92
          }
        }

        const cx = cw / 2
        const cy = ch / 2
        const R = Math.min(cw, ch) * 0.44

        // 球体底色
        const g = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R)
        g.addColorStop(0, pal.isDark ? "#1a2230" : "#f4f7fa")
        g.addColorStop(1, pal.isDark ? "#0b1018" : "#e2e8f0")
        ctx.beginPath()
        ctx.arc(cx, cy, R, 0, Math.PI * 2)
        ctx.fillStyle = g
        ctx.fill()
        ctx.strokeStyle = pal.landStroke
        ctx.lineWidth = 1
        ctx.stroke()

        // 大陆裁剪
        ctx.save()
        ctx.beginPath()
        ctx.arc(cx, cy, R - 0.5, 0, Math.PI * 2)
        ctx.clip()
        ctx.fillStyle = pal.land
        ctx.strokeStyle = pal.landStroke
        ctx.lineWidth = 0.55
        for (const ring of RAW_RINGS) {
          let visible = false
          ctx.beginPath()
          for (let i = 0; i < ring.vecs.length; i++) {
            const p = rotateVec(ring.vecs[i], st.rotLon, st.rotLat)
            if (p.z > -0.05) visible = true
            const x = cx + p.x * R
            const y = cy - p.y * R
            if (i === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          if (visible) {
            ctx.closePath()
            ctx.fill()
            ctx.stroke()
          }
        }
        ctx.restore()

        // 大圆弧线
        ctx.strokeStyle = withAlpha(pal.accent, pal.isDark ? 0.38 : 0.42)
        ctx.lineWidth = 1.1
        for (const arcPts of arcs3d) {
          ctx.beginPath()
          let penDown = false
          for (const v of arcPts) {
            const p = rotateVec(v, st.rotLon, st.rotLat)
            if (p.z > 0.02) {
              const x = cx + p.x * R
              const y = cy - p.y * R
              if (!penDown) {
                ctx.moveTo(x, y)
                penDown = true
              } else {
                ctx.lineTo(x, y)
              }
            } else {
              penDown = false
            }
          }
          ctx.stroke()
        }

        // 节点坐标
        for (const r of regions) {
          const p = rotateVec(latLonToVec(r.lat, r.lon), st.rotLon, st.rotLat)
          if (p.z < -0.05) continue
          const x = cx + p.x * R
          const y = cy - p.y * R
          pins.push({ region: r, x, y, z: p.z })
          const isSel = r.code === displayCode
          const hasOffline = r.online < r.count
          const color = hasOffline ? pal.bad : isSel ? pal.accent : pal.ok
          const alpha = p.z < 0.15 ? Math.max(0.25, (p.z + 0.05) / 0.2) : 1

          ctx.globalAlpha = alpha
          if (isSel) {
            ctx.beginPath()
            ctx.arc(x, y, 4.5 + pulse * 12, 0, Math.PI * 2)
            ctx.strokeStyle = withAlpha(color, (1 - pulse) * 0.65)
            ctx.lineWidth = 1.4
            ctx.stroke()
          }
          ctx.beginPath()
          ctx.arc(x, y, isSel ? 4.6 : 3.2, 0, Math.PI * 2)
          ctx.fillStyle = color
          ctx.fill()
          ctx.strokeStyle = pal.surface
          ctx.lineWidth = 1.4
          ctx.stroke()
          ctx.globalAlpha = 1
        }
      }

      projectedPinsRef.current = pins
      raf = requestAnimationFrame(render)
    }

    raf = requestAnimationFrame(render)
    return () => cancelAnimationFrame(raf)
  }, [regions, arcs3d, themeKey, displayCode, style])

  const findHit = (ev: PointerEvent<HTMLCanvasElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect()
    const px = ev.clientX - rect.left
    const py = ev.clientY - rect.top
    let hit: RegionSummary | null = null
    let minDist = 20
    for (const item of projectedPinsRef.current) {
      if ((item.z ?? 1) < -0.05) continue
      const d = Math.hypot(item.x - px, item.y - py)
      if (d < minDist) {
        minDist = d
        hit = item.region
      }
    }
    return hit
  }

  const onDown = (ev: PointerEvent<HTMLCanvasElement>) => {
    if (style === "globe") {
      ev.currentTarget.setPointerCapture?.(ev.pointerId)
      const st = globeStateRef.current
      st.dragging = true
      st.targetLon = null
      st.targetLat = null
      st.velLon = 0
      st.velLat = 0
      st.lastX = ev.clientX
      st.lastY = ev.clientY
      st.moved = false
      return
    }
    const hit = findHit(ev)
    if (hit) {
      setActiveRegion(hit)
      onSelectRegion?.(hit)
    }
  }

  const onMove = (ev: PointerEvent<HTMLCanvasElement>) => {
    if (style === "globe") {
      const st = globeStateRef.current
      if (!st.dragging) return
      const dx = ev.clientX - st.lastX
      const dy = ev.clientY - st.lastY
      if (Math.abs(dx) + Math.abs(dy) > 3) st.moved = true
      st.rotLon += dx * 0.0085
      st.rotLat = Math.max(-0.9, Math.min(0.9, st.rotLat + dy * 0.0065))
      st.velLon = dx * 0.0038
      st.velLat = dy * 0.0022
      st.lastX = ev.clientX
      st.lastY = ev.clientY
      return
    }
    if (ev.pointerType !== "mouse") return
    const hit = findHit(ev)
    setHoverCode(hit?.code ?? null)
    ev.currentTarget.style.cursor = hit ? "pointer" : "default"
  }

  const onUp = (ev: PointerEvent<HTMLCanvasElement>) => {
    if (style !== "globe") return
    const st = globeStateRef.current
    ev.currentTarget.releasePointerCapture?.(ev.pointerId)
    st.dragging = false
    if (!st.moved) {
      const hit = findHit(ev)
      if (hit) {
        setActiveRegion(hit)
        onSelectRegion?.(hit)
      }
    }
  }

  return (
    <div className="globe-panel">
      <canvas
        ref={canvasRef}
        className={`globe-canvas ${style === "globe" ? "is-globe" : ""}`}
        aria-label={style === "globe" ? "全球节点分布地球，可拖动旋转查看" : "全球节点分布世界地图"}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => { if (style !== "globe") setHoverCode(null) }}
      />
      <div className="globe-caption">
        {displayRegion ? (
          <>
            <span
              className="globe-pin-dot"
              style={{ background: displayRegion.online < displayRegion.count ? "var(--status-bad)" : "var(--accent)" }}
            />
            <span>{displayRegion.label}</span>
            <strong className="mono">{displayRegion.online}/{displayRegion.count}</strong>
          </>
        ) : (
          <span>{style === "globe" ? "拖动旋转地球" : "全球节点分布"}</span>
        )}
      </div>
    </div>
  )
}
