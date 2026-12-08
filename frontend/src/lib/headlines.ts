import { useMemo, useState } from "react"
import { useAqiLatest, useEvents, useFirePoints } from "@/lib/api"

const DAY = 86400

/** The day's headline figures, shared by the ticker, the nameplate's ears and the footer. */
export function useHeadlines() {
  const fires = useFirePoints(7)
  const events = useEvents()
  const aqi = useAqiLatest()
  const [now] = useState(() => Date.now() / 1000)

  const fire = useMemo(() => {
    if (!fires.data) return null
    const day = fires.data.filter((f) => f[3] > now - DAY)
    const by = new Map<string, number>()
    for (const f of day) if (f[4]) by.set(f[4], (by.get(f[4]) ?? 0) + 1)
    const top = [...by.entries()].sort((a, b) => b[1] - a[1])[0]
    return { week: fires.data.length, day: day.length, topState: top?.[0] ?? null }
  }, [fires.data, now])

  const ev = useMemo(() => {
    if (!events.data) return null
    const quakes = events.data.filter((e) => e.category === "earthquake" && now - new Date(e.started_at).getTime() / 1000 < 30 * DAY)
    const strongest = [...quakes].sort((a, b) => (b.severity_value ?? 0) - (a.severity_value ?? 0))[0] ?? null
    const openAlerts = events.data.filter((e) => e.status === "open" && ["flood", "cyclone", "storm", "drought"].includes(e.category)).length
    return { strongest, openAlerts, latest: events.data.slice(0, 4) }
  }, [events.data, now])

  const air = useMemo(() => {
    if (!aqi.data) return null
    const by = new Map<string, { sum: number; n: number; state: string | null }>()
    for (const r of aqi.data) {
      if (r.parameter !== "pm25" || !r.city) continue
      const c = by.get(r.city) ?? { sum: 0, n: 0, state: r.state }
      c.sum += r.value; c.n += 1
      by.set(r.city, c)
    }
    const worst = [...by.entries()].map(([city, c]) => ({ city, state: c.state, pm25: c.sum / c.n })).sort((a, b) => b.pm25 - a.pm25)[0]
    return worst ?? null
  }, [aqi.data])

  return { fire, ev, air }
}
