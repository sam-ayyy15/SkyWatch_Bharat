import { useCallback, useMemo, useState } from "react"
import { useSearchParams } from "react-router"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import type { PickingInfo } from "@deck.gl/core"
import { Box, ChevronDown, Flame, Hexagon, Layers, Loader2, Sparkles } from "lucide-react"
import { useAqiLatest, useEvents, useFirePoints, type EventRow, type Pollutant } from "@/lib/api"
import { AIR, HAZARDS, LAYER_CATEGORIES, type LayerKey } from "@/lib/hazards"
import { BANDS, POLLUTANTS, POLLUTANT_ORDER } from "@/lib/cpcb"
import { fmtNumber } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { MapView } from "@/components/map/map-view"
import { buildLayers, tooltipFor, type FireMode } from "@/components/map/layers"
import { EventPanel } from "@/components/map/event-panel"
import { Timeline } from "@/components/map/timeline"
import { cn } from "@/lib/utils"

const LAYERS: { key: LayerKey; label: string; css: string; icon: typeof Flame }[] = [
  { key: "fires", label: "Fires", css: HAZARDS.fire.css, icon: HAZARDS.fire.icon },
  { key: "earthquakes", label: "Earthquakes", css: HAZARDS.earthquake.css, icon: HAZARDS.earthquake.icon },
  { key: "floods", label: "Floods & alerts", css: HAZARDS.flood.css, icon: HAZARDS.flood.icon },
  { key: "cyclones", label: "Cyclones", css: HAZARDS.cyclone.css, icon: HAZARDS.cyclone.icon },
  { key: "air", label: "Air pollution", css: AIR.css, icon: AIR.icon },
]
const DAY_OPTIONS = [1, 3, 7, 14, 30]
const FIRE_MODES: { key: FireMode; label: string; icon: typeof Flame }[] = [
  { key: "heat", label: "Heat", icon: Sparkles },
  { key: "hex", label: "Hexbins", icon: Hexagon },
  { key: "points", label: "Points", icon: Flame },
]

function parseLayers(v: string | null): Record<LayerKey, boolean> {
  const on = new Set((v ?? "fires,earthquakes,floods,cyclones").split(","))
  return { fires: on.has("fires"), earthquakes: on.has("earthquakes"), floods: on.has("floods"), cyclones: on.has("cyclones"), air: on.has("air") }
}

