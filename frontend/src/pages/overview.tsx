import { useMemo, useState } from "react"
import { Link } from "react-router"
import { AlertTriangle, CheckCircle2 } from "lucide-react"
import { useAqiLatest, useEvents, useEventsDaily, useFirePoints, useSourceStatus, type EventRow } from "@/lib/api"
import { HAZARDS } from "@/lib/hazards"
import { eventHref, placeOf, quakeDepthKm } from "@/lib/events"
import { stateSlug } from "@/lib/states"
import { bandFor } from "@/lib/cpcb"
import { fmtAgo, fmtDateTime, fmtDay, fmtNumber, istDay } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { MapView } from "@/components/map/map-view"
import { buildLayers } from "@/components/map/layers"
import { ErrorNote } from "@/components/page"
import { Figure } from "@/components/stat"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const DAY = 86400
const IST = "Asia/Kolkata"
const dayHead = new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short" })
const clock = new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false })

const filed = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })

/** The lead story: the headline is the data, what the last day looked like. */
function Lead() {
  const fires = useFirePoints(7)
  const status = useSourceStatus()
  const [now] = useState(() => Date.now())
  const t = now / 1000

  const recent = fires.data?.filter((f) => f[3] > t - DAY)
  const topState = useMemo(() => {
    const by = new Map<string, number>()
    for (const f of recent ?? []) if (f[4]) by.set(f[4], (by.get(f[4]) ?? 0) + 1)
    return [...by.entries()].sort((a, b) => b[1] - a[1])[0]
  }, [recent])
  const firms = status.data?.find((s) => s.source === "FIRMS")?.last_success_at

  return (
    <header className="pt-8">
      <p className="kicker text-[12px] text-primary">Lead story · Fire</p>
      <h1 className="mt-2 max-w-[24ch] text-[2.4rem] font-black leading-[1.02] sm:text-[3.6rem] lg:text-[4.25rem]">
        {recent ? (
          <>
            {fmtNumber(recent.length)} fire hotspot{recent.length === 1 ? "" : "s"} in the last 24 hours
            {topState ? <>, the most in <span className="text-primary">{topState[0]}</span></> : ""}
          </>
        ) : fires.error ? "India’s fires, earthquakes, floods, cyclones and air pollution" : <Skeleton className="h-28 w-full max-w-2xl" />}
      </h1>
      <p className="kicker mt-4 border-y py-1.5 text-[11px] text-muted-foreground">
        NASA FIRMS satellite detections{firms ? <> · filed {filed.format(new Date(firms))} IST</> : null} · not real-time
      </p>
    </header>
  )
}

/** The first paragraph of the overview, with a drop cap. */
function LeadParagraph() {
  const events = useEvents()
  const [now] = useState(() => Date.now() / 1000)
  if (!events.data) return <Skeleton className="h-24 w-full" />
  const quakes = events.data.filter((e) => e.category === "earthquake" && now - new Date(e.started_at).getTime() / 1000 < 30 * DAY)
  const strongest = quakes.reduce((m, e) => Math.max(m, e.severity_value ?? 0), 0)
  const alerts = events.data.filter((e) => e.status === "open" && ["flood", "cyclone", "storm", "drought"].includes(e.category)).length
  return (
    <p className="dropcap newsprint text-[16px] leading-[1.55]">
      {quakes.length} earthquake{quakes.length === 1 ? " was" : "s were"} recorded in or near India in the past 30 days
      {strongest ? `, the strongest of magnitude ${strongest.toFixed(1)}` : ""}, and {alerts} flood, cyclone or drought alert{alerts === 1 ? " is" : "s are"} still open.
      The figures come from satellites and public agencies, fetched three times a day, and every hotspot, quake and alert on these pages links back to its source.
    </p>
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
      <div className="relative overflow-hidden border rule-ink">
        <MapView layers={layers} interactive={false} className="h-[400px] w-full sm:h-[540px]" />
        <Link to="/map" viewTransition className="absolute left-0 top-0 bg-foreground px-4 py-3 text-background transition-colors duration-150 hover:bg-primary hover:text-primary-foreground">
          <span className="block font-display text-[2.4rem] font-bold uppercase leading-[0.95] tabular sm:text-[3.25rem]">
            {fires.data ? fmtNumber(fires.data.length) : "…"}
          </span>
          <span className="block font-display text-[15px] font-medium uppercase tracking-[0.06em] sm:text-lg">Fire hotspots, 7 days</span>
        </Link>
      </div>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-b pb-2 text-[13px] italic text-muted-foreground">
        <span className="flex items-center gap-1.5"><span aria-hidden className="h-2 w-6" style={{ background: "linear-gradient(90deg,#ffc457,#f45c20,#96143c)" }} />Fire hotspots, 7 days</span>
        {(["earthquake", "flood", "cyclone"] as const).map((c) => (
          <span key={c} className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full" style={{ background: HAZARDS[c].css }} />{HAZARDS[c].plural}, 60 days</span>
        ))}
      </figcaption>
    </figure>
  )
}

