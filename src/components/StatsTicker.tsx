import { useEffect, useState, type ReactNode } from "react"

export type TickerItem = {
  key: string
  content: ReactNode
}

/**
 * 手机端「无边框」单条纵向轮播状态卡：
 * - 一次只完整展示一条大字核心指标（无半截裁切、无框中框）
 * - 每 2.8s 平滑向上滑入下一条并循环播放
 * - 点击可立即手动切换下一条
 */
export function StatsTicker({ items }: { items: TickerItem[] }) {
  const count = items.length
  const [index, setIndex] = useState(0)
  const [animating, setAnimating] = useState(true)

  const extended = count >= 2 ? [...items, items[0]] : items

  useEffect(() => {
    if (count < 2) return
    const timer = setInterval(() => {
      setAnimating(true)
      setIndex((prev) => prev + 1)
    }, 2800)
    return () => clearInterval(timer)
  }, [count])

  const handleTransitionEnd = () => {
    if (index >= count) {
      setAnimating(false)
      setIndex(0)
    }
  }

  useEffect(() => {
    if (!animating) {
      const id = requestAnimationFrame(() => setAnimating(true))
      return () => cancelAnimationFrame(id)
    }
  }, [animating])

  const advance = () => {
    if (count < 2) return
    setAnimating(true)
    setIndex((prev) => prev + 1)
  }

  const slotHeight = 84
  const activeDot = count > 0 ? index % count : 0

  return (
    <div
      className="ticker-shell"
      onClick={advance}
      role="region"
      aria-label="集群实时状态轮播，点击切换下一项"
    >
      <div className="ticker-viewport" style={{ height: slotHeight }}>
        <div
          className="ticker-track"
          style={{
            transform: `translateY(-${index * slotHeight}px)`,
            transition: animating ? "transform 0.44s cubic-bezier(0.22, 1, 0.36, 1)" : "none",
          }}
          onTransitionEnd={handleTransitionEnd}
        >
          {extended.map((item, i) => (
            <div
              key={`${item.key}-${i}`}
              className="ticker-slot"
              style={{ height: slotHeight }}
            >
              {item.content}
            </div>
          ))}
        </div>
      </div>

      <div className="ticker-dots" aria-hidden="true">
        {items.map((item, i) => (
          <i key={item.key} className={i === activeDot ? "active" : ""} />
        ))}
        <span className="mono">{activeDot + 1}/{count}</span>
      </div>
    </div>
  )
}
