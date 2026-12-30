const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"]

function unitOf(n: number, base = 1024): number {
  return Math.min(Math.floor(Math.log(n) / Math.log(base)), UNITS.length - 1)
}

/** 商家流量进制：1000 或 1024（旧 hub 缺失时按 1024） */
export const baseOf = (node: { traffic_base?: number }) => (node.traffic_base === 1000 ? 1000 : 1024)

export function bytes(n: number, digits?: number, base = 1024): string {
  if (!n || !Number.isFinite(n) || n < 1) return "0 B"
  const i = unitOf(n, base)
  const v = n / base ** i
  return `${v.toFixed(i === 0 ? 0 : (digits ?? (v >= 100 ? 0 : v >= 10 ? 1 : 2)))} ${UNITS[i]}`
}

export function pair(used: number, total: number, base = 1024): string {
  if (used > 0 && total > 0 && unitOf(used, base) === unitOf(total, base)) {
    const i = unitOf(total, base)
    const f = (n: number) => (n / base ** i).toFixed(i === 0 ? 0 : 2)
    return `${f(used)} / ${f(total)} ${UNITS[i]}`
  }
  return `${bytes(used, undefined, base)} / ${bytes(total, undefined, base)}`
}

export function rate(n: number): string {
  return `${bytes(n, 1)}/s`
}

export function percent(used: number, total: number): number {
  return total > 0 ? (used / total) * 100 : 0
}

export function uptime(seconds: number): string {
  if (!seconds || seconds < 0) return "—"
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return d > 0 ? `${d} 天 ${h} 小时` : h > 0 ? `${h} 小时 ${m} 分` : `${m} 分`
}

export function offlineAgo(seconds: number): string {
  if (!seconds || seconds < 60) return "刚刚离线"
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (d > 0) return `离线 ${d} 天 ${h} 小时`
  if (h > 0) return `离线 ${h} 小时 ${m} 分`
  return `离线 ${m} 分`
}

export function daysUntil(date?: string | null): number | null {
  if (!date) return null
  const target = new Date(`${date}T00:00:00`).getTime()
  if (Number.isNaN(target)) return null
  return Math.ceil((target - Date.now()) / 86400000)
}

/** 优先使用 hub 按商家时区计算好的 expires_in，兼容旧版 hub 回退 expires_at */
export function expiresIn(node: { expires_in?: number | null; expires_at?: string | null }): number | null {
  if (node.expires_in !== undefined) return node.expires_in
  return daysUntil(node.expires_at)
}

/** 仅在 !online 时调用；优先使用 hub 的 last_seen_ago，避免访客时钟偏差 */
export function sinceSeen(node: { last_seen: number; last_seen_ago?: number | null }): number {
  if (node.last_seen_ago !== undefined) return node.last_seen_ago ?? 0
  return node.last_seen ? Math.max(0, Date.now() / 1000 - node.last_seen) : 0
}

export function deployed(node: { cpu_cores: number; mem_total: number }): boolean {
  return node.cpu_cores > 0 || node.mem_total > 0
}

export function expiryLabel(days: number | null): { text: string; tone: "ok" | "warn" | "bad" | "muted" } {
  if (days === null) return { text: "∞", tone: "muted" }
  if (days < 0) return { text: `已过期 ${Math.abs(days)} 天`, tone: "bad" }
  if (days === 0) return { text: "今日到期", tone: "bad" }
  if (days <= 7) return { text: `余 ${days} 天`, tone: "bad" }
  if (days <= 30) return { text: `余 ${days} 天`, tone: "warn" }
  return { text: `余 ${days} 天`, tone: "muted" }
}

const MONEY_CACHE = new Map<string, Intl.NumberFormat>()

export function money(amount: number, currency: string): string {
  if (!currency) return `${amount.toFixed(2)}`
  try {
    let fmt = MONEY_CACHE.get(currency)
    if (!fmt) {
      fmt = new Intl.NumberFormat("zh-CN", {
        style: "currency",
        currency,
        maximumFractionDigits: 2,
      })
      MONEY_CACHE.set(currency, fmt)
    }
    return fmt.format(amount)
  } catch {
    return `${currency} ${amount.toFixed(2)}`.trim()
  }
}

const NAMED_CYCLES: Record<string, number> = {
  monthly: 1,
  quarterly: 3,
  semiannual: 6,
  yearly: 12,
  biennial: 24,
  triennial: 36,
}

