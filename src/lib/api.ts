import { useEffect, useState } from "react"

export type Me = {
  title?: string
  site_name?: string
  authed?: boolean
  public?: boolean
  history_days?: number
}

export type Metrics = {
  uptime: number
  cpu: number
  load: [number, number, number]
  mem_total: number
  mem_used: number
  swap_total: number
  swap_used: number
  disk_total: number
  disk_used: number
  net_rx: number
  net_tx: number
  total_rx: number
  total_tx: number
  month_rx: number
  month_tx: number
  tcp: number
  udp: number
  procs: number
}

export type Node = {
  id: number
  name: string
  sort: number
  public: boolean
  online: boolean
  country: string
  group?: string
  public_remark?: string
  last_seen: number
  last_seen_ago?: number | null
  metrics: Metrics | null
  os: string
  kernel: string
  arch: string
  virt: string
  cpu_name: string
  cpu_cores: number
  mem_total: number
  swap_total: number
  disk_total: number
  agent_version: string
  price: number
  currency: string
  billing_cycle: string
  expires_at: string | null
  expires_in?: number | null
  traffic_limit: number
  traffic_base?: number
  traffic_mode: string
  traffic_reset_day: number
  total_rx: number
  total_tx: number
  month_rx: number
  month_tx: number
  month_used?: number
  month_start: string
  day_rx: number
  day_tx: number
  // 站长登录后可见的字段
  hostname?: string
  ip?: string
  remark?: string
}

export type MetricPoint = {
  ts: number
  cpu: number
  cpu_max?: number
  mem_used: number
  swap_used?: number
  disk_used: number
  net_rx: number
  net_tx: number
  net_rx_max?: number
  net_tx_max?: number
  tcp?: number
  udp?: number
  procs?: number
  minutes?: number
}

export type PingPoint = {
  task_id: number
  ts: number
  latency: number | null
  band?: [number, number]
  loss?: number
}

export type HistoryResponse = {
  step?: number
  metrics?: MetricPoint[]
  ping?: PingPoint[]
  probes?: Record<string, string>
  loss?: Record<string, number>
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** 按节点首次出现顺序收集分组名（严格遵循面板拖拽顺序） */
export function groupsOf(nodes: Pick<Node, "group">[]): string[] {
  return [...new Set(nodes.map((n) => n.group ?? "").filter(Boolean))]
}

async function failure(res: Response): Promise<ApiError> {
  const isText = res.headers.get("content-type")?.startsWith("text/plain")
  const text = isText ? (await res.text()).trim() : ""
  return new ApiError(
    res.status,
    text ||
      (res.status >= 500
        ? `服务暂时无法访问（HTTP ${res.status}），稍后再试`
        : `请求被拦截（HTTP ${res.status}），稍后再试`),
  )
}

const TIMEOUT = 20_000
const RETRIES = 4

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const isGet = !init?.method || init.method.toUpperCase() === "GET"
  const maxAttempts = isGet ? RETRIES : 0
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`/api${path}`, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(TIMEOUT),
      })
      if (!res.ok) throw await failure(res)
      const json = await res.json().catch((e) => {
        throw e instanceof SyntaxError ? new ApiError(res.status, "收到的不是状态数据，稍后再试") : e
      })
      return json as T
    } catch (e) {
      if (e instanceof ApiError) throw e
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")
      if (!timedOut || attempt >= maxAttempts) {
        throw new ApiError(0, "网络连接失败，稍后再试")
      }
    }
  }
}

/** 防坏数据：单个节点字段异常时置空 metrics，不影响其他节点渲染 */
export function safeNodes(list: Node[]): Node[] {
  const isNum = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0
  const req = [
    "uptime", "cpu", "mem_total", "mem_used", "swap_total", "swap_used",
    "disk_total", "disk_used", "net_rx", "net_tx", "total_rx", "total_tx",
    "month_rx", "month_tx", "tcp", "udp", "procs",
  ] as const
  return list.map((node) => {
    const m = node.metrics
    const ok =
      !m ||
      (req.every((k) => isNum(m[k])) &&
        Array.isArray(m.load) &&
        m.load.length === 3 &&
        m.load.every(isNum))
    return ok ? node : { ...node, metrics: null }
  })
}

const KEEP = 40
export const speedHistory = new Map<string | null, { rx: number; tx: number }[]>()
export const nodeSparkHistory = new Map<number, number[]>()