export default function MapPage() {
  const [params, setParams] = useSearchParams()
  const { theme } = useTheme()
  const reduce = useReducedMotion()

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

  const layers = useMemo(() => buildLayers({
    fires: fires.data ?? [], events: shownEvents, aqi: aqi.data ?? [], visible, fireMode, pollutant,
    threeD, cursor, selectedId, dark: theme === "dark",
  }), [fires.data, shownEvents, aqi.data, visible, fireMode, pollutant, threeD, cursor, selectedId, theme])

  const onClick = useCallback((info: PickingInfo) => {
    const o = info.object as EventRow | undefined
    set({ event: o && typeof o === "object" && "title" in o ? o.id : null })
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

  return (
    <div className="relative h-[calc(100dvh-3.5rem)] w-full">
      <h1 className="sr-only">Map of fires, earthquakes, floods, cyclones and air pollution in India</h1>
      <MapView
        layers={layers}
        pitch={threeD ? 50 : 0}
        className="absolute inset-0"
        getTooltip={tooltipFor}
        onClick={onClick}
        focus={selected ? [selected.longitude, selected.latitude] : null}
      >
        <AnimatePresence>
          {loading && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="glass absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full px-3 py-1.5 text-xs" role="status">
              <Loader2 className="size-3.5 animate-spin" /> Loading map data…
            </motion.div>
          )}
        </AnimatePresence>
      </MapView>

      {/* Layer panel */}
      <motion.div
        initial={reduce ? false : { opacity: 0, x: -16 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.35 }}
        className={cn("glass absolute left-3 top-3 z-10 w-[min(300px,calc(100%-1.5rem))] rounded-2xl shadow-2xl", selected && "max-sm:hidden")}
      >
        <button type="button" onClick={() => setPanelOpen((v) => !v)} aria-expanded={panelOpen}
          className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-sm font-semibold">
          <Layers className="size-4 text-primary" /> Layers
          <span className="ml-auto text-xs font-normal text-muted-foreground">last {days} day{days > 1 ? "s" : ""}</span>
          <ChevronDown className={cn("size-4 transition-transform", !panelOpen && "-rotate-90")} />
        </button>
        <AnimatePresence initial={false}>
          {panelOpen && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.2 }} className="overflow-hidden">
              <div className="max-h-[calc(100dvh-14rem)] space-y-4 overflow-y-auto px-3 pb-4">
                <ul className="space-y-1">
                  {LAYERS.map(({ key, label, css, icon: Icon }) => (
                    <li key={key}>
                      <button type="button" role="switch" aria-checked={visible[key]} onClick={() => toggle(key)}
                        className={cn("flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm transition-colors",
                          visible[key] ? "bg-accent/70" : "opacity-60 hover:bg-accent/40 hover:opacity-100")}>
                        <span className="grid size-7 place-items-center rounded-lg" style={{ background: `color-mix(in oklch, ${css} 18%, transparent)`, color: css }}>
                          <Icon className="size-3.5" />
                        </span>
                        <span className="flex-1">{label}</span>
                        <span className="tabular text-xs text-muted-foreground">{fmtNumber(counts[key])}</span>
                        <span className={cn("relative h-5 w-9 rounded-full transition-colors", visible[key] ? "bg-primary" : "bg-muted-foreground/30")}>
                          <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform", visible[key] ? "translate-x-4.5" : "translate-x-0.5")} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>

                <fieldset>
                  <legend className="mb-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Window</legend>
                  <div className="grid grid-cols-5 gap-1 rounded-xl bg-muted/60 p-1">
                    {DAY_OPTIONS.map((d) => (
                      <button key={d} type="button" aria-pressed={days === d}
                        onClick={() => { setCursor(null); setPlaying(false); set({ days: String(d) }) }}
                        className={cn("cursor-pointer rounded-lg py-1.5 text-xs font-medium transition-colors", days === d ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                        {d}d
                      </button>
                    ))}
                  </div>
                </fieldset>

                {visible.fires && (
                  <fieldset>
                    <legend className="mb-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Fire hotspots as</legend>
                    <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/60 p-1">
                      {FIRE_MODES.map(({ key, label, icon: Icon }) => (
                        <button key={key} type="button" aria-pressed={fireMode === key} onClick={() => set({ fires: key })}
                          className={cn("flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors", fireMode === key ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                          <Icon className="size-3" /> {label}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}

                {visible.air && (
                  <fieldset>
                    <legend className="mb-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Pollutant</legend>
                    <div className="flex flex-wrap gap-1">
                      {POLLUTANT_ORDER.map((p) => (
                        <button key={p} type="button" aria-pressed={pollutant === p} onClick={() => set({ pollutant: p })}
                          className={cn("cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors", pollutant === p ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                          {POLLUTANTS[p].short}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 px-1 text-[11px] leading-snug text-muted-foreground">
                      Latest single reading per station in {POLLUTANTS[pollutant].unit}, coloured by the CPCB band it falls in. Indicative only: not an AQI.
                    </p>
                  </fieldset>
                )}

                <button type="button" role="switch" aria-checked={threeD} onClick={() => set({ "3d": threeD ? null : "1" })}
                  className={cn("flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors", threeD ? "border-primary/60 bg-primary/10" : "hover:bg-accent/40")}>
                  <Box className="size-4 text-primary" />
                  <span className="flex-1 text-left">3D view<span className="block text-[11px] text-muted-foreground">Extruded fire hexbins and pollution columns</span></span>
                  <span className={cn("relative h-5 w-9 rounded-full transition-colors", threeD ? "bg-primary" : "bg-muted-foreground/30")}>
                    <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform", threeD ? "translate-x-4.5" : "translate-x-0.5")} />
                  </span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Legend */}
      <div className="pointer-events-none absolute right-3 top-3 z-10 hidden flex-col items-end gap-2 sm:flex">
        {visible.air && (
          <div className="glass pointer-events-auto rounded-xl px-3 py-2 text-[11px]">
            <p className="mb-1 font-medium">{POLLUTANTS[pollutant].short} band (CPCB, indicative)</p>
            <div className="flex overflow-hidden rounded-md">
              {BANDS.map((b) => (
                <span key={b.name} className="px-1.5 py-0.5" style={{ background: b.color, color: b.text }}>{b.name}</span>
              ))}
            </div>
          </div>
        )}
        {visible.fires && (
          <div className="glass pointer-events-auto rounded-xl px-3 py-2 text-[11px]">
            <p className="mb-1 font-medium">Fire intensity (radiative power)</p>
            <div className="h-2 w-48 rounded-full" style={{ background: "linear-gradient(90deg,#ffeca0,#ffc457,#ff9130,#f45c20,#d63031,#96143c)" }} />
            <div className="mt-0.5 flex justify-between text-muted-foreground"><span>low</span><span>high</span></div>
          </div>
        )}
      </div>

      {/* Timeline */}
      <div className="absolute inset-x-3 bottom-3 z-10 mx-auto max-w-3xl sm:bottom-4">
        <Timeline start={start} end={end} cursor={cursor} onCursor={setCursor} playing={playing} onPlaying={setPlaying} fires={fires.data ?? []} />
      </div>

      <EventPanel event={selected} onClose={() => set({ event: null })} />
    </div>
  )
}
