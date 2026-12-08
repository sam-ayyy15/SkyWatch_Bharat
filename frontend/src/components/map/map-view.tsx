import { useEffect, useRef, useState, type ReactNode } from "react"
import * as maplibregl from "maplibre-gl"
import type { StyleSpecification } from "maplibre-gl"
// MapLibre finds its worker next to its own module, which bundling moves: ship the
// worker as a separate asset and point MapLibre at it.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"
import { MapboxOverlay, type MapboxOverlayProps } from "@deck.gl/mapbox"
import type { Layer, PickingInfo } from "@deck.gl/core"
import "maplibre-gl/dist/maplibre-gl.css"
import { useTheme } from "@/lib/theme"
import { cn } from "@/lib/utils"

maplibregl.setWorkerUrl(workerUrl)

// Free vector base maps, no key (OpenFreeMap, © OpenMapTiles © OpenStreetMap contributors).
const STYLES = {
  dark: "https://tiles.openfreemap.org/styles/dark",
  light: "https://tiles.openfreemap.org/styles/positron",
}

export const INDIA_VIEW = { center: [80.5, 22.5] as [number, number], zoom: 3.9 }
const INDIA_BOUNDS: [[number, number], [number, number]] = [[55, 0], [110, 42]]

/** Base-map colours in the site's warm neutrals, per theme. Keys match OpenFreeMap
 *  layer ids by prefix; anything unmatched keeps its stock colour. */
// Newsprint: the base map is printed in the page's paper and ink tones.
const PALETTE = {
  light: {
    land: "#ebe5d8", water: "#d3cab9", green: "#e3dccb", urban: "#e5dfd1", road: "#dcd4c4", roadMajor: "#f6f2ea",
    label: "#57504a", labelStrong: "#191714", halo: "#ebe5d8", waterLabel: "#6f665c",
    states: "rgba(25,23,20,0.3)", outline: "rgba(25,23,20,0.8)", focus: "#a64b07",
  },
  dark: {
    land: "#1d1a17", water: "#110f0d", green: "#211e1a", urban: "#23201c", road: "#2c2824", roadMajor: "#36312b",
    label: "#7d756a", labelStrong: "#b3ab9f", halo: "#171513", waterLabel: "#5b544b",
    states: "rgba(237,231,219,0.22)", outline: "rgba(237,231,219,0.6)", focus: "#e8915a",
  },
}

function rebrand(map: maplibregl.Map, dark: boolean) {
  const c = PALETTE[dark ? "dark" : "light"]
  const set = (id: string, prop: string, value: string) => {
    try { map.setPaintProperty(id, prop as Parameters<maplibregl.Map["setPaintProperty"]>[1], value) } catch { /* property not on this layer */ }
  }
  for (const layer of (map.getStyle() as StyleSpecification).layers ?? []) {
    const id = layer.id
    if (layer.type === "background") set(id, "background-color", c.land)
    else if (id === "water") set(id, "fill-color", c.water)
    else if (id === "waterway") set(id, "line-color", c.water)
    else if (/park|wood|glacier|ice_shelf/.test(id)) set(id, "fill-color", c.green)
    else if (/residential|building|aeroway-area|road_area/.test(id)) set(id, "fill-color", c.urban)
    else if (layer.type === "line" && /highway_(major|motorway)_inner|motorway_bridge_inner/.test(id)) set(id, "line-color", c.roadMajor)
    else if (layer.type === "line" && /highway|railway|aeroway|tunnel|road_pier/.test(id)) set(id, "line-color", c.road)
    else if (layer.type === "symbol") {
      const strong = /country|state|city/.test(id)
      set(id, "text-color", /water/.test(id) ? c.waterLabel : strong ? c.labelStrong : c.label)
      set(id, "text-halo-color", c.halo)
    }
  }
}

/** The base map's own boundary lines are hidden, and India's official national and
 *  state boundaries (geoBoundaries, data/README) are drawn instead. A transparent
 *  fill makes states clickable, and one state can be highlighted. */
function addOfficialBoundaries(map: maplibregl.Map, dark: boolean, highlight: string | null) {
  const c = PALETTE[dark ? "dark" : "light"]
  const style = map.getStyle() as StyleSpecification
  for (const layer of style.layers ?? []) {
    if ("source-layer" in layer && layer["source-layer"] === "boundary") {
      map.setLayoutProperty(layer.id, "visibility", "none")
    }
  }
  if (!map.getSource("india-states")) {
    map.addSource("india-states", { type: "geojson", data: "/data/india_states.geojson" })
    map.addSource("india-outline", { type: "geojson", data: "/data/india_outline.geojson" })
  }
  const firstSymbol = style.layers?.find((l) => l.type === "symbol")?.id
  map.addLayer({
    id: "india-states-fill", type: "fill", source: "india-states",
    paint: { "fill-color": c.focus, "fill-opacity": ["case", ["==", ["get", "state"], highlight ?? ""], 0.08, 0] },
  }, firstSymbol)
  map.addLayer({
    id: "india-states-line", type: "line", source: "india-states",
    paint: {
      "line-color": c.states,
      "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.5, 8, 1.2],
      "line-dasharray": [2, 1.5],
    },
  }, firstSymbol)
  map.addLayer({
    id: "india-outline-line", type: "line", source: "india-outline",
    paint: { "line-color": c.outline, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 1, 8, 2.2] },
  }, firstSymbol)
  map.addLayer({
    id: "india-state-focus", type: "line", source: "india-states",
    filter: ["==", ["get", "state"], highlight ?? ""],
    paint: { "line-color": c.focus, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 1.5, 8, 3] },
  }, firstSymbol)
}

