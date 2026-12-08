import { ColumnLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers"
import { HeatmapLayer, HexagonLayer } from "@deck.gl/aggregation-layers"
import type { Layer, PickingInfo } from "@deck.gl/core"
import type { AqiLatest, EventRow, FirePoint, Pollutant } from "@/lib/api"
import { HAZARDS, LAYER_CATEGORIES, type LayerKey, type Rgb } from "@/lib/hazards"
import { bandFor, POLLUTANTS } from "@/lib/cpcb"
import { fmtDateTime, fmtNumber } from "@/lib/format"

export type FireMode = "heat" | "hex" | "points"

export interface LayerInput {
  fires: FirePoint[]
  events: EventRow[]
  aqi: AqiLatest[]
  visible: Record<LayerKey, boolean>
  fireMode: FireMode
  pollutant: Pollutant
  threeD: boolean
  /** Epoch seconds. During playback only what was active at this moment shows. */
  cursor: number | null
  selectedId: string | null
  dark: boolean
}

const FIRE_RAMP: [number, number, number][] = [
  [255, 236, 160], [255, 196, 87], [255, 145, 48], [244, 92, 32], [214, 48, 49], [150, 20, 60],
]

const hexToRgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
]

const t = (iso: string) => new Date(iso).getTime() / 1000
const FIRE_WINDOW_S = 24 * 3600

/** Was the event active at `cursor`? (started by then, and not closed a day before.) */
function activeAt(e: EventRow, cursor: number) {
  const start = t(e.started_at)
  const end = e.closed_at ? t(e.closed_at) : Number.POSITIVE_INFINITY
  if (e.category === "earthquake") return start <= cursor && cursor - start < 3 * 86400
  return start <= cursor && end >= cursor - 86400
}

/** Cyclone track points (lon, lat) from a GeoJSON Point / GeometryCollection. */
export function trackOf(e: EventRow): [number, number][] {
  const g = e.geometry
  if (!g) return [[e.longitude, e.latitude]]
  if (g.type === "Point") return [g.coordinates as [number, number]]
  if (g.type === "GeometryCollection") {
    return g.geometries.filter((p) => p.type === "Point").map((p) => (p as GeoJSON.Point).coordinates as [number, number])
  }
  return [[e.longitude, e.latitude]]
}

