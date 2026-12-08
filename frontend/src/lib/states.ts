import { useMemo } from "react"
import { useGeo } from "@/lib/api"

export type Bounds = [[number, number], [number, number]]

/** "Uttar Pradesh" -> "uttar-pradesh" */
export const stateSlug = (name: string) => name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

function boundsOf(g: GeoJSON.Geometry): Bounds {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === "number") {
      const [x, y] = c as [number, number]
      if (x < w) w = x
      if (x > e) e = x
      if (y < s) s = y
      if (y > n) n = y
    } else if (Array.isArray(c)) c.forEach(visit)
  }
  if ("coordinates" in g) visit(g.coordinates)
  return [[w, s], [e, n]]
}

export interface StateInfo { name: string; slug: string; bounds: Bounds }

/** India's states and union territories from the official boundary file, A to Z. */
export function useStates() {
  const geo = useGeo("india_states")
  const states = useMemo(() => (geo.data?.features ?? [])
    .map((f) => {
      const name = String(f.properties?.state ?? "")
      return { name, slug: stateSlug(name), bounds: boundsOf(f.geometry) }
    })
    .filter((s) => s.name)
    .sort((a, b) => a.name.localeCompare(b.name)), [geo.data])
  return { states, isLoading: geo.isLoading, error: geo.error }
}