interface Props {
  layers: Layer[]
  className?: string
  pitch?: number
  interactive?: boolean
  getTooltip?: MapboxOverlayProps["getTooltip"]
  onClick?: (info: PickingInfo) => void
  children?: ReactNode
  onMap?: (map: maplibregl.Map) => void
  /** Fly to this point (e.g. the selected event). */
  focus?: [number, number] | null
  /** Fit the camera to these bounds (e.g. a state). */
  bounds?: [[number, number], [number, number]] | null
  /** Outline and tint this state (its `state` property in india_states). */
  highlightState?: string | null
}

export function MapView({
  layers, className, pitch = 0, interactive = true, getTooltip, onClick, children, onMap, focus, bounds, highlightState = null,
}: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const overlay = useRef<MapboxOverlay | null>(null)
  const { theme } = useTheme()
  const [ready, setReady] = useState(false)
  // Hidden until the first complete frame (base map tiles and all), then faded in,
  // so data never floats over an empty map. Shown anyway after 4 s on slow networks.
  const [painted, setPainted] = useState(false)
  const highlightRef = useRef(highlightState)
  useEffect(() => { highlightRef.current = highlightState }, [highlightState])

  // Create the map once.
  useEffect(() => {
    if (!container.current) return
    const map = new maplibregl.Map({
      container: container.current,
      style: STYLES[theme],
      center: INDIA_VIEW.center,
      zoom: INDIA_VIEW.zoom,
      pitch,
      maxBounds: interactive ? INDIA_BOUNDS : undefined,
      interactive,
      attributionControl: false,
      dragRotate: true,
    })
    mapRef.current = map
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right")
    if (interactive) {
      map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right")
      map.addControl(new maplibregl.FullscreenControl(), "bottom-right")
    }
    map.on("style.load", () => {
      const dark = document.documentElement.classList.contains("dark")
      rebrand(map, dark)
      addOfficialBoundaries(map, dark, highlightRef.current)
      setReady(true)
    })
    map.once("load", () => setPainted(true))
    const slow = setTimeout(() => setPainted(true), 4000)
    const deck = new MapboxOverlay({ interleaved: false, layers: [] })
    map.addControl(deck)
    overlay.current = deck
    onMap?.(map)
    return () => {
      clearTimeout(slow)
      overlay.current = null
      map.remove()
      mapRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Theme change: swap the base style (boundaries are re-added on style.load).
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    map.setStyle(STYLES[theme])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme])

  useEffect(() => {
    overlay.current?.setProps({ layers, getTooltip, onClick })
  }, [layers, getTooltip, onClick])

  // Tilting in also turns the camera a little, so the extrusions read as 3D at once.
  const firstPitch = useRef(true)
  useEffect(() => {
    if (firstPitch.current) { firstPitch.current = false; return }
    const map = mapRef.current
    if (!map) return
    map.easeTo({ pitch, bearing: pitch > 0 ? -18 : 0, duration: 1100 })
  }, [pitch])

  // Highlighted state: update the filter in place.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready || !map.getLayer("india-state-focus")) return
    map.setFilter("india-state-focus", ["==", ["get", "state"], highlightState ?? ""])
    map.setPaintProperty("india-states-fill", "fill-opacity", ["case", ["==", ["get", "state"], highlightState ?? ""], 0.08, 0])
  }, [highlightState, ready])

  const boundsKey = bounds ? bounds.flat().join(",") : ""
  useEffect(() => {
    const map = mapRef.current
    if (!map || !bounds) return
    map.fitBounds(bounds, {
      padding: 32, maxZoom: 7.5,
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1200,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey, ready])

  const focusKey = focus ? focus.join(",") : ""
  useEffect(() => {
    const map = mapRef.current
    if (!map || !focus) return
    const wide = window.matchMedia("(min-width: 640px)").matches
    map.flyTo({
      center: focus,
      zoom: Math.max(map.getZoom(), 5.2),
      // Keep the point clear of the details panel (right on wide screens, top on phones).
      padding: wide ? { top: 0, bottom: 0, left: 0, right: 380 } : { top: 360, bottom: 80, left: 0, right: 0 },
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1400,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, ready])

  return (
    // isolate: deck.gl's canvas sets a z-index; keep it inside this box, under overlays.
    <div className={cn("relative isolate overflow-hidden", className)}>
      {/* MapLibre makes this position:relative (unlayered CSS), so size it explicitly. */}
      <div ref={container} className={cn("h-full w-full transition-opacity duration-300 ease-out motion-reduce:transition-none", painted ? "opacity-100" : "opacity-0")} />
      {children}
    </div>
  )
}
