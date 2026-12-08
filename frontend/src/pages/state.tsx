import { useMemo, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { ArrowRight } from "lucide-react"
import { useAqiLatest, useEvents, useEventsDaily, useFirePoints, type EventRow } from "@/lib/api"
import { useStates } from "@/lib/states"
import { CHART_COLORS, HAZARDS } from "@/lib/hazards"
import { bandFor, POLLUTANTS } from "@/lib/cpcb"
import { eventHref } from "@/lib/events"
import { fmtDateTime, fmtDay, fmtNumber, istDay } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { MapView } from "@/components/map/map-view"
import { buildLayers } from "@/components/map/layers"
import { ChartCard } from "@/components/chart-card"
import { EChart, axisStyle, baseOption, chartTheme } from "@/components/charts/echart"
import { ErrorNote, SectionHead } from "@/components/page"
import { Figure } from "@/components/stat"
import { ShareButton } from "@/components/share-button"
import { shareUrl } from "@/lib/share"
import { Skeleton } from "@/components/ui/skeleton"

const DAY = 86400

function StatePicker({ current }: { current: string }) {
  const { states } = useStates()
  const navigate = useNavigate()
  return (
    <label className="kicker flex items-center gap-2 text-[11px] text-muted-foreground">
      <span>Other states</span>
      <select value={current} onChange={(e) => navigate(`/state/${e.target.value}`, { viewTransition: true })}
        className="h-9 max-w-[16rem] border rule-ink bg-background px-2 font-sans text-sm normal-case tracking-normal text-foreground">
        {states.map((s) => <option key={s.slug} value={s.slug}>{s.name}</option>)}
      </select>
    </label>
  )
}

function FireTrend({ name, daily, loading }: { name: string; daily: Map<string, number>; loading: boolean }) {
  const dark = useTheme().theme === "dark"
  const days = useMemo(() => Array.from({ length: 30 }, (_, i) => istDay(i - 29)), [])
  const counts = days.map((d) => daily.get(d) ?? 0)
  const color = CHART_COLORS.fire[dark ? "dark" : "light"]
  const peak = Math.max(...counts)
  const option = useMemo(() => ({
    ...baseOption(dark),
    grid: { left: 40, right: 12, top: 16, bottom: 28 },
    tooltip: { ...baseOption(dark).tooltip as object, trigger: "axis", axisPointer: { type: "line", lineStyle: { color: chartTheme(dark).muted } },
      valueFormatter: (v: number) => `${fmtNumber(v)} hotspots` },
    xAxis: { type: "category", data: days.map(fmtDay), ...axisStyle(dark), splitLine: { show: false } },
    yAxis: { type: "value", minInterval: 1, ...axisStyle(dark) },
    series: [{ type: "bar", data: counts, barMaxWidth: 14, itemStyle: { color, borderRadius: [3, 3, 0, 0] } }],
  }), [dark, days, counts, color])
  return (
    <ChartCard title="Fire hotspots per day"
      subtitle={peak ? `NASA FIRMS detections in ${name}, last 30 days (IST). Peak ${fmtNumber(peak)} on ${fmtDay(days[counts.indexOf(peak)])}.` : `No hotspots detected in ${name} in the last 30 days.`}
      chart={loading ? <Skeleton className="h-64 w-full" /> : <EChart className="h-64" option={option} label={`Daily fire hotspots in ${name} over 30 days, peaking at ${peak}`} />}
      table={{ columns: ["Day", "Hotspots"], rows: days.map((d, i) => [fmtDay(d), counts[i]]).reverse() }} />
  )
}

function EventList({ events }: { events: EventRow[] }) {
  if (!events.length) return <p className="text-sm text-muted-foreground">No earthquakes, floods, cyclones or other events recorded in this state in the past year.</p>
  return (
    <ol className="divide-y border-y">
      {events.slice(0, 12).map((e) => {
        const meta = HAZARDS[e.category]
        return (
          <li key={e.id}>
            <Link to={eventHref(e)} viewTransition className="group flex items-start gap-3 py-3 transition-colors duration-150 hover:bg-accent sm:-mx-2 sm:px-2">
              <span aria-hidden className="mt-1.5 size-2.5 shrink-0" style={{ background: meta.css }} />
              <span className="min-w-0 flex-1">
                <span className="block font-heading text-[16px] font-bold leading-snug group-hover:underline">{e.title}</span>
                <span className="mt-0.5 block text-[13px] text-muted-foreground">
                  {meta.label}{e.district ? ` · ${e.district}` : ""} · {fmtDateTime(e.started_at)} · {e.source}
                </span>
              </span>
              <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ol>
  )
}

function CityAir({ rows }: { rows: { city: string; stations: number; pm25?: number; pm10?: number; no2?: number }[] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No OpenAQ station in this state reported in the last 4 days.</p>
  const cell = (p: "pm25" | "pm10" | "no2", v: number | undefined) => {
    if (v == null) return <span className="text-muted-foreground">–</span>
    const band = bandFor(p, v)
    return (
      <span className="inline-flex items-center justify-end gap-2">
        <span className="tabular font-medium">{v.toFixed(0)}</span>
        <span aria-hidden className="size-2.5 rounded-sm" style={{ background: band.color }} />
        <span className="sr-only">{band.name}</span>
      </span>
    )
  }
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[420px] text-sm">
        <thead>
          <tr className="border-b-2 rule-ink text-left text-xs italic text-muted-foreground">
            <th scope="col" className="py-2 font-medium">City</th>
            {(["pm25", "pm10", "no2"] as const).map((p) => <th key={p} scope="col" className="py-2 text-right font-medium">{POLLUTANTS[p].short}, {POLLUTANTS[p].unit}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.city} className="border-b last:border-0">
              <td className="py-2.5 pr-3"><span className="font-bold">{r.city}</span><span className="ml-2 text-[13px] italic text-muted-foreground">{r.stations} station{r.stations > 1 ? "s" : ""}</span></td>
              <td className="py-2.5 text-right">{cell("pm25", r.pm25)}</td>
              <td className="py-2.5 text-right">{cell("pm10", r.pm10)}</td>
              <td className="py-2.5 text-right">{cell("no2", r.no2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-[13px] text-muted-foreground">Mean of each city’s latest station readings. The coloured marker shows the CPCB band the value would fall in; a real AQI needs 24-hour averages.</p>
    </div>
  )
}

export default function StatePage() {
  const { slug = "" } = useParams()
  const { states, isLoading: statesLoading, error: statesError } = useStates()
  const info = states.find((s) => s.slug === slug)
  const name = info?.name ?? ""
  const { theme } = useTheme()
  const [now] = useState(() => Date.now() / 1000)

  const fires = useFirePoints(7)
  const events = useEvents()
  const daily = useEventsDaily()
  const aqi = useAqiLatest()

  const stateFires = useMemo(() => (fires.data ?? []).filter((f) => f[4] === name), [fires.data, name])
  const stateEvents = useMemo(() => (events.data ?? []).filter((e) => e.state === name), [events.data, name])
  const fireDaily = useMemo(() => {
    const by = new Map<string, number>()
    for (const r of daily.data ?? []) if (r.source === "FIRMS" && r.state === name) by.set(r.day, (by.get(r.day) ?? 0) + r.events)
    return by
  }, [daily.data, name])
  const air = useMemo(() => {
    const by = new Map<string, { stations: Set<string>; sums: Record<string, [number, number]> }>()
    for (const r of aqi.data ?? []) {
      if (r.state !== name || !r.city) continue
      const c = by.get(r.city) ?? { stations: new Set(), sums: {} }
      c.stations.add(r.location_id)
      const s = c.sums[r.parameter] ?? [0, 0]
      c.sums[r.parameter] = [s[0] + r.value, s[1] + 1]
      by.set(r.city, c)
    }
    const mean = (s?: [number, number]) => (s ? s[0] / s[1] : undefined)
    return [...by.entries()].map(([city, c]) => ({
      city, stations: c.stations.size, pm25: mean(c.sums.pm25), pm10: mean(c.sums.pm10), no2: mean(c.sums.no2),
    })).sort((a, b) => (b.pm25 ?? -1) - (a.pm25 ?? -1))
  }, [aqi.data, name])

  const layers = useMemo(() => buildLayers({
    fires: stateFires, events: stateEvents.filter((e) => now - new Date(e.started_at).getTime() / 1000 < 90 * DAY),
    aqi: [], visible: { fires: true, earthquakes: true, floods: true, cyclones: true, air: false },
    fireMode: "points", pollutant: "pm25", threeD: false, cursor: null, selectedId: null, dark: theme === "dark",
  }), [stateFires, stateEvents, theme, now])

  if (statesError) return <div className="mx-auto max-w-3xl px-4 py-16"><ErrorNote error={statesError} /></div>
  if (!statesLoading && !info) {
    return (
      <div className="grid min-h-[60dvh] place-items-center px-4 text-center">
        <div>
          <p className="text-sm text-muted-foreground">Not found</p>
          <h1 className="mt-2 text-4xl font-black">No state or union territory called “{slug}”</h1>
          <Link to="/map" className="kicker mt-6 inline-block bg-primary px-4 py-2.5 text-[12px] text-primary-foreground hover:bg-primary/90">Pick one on the map</Link>
        </div>
      </div>
    )
  }

  const quakes30 = stateEvents.filter((e) => e.category === "earthquake" && now - new Date(e.started_at).getTime() / 1000 < 30 * DAY)
  const open = stateEvents.filter((e) => e.status === "open" && e.category !== "earthquake")
  const fire24 = stateFires.filter((f) => f[3] > now - DAY).length
  const spark = Array.from({ length: 14 }, (_, i) => fireDaily.get(istDay(i - 13)) ?? 0)
  const stations = aqi.data ? air.reduce((n, c) => n + c.stations, 0) : undefined

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
      <header className="rule-double-b">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b py-2">
          <p className="kicker flex items-center gap-2 text-[12px] text-primary">
            <span className="inline-grid min-w-5 place-items-center bg-primary px-1 leading-5 text-primary-foreground tabular">3</span>
            Analytics · State profile
          </p>
          <StatePicker current={slug} />
        </div>
        <div className="grid gap-6 pb-7 pt-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
          <div>
            <h1 className="text-[2.75rem] font-black leading-[1.02] sm:text-7xl">{name || <Skeleton className="h-14 w-72" />}</h1>
            {fires.data && events.data && name && (
              <p className="mt-4 max-w-[62ch] text-[17px] italic leading-relaxed text-muted-foreground">
                {fmtNumber(stateFires.length)} fire hotspot{stateFires.length === 1 ? "" : "s"} in the last 7 days ({fmtNumber(fire24)} in the last 24 hours),
                {" "}{quakes30.length} earthquake{quakes30.length === 1 ? "" : "s"} in the past 30 days
                {open.length ? `, and ${open.length} open alert${open.length === 1 ? "" : "s"}` : ""}.
              </p>
            )}
          </div>
          {info && (
            <div className="flex flex-wrap gap-2">
              <ShareButton url={shareUrl("state", slug)} title={`${name}: hazards and air pollution`} />
              <Link to={`/map?state=${slug}`} viewTransition className="kicker inline-flex items-center gap-2 bg-primary px-4 py-2 text-[12px] text-primary-foreground transition-colors duration-150 hover:bg-primary/90">
                Explore on the map, page 2 <ArrowRight className="size-4" />
              </Link>
            </div>
          )}
        </div>
      </header>

      <div className="news-sections">
        <div className="grid gap-8 py-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <figure>
            <div className="overflow-hidden border rule-ink">
              <MapView layers={layers} interactive={false} bounds={info?.bounds ?? null} highlightState={name || null} className="h-[340px] w-full sm:h-[460px]" />
            </div>
            <figcaption className="mt-2 border-b pb-2 text-[13px] italic text-muted-foreground">Fire hotspots from the last 7 days, and events from the last 90, inside {name || "the state"}.</figcaption>
          </figure>
          <dl className="divide-y self-start border-y-2 rule-ink">
            <Figure className="sm:px-0" label="Fire hotspots, 7 days" value={fires.data ? stateFires.length : undefined} swatch={HAZARDS.fire.css}
              spark={spark} sparkLabel="Hotspots per day over the last 14 days" hint="NASA FIRMS, VIIRS NOAA-20" />
            <Figure className="sm:px-0" label="Earthquakes, 30 days" value={events.data ? quakes30.length : undefined} swatch={HAZARDS.earthquake.css} hint="USGS" />
            <Figure className="sm:px-0" label="Open flood, cyclone and other alerts" value={events.data ? open.length : undefined} swatch={HAZARDS.flood.css} hint="GDACS and NASA EONET" />
            <Figure className="sm:px-0" label="Air-quality stations reporting" value={stations} hint={`In ${air.length} cit${air.length === 1 ? "y" : "ies"}, last 4 days (OpenAQ)`} />
          </dl>
        </div>

        <section aria-labelledby="st-fires">
          <SectionHead id="st-fires" title="Fires" />
          {daily.error ? <ErrorNote error={daily.error} retry={() => daily.refetch()} /> : <FireTrend name={name} daily={fireDaily} loading={daily.isLoading} />}
        </section>

        <div className="grid gap-x-12 pb-16 lg:grid-cols-2">
          <section aria-labelledby="st-events" className="min-w-0">
            <SectionHead id="st-events" title="Events in the past year" />
            {events.error ? <ErrorNote error={events.error} retry={() => events.refetch()} />
              : events.isLoading ? <Skeleton className="h-48 w-full" /> : <EventList events={stateEvents} />}
          </section>
          <section aria-labelledby="st-air" id="air" className="min-w-0">
            <SectionHead id="st-air" title="Air pollution by city" />
            {aqi.error ? <ErrorNote error={aqi.error} retry={() => aqi.refetch()} />
              : aqi.isLoading ? <Skeleton className="h-48 w-full" /> : <CityAir rows={air} />}
          </section>
        </div>
      </div>
    </div>
  )
}
