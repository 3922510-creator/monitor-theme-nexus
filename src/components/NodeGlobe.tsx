import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { feature } from "topojson-client"
import landTopo from "world-atlas/land-110m.json"
import type { Topology, GeometryCollection } from "topojson-specification"
import type { FeatureCollection, MultiPolygon, Polygon, Position } from "geojson"
import type { Node } from "@/lib/api"
import type { MapStyle } from "@/lib/config"

/** 常见国家/地区 ISO alpha-2 到中心经纬度 (lat, lon) 与聚焦缩放倍率 */
const COUNTRY_COORDS: Record<string, { lat: number; lon: number; label: string; zoom?: number }> = {
  CN: { lat: 33.0, lon: 109.0, label: "中国", zoom: 2.3 },
  HK: { lat: 22.3, lon: 114.2, label: "香港", zoom: 3.1 },
  TW: { lat: 24.5, lon: 121.2, label: "台湾", zoom: 3.0 },
  MO: { lat: 22.2, lon: 113.5, label: "澳门", zoom: 3.1 },
  SG: { lat: 1.35, lon: 103.8, label: "新加坡", zoom: 3.0 },
  JP: { lat: 36.2, lon: 138.2, label: "日本", zoom: 2.75 },
  KR: { lat: 37.0, lon: 127.5, label: "韩国", zoom: 2.85 },
  US: { lat: 37.5, lon: -99.0, label: "美国", zoom: 2.1 },
  CA: { lat: 52.0, lon: -98.0, label: "加拿大", zoom: 2.0 },
  GB: { lat: 52.5, lon: -1.5, label: "英国", zoom: 2.7 },
  DE: { lat: 50.5, lon: 9.5, label: "德国", zoom: 2.6 },
  FR: { lat: 47.0, lon: 2.3, label: "法国", zoom: 2.6 },
  NL: { lat: 52.4, lon: 5.2, label: "荷兰", zoom: 2.9 },
  FI: { lat: 62.0, lon: 25.0, label: "芬兰", zoom: 2.5 },
  SE: { lat: 60.5, lon: 16.5, label: "瑞典", zoom: 2.5 },
  CH: { lat: 46.8, lon: 8.2, label: "瑞士", zoom: 2.9 },
  IT: { lat: 42.5, lon: 12.5, label: "意大利", zoom: 2.7 },
  ES: { lat: 40.4, lon: -3.7, label: "西班牙", zoom: 2.6 },
  RU: { lat: 57.5, lon: 62.0, label: "俄罗斯", zoom: 1.9 },
  AU: { lat: -27.5, lon: 135.0, label: "澳大利亚", zoom: 2.15 },
  NZ: { lat: -40.5, lon: 173.5, label: "新西兰", zoom: 2.65 },
  IN: { lat: 21.5, lon: 78.9, label: "印度", zoom: 2.35 },
  VN: { lat: 15.0, lon: 107.8, label: "越南", zoom: 2.75 },
  TH: { lat: 15.2, lon: 101.0, label: "泰国", zoom: 2.75 },
  MY: { lat: 3.1, lon: 101.7, label: "马来西亚", zoom: 2.85 },
  PH: { lat: 13.8, lon: 121.5, label: "菲律宾", zoom: 2.75 },
  ID: { lat: -3.2, lon: 113.0, label: "印度尼西亚", zoom: 2.35 },
  AE: { lat: 24.5, lon: 54.5, label: "阿联酋", zoom: 2.85 },
  TR: { lat: 39.2, lon: 34.5, label: "土耳其", zoom: 2.55 },
  BR: { lat: -14.5, lon: -51.0, label: "巴西", zoom: 2.05 },
  AR: { lat: -34.6, lon: -63.0, label: "阿根廷", zoom: 2.15 },
  ZA: { lat: -28.0, lon: 25.0, label: "南非", zoom: 2.4 },
  CZ: { lat: 49.9, lon: 15.3, label: "捷克", zoom: 2.85 },
  PL: { lat: 52.0, lon: 19.5, label: "波兰", zoom: 2.75 },
  UA: { lat: 49.2, lon: 31.2, label: "乌克兰", zoom: 2.55 },
  IL: { lat: 31.6, lon: 34.9, label: "以色列", zoom: 3.0 },
  MX: { lat: 22.4, lon: -101.5, label: "墨西哥", zoom: 2.4 },
}