export function buildLayers(input: LayerInput): Layer[] {
  const { visible, cursor, threeD, dark, selectedId } = input
  const layers: Layer[] = []
  const now = Date.now() / 1000

  // ---- Fires (FIRMS hotspots) ------------------------------------------------
  if (visible.fires) {
    const fires = cursor === null
      ? input.fires
      : input.fires.filter((f) => f[3] <= cursor && f[3] > cursor - FIRE_WINDOW_S)
    if (input.fireMode === "heat") {
      layers.push(new HeatmapLayer<FirePoint>({
        id: "fires-heat",
        data: fires,
        getPosition: (d) => [d[0], d[1]],
        getWeight: (d) => Math.log1p(Math.max(d[2] ?? 1, 0.5)),
        radiusPixels: 26,
        intensity: 1.2,
        threshold: 0.04,
        colorRange: FIRE_RAMP,
        aggregation: "SUM",
      }))
    } else if (input.fireMode === "hex") {
      layers.push(new HexagonLayer<FirePoint>({
        id: "fires-hex",
        data: fires,
        getPosition: (d) => [d[0], d[1]],
        radius: 18000,
        gpuAggregation: false, // ~10k points: CPU is cheap, and picking returns real counts
        coverage: 0.88,
        extruded: threeD,
        // Linear in hotspot count; the busiest cell (a few hundred hotspots) reaches
        // ~150 km so that cells with tens of hotspots are still visibly raised.
        elevationScale: threeD ? 100 : 0,
        elevationRange: [0, 1500],
        colorRange: FIRE_RAMP,
        opacity: 0.85,
        pickable: true,
        material: { ambient: 0.6, diffuse: 0.6, shininess: 24 },
        transitions: { elevationScale: 700 },
      }))
    } else {
      layers.push(new ScatterplotLayer<FirePoint>({
        id: "fires-points",
        data: fires,
        getPosition: (d) => [d[0], d[1]],
        getRadius: (d) => 900 + Math.sqrt(Math.max(d[2] ?? 1, 0)) * 900,
        radiusMinPixels: 1.6,
        radiusMaxPixels: 14,
        getFillColor: (d) => {
          const c = FIRE_RAMP[Math.min(5, Math.floor(Math.log2(Math.max(d[2] ?? 1, 1)) / 1.4))]
          return [...c, 210] as [number, number, number, number]
        },
        pickable: true,
        updateTriggers: { getFillColor: [dark] },
      }))
    }
  }

  // ---- Events (USGS, EONET, GDACS) -------------------------------------------
  const events = cursor === null ? input.events : input.events.filter((e) => activeAt(e, cursor))
  const inGroup = (key: Exclude<LayerKey, "air">) =>
    events.filter((e) => LAYER_CATEGORIES[key].includes(e.category) && !(key !== "fires" && e.source === "FIRMS"))

  // EONET wildfires join the fire layer as rings.
  if (visible.fires) {
    layers.push(eventDots("eonet-fires", inGroup("fires"), selectedId, () => 7))
  }
  if (visible.floods) {
    layers.push(eventDots("floods", inGroup("floods"), selectedId, () => 9))
  }
  if (visible.cyclones) {
    const storms = inGroup("cyclones")
    layers.push(new PathLayer<EventRow>({
      id: "cyclone-tracks",
      data: storms,
      getPath: (e) => trackOf(e),
      getColor: (e) => [...HAZARDS[e.category].rgb, e.id === selectedId ? 255 : 190] as [number, number, number, number],
      getWidth: (e) => (e.id === selectedId ? 5 : 3),
      widthUnits: "pixels",
      capRounded: true,
      jointRounded: true,
      pickable: true,
      updateTriggers: { getColor: [selectedId], getWidth: [selectedId] },
    }))
    layers.push(eventDots("cyclones", storms, selectedId, () => 10))
  }
  if (visible.earthquakes) {
    const quakes = inGroup("earthquakes")
    // A halo on the last 48 hours' quakes.
    layers.push(new ScatterplotLayer<EventRow>({
      id: "quake-halo",
      data: quakes.filter((e) => now - t(e.started_at) < 48 * 3600),
      getPosition: (e) => [e.longitude, e.latitude],
      getRadius: (e) => 9 + (e.severity_value ?? 4) * 4,
      radiusUnits: "pixels",
      filled: false,
      stroked: true,
      getLineColor: [...HAZARDS.earthquake.rgb, 120],
      lineWidthMinPixels: 1.5,
    }))
    layers.push(new ScatterplotLayer<EventRow>({
      id: "quakes",
      data: quakes,
      getPosition: (e) => [e.longitude, e.latitude],
      // Radius grows with magnitude (energy rises ~32x per unit; area here ~2.2x).
      getRadius: (e) => Math.pow(1.6, (e.severity_value ?? 4) - 2) * 2.2,
      radiusUnits: "pixels",
      radiusMinPixels: 3,
      getFillColor: (e) => {
        const age = (now - t(e.started_at)) / 86400
        const alpha = age < 7 ? 230 : age < 30 ? 170 : 110
        return [...HAZARDS.earthquake.rgb, alpha] as [number, number, number, number]
      },
      stroked: true,
      getLineColor: (e) => (e.id === selectedId ? [255, 255, 255, 255] : dark ? [20, 16, 40, 200] : [255, 255, 255, 220]),
      lineWidthMinPixels: 1,
      getLineWidth: (e) => (e.id === selectedId ? 3 : 1),
      pickable: true,
      updateTriggers: { getLineColor: [selectedId, dark], getLineWidth: [selectedId] },
    }))
  }

  // ---- Air quality (latest concentration per station) ------------------------
  if (visible.air) {
    const readings = input.aqi.filter((r) => r.parameter === input.pollutant)
    const colour = (r: AqiLatest) => [...hexToRgb(bandFor(r.parameter, r.value).color), 235] as [number, number, number, number]
    layers.push(threeD
      ? new ColumnLayer<AqiLatest>({
          id: "aqi-columns",
          data: readings,
          getPosition: (r) => [r.longitude, r.latitude],
          getElevation: (r) => r.value,
          elevationScale: input.pollutant === "co" ? 60000 : 900,
          radius: 7000,
          diskResolution: 12,
          extruded: true,
          getFillColor: colour,
          pickable: true,
          material: { ambient: 0.55, diffuse: 0.6, shininess: 32 },
          transitions: { getElevation: 600 },
          updateTriggers: { getFillColor: [input.pollutant], getElevation: [input.pollutant] },
        })
      : new ScatterplotLayer<AqiLatest>({
          id: "aqi-dots",
          data: readings,
          getPosition: (r) => [r.longitude, r.latitude],
          getRadius: 6,
          radiusUnits: "pixels",
          getFillColor: colour,
          stroked: true,
          getLineColor: dark ? [10, 14, 30, 220] : [255, 255, 255, 230],
          lineWidthMinPixels: 1.2,
          pickable: true,
          updateTriggers: { getFillColor: [input.pollutant], getLineColor: [dark] },
        }))
  }
  return layers
}

