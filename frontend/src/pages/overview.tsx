import { useMemo, useState } from "react"
import { Link } from "react-router"
import { AlertTriangle, ArrowRight, CheckCircle2 } from "lucide-react"
import { useAqiLatest, useEvents, useEventsDaily, useFirePoints, useSourceStatus, type EventRow } from "@/lib/api"
import { HAZARDS } from "@/lib/hazards"
import { bandFor } from "@/lib/cpcb"
import { fmtAgo, fmtDateTime, fmtNumber, istDay } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { MapView } from "@/components/map/map-view"
import { buildLayers } from "@/components/map/layers"
import { ErrorNote } from "@/components/page"
import { Figure } from "@/components/stat"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const DAY = 86400
const IST = "Asia/Kolkata"
const longDate = new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "long", day: "numeric", month: "long", year: "numeric" })
const dayHead = new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short" })
const clock = new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false })

function layerFor(e: EventRow) {
  if (e.category === "earthquake") return "earthquakes"
  if (e.category === "cyclone" || e.category === "storm") return "cyclones"
  if (e.category === "fire") return "fires"
  return "floods"
}

function placeOf(e: EventRow) {
  if (e.state) return e.district ? `${e.district}, ${e.state}` : e.state
  if (e.india_distance_km > 0) return `${Math.round(e.india_distance_km)} km outside India`
  return "India"
}

/** The page's headline is the data: what the last day looked like. */
function Brief() {
  const fires = useFirePoints(7)
  const events = useEvents()
  const [now] = useState(() => Date.now())
  const t = now / 1000

  const recent = fires.data?.filter((f) => f[3] > t - DAY)
  const topState = useMemo(() => {
    const by = new Map<string, number>()
    for (const f of recent ?? []) if (f[4]) by.set(f[4], (by.get(f[4]) ?? 0) + 1)
    return [...by.entries()].sort((a, b) => b[1] - a[1])[0]
  }, [recent])
  const quakes = (events.data ?? []).filter((e) => e.category === "earthquake" && t - new Date(e.started_at).getTime() / 1000 < 30 * DAY)
  const strongest = quakes.reduce((m, e) => Math.max(m, e.severity_value ?? 0), 0)
  const alerts = (events.data ?? []).filter((e) => e.status === "open" && ["flood", "cyclone", "storm", "drought"].includes(e.category)).length

  return (
    <header className="border-b">
      <div className="mx-auto grid max-w-[1440px] gap-8 px-4 pb-10 pt-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <div>
          <p className="text-[13px] text-muted-foreground">
            <time dateTime={new Date(now).toISOString()}>{longDate.format(now)}</time> · India hazard brief
          </p>
          <h1 className="mt-3 max-w-[22ch] text-[2.25rem] font-semibold leading-[1.1] sm:text-5xl">
            {recent ? (
              <>
                {fmtNumber(recent.length)} fire hotspot{recent.length === 1 ? "" : "s"} in the last 24 hours
                {topState ? <>, the most in <span className="text-primary">{topState[0]}</span>.</> : "."}
              </>
            ) : fires.error ? "India’s fires, earthquakes, floods, cyclones and air pollution." : <Skeleton className="h-24 w-full max-w-xl" />}
          </h1>
          {events.data && (
            <p className="mt-4 max-w-prose text-[15px] leading-relaxed text-muted-foreground">
              {quakes.length} earthquake{quakes.length === 1 ? "" : "s"} in or near India in the past 30 days
              {strongest ? ` (strongest M${strongest.toFixed(1)})` : ""}, and {alerts} open flood, cyclone or drought alert{alerts === 1 ? "" : "s"}.
              Satellite and agency data, fetched three times a day.
            </p>
          )}
        </div>
        <Link to="/map" className="inline-flex items-center gap-2 self-start rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors duration-150 hover:bg-primary/90 lg:self-end">
          Open the full map <ArrowRight className="size-4" />
        </Link>
      </div>
    </header>
  )
}

function PreviewMap() {
  const { theme } = useTheme()
  const fires = useFirePoints(7)
  const events = useEvents()
  const [now] = useState(() => Date.now())
  const layers = useMemo(() => buildLayers({
    fires: fires.data ?? [], events: (events.data ?? []).filter((e) => now - new Date(e.started_at).getTime() < 60 * DAY * 1000),
    aqi: [], visible: { fires: true, earthquakes: true, floods: true, cyclones: true, air: false },
    fireMode: "heat", pollutant: "pm25", threeD: false, cursor: null, selectedId: null, dark: theme === "dark",
  }), [fires.data, events.data, theme, now])

  return (
    <figure className="flex flex-col">
      <div className="relative overflow-hidden rounded-lg border">
        <MapView layers={layers} interactive={false} className="h-[420px] w-full sm:h-[560px]" />
      </div>
      <figcaption className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
        <span className="flex items-center gap-1.5"><span aria-hidden className="h-2 w-6 rounded-sm" style={{ background: "linear-gradient(90deg,#ffc457,#f45c20,#96143c)" }} />Fire hotspots, 7 days</span>
        {(["earthquake", "flood", "cyclone"] as const).map((c) => (
          <span key={c} className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full" style={{ background: HAZARDS[c].css }} />{HAZARDS[c].plural}, 60 days</span>
        ))}
      </figcaption>
    </figure>
  )
}

