const FLAGS = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("/node_modules/country-flag-icons/3x2/*.svg", {
      query: "?url",
      import: "default",
      eager: true,
    }),
  ).map(([path, url]) => [path.match(/([\w-]+)\.svg$/)?.[1] ?? "", url]),
)

export function Flag({ code, size = "sm" }: { code?: string; size?: "sm" | "lg" }) {
  const upper = (code ?? "").toUpperCase()
  const src = FLAGS[upper]
  const style = size === "lg" ? { width: 26, height: 18 } : undefined
  if (!src) {
    return (
      <span className="flag-box" style={style} title={upper || "未知地区"}>
        {upper.slice(0, 2) || "--"}
      </span>
    )
  }
  return (
    <span className="flag-box" style={style} title={upper}>
      <img src={src} alt={upper} loading="lazy" />
    </span>
  )
}
