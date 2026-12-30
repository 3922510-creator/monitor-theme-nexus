import manifest from "../../theme.json"

type ConfigField = {
  key?: string
  type: string
  default?: unknown
  options?: { value: string; label?: string }[]
  min?: number
  max?: number
  label?: string
  help?: string
}

export type MapStyle = "flat" | "dot" | "globe"

export type ThemeConfig = {
  default_view: "cards" | "table" | "split"
  default_accent: "zinc" | "blue" | "emerald" | "amber"
  columns: number
  map_style: MapStyle
  show_summary: boolean
  show_price: boolean
  show_remark: boolean
  notice: string
}

function fits(field: ConfigField, value: unknown): boolean {
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean"
    case "number":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= (field.min ?? -Infinity) &&
        value <= (field.max ?? Infinity)
      )
    case "select":
      return !!field.options?.some((option) => option.value === value)
    default:
      return typeof value === "string"
  }
}

export const configFields = (manifest.config as ConfigField[]).filter(
  (f): f is ConfigField & { key: string } => f.type !== "title" && typeof f.key === "string",
)

export function defaultConfig(): ThemeConfig {
  return Object.fromEntries(configFields.map((f) => [f.key, f.default])) as ThemeConfig
}

export async function loadConfig(): Promise<ThemeConfig> {
  let saved: Record<string, unknown> = {}
  try {
    const res = await fetch(`/api/themes/${manifest.short}/config`)
    if (res.ok) saved = await res.json()
  } catch {
    // 断网或旧 hub 404 时静默按默认值渲染
  }
  const pick = (f: ConfigField & { key: string }) =>
    fits(f, saved[f.key]) ? saved[f.key] : f.default
  return Object.fromEntries(configFields.map((f) => [f.key, pick(f)])) as ThemeConfig
}

export async function saveConfig(values: Partial<ThemeConfig>): Promise<void> {
  const url = `/api/themes/${manifest.short}/config`
  const read = await fetch(url)
  if (!read.ok) throw new Error((await read.text()).trim() || `读取配置失败（HTTP ${read.status}）`)
  const next: Record<string, unknown> = await read.json()
  for (const f of configFields) {
    if (!(f.key in values)) continue
    const val = (values as Record<string, unknown>)[f.key]
    if (val === f.default) delete next[f.key]
    else next[f.key] = val
  }
  const res = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(next),
  })
  if (!res.ok) throw new Error((await res.text()).trim() || `保存配置失败（HTTP ${res.status}）`)
}