function sample(nodes: Node[]) {
  const totals = new Map<string | null, { rx: number; tx: number }>()
  for (const n of nodes) {
    for (const key of [null, n.group ?? ""]) {
      const total = totals.get(key) ?? { rx: 0, tx: 0 }
      if (n.online && n.metrics) {
        total.rx += n.metrics.net_rx
        total.tx += n.metrics.net_tx
      }
      totals.set(key, total)
    }
    const prev = nodeSparkHistory.get(n.id) ?? []
    if (n.online && n.metrics) {
      prev.push(n.metrics.net_rx + n.metrics.net_tx)
      if (prev.length > KEEP) prev.shift()
      nodeSparkHistory.set(n.id, prev)
    }
  }
  for (const key of speedHistory.keys()) {
    if (!totals.has(key)) speedHistory.delete(key)
  }
  for (const [key, total] of totals) {
    const series = speedHistory.get(key) ?? []
    series.push(total)
    if (series.length > KEEP) series.shift()
    speedHistory.set(key, series)
  }
}

const GZIP = typeof DecompressionStream === "function" ? "?gzip" : ""
const frameText = (data: string | Blob) =>
  typeof data === "string"
    ? Promise.resolve(data)
    : new Response(data.stream().pipeThrough(new DecompressionStream("gzip"))).text()

export type ConnectionState = "connecting" | "live" | "polling" | "error"

/**
 * 实时节点订阅：
 * - 连接 /api/ws?gzip，同时兼容旧版文本帧和管理员未压缩帧
 * - 10s 无有效帧看门狗重连
 * - 503/断线时自动退回 5s 轮询 /api/nodes 兜底
 * - 监听 visibilitychange：切后台断开并递增 epoch 丢弃在途请求，回前台立即拉取并重连
 */
export function useNodes() {
  const [nodes, setNodes] = useState<Node[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [closed, setClosed] = useState(false)
  const [conn, setConn] = useState<ConnectionState>("connecting")

  useEffect(() => {
    let socket: WebSocket | null = null
    let poll: ReturnType<typeof setInterval> | null = null
    let retry: ReturnType<typeof setTimeout> | null = null
    let silent: ReturnType<typeof setTimeout> | null = null
    let gap = false
    let epoch = 0

    const receive = (list: Node[]) => {
      const safe = safeNodes(list)
      if (gap) {
        speedHistory.clear()
        nodeSparkHistory.clear()
      }
      gap = false
      sample(safe)
      setNodes(safe)
      setError(null)
      setClosed(false)
    }

    const fetchOnce = () => {
      const started = epoch
      return api<{ nodes: Node[] }>("/nodes")
        .then((d) => {
          if (started === epoch) receive(d.nodes)
        })
        .catch((e: Error) => {
          if (started !== epoch) return
          if (e instanceof ApiError && e.status === 0 && socket?.readyState === WebSocket.OPEN) return
          setError(e.message)
          if (e instanceof ApiError && e.status === 401) {
            setClosed(true)
            setConn("error")
          }
        })
    }

    const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws${GZIP}`

    const connect = () => {
      let opened: WebSocket
      try {
        opened = new WebSocket(wsUrl)
      } catch {
        setConn("polling")
        poll ??= setInterval(fetchOnce, 5000)
        return
      }
      socket = opened
      const watch = () => {
        if (silent) clearTimeout(silent)
        silent = setTimeout(() => {
          setError("实时数据中断，正在重新连接")
          resume()
        }, 10_000)
      }
      watch()

      let decoded = Promise.resolve()
      opened.onmessage = (event) => {
        decoded = decoded
          .then(async () => {
            const payload = JSON.parse(await frameText(event.data))
            if (opened.readyState !== WebSocket.OPEN) return
            if (!Array.isArray(payload?.nodes)) return
            watch()
            receive(payload.nodes)
            setConn("live")
            if (poll) {
              clearInterval(poll)
              poll = null
            }
          })
          .catch((e) => console.warn("live frame dropped:", e))
      }
      opened.onerror = () => opened.close()
      opened.onclose = () => {
        if (silent) clearTimeout(silent)
        setConn("polling")
        poll ??= setInterval(fetchOnce, 5000)
        retry = setTimeout(connect, 5000)
      }
    }

    const pause = () => {
      epoch++
      if (socket) {
        socket.onclose = null
        socket.close()
        socket = null
      }
      if (poll) clearInterval(poll)
      if (retry) clearTimeout(retry)
      if (silent) clearTimeout(silent)
      poll = retry = silent = null
    }

    const resume = () => {
      pause()
      gap = true
      setConn("connecting")
      fetchOnce()
      connect()
    }

    const onVis = () => (document.hidden ? pause() : resume())
    document.addEventListener("visibilitychange", onVis)
    resume()

    return () => {
      document.removeEventListener("visibilitychange", onVis)
      pause()
    }
  }, [])

  return { nodes, error, closed, conn }
}
