import type { EventRow } from "@/lib/api"
import type { LayerKey } from "@/lib/hazards"

/** The map layer an event is drawn on. */
export function layerFor(e: Pick<EventRow, "category">): LayerKey {
  if (e.category === "earthquake") return "earthquakes"
  if (e.category === "cyclone" || e.category === "storm") return "cyclones"
  if (e.category === "fire") return "fires"
  return "floods"
}

/** Where an event is, in words. */
export function placeOf(e: Pick<EventRow, "state" | "district" | "india_distance_km">) {
  if (e.state) return e.district ? `${e.district}, ${e.state}` : e.state
  if (e.india_distance_km > 0) return `${Math.round(e.india_distance_km)} km outside India`
  return "India"
}

/** The map, opened on this event. */
export const eventHref = (e: Pick<EventRow, "id" | "category">) =>
  `/map?event=${encodeURIComponent(e.id)}&layers=${layerFor(e)}&days=30`

/** Hypocentre depth in km (USGS puts it third in the point's coordinates). */
export function quakeDepthKm(e: Pick<EventRow, "geometry" | "description">): number | null {
  const g = e.geometry
  if (g?.type === "Point" && typeof g.coordinates[2] === "number") return g.coordinates[2]
  const m = e.description?.match(/Depth:\s*([\d.]+)\s*km/i)
  return m ? Number(m[1]) : null
}