export type RegionSummary = {
  code: string
  label: string
  lat: number
  lon: number
  zoom: number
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
        zoom: info.zoom ?? 2.6,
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
  const w = 240
  const h = 112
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
      const y = ((82 - lat) / 140) * h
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
        pts.push([(gx / w) * 360 - 180, 82 - (gy / h) * 140])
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

const DEFAULT_CAM = { lon: 18, lat: 20, zoom: 1.0 }

/** 全背景交互地图组件（用于 flat / dot 铺满概览上半区底图，点击地区丝滑运镜缩放） */
export function FullBleedMap({
  regions,
  themeKey,
  focusCode,
  style,
  onSelectRegion,
}: {
  regions: RegionSummary[]
  themeKey: string
  focusCode: string | null
  style: "flat" | "dot"
  onSelectRegion?: (region: RegionSummary | null) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const camRef = useRef({ ...DEFAULT_CAM })
  const targetRef = useRef({ ...DEFAULT_CAM })
  const pinsRef = useRef<{ region: RegionSummary; x: number; y: number }[]>([])

  useEffect(() => {
    if (!focusCode) {
      targetRef.current = { ...DEFAULT_CAM }
      return
    }
    const target = regions.find((r) => r.code === focusCode)
    if (target) {
      targetRef.current = { lon: target.lon, lat: target.lat, zoom: target.zoom }
    } else {
      targetRef.current = { ...DEFAULT_CAM }
    }
  }, [focusCode, regions])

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
        land: isDark ? "rgba(148, 163, 184, 0.19)" : "rgba(100, 116, 139, 0.20)",
        landStroke: isDark ? "rgba(148, 163, 184, 0.28)" : "rgba(100, 116, 139, 0.32)",
        dot: isDark ? "rgba(148, 163, 184, 0.34)" : "rgba(71, 85, 105, 0.30)",
        grid: isDark ? "rgba(255, 255, 255, 0.045)" : "rgba(15, 23, 42, 0.045)",
      }
    }

    const pal = readPalette()
    const dotPoints = style === "dot" ? getDotPoints() : []

    const project = (lon: number, lat: number, cw: number, ch: number): [number, number] => {
      const cam = camRef.current
      const aspect = cw / Math.max(1, ch)
      // 严格等比缩放（scaleX === scaleY），避免电脑宽屏横向拉伸变形
      const fitScale = Math.min(cw / 345, ch / 132)
      const baseScale = aspect > 3.0 ? Math.max(fitScale, cw / 470) : fitScale
      // 宽屏下略微收束局部放大倍率，确保地区轮廓完整不裁切
      const zoomFactor = aspect > 3.0 ? 0.62 : 0.95
      const effZoom = 1 + (cam.zoom - 1) * zoomFactor
      const scale = baseScale * effZoom
      // 全球视角居中偏右；聚焦单地区时停在右侧黄金位置（避开左侧悬浮数据）
      const t = Math.min(1, (cam.zoom - 1) / 1.15)
      const anchorX = cw * ((aspect > 3.0 ? 0.58 : 0.52) + t * 0.10)
      const anchorY = ch * 0.50
      return [anchorX + (lon - cam.lon) * scale, anchorY - (lat - cam.lat) * scale]
    }

    const render = (now: number) => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const cw = Math.max(200, Math.round(rect.width))
      const ch = Math.max(120, Math.round(rect.height))
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr)
        canvas.height = Math.round(ch * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cw, ch)

      // 丝滑阻尼运镜
      const cam = camRef.current
      const tgt = targetRef.current
      cam.lon += (tgt.lon - cam.lon) * 0.085
      cam.lat += (tgt.lat - cam.lat) * 0.085
      cam.zoom += (tgt.zoom - cam.zoom) * 0.085

      const pulse = (now * 0.00125) % 1

      // 细微经纬网格
      ctx.strokeStyle = pal.grid
      ctx.lineWidth = 1
      for (let lat = -40; lat <= 70; lat += 20) {
        const [, y] = project(0, lat, cw, ch)
        if (y >= -2 && y <= ch + 2) {
          ctx.beginPath()
          ctx.moveTo(0, y)
          ctx.lineTo(cw, y)
          ctx.stroke()
        }
      }
      for (let lon = -150; lon <= 150; lon += 30) {
        const [x] = project(lon, 0, cw, ch)
        if (x >= -2 && x <= cw + 2) {
          ctx.beginPath()
          ctx.moveTo(x, 0)
          ctx.lineTo(x, ch)
          ctx.stroke()
        }
      }

      if (style === "flat") {
        ctx.fillStyle = pal.land
        ctx.strokeStyle = pal.landStroke
        ctx.lineWidth = 0.7
        for (const ring of RAW_RINGS) {
          if (ring.isAntarctica) continue
          ctx.beginPath()
          for (let i = 0; i < ring.coords.length; i++) {
            const [x, y] = project(ring.coords[i][0], ring.coords[i][1], cw, ch)
            if (i === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.closePath()
          ctx.fill()
          ctx.stroke()
        }
      } else {
        ctx.fillStyle = pal.dot
        const dotR = Math.min(2.6, 1.35 + (cam.zoom - 1) * 0.45)
        for (let i = 0; i < dotPoints.length; i++) {
          const [x, y] = project(dotPoints[i][0], dotPoints[i][1], cw, ch)
          if (x < -4 || x > cw + 4 || y < -4 || y > ch + 4) continue
          ctx.beginPath()
          ctx.arc(x, y, dotR, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      // 从主节点区域出发的柔和虚线弧线
      if (regions.length > 1) {
        const hub = regions[0]
        const [hx, hy] = project(hub.lon, hub.lat, cw, ch)
        ctx.strokeStyle = withAlpha(pal.accent, pal.isDark ? 0.38 : 0.42)
        ctx.lineWidth = 1.25
        ctx.setLineDash([3, 3])
        for (let i = 1; i < Math.min(regions.length, 10); i++) {
          const [tx, ty] = project(regions[i].lon, regions[i].lat, cw, ch)
          const mx = (hx + tx) / 2
          const my = Math.min(hy, ty) - Math.min(64, Math.abs(tx - hx) * 0.18)
          ctx.beginPath()
          ctx.moveTo(hx, hy)
          ctx.quadraticCurveTo(mx, my, tx, ty)
          ctx.stroke()
        }
        ctx.setLineDash([])
      }

      // 节点坐标与脉冲环（保持干净无重叠文字）
      const pins: { region: RegionSummary; x: number; y: number }[] = []
      const activeFallback = focusCode ?? regions[0]?.code ?? null
      for (const r of regions) {
        const [x, y] = project(r.lon, r.lat, cw, ch)
        pins.push({ region: r, x, y })
        const isSel = r.code === activeFallback
        const hasOffline = r.online < r.count
        const color = hasOffline ? pal.bad : isSel ? pal.accent : pal.ok
        const size = isSel ? 5.2 : 3.6

        if (isSel) {
          ctx.beginPath()
          ctx.arc(x, y, size + pulse * 18, 0, Math.PI * 2)
          ctx.strokeStyle = withAlpha(color, (1 - pulse) * 0.65)
          ctx.lineWidth = 1.6
          ctx.stroke()

          ctx.beginPath()
          ctx.arc(x, y, size + 6, 0, Math.PI * 2)
          ctx.fillStyle = withAlpha(color, 0.16)
          ctx.fill()
        }

        ctx.beginPath()
        ctx.arc(x, y, size, 0, Math.PI * 2)
        ctx.fillStyle = color
        ctx.fill()
        ctx.strokeStyle = pal.surface
        ctx.lineWidth = 1.6
        ctx.stroke()
      }

      pinsRef.current = pins
      raf = requestAnimationFrame(render)
    }

    raf = requestAnimationFrame(render)
    return () => cancelAnimationFrame(raf)
  }, [regions, themeKey, focusCode, style])

  const findHit = (ev: PointerEvent<HTMLCanvasElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect()
    const px = ev.clientX - rect.left
    const py = ev.clientY - rect.top
    let hit: RegionSummary | null = null
    let minDist = 20
    for (const item of pinsRef.current) {
      const d = Math.hypot(item.x - px, item.y - py)
      if (d < minDist) {
        minDist = d
        hit = item.region
      }
    }
    return hit
  }

  return (
    <canvas
      ref={canvasRef}
      className="fullbleed-map-canvas"
      aria-label="全背景全球节点分布地图"
      onPointerMove={(ev) => {
        if (ev.pointerType !== "mouse") return
        ev.currentTarget.style.cursor = findHit(ev) ? "pointer" : "default"
      }}
      onPointerDown={(ev) => {
        const hit = findHit(ev)
        if (hit) onSelectRegion?.(hit)
      }}
    />
  )
}

/** 3D 旋转地球组件（供后台选择「3D 旋转地球」模式使用） */
export function NodeGlobe({
  regions,
  themeKey,
  focusCode,
  style = "globe",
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
    rotLon: 1.98,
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
  const projectedPinsRef = useRef<{ region: RegionSummary; x: number; y: number; z: number }[]>([])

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
    globeStateRef.current.targetLon = target.lon * DEG
    globeStateRef.current.targetLat = Math.max(-0.85, Math.min(0.85, target.lat * DEG))
    globeStateRef.current.velLon = 0
    globeStateRef.current.velLat = 0
  }, [focusCode, regions])

  const arcs3d = useMemo(() => {
    if (regions.length < 2) return []
    const hub = regions[0]
    const hubVec = latLonToVec(hub.lat, hub.lon)
    return regions.slice(1, 8).map((r) => buildArcPoints(hubVec, latLonToVec(r.lat, r.lon)))
  }, [regions])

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
      }
    }

    const pal = readPalette()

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
      const pulse = (now * 0.00125) % 1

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

      const pins: { region: RegionSummary; x: number; y: number; z: number }[] = []
      for (const r of regions) {
        const p = rotateVec(latLonToVec(r.lat, r.lon), st.rotLon, st.rotLat)
        if (p.z < -0.05) continue
        const x = cx + p.x * R
        const y = cy - p.y * R
        pins.push({ region: r, x, y, z: p.z })
        const isSel = r.code === activeRegion?.code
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

      projectedPinsRef.current = pins
      raf = requestAnimationFrame(render)
    }

    raf = requestAnimationFrame(render)
    return () => cancelAnimationFrame(raf)
  }, [regions, arcs3d, themeKey, activeRegion?.code, style])

  const onDown = (ev: PointerEvent<HTMLCanvasElement>) => {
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
  }

  const onMove = (ev: PointerEvent<HTMLCanvasElement>) => {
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
  }

  const onUp = (ev: PointerEvent<HTMLCanvasElement>) => {
    const st = globeStateRef.current
    ev.currentTarget.releasePointerCapture?.(ev.pointerId)
    st.dragging = false
    if (!st.moved) {
      const rect = ev.currentTarget.getBoundingClientRect()
      const px = ev.clientX - rect.left
      const py = ev.clientY - rect.top
      let hit: RegionSummary | null = null
      let minDist = 20
      for (const item of projectedPinsRef.current) {
        if (item.z < -0.05) continue
        const d = Math.hypot(item.x - px, item.y - py)
        if (d < minDist) {
          minDist = d
          hit = item.region
        }
      }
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
        className="globe-canvas is-globe"
        aria-label="全球节点分布地球，可拖动旋转查看"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      />
      <div className="globe-caption">
        {activeRegion ? (
          <>
            <span
              className="globe-pin-dot"
              style={{ background: activeRegion.online < activeRegion.count ? "var(--status-bad)" : "var(--accent)" }}
            />
            <span>{activeRegion.label}</span>
            <strong className="mono">{activeRegion.online}/{activeRegion.count}</strong>
          </>
        ) : (
          <span>拖动旋转地球</span>
        )}
      </div>
    </div>
  )
}
