import { useCallback, useMemo, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router"
import type { PickingInfo } from "@deck.gl/core"
import { AlertTriangle, ArrowRight, ChevronDown, Loader2, X } from "lucide-react"
import type * as maplibregl from "maplibre-gl"
import { useAqiLatest, useEvents, useFirePoints, useStormTracks, type EventRow, type Pollutant } from "@/lib/api"
import { stateSlug, useStates } from "@/lib/states"
import { easeOut, useOneShot } from "@/lib/use-one-shot"
import { AIR, HAZARDS, LAYER_CATEGORIES, type LayerKey } from "@/lib/hazards"
import { BANDS, POLLUTANTS, POLLUTANT_ORDER } from "@/lib/cpcb"
import { fmtNumber } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { MapView } from "@/components/map/map-view"
import { buildLayers, buildSelectionLayers, tooltipFor, type FireMode } from "@/components/map/layers"
import { EventPanel } from "@/components/map/event-panel"
import { Timeline } from "@/components/map/timeline"
import { Segmented } from "@/components/chart-card"
import { cn } from "@/lib/utils"

const LAYERS: { key: LayerKey; label: string; css: string }[] = [
  { key: "fires", label: "Fire hotspots", css: HAZARDS.fire.css },
  { key: "earthquakes", label: "Earthquakes", css: HAZARDS.earthquake.css },
  { key: "floods", label: "Floods and alerts", css: HAZARDS.flood.css },
  { key: "cyclones", label: "Cyclones", css: HAZARDS.cyclone.css },
  { key: "air", label: "Air pollution", css: AIR.css },
]
const DAY_OPTIONS = [1, 3, 7, 14, 30]
const FIRE_MODES: { value: FireMode; label: string }[] = [
  { value: "heat", label: "Heat" },
  { value: "hex", label: "Hexbins" },
  { value: "points", label: "Points" },
]

function parseLayers(v: string | null): Record<LayerKey, boolean> {
  const on = new Set((v ?? "fires,earthquakes,floods,cyclones").split(","))
  return { fires: on.has("fires"), earthquakes: on.has("earthquakes"), floods: on.has("floods"), cyclones: on.has("cyclones"), air: on.has("air") }
}

export default function MapPage() {
  const [params, setParams] = useSearchParams()
  const { theme } = useTheme()

  // State that is worth sharing lives in the URL (deep links).
  const visible = useMemo(() => parseLayers(params.get("layers")), [params])
  const days = Number(params.get("days")) || 7
  const fireMode = (params.get("fires") as FireMode) || "heat"
  const pollutant = (params.get("pollutant") as Pollutant) || "pm25"
  const threeD = params.get("3d") === "1"
  const selectedId = params.get("event")

  const set = useCallback((patch: Record<string, string | null>) => {
    setParams((p) => {
      const next = new URLSearchParams(p)
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) next.delete(k)
        else next.set(k, v)
      }
      return next
    }, { replace: true })
  }, [setParams])

  const toggle = (key: LayerKey) => {
    const next = { ...visible, [key]: !visible[key] }
    set({ layers: (Object.keys(next) as LayerKey[]).filter((k) => next[k]).join(",") })
  }

  const fires = useFirePoints(days)
  const events = useEvents()
  const aqi = useAqiLatest()

  const [cursor, setCursor] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  // Phones start with the layer list folded, so the map is visible.
  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia("(min-width: 640px)").matches)
  // The window ends at the next whole hour after the page opened.
  const [end] = useState(() => Math.floor(Date.now() / 3600_000) * 3600 + 3600)
  const start = end - days * 86400

  // Events in the window (quakes, floods, cyclones keep a year: the map shows the window).
  const windowEvents = useMemo(
    () => (events.data ?? []).filter((e) => {
      const t0 = new Date(e.started_at).getTime() / 1000
      // Earthquakes are instants; other events last until they close (open = ongoing).
      const t1 = e.category === "earthquake" ? t0 : e.closed_at ? new Date(e.closed_at).getTime() / 1000 : Infinity
      return t1 >= start && t0 <= end
    }),
    [events.data, start, end],
  )
  const selected = useMemo(
    () => (events.data ?? []).find((e) => e.id === selectedId) ?? null,
    [events.data, selectedId],
  )
  // A deep-linked event outside the window still shows.
  const shownEvents = useMemo(
    () => (selected && !windowEvents.includes(selected) ? [...windowEvents, selected] : windowEvents),
    [windowEvents, selected],
  )

  const tracks = useStormTracks()
  // The selected earthquake ripples, and a selected storm's track draws itself,
  // once the camera has arrived.
  const animated = selected && ["earthquake", "cyclone", "storm"].includes(selected.category) ? selected : null
  const anim = useOneShot(animated?.id ?? null, animated?.category === "earthquake" ? 2200 : 2600, 1300)
  const drawingTrack = !!animated && animated.category !== "earthquake" && anim < 1

  const baseLayers = useMemo(() => buildLayers({
    fires: fires.data ?? [], events: shownEvents, aqi: aqi.data ?? [], visible, fireMode, pollutant,
    threeD, cursor, selectedId, dark: theme === "dark", tracks: tracks.data,
    hideTrackId: drawingTrack ? selectedId : null,
  }), [fires.data, shownEvents, aqi.data, visible, fireMode, pollutant, threeD, cursor, selectedId, theme, tracks.data, drawingTrack])
  const layers = useMemo(() => [
    ...baseLayers,
    ...buildSelectionLayers(animated, animated?.category === "earthquake" ? anim : easeOut(anim), tracks.data),
  ], [baseLayers, animated, anim, tracks.data])

  // Clicking a state (not an event) offers its profile.
  const mapRef = useRef<maplibregl.Map | null>(null)
  const [clickedState, setClickedState] = useState<string | null>(null)
  // ?state=<slug> opens the map framed on that state (from its profile page).
  const { states } = useStates()
  const paramState = states.find((s) => s.slug === params.get("state")) ?? null
  const focusState = clickedState ?? paramState?.name ?? null
  const onClick = useCallback((info: PickingInfo) => {
    const o = info.object as EventRow | undefined
    if (o && typeof o === "object" && "title" in o) {
      setClickedState(null)
      set({ event: o.id, state: null })
      return
    }
    set({ event: null, state: null })
    const map = mapRef.current
    const hit = map?.getLayer("india-states-fill") && info.pixel
      ? map.queryRenderedFeatures(info.pixel as [number, number], { layers: ["india-states-fill"] })[0]
      : undefined
    setClickedState(hit ? String(hit.properties?.state ?? "") || null : null)
  }, [set])

  const counts = useMemo(() => {
    const c: Record<LayerKey, number> = { fires: fires.data?.length ?? 0, earthquakes: 0, floods: 0, cyclones: 0, air: 0 }
    for (const e of windowEvents) {
      for (const k of ["fires", "earthquakes", "floods", "cyclones"] as const) {
        if (LAYER_CATEGORIES[k].includes(e.category)) c[k] += 1
      }
    }
    c.air = new Set((aqi.data ?? []).filter((r) => r.parameter === pollutant).map((r) => r.location_id)).size
    return c
  }, [fires.data, windowEvents, aqi.data, pollutant])

  const loading = fires.isLoading || events.isLoading || aqi.isLoading
  // A layer whose data failed to load must not read as "none": name it and offer a retry.
  const failed = [
    fires.isError && "fire hotspots",
    events.isError && "earthquakes, floods and cyclones",
    aqi.isError && "air pollution",
  ].filter(Boolean) as string[]
  const failedLayer: Record<LayerKey, boolean> = {
    fires: fires.isError, earthquakes: events.isError, floods: events.isError, cyclones: events.isError, air: aqi.isError,
  }
  const retryFailed = () => {
    if (fires.isError) fires.refetch()
    if (events.isError) events.refetch()
    if (aqi.isError) aqi.refetch()
  }

  return (
    <div className="relative h-[calc(100dvh-3.5rem)] w-full">
      <h1 className="sr-only">Map of fires, earthquakes, floods, cyclones and air pollution in India</h1>
      <MapView
        layers={layers}
        pitch={threeD ? 50 : 0}
        className="absolute inset-0"
        getTooltip={tooltipFor}
        onClick={onClick}
        onMap={(m) => { mapRef.current = m }}
        highlightState={selected ? null : focusState}
        bounds={paramState?.bounds ?? null}
        focus={selected ? [selected.longitude, selected.latitude] : null}
      >
        {failed.length > 0 && !loading && (
          <div role="alert" className="absolute left-1/2 top-3 z-20 flex w-[min(460px,calc(100%-1.5rem))] -translate-x-1/2 items-start gap-3 rounded-md border border-destructive/40 bg-card px-3 py-2.5 text-[13px] shadow-sm max-sm:top-16">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <p className="flex-1">Could not load {failed.join(" or ")}. Those layers are empty until the data loads.</p>
            <button type="button" onClick={retryFailed} className="shrink-0 rounded-md border bg-background px-2.5 py-1 text-xs font-medium transition-colors duration-150 hover:bg-accent">Try again</button>
          </div>
        )}
        {loading && (
          <div role="status" className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-xs shadow-sm">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> Loading map data…
          </div>
        )}
      </MapView>

      {/* Layer panel */}
      <section aria-label="Map layers"
        className={cn("absolute left-3 top-3 z-10 w-[min(292px,calc(100%-1.5rem))] rounded-lg border bg-card shadow-sm", selected && "max-sm:hidden")}>
        <button type="button" onClick={() => setPanelOpen((v) => !v)} aria-expanded={panelOpen} aria-controls="layer-panel"
          className="flex w-full items-center gap-2 px-4 py-3 text-left">
          <span className="font-heading text-[15px] font-semibold">Layers</span>
          <span className="ml-auto text-xs text-muted-foreground">last {days} day{days > 1 ? "s" : ""}</span>
          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform duration-150", !panelOpen && "-rotate-90")} />
        </button>
        {panelOpen && (
          <div id="layer-panel" className="max-h-[calc(100dvh-14rem)] space-y-5 overflow-y-auto border-t px-4 pb-4 pt-3">
            <ul className="-mx-1.5">
              {LAYERS.map(({ key, label, css }) => (
                <li key={key}>
                  <button type="button" role="switch" aria-checked={visible[key]} onClick={() => toggle(key)}
                    className="flex w-full items-center gap-3 rounded-md px-1.5 py-2 text-left text-sm transition-colors duration-150 hover:bg-accent">
                    <span aria-hidden className={cn("size-3 shrink-0 rounded-full border-2", !visible[key] && "bg-transparent")}
                      style={{ borderColor: css, background: visible[key] ? css : undefined }} />
                    <span className={cn("flex-1", !visible[key] && "text-muted-foreground")}>{label}</span>
                    <span className="tabular text-xs text-muted-foreground">{failedLayer[key] ? <span title="Could not load">–</span> : fmtNumber(counts[key])}</span>
                    <Switch on={visible[key]} />
                  </button>
                </li>
              ))}
            </ul>

            <div>
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">Time window</p>
              <Segmented label="Time window" className="grid w-full grid-cols-5" value={days}
                onChange={(d) => { setCursor(null); setPlaying(false); set({ days: String(d) }) }}
                options={DAY_OPTIONS.map((d) => ({ value: d, label: `${d} d` }))} />
            </div>

            {visible.fires && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted-foreground">Show fire hotspots as</p>
                <Segmented label="Show fire hotspots as" className="grid w-full grid-cols-3" value={fireMode}
                  onChange={(m) => set({ fires: m })} options={FIRE_MODES} />
              </div>
            )}

            {visible.air && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted-foreground">Pollutant</p>
                <Segmented label="Pollutant" className="grid w-full grid-cols-4" value={pollutant}
                  onChange={(v) => set({ pollutant: v })} options={POLLUTANT_ORDER.map((v) => ({ value: v, label: POLLUTANTS[v].short }))} />
                <p className="mt-2 text-xs leading-snug text-muted-foreground">
                  Latest single reading per station in {POLLUTANTS[pollutant].unit}, coloured by the CPCB band it falls in. Indicative only: not an AQI.
                </p>
              </div>
            )}

            <button type="button" role="switch" aria-checked={threeD} onClick={() => set({ "3d": threeD ? null : "1" })}
              className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-3 rounded-md border-t px-1.5 pb-1 pt-4 text-left text-sm">
              <span className="flex-1">3D view<span className="block text-xs text-muted-foreground">Raises fire hexbins and pollution columns</span></span>
              <Switch on={threeD} />
            </button>
          </div>
        )}
      </section>

      {/* Legends */}
      <div className="pointer-events-none absolute right-3 top-3 z-10 hidden flex-col items-end gap-2 sm:flex">
        {visible.air && (
          <div className="pointer-events-auto rounded-lg border bg-card px-3 py-2 text-[11px] shadow-sm">
            <p className="mb-1.5 font-medium">{POLLUTANTS[pollutant].short} band, CPCB (indicative)</p>
            <div className="flex overflow-hidden rounded-sm">
              {BANDS.map((b) => (
                <span key={b.name} className="px-1.5 py-0.5" style={{ background: b.color, color: b.text }}>{b.name}</span>
              ))}
            </div>
          </div>
        )}
        {visible.fires && (
          <div className="pointer-events-auto rounded-lg border bg-card px-3 py-2 text-[11px] shadow-sm">
            <p className="mb-1.5 font-medium">Fire radiative power</p>
            <div className="h-2 w-44 rounded-sm" style={{ background: "linear-gradient(90deg,#ffeca0,#ffc457,#ff9130,#f45c20,#d63031,#96143c)" }} />
            <div className="mt-1 flex justify-between text-muted-foreground"><span>Low</span><span>High</span></div>
          </div>
        )}
      </div>

      {/* Timeline */}
      <div className="absolute inset-x-3 bottom-3 z-10 mx-auto max-w-3xl sm:bottom-4">
        <Timeline start={start} end={end} cursor={cursor} onCursor={setCursor} playing={playing} onPlaying={setPlaying} fires={fires.data ?? []} />
      </div>

      {focusState && !selected && (
        <div className="absolute bottom-28 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-md border bg-card py-1 pl-3 pr-1 text-sm shadow-sm sm:bottom-32">
          <Link to={`/state/${stateSlug(focusState)}`} viewTransition className="flex items-center gap-1.5 py-1 font-medium hover:underline">
            {focusState}: state profile <ArrowRight className="size-4" />
          </Link>
          <button type="button" onClick={() => { setClickedState(null); set({ state: null }) }} aria-label="Dismiss" className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>
      )}

      <EventPanel event={selected} onClose={() => set({ event: null })} />
    </div>
  )
}

/** The visual half of a switch; the button around it carries role="switch". */
function Switch({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150", on ? "bg-primary" : "bg-input")}>
      <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow-sm transition-transform duration-150", on ? "translate-x-[18px]" : "translate-x-0.5")} />
    </span>
  )
}
