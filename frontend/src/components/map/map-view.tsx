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

/** The base map's own boundary lines are hidden, and India's official national and
 *  state boundaries (geoBoundaries, data/README) are drawn instead. */
function addOfficialBoundaries(map: maplibregl.Map, dark: boolean) {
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
    id: "india-states-line",
    type: "line",
    source: "india-states",
    paint: {
      "line-color": dark ? "rgba(160,180,220,0.28)" : "rgba(60,80,120,0.28)",
      "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.5, 8, 1.2],
      "line-dasharray": [2, 1.5],
    },
  }, firstSymbol)
  map.addLayer({
    id: "india-outline-line",
    type: "line",
    source: "india-outline",
    paint: {
      "line-color": dark ? "rgba(190,205,240,0.7)" : "rgba(40,60,110,0.65)",
      "line-width": ["interpolate", ["linear"], ["zoom"], 3, 1, 8, 2.2],
    },
  }, firstSymbol)
}

interface Props {
  layers: Layer[]
  className?: string
  pitch?: number
  /** Slowly orbit the camera (hero use). Stops on interaction and with reduced motion. */
  orbit?: boolean
  interactive?: boolean
  getTooltip?: MapboxOverlayProps["getTooltip"]
  onClick?: (info: PickingInfo) => void
  children?: ReactNode
  onMap?: (map: maplibregl.Map) => void
  /** Fly to this point (e.g. the selected event). */
  focus?: [number, number] | null
}

export function MapView({
  layers, className, pitch = 0, orbit = false, interactive = true, getTooltip, onClick, children, onMap, focus,
}: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const overlay = useRef<MapboxOverlay | null>(null)
  const { theme } = useTheme()
  const [ready, setReady] = useState(false)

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
    // Data attribution stays visible; on the hero it sits top-right, clear of the cards.
    map.addControl(new maplibregl.AttributionControl({ compact: true }), interactive ? "bottom-right" : "top-right")
    if (interactive) {
      map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right")
      map.addControl(new maplibregl.FullscreenControl(), "bottom-right")
    }
    map.on("style.load", () => {
      addOfficialBoundaries(map, document.documentElement.classList.contains("dark"))
      setReady(true)
    })
    const deck = new MapboxOverlay({ interleaved: false, layers: [] })
    map.addControl(deck)
    overlay.current = deck
    onMap?.(map)
    return () => {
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
    if (!map || orbit) return
    map.easeTo({ pitch, bearing: pitch > 0 ? -18 : 0, duration: 1100 })
  }, [pitch, orbit])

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

  // Gentle camera orbit for the overview hero.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !orbit) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    let frame = 0
    let stopped = false
    const stop = () => { stopped = true }
    map.on("mousedown", stop)
    map.on("touchstart", stop)
    map.on("wheel", stop)
    const tick = () => {
      if (stopped) return
      map.setBearing((map.getBearing() + 0.035) % 360)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      map.off("mousedown", stop)
      map.off("touchstart", stop)
      map.off("wheel", stop)
    }
  }, [orbit, ready])

  return (
    // isolate: deck.gl's canvas sets a z-index; keep it inside this box, under overlays.
    <div className={cn("relative isolate overflow-hidden", className)}>
      {/* MapLibre makes this position:relative (unlayered CSS), so size it explicitly. */}
      <div ref={container} className="h-full w-full" />
      {children}
    </div>
  )
}