export function cycleMonths(billing: string): number {
  if (billing === "once") return 0
  return NAMED_CYCLES[billing] ?? Number(/^(\d+)m$/.exec(billing)?.[1])
}

export function cycleLabel(billing: string): string {
  if (billing === "once") return "一次性"
  const m = cycleMonths(billing)
  if (!m || Number.isNaN(m)) return billing
  if (m === 1) return "月付"
  if (m === 3) return "季付"
  if (m === 6) return "半年付"
  if (m === 12) return "年付"
  return m % 12 === 0 ? `${m / 12} 年付` : `${m} 个月付`
}

export function osShort(name: string): string {
  if (!name) return "—"
  return name.replace("GNU/Linux ", "").replace(/\s*\([^)]*\)\s*$/, "").trim() || name
}

export function cpuShort(name: string): string {
  if (!name) return "—"
  return name
    .replace(/\((R|TM|r|tm)\)/g, "")
    .replace(/\s+(CPU|Processor)\b/g, "")
    .replace(/\s+\d+-Core\b/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** 按 /api/me 的 history_days 动态生成时间范围档位 */
const WINDOWS = [1, 6, 24, 168, 720, 2160]

export function windows(days: number): { hours: number; label: string }[] {
  const safeDays = Math.max(1, Math.min(365, Math.floor(days || 7)))
  const whole = safeDays * 24
  return [...WINDOWS.filter((h) => h * 1.25 <= whole), whole].map((hours) => ({
    hours,
    label: hours < 24 ? `${hours} 小时` : hours === 8760 ? "1 年" : `${hours / 24} 天`,
  }))
}

const HHMM = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })
const MDHHMM = new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })

export function formatTime(ms: number, hours: number): string {
  return hours <= 24 ? HHMM.format(ms) : MDHHMM.format(ms)
}

export function formatFullTime(ms: number): string {
  return new Date(ms).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

/** Hampel 削峰平滑滤波器：只剔除孤立尖峰，保留真实连续波动 */
export function despike(values: (number | null)[], window = 7, sigmas = 3): (number | null)[] {
  const half = window >> 1
  const reach = 2 * half
  const median = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b)
    const h = s.length >> 1
    return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2
  }
  const side = (from: number, step: 1 | -1) => {
    const found: number[] = []
    for (let k = 1; k <= reach && found.length < half; k++) {
      const v = values[from + k * step]
      if (v != null) found.push(v)
    }
    return found
  }
  const isRise = (from: number, v: number, mid: number) => {
    let count = 1
    const ends = [-1, 1].map((step) => {
      let end = 0
      for (let k = 1; k <= reach; k++) {
        const n = values[from + k * step]
        if (n == null) continue
        if (Math.abs(n - v) >= Math.abs(n - mid)) break
        end = k
        count++
      }
      return end
    })
    return count >= 3 && ends[0] + 1 + ends[1] > half
  }

  return values.map((v, i) => {
    if (v === null) return null
    const before = side(i, -1)
    const after = side(i, 1)
    const near = [...before, v, ...after]
    if (near.length < 3) return v
    const mid = median(near)
    const mad = Math.max(median(near.map((n) => Math.abs(n - mid))), 1)
    let spike = Math.abs(v - mid) > sigmas * 1.4826 * mad
    if (!spike && half >= 3 && before.length === half && after.length === half) {
      const [a, b] = [median(before), median(after)]
      const stray = Math.max(...before.map((n) => Math.abs(n - a)), ...after.map((n) => Math.abs(n - b)), 1.4826)
      spike = Math.min(Math.abs(v - a), Math.abs(v - b)) > sigmas * stray && (v > a) === (v > b)
    }
    return spike && !isRise(i, v, mid) ? mid : v
  })
}

export function nodeUsedTraffic(node: { month_used?: number; month_rx: number; month_tx: number; traffic_mode?: string }): number {
  if (typeof node.month_used === "number" && Number.isFinite(node.month_used)) return node.month_used
  if (node.traffic_mode === "tx") return node.month_tx
  if (node.traffic_mode === "rx") return node.month_rx
  if (node.traffic_mode === "max") return Math.max(node.month_rx, node.month_tx)
  return node.month_rx + node.month_tx
}