/** The newest events as a log, grouped by IST day. */
function EventLog() {
  const { data, isLoading, error, refetch } = useEvents()
  const groups = useMemo(() => {
    const out: { day: string; rows: EventRow[] }[] = []
    for (const e of (data ?? []).slice(0, 12)) {
      const day = dayHead.format(new Date(e.started_at))
      if (out.at(-1)?.day === day) out.at(-1)!.rows.push(e)
      else out.push({ day, rows: [e] })
    }
    return out
  }, [data])

  return (
    <section aria-labelledby="log-h" className="flex min-h-0 flex-col">
      <div className="flex items-baseline justify-between border-b pb-3">
        <h2 id="log-h" className="text-lg font-semibold">Latest events</h2>
        <span className="text-[13px] text-muted-foreground">Times in IST</span>
      </div>
      {error ? <div className="pt-4"><ErrorNote error={error} retry={() => refetch()} /></div> : (
        <div className="min-h-0 flex-1 overflow-y-auto lg:max-h-[560px]">
          {isLoading && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="mt-3 h-10 w-full" />)}
          {groups.map((g) => (
            <div key={g.day}>
              <h3 className="sticky top-0 bg-background pb-1 pt-4 font-sans text-xs font-medium text-muted-foreground">{g.day}</h3>
              <ol>
                {g.rows.map((e) => {
                  const meta = HAZARDS[e.category]
                  return (
                    <li key={e.id}>
                      <Link to={`/map?event=${e.id}&layers=${layerFor(e)}&days=30`}
                        className="group grid grid-cols-[3rem_minmax(0,1fr)] gap-x-3 rounded-md py-2 transition-colors duration-150 hover:bg-accent sm:-mx-2 sm:px-2">
                        <span className="tabular pt-px text-[13px] text-muted-foreground">{clock.format(new Date(e.started_at))}</span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium leading-snug group-hover:underline">{e.title}</span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
                            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: meta.css }} />
                            <span className="truncate">{meta.label} · {placeOf(e)} · {e.source}{e.status === "open" && e.category !== "earthquake" ? " · ongoing" : ""}</span>
                          </span>
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ol>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function Figures() {
  const fires = useFirePoints(7)
  const events = useEvents()
  const aqi = useAqiLatest()
  const daily = useEventsDaily()
  const [now] = useState(() => Date.now() / 1000)

  const fireSpark = useMemo(() => {
    const days = Array.from({ length: 14 }, (_, i) => istDay(i - 13))
    const by = new Map<string, number>()
    for (const r of daily.data ?? []) if (r.source === "FIRMS") by.set(r.day, (by.get(r.day) ?? 0) + r.events)
    return days.map((d) => by.get(d) ?? 0)
  }, [daily.data])
  const quakes = (events.data ?? []).filter((e) => e.category === "earthquake" && now - new Date(e.started_at).getTime() / 1000 < 30 * DAY)
  const quakeSpark = useMemo(() => {
    const out = new Array<number>(30).fill(0)
    for (const e of quakes) out[Math.min(29, 29 - Math.floor((now - new Date(e.started_at).getTime() / 1000) / DAY))] += 1
    return out
  }, [quakes, now])
  const alerts = (events.data ?? []).filter((e) => e.status === "open" && ["flood", "cyclone", "storm", "drought"].includes(e.category))
  const stations = aqi.data ? new Set(aqi.data.map((r) => r.location_id)).size : undefined
  const cities = aqi.data ? new Set(aqi.data.map((r) => r.city).filter(Boolean)).size : 0

  return (
    <dl className="grid border-y sm:grid-cols-2 sm:divide-x lg:grid-cols-4 max-sm:divide-y">
      <Figure label="Fire hotspots, 7 days" value={fires.data?.length} swatch={HAZARDS.fire.css} spark={fireSpark}
        sparkLabel="Hotspots per day over the last 14 days" hint="NASA FIRMS, VIIRS NOAA-20" />
      <Figure label="Earthquakes, 30 days" value={events.data ? quakes.length : undefined} swatch={HAZARDS.earthquake.css} spark={quakeSpark}
        sparkLabel="Earthquakes per day over the last 30 days" hint="USGS, within 100 km of India" />
      <Figure label="Open flood, cyclone and drought alerts" value={events.data ? alerts.length : undefined} swatch={HAZARDS.flood.css}
        hint="GDACS and NASA EONET" />
      <Figure label="Air-quality stations reporting" value={stations}
        hint={`In ${cities} cities, last 4 days (OpenAQ)`} />
    </dl>
  )
}

function CityAir() {
  const { data, isLoading } = useAqiLatest()
  const cities = useMemo(() => {
    const by = new Map<string, { sum: number; n: number; state: string | null }>()
    for (const r of data ?? []) {
      if (r.parameter !== "pm25" || !r.city) continue
      const c = by.get(r.city) ?? { sum: 0, n: 0, state: r.state }
      c.sum += r.value
      c.n += 1
      by.set(r.city, c)
    }
    return [...by.entries()].map(([city, c]) => ({ city, state: c.state, value: c.sum / c.n, stations: c.n }))
      .sort((a, b) => b.value - a.value).slice(0, 10)
  }, [data])
  const max = Math.max(1, ...cities.map((c) => c.value))

  return (
    <section aria-labelledby="air-h">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
        <h2 id="air-h" className="text-lg font-semibold">Highest PM2.5 right now</h2>
        <Link to="/analytics#air" className="text-[13px] font-medium text-primary hover:underline">Pollutant trends</Link>
      </div>
      <p className="mt-3 max-w-prose text-[13px] text-muted-foreground">
        Mean of each city’s latest station readings, in µg/m³. Single readings, so the band is indicative: an AQI needs 24-hour averages.
      </p>
      {isLoading ? <Skeleton className="mt-4 h-72 w-full" /> : (
        <table className="mt-4 w-full text-sm">
          <thead className="sr-only"><tr><th scope="col">City</th><th scope="col">PM2.5, µg/m³</th><th scope="col">Band</th></tr></thead>
          <tbody>
            {cities.map((c, i) => {
              const band = bandFor("pm25", c.value)
              return (
                <tr key={c.city} className="border-b last:border-0">
                  <td className="py-2.5 pr-3">
                    <span className="tabular mr-3 inline-block w-4 text-right text-[13px] text-muted-foreground">{i + 1}</span>
                    <span className="font-medium">{c.city}</span>
                    <span className="ml-2 text-[13px] text-muted-foreground max-sm:hidden">{c.state}{c.stations > 1 ? ` · ${c.stations} stations` : ""}</span>
                  </td>
                  <td className="py-2.5 pr-3 sm:w-[38%]">
                    <span className="flex items-center gap-3">
                      <span className="hidden h-1.5 flex-1 rounded-full bg-muted sm:block"><span className="block h-full rounded-full" style={{ width: `${(c.value / max) * 100}%`, background: band.color }} /></span>
                      <span className="tabular ml-auto w-9 text-right font-semibold">{c.value.toFixed(0)}</span>
                    </span>
                  </td>
                  <td className="w-24 py-2.5 text-right">
                    <span className="inline-block rounded-sm px-1.5 py-0.5 text-[11px] font-medium" style={{ background: band.color, color: band.text }}>{band.name}</span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}

function Freshness() {
  const { data } = useSourceStatus()
  const order: [string, string][] = [["FIRMS", "Fire hotspots"], ["USGS", "Earthquakes"], ["EONET", "Natural events"], ["GDACS", "Disaster alerts"], ["OpenAQ", "Air pollution"]]
  return (
    <section aria-labelledby="fresh-h">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
        <h2 id="fresh-h" className="text-lg font-semibold">Sources</h2>
        <Link to="/status" className="text-[13px] font-medium text-primary hover:underline">Pipeline status</Link>
      </div>
      <table className="mt-1 w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="py-2 font-medium">Source</th>
            <th scope="col" className="py-2 font-medium">Last fetched</th>
            <th scope="col" className="py-2 text-right font-medium">Newest record</th>
          </tr>
        </thead>
        <tbody>
          {order.map(([key, what]) => {
            const s = data?.find((d) => d.source === key)
            const ok = s?.last_status === "ok"
            const Icon = ok ? CheckCircle2 : AlertTriangle
            return (
              <tr key={key} className="border-t">
                <td className="py-2.5 pr-2">
                  <span className="font-medium">{key}</span>
                  <span className="block text-[13px] text-muted-foreground">{what}</span>
                </td>
                <td className="py-2.5 pr-2">
                  {s ? (
                    <span className="flex items-center gap-1.5" title={fmtDateTime(s.last_success_at)}>
                      <Icon className={cn("size-4 shrink-0", ok ? "text-[var(--ok)]" : "text-[var(--warn)]")} />
                      <span>{ok ? fmtAgo(s.last_success_at) : "Last run failed"}</span>
                    </span>
                  ) : <Skeleton className="h-4 w-20" />}
                </td>
                <td className="py-2.5 text-right text-muted-foreground" title={fmtDateTime(s?.newest_data_at)}>{s ? fmtAgo(s.newest_data_at) : ""}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

export default function OverviewPage() {
  return (
    <>
      <Brief />
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <div className="grid gap-8 py-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <PreviewMap />
          <EventLog />
        </div>
        <Figures />
        <div className="grid gap-12 py-14 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <CityAir />
          <Freshness />
        </div>
      </div>
    </>
  )
}
