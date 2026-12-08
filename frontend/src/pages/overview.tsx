import { useMemo, useState } from "react"
import { Link } from "react-router"
import { motion, useReducedMotion } from "motion/react"
import { ArrowRight, ArrowUpRight, Map as MapIcon, Satellite } from "lucide-react"
import { useAqiLatest, useEvents, useEventsDaily, useFirePoints, useSourceStatus, type EventRow } from "@/lib/api"
import { AIR, HAZARDS } from "@/lib/hazards"
import { bandFor } from "@/lib/cpcb"
import { fmtAgo, fmtNumber, istDay } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { MapView } from "@/components/map/map-view"
import { buildLayers } from "@/components/map/layers"
import { Panel, ErrorNote } from "@/components/page"
import { StatCard } from "@/components/stat"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const DAY = 86400

function layerFor(e: EventRow) {
  if (e.category === "earthquake") return "earthquakes"
  if (e.category === "cyclone" || e.category === "storm") return "cyclones"
  if (e.category === "fire") return "fires"
  return "floods"
}

function Hero() {
  const { theme } = useTheme()
  const reduce = useReducedMotion()
  const fires = useFirePoints(7)
  const events = useEvents()
  const [now] = useState(() => Date.now())
  const layers = useMemo(() => buildLayers({
    fires: fires.data ?? [], events: (events.data ?? []).filter((e) => now - new Date(e.started_at).getTime() < 60 * DAY * 1000),
    aqi: [], visible: { fires: true, earthquakes: true, floods: true, cyclones: true, air: false },
    fireMode: "heat", pollutant: "pm25", threeD: false, cursor: null, selectedId: null, dark: theme === "dark",
  }), [fires.data, events.data, theme, now])

  return (
    <section className="relative overflow-hidden border-b">
      <MapView layers={layers} interactive={false} orbit pitch={42} className="h-[min(78dvh,720px)] w-full" />
      {/* Fade the map into the page and behind the text. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-background/75 sm:bg-transparent sm:bg-gradient-to-r sm:from-background sm:via-background/70 sm:to-transparent" />
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-background to-transparent" />
      <div className="absolute inset-0 mx-auto flex max-w-[1500px] items-center px-4 sm:px-6">
        <motion.div
          initial={reduce ? false : { opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          className="max-w-xl"
        >
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border bg-background/60 px-3 py-1 font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground backdrop-blur">
            <Satellite className="size-3.5 text-primary" /> Five public sources · updated 3× daily
          </p>
          <h1 className="text-4xl font-semibold leading-[1.05] sm:text-6xl">
            India&apos;s hazards,
            <span className="block bg-gradient-to-r from-[var(--fire)] via-[var(--primary)] to-[var(--cyclone)] bg-clip-text text-transparent">
              seen from above.
            </span>
          </h1>
          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted-foreground">
            Satellite fire hotspots, earthquakes, floods, cyclones and air pollution across India,
            gathered from NASA, USGS, GDACS and OpenAQ into one map.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link to="/map" className="group inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground shadow-[0_8px_30px_-8px_var(--primary)] transition-transform hover:-translate-y-0.5">
              <MapIcon className="size-4" /> Explore the map <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
            <Link to="/analytics" className="inline-flex items-center gap-2 rounded-full border bg-background/60 px-5 py-2.5 text-sm font-medium backdrop-blur transition-colors hover:bg-accent">
              See the trends
            </Link>
          </div>
        </motion.div>
      </div>
    </section>
  )
}

function Stats() {
  const fires = useFirePoints(7)
  const events = useEvents()
  const aqi = useAqiLatest()
  const daily = useEventsDaily()
  const [now] = useState(() => Date.now() / 1000)

  const fires24 = fires.data?.filter((f) => f[3] > now - DAY).length
  const fireSpark = useMemo(() => {
    const days = Array.from({ length: 14 }, (_, i) => istDay(i - 13))
    const by = new Map<string, number>()
    for (const r of daily.data ?? []) if (r.source === "FIRMS") by.set(r.day, (by.get(r.day) ?? 0) + r.events)
    return days.map((d) => by.get(d) ?? 0)
  }, [daily.data])

  const quakes = useMemo(
    () => (events.data ?? []).filter((e) => e.category === "earthquake" && now - new Date(e.started_at).getTime() / 1000 < 30 * DAY),
    [events.data, now],
  )
  const strongest = quakes.reduce((m, e) => Math.max(m, e.severity_value ?? 0), 0)
  const quakeSpark = useMemo(() => {
    const out = new Array<number>(30).fill(0)
    for (const e of quakes) out[29 - Math.floor((now - new Date(e.started_at).getTime() / 1000) / DAY)] += 1
    return out
  }, [quakes, now])

  const alerts = (events.data ?? []).filter((e) => e.status === "open" && ["flood", "cyclone", "storm", "drought"].includes(e.category))
  const stations = aqi.data ? new Set(aqi.data.map((r) => r.location_id)).size : undefined
  const cities = aqi.data ? new Set(aqi.data.map((r) => r.city).filter(Boolean)).size : 0

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard index={0} label="Fire hotspots, last 24 h" value={fires24} loading={fires.isLoading} icon={HAZARDS.fire.icon} color={HAZARDS.fire.css}
        hint={`${fmtNumber(fires.data?.length ?? 0)} in the last 7 days`} spark={fireSpark} />
      <StatCard index={1} label="Earthquakes, last 30 days" value={events.data ? quakes.length : undefined} icon={HAZARDS.earthquake.icon} color={HAZARDS.earthquake.css}
        hint={strongest ? `Strongest M${strongest.toFixed(1)}` : "In and around India"} spark={quakeSpark} />
      <StatCard index={2} label="Open flood & cyclone alerts" value={events.data ? alerts.length : undefined} icon={HAZARDS.flood.icon} color={HAZARDS.flood.css}
        hint="GDACS and NASA EONET" />
      <StatCard index={3} label="Air-quality stations reporting" value={stations} loading={aqi.isLoading} icon={AIR.icon} color={AIR.css}
        hint={`In ${cities} cities, last 4 days`} />
    </div>
  )
}

function RecentEvents() {
  const { data, isLoading, error, refetch } = useEvents()
  const reduce = useReducedMotion()
  const recent = (data ?? []).slice(0, 9)
  return (
    <Panel index={1} title="Latest events" subtitle="Earthquakes, wildfires, floods and cyclones, newest first"
      action={<Link to="/map" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Map <ArrowUpRight className="size-3.5" /></Link>}
      className="lg:col-span-2">
      {error ? <ErrorNote error={error} retry={() => refetch()} /> : (
        <ul className="-mx-2 divide-y divide-border/60">
          {isLoading && Array.from({ length: 6 }, (_, i) => <li key={i} className="px-2 py-3"><Skeleton className="h-10 w-full" /></li>)}
          {recent.map((e, i) => {
            const meta = HAZARDS[e.category]
            const Icon = meta.icon
            return (
              <motion.li key={e.id} initial={reduce ? false : { opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.03 * i }}>
                <Link to={`/map?event=${e.id}&layers=${layerFor(e)}&days=30`}
                  className="group flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-accent/60">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg" style={{ background: `color-mix(in oklch, ${meta.css} 16%, transparent)`, color: meta.css }}>
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{e.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {meta.label} · {e.source}{e.state ? ` · ${e.state}` : e.india_distance_km > 0 ? ` · ${Math.round(e.india_distance_km)} km offshore/abroad` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs text-muted-foreground">
                    {fmtAgo(e.started_at)}
                    {e.status === "open" && e.category !== "earthquake" && <span className="mt-0.5 block text-[10px] font-medium uppercase tracking-wider" style={{ color: meta.css }}>ongoing</span>}
                  </span>
                </Link>
              </motion.li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

function AirSnapshot() {
  const { data, isLoading } = useAqiLatest()
  const cities = useMemo(() => {
    const by = new Map<string, { sum: number; n: number; state: string | null; latest: string }>()
    for (const r of data ?? []) {
      if (r.parameter !== "pm25" || !r.city) continue
      const c = by.get(r.city) ?? { sum: 0, n: 0, state: r.state, latest: r.recorded_at }
      c.sum += r.value
      c.n += 1
      if (r.recorded_at > c.latest) c.latest = r.recorded_at
      by.set(r.city, c)
    }
    return [...by.entries()].map(([city, c]) => ({ city, state: c.state, value: c.sum / c.n, stations: c.n, latest: c.latest }))
      .sort((a, b) => b.value - a.value).slice(0, 8)
  }, [data])
  const max = Math.max(1, ...cities.map((c) => c.value))
  return (
    <Panel index={2} title="PM2.5 right now, by city" subtitle="Mean of each city's latest station readings (µg/m³). Snapshots, not a 24-hour AQI.">
      {isLoading ? <Skeleton className="h-64 w-full" /> : (
        <ul className="space-y-2.5">
          {cities.map((c) => {
            const band = bandFor("pm25", c.value)
            return (
              <li key={c.city} className="text-sm">
                <div className="mb-1 flex items-baseline justify-between gap-2">
                  <span className="truncate font-medium">{c.city}<span className="ml-1.5 text-xs font-normal text-muted-foreground">{c.stations} stn</span></span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="tabular font-semibold">{c.value.toFixed(0)}</span>
                    <span className="rounded-md px-1.5 py-0.5 text-[10px] font-medium" style={{ background: band.color, color: band.text }}>{band.name}</span>
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <motion.div initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ duration: 0.8, ease: "easeOut" }}
                    className="h-full origin-left rounded-full" style={{ width: `${(c.value / max) * 100}%`, background: band.color }} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <Link to="/analytics#air" className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Pollutant trends <ArrowUpRight className="size-3.5" /></Link>
    </Panel>
  )
}

function SourceStrip() {
  const { data } = useSourceStatus()
  const order = ["FIRMS", "USGS", "EONET", "GDACS", "OpenAQ"]
  const rows = order.map((s) => data?.find((d) => d.source === s)).filter(Boolean)
  return (
    <Panel index={3} title="Source freshness" subtitle="Each source is fetched three times a day by a scheduled job"
      action={<Link to="/status" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">Pipeline <ArrowUpRight className="size-3.5" /></Link>}
      className="lg:col-span-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {rows.map((s) => s && (
          <div key={s.source} className="rounded-xl border bg-background/40 p-3">
            <div className="flex items-center gap-2">
              <span className={cn("size-2 rounded-full", s.last_status === "ok" ? "bg-[var(--ok)]" : "bg-destructive")} />
              <span className="text-sm font-medium">{s.source}</span>
              <span className="ml-auto text-[10px] uppercase tracking-wider text-muted-foreground">{s.last_status === "ok" ? "ok" : "failing"}</span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Checked {fmtAgo(s.last_success_at)}</p>
            <p className="text-xs text-muted-foreground">Newest record {fmtAgo(s.newest_data_at)}</p>
          </div>
        ))}
      </div>
    </Panel>
  )
}

export default function OverviewPage() {
  return (
    <>
      <Hero />
      <div className="relative mx-auto -mt-16 max-w-[1500px] space-y-4 px-4 pb-16 sm:px-6">
        <Stats />
        <div className="grid gap-4 lg:grid-cols-3">
          <RecentEvents />
          <AirSnapshot />
          <SourceStrip />
        </div>
      </div>
    </>
  )
}