function eventDots(id: string, data: EventRow[], selectedId: string | null, size: (e: EventRow) => number) {
  return new ScatterplotLayer<EventRow>({
    id,
    data,
    getPosition: (e) => [e.longitude, e.latitude],
    getRadius: (e) => size(e) + (e.severity === "extreme" ? 4 : e.severity === "high" ? 2 : 0),
    radiusUnits: "pixels",
    getFillColor: (e) => [...HAZARDS[e.category].rgb, e.status === "open" ? 235 : 150] as [number, number, number, number],
    stroked: true,
    getLineColor: (e) => (e.id === selectedId ? [255, 255, 255, 255] : [255, 255, 255, 170]),
    getLineWidth: (e) => (e.id === selectedId ? 3 : 1.2),
    lineWidthUnits: "pixels",
    pickable: true,
    updateTriggers: { getLineColor: [selectedId], getLineWidth: [selectedId] },
  })
}

// ---- Hover tooltips ------------------------------------------------------------
const box = (html: string) => ({
  html,
  className: "deck-tooltip",
  style: {
    background: "var(--popover)", color: "var(--popover-foreground)", border: "1px solid var(--border)",
    borderRadius: "10px", padding: "8px 10px", fontSize: "12px", lineHeight: "1.45",
    boxShadow: "0 10px 30px rgba(0,0,0,0.3)", maxWidth: "260px", fontFamily: "Inter Variable, sans-serif",
  },
})

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c)

export function tooltipFor(info: PickingInfo) {
  const o = info.object as unknown
  if (!o) return null
  const id = info.layer?.id ?? ""
  if (id === "fires-hex") {
    const count = (o as { count?: number }).count ?? (o as { points?: unknown[] }).points?.length ?? 0
    return box(`<b>${fmtNumber(count)}</b> fire hotspot${count === 1 ? "" : "s"}<br/><span style="opacity:.7">in this ~18 km cell</span>`)
  }
  if (id === "fires-points") {
    const f = o as FirePoint
    return box(`<b>Fire hotspot</b><br/>${f[4] ? esc(f[4]) + "<br/>" : ""}FRP ${f[2]} MW<br/><span style="opacity:.7">${fmtDateTime(new Date(f[3] * 1000).toISOString())}</span>`)
  }
  if (id.startsWith("aqi")) {
    const r = o as AqiLatest
    const band = bandFor(r.parameter, r.value)
    return box(
      `<b>${esc(r.location_name ?? r.city ?? "Station")}</b><br/>` +
      `${POLLUTANTS[r.parameter].short} <b>${r.value}</b> ${esc(r.unit)} ` +
      `<span style="background:${band.color};color:${band.text};border-radius:6px;padding:0 6px;font-size:11px">${band.name}</span><br/>` +
      `<span style="opacity:.7">single reading, ${fmtDateTime(r.recorded_at)}</span>`,
    )
  }
  const e = o as EventRow
  if (e.title) {
    const where = e.state ?? (e.india_distance_km > 0 ? `${Math.round(e.india_distance_km)} km from India` : "")
    return box(`<b>${esc(e.title)}</b><br/>${esc(HAZARDS[e.category].label)} · ${e.source}${where ? " · " + esc(where) : ""}<br/><span style="opacity:.7">${fmtDateTime(e.started_at)} · click for details</span>`)
  }
  return null
}