/** Two short stories under the lead: where the fires were, and the strongest quake. */
function LeadBriefs() {
  const fires = useFirePoints(7)
  const events = useEvents()
  const [now] = useState(() => Date.now() / 1000)

  const states = useMemo(() => {
    const by = new Map<string, number>()
    for (const f of fires.data ?? []) if (f[3] > now - DAY && f[4]) by.set(f[4], (by.get(f[4]) ?? 0) + 1)
    return [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  }, [fires.data, now])
  const top = states[0]?.[1] ?? 1

  const quake = useMemo(() => (events.data ?? [])
    .filter((e) => e.category === "earthquake" && now - new Date(e.started_at).getTime() / 1000 < 30 * DAY)
    .sort((a, b) => (b.severity_value ?? 0) - (a.severity_value ?? 0))[0], [events.data, now])
  const depth = quake ? quakeDepthKm(quake) : null

  return (
    <div className="mt-6 grid gap-8 md:grid-cols-2 md:gap-0">
      <section aria-labelledby="burn-h" className="min-w-0 md:pr-6">
        <h2 id="burn-h" className="kicker border-b-2 rule-ink pb-1.5 text-[13px]">Where the fires burned</h2>
        <p className="mt-2 text-[13px] italic text-muted-foreground">Hotspots in the last 24 hours, by state</p>
        {!fires.data ? <Skeleton className="mt-3 h-32 w-full" /> : (
          <ol className="mt-2">
            {states.map(([name, n], i) => (
              <li key={name}>
                <Link to={`/state/${stateSlug(name)}`} viewTransition
                  className="group grid grid-cols-[1.1rem_minmax(0,8.5rem)_minmax(0,1fr)_3.2rem] items-center gap-2 py-1.5 text-sm transition-colors duration-150 hover:bg-accent">
                  <span className="tabular text-[12px] text-muted-foreground">{i + 1}</span>
                  <span className="truncate font-bold group-hover:underline">{name}</span>
                  <span aria-hidden className="h-2 bg-muted"><span className="block h-full" style={{ width: `${(n / top) * 100}%`, background: HAZARDS.fire.css }} /></span>
                  <span className="tabular text-right font-bold">{fmtNumber(n)}</span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section aria-labelledby="quake-h" className="min-w-0 md:border-l md:pl-6">
        <h2 id="quake-h" className="kicker border-b-2 rule-ink pb-1.5 text-[13px]">Strongest earthquake, 30 days</h2>
        {!events.data ? <Skeleton className="mt-3 h-32 w-full" /> : !quake ? (
          <p className="mt-3 text-sm italic text-muted-foreground">No earthquakes in or near India in the past 30 days.</p>
        ) : (
          <Link to={eventHref(quake)} viewTransition className="group mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 transition-colors duration-150 hover:bg-accent">
            <span className="font-display text-[3.4rem] font-bold leading-[0.9] tabular" style={{ color: HAZARDS.earthquake.css }}>
              {(quake.severity_value ?? 0).toFixed(1)}
            </span>
            <span className="min-w-0">
              <span className="kicker block text-[11px] text-muted-foreground">Magnitude · {fmtDay(quake.started_at)}</span>
              <span className="mt-1 block font-heading text-[17px] font-bold leading-snug group-hover:underline">{quake.title}</span>
            </span>
            <span className="col-span-2 mt-2 block text-[14px] leading-relaxed">
              {placeOf(quake)}{depth != null ? <>. It started {depth.toFixed(0)} km below the surface, {depth < 70 ? "a shallow quake" : depth < 300 ? "an intermediate-depth quake" : "a deep quake"}.</> : "."}
              <span className="text-muted-foreground"> USGS.</span>
            </span>
          </Link>
        )}
      </section>
    </div>
  )
}

/** The newest events as a log, grouped by IST day. */
function EventLog() {
  const { data, isLoading, error, refetch } = useEvents()
  const groups = useMemo(() => {
    const out: { day: string; rows: EventRow[] }[] = []
    for (const e of (data ?? []).slice(0, 7)) {
      const day = dayHead.format(new Date(e.started_at))
      if (out.at(-1)?.day === day) out.at(-1)!.rows.push(e)
      else out.push({ day, rows: [e] })
    }
    return out
  }, [data])

  return (
    <section aria-labelledby="log-h" className="flex min-h-0 flex-col">
      <div className="flex items-baseline justify-between border-b-2 rule-ink pb-1.5">
        <h2 id="log-h" className="kicker text-[15px]">Latest events</h2>
        <span className="text-[12px] italic text-muted-foreground">Times in IST</span>
      </div>
      {error ? <div className="pt-4"><ErrorNote error={error} retry={() => refetch()} /></div> : (
        <div>
          {isLoading && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="mt-3 h-10 w-full" />)}
          {groups.map((g) => (
            <div key={g.day}>
              <h3 className="kicker border-b pb-1 pt-3 font-display text-[11px] text-muted-foreground">{g.day}</h3>
              <ol className="divide-y">
                {g.rows.map((e) => {
                  const meta = HAZARDS[e.category]
                  return (
                    <li key={e.id}>
                      <Link to={eventHref(e)} viewTransition className="group block py-2.5 transition-colors duration-150 hover:bg-accent">
                        <span className="kicker flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span aria-hidden className="size-2 shrink-0" style={{ background: meta.css }} />
                          {meta.label} · <span className="tabular">{clock.format(new Date(e.started_at))}</span>
                        </span>
                        <span className="mt-1 block font-heading text-[17px] font-bold leading-snug group-hover:underline">{e.title}</span>
                        <span className="mt-0.5 block truncate text-[13px] italic text-muted-foreground">
                          {placeOf(e)} · {e.source}{e.status === "open" && e.category !== "earthquake" ? " · ongoing" : ""}
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ol>
            </div>
          ))}
          <Link to="/map?days=30" viewTransition className="kicker mt-3 flex items-center justify-between border-t-2 rule-ink pt-2 text-[12px] text-primary hover:underline">
            Every event on the map <span>Page 2</span>
          </Link>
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
    <dl className="grid border-y-2 rule-ink sm:grid-cols-2 sm:divide-x lg:grid-cols-4 max-sm:divide-y">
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
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 rule-ink pb-1.5">
        <h2 id="air-h" className="kicker text-[15px]">Air report</h2>
        <Link to="/analytics#air" className="kicker text-[12px] text-primary hover:underline">Pollutant trends, page 3</Link>
      </div>
      <h3 className="mt-3 text-[1.6rem] font-bold leading-tight">Highest PM2.5 in the latest readings</h3>
      <p className="mt-1 max-w-prose text-[14px] italic text-muted-foreground">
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
                    <span className="font-bold">{c.city}</span>
                    <span className="ml-2 text-[13px] italic text-muted-foreground max-sm:hidden">{c.state}{c.stations > 1 ? ` · ${c.stations} stations` : ""}</span>
                  </td>
                  <td className="py-2.5 pr-3 sm:w-[38%]">
                    <span className="flex items-center gap-3">
                      <span className="hidden h-2 flex-1 bg-muted sm:block"><span className="block h-full" style={{ width: `${(c.value / max) * 100}%`, background: band.color }} /></span>
                      <span className="tabular ml-auto w-9 text-right font-bold">{c.value.toFixed(0)}</span>
                    </span>
                  </td>
                  <td className="w-24 py-2.5 text-right">
                    <span className="kicker inline-block px-1.5 py-0.5 text-[10px]" style={{ background: band.color, color: band.text }}>{band.name}</span>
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
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 rule-ink pb-1.5">
        <h2 id="fresh-h" className="kicker text-[15px]">From the wires</h2>
        <Link to="/status" className="kicker text-[12px] text-primary hover:underline">Pipeline, page 4</Link>
      </div>
      <table className="mt-1 w-full text-sm">
        <thead>
          <tr className="kicker text-left text-[11px] text-muted-foreground">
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
                  <span className="font-bold">{key}</span>
                  <span className="block text-[13px] italic text-muted-foreground">{what}</span>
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

/** The PM2.5 figure that tops the air report, set as a pull-quote. */
function PullQuote() {
  const { data } = useAqiLatest()
  const top = useMemo(() => {
    const by = new Map<string, { sum: number; n: number }>()
    for (const r of data ?? []) {
      if (r.parameter !== "pm25" || !r.city) continue
      const c = by.get(r.city) ?? { sum: 0, n: 0 }
      c.sum += r.value; c.n += 1
      by.set(r.city, c)
    }
    return [...by.entries()].map(([city, c]) => ({ city, value: c.sum / c.n })).sort((a, b) => b.value - a.value)[0]
  }, [data])
  if (!top) return <Skeleton className="h-40 w-full" />
  return (
    <figure className="bg-primary p-5 text-primary-foreground">
      <blockquote className="relative pl-9 font-heading text-[1.55rem] leading-[1.2]">
        <span aria-hidden className="absolute -top-2 left-0 font-heading text-[4rem] font-black leading-none">“</span>
        {top.city} had the highest PM2.5 of any city: {top.value.toFixed(0)} µg/m³.
      </blockquote>
      <figcaption className="kicker mt-3 text-[11px] opacity-90">OpenAQ, latest station readings · a concentration, not an AQI</figcaption>
    </figure>
  )
}

/** Page pointers, like a newspaper's "continued on page 2". */
function Inside() {
  const items: [string, string, number, string][] = [
    ["/map", "Every hotspot, quake, flood and cyclone on one map, with filters and playback", 2, "The map"],
    ["/analytics", "Trends by state, city and pollutant, and fires per state", 3, "Analytics"],
    ["/status", "When each source was last fetched, and whether it worked", 4, "Pipeline"],
  ]
  return (
    <nav aria-labelledby="inside-h">
      <h2 id="inside-h" className="kicker border-b-2 rule-ink pb-1.5 text-[15px]">Inside</h2>
      <ul className="divide-y">
        {items.map(([to, text, n, label]) => (
          <li key={to}>
            <Link to={to} viewTransition className="group grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-3 transition-colors duration-150 hover:bg-accent">
              <span>
                <span className="block font-heading text-[17px] font-bold leading-tight group-hover:underline">{label}</span>
                <span className="mt-0.5 block text-[13px] italic leading-snug text-muted-foreground">{text}</span>
              </span>
              <span className="grid min-w-8 place-items-center bg-foreground px-1 font-display text-lg font-semibold leading-8 text-background tabular">{n}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export default function OverviewPage() {
  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
      <Lead />
      <div className="grid gap-8 py-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:gap-0">
        <div className="min-w-0 lg:pr-8">
          <PreviewMap />
          <div className="mt-5 columns-1 gap-8 md:columns-2 [column-rule:1px_solid_var(--border)]">
            <LeadParagraph />
          </div>
          <LeadBriefs />
        </div>
        <div className="min-w-0 lg:border-l lg:pl-8">
          <EventLog />
        </div>
      </div>
      <Figures />
      <div className="grid gap-10 py-10 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-x-0 xl:grid-cols-[minmax(0,3fr)_minmax(0,5fr)_minmax(0,4fr)] xl:gap-y-0">
        <div className="flex min-w-0 flex-col gap-8 md:pr-8">
          <PullQuote />
          <Inside />
        </div>
        <div className="min-w-0 md:border-l md:pl-8 xl:pr-8"><CityAir /></div>
        <div className="min-w-0 md:col-span-2 xl:col-span-1 xl:border-l xl:pl-8"><Freshness /></div>
      </div>
    </div>
  )
}
