import { useMemo, useState } from "react"
import { Calculator, Info } from "lucide-react"
import {
  useAqiCityDay, useAqiCityDaily, useAqiStateDaily, useEvents, useEventsDaily, type Pollutant,
} from "@/lib/api"
import { CHART_COLORS, CHART_ORDER, HAZARDS, chartHazard } from "@/lib/hazards"
import { BANDS, NAAQS, POLLUTANTS, POLLUTANT_ORDER, MIN_HOURLY_READINGS, stationAqis } from "@/lib/cpcb"
import { fmtDateTime, fmtDay, fmtNumber, istDay } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { EChart, axisStyle, baseOption, chartTheme } from "@/components/charts/echart"
import { ChartCard, Segmented } from "@/components/chart-card"
import { Page, Panel } from "@/components/page"
import { Skeleton } from "@/components/ui/skeleton"

const SLOTS = CHART_ORDER.map((h) => CHART_COLORS[h]) // generic categorical slots, validated order

function useDark() { return useTheme().theme === "dark" }

/** Monday (IST) of the week containing an IST date string. */
function weekOf(day: string) {
  const d = new Date(`${day}T00:00:00Z`)
  const dow = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - dow)
  return d.toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------
function FireTrend() {
  const dark = useDark()
  const { data, isLoading } = useEventsDaily()
  const days = useMemo(() => Array.from({ length: 30 }, (_, i) => istDay(i - 29)), [])
  const counts = useMemo(() => {
    const by = new Map<string, number>()
    for (const r of data ?? []) if (r.source === "FIRMS") by.set(r.day, (by.get(r.day) ?? 0) + r.events)
    return days.map((d) => by.get(d) ?? 0)
  }, [data, days])
  const color = CHART_COLORS.fire[dark ? "dark" : "light"]
  const peak = Math.max(...counts)
  const option = useMemo(() => ({
    ...baseOption(dark),
    grid: { left: 44, right: 12, top: 16, bottom: 28 },
    tooltip: { ...baseOption(dark).tooltip as object, trigger: "axis", axisPointer: { type: "line", lineStyle: { color: chartTheme(dark).muted } },
      valueFormatter: (v: number) => `${fmtNumber(v)} hotspots` },
    xAxis: { type: "category", data: days.map(fmtDay), ...axisStyle(dark), splitLine: { show: false } },
    yAxis: { type: "value", ...axisStyle(dark), name: "hotspots / day", nameTextStyle: { color: chartTheme(dark).muted, fontSize: 11, align: "left" } },
    series: [{
      type: "line", data: counts, smooth: 0.3, symbol: "none", lineStyle: { width: 2, color },
      areaStyle: { color: { type: "linear", x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: `${color}66` }, { offset: 1, color: `${color}00` }] } },
      markPoint: undefined,
    }],
  }), [dark, days, counts, color])
  return (
    <ChartCard index={0} className="lg:col-span-2" title="Fire hotspots per day"
      subtitle={`NASA FIRMS VIIRS detections in India, last 30 days (IST). Peak ${fmtNumber(peak)} on ${days[counts.indexOf(peak)] ? fmtDay(days[counts.indexOf(peak)]) : "—"}.`}
      chart={isLoading ? <Skeleton className="h-72 w-full" /> : <EChart option={option} label={`Daily fire hotspots over 30 days, peaking at ${peak}`} />}
      table={{ columns: ["Day", "Hotspots"], rows: days.map((d, i) => [fmtDay(d), counts[i]]).reverse() }} />
  )
}

// ---------------------------------------------------------------------------
function FiresByState() {
  const dark = useDark()
  const [days, setDays] = useState(7)
  const { data, isLoading } = useEventsDaily()
  const rows = useMemo(() => {
    const since = istDay(-days + 1)
    const by = new Map<string, number>()
    for (const r of data ?? []) if (r.source === "FIRMS" && r.day >= since) by.set(r.state, (by.get(r.state) ?? 0) + r.events)
    return [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
  }, [data, days])
  const color = CHART_COLORS.fire[dark ? "dark" : "light"]
  const t = chartTheme(dark)
  const option = useMemo(() => ({
    ...baseOption(dark),
    grid: { left: 8, right: 48, top: 4, bottom: 4, containLabel: true },
    tooltip: { ...baseOption(dark).tooltip as object, trigger: "item", valueFormatter: (v: number) => `${fmtNumber(v)} hotspots` },
    xAxis: { type: "value", show: false },
    yAxis: { type: "category", inverse: true, data: rows.map((r) => r[0]), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: t.text, fontSize: 12 } },
    series: [{
      type: "bar", data: rows.map((r) => r[1]), barWidth: 14, itemStyle: { color, borderRadius: [0, 4, 4, 0] },
      label: { show: true, position: "right", color: t.text, fontSize: 11, formatter: (p: { value: number }) => fmtNumber(p.value) },
    }],
  }), [dark, rows, color, t])
  return (
    <ChartCard index={1} title="Fires by state" subtitle={`Top 12 states, last ${days} days`}
      action={<Segmented label="Window" value={days} onChange={setDays} options={[{ value: 7, label: "7d" }, { value: 30, label: "30d" }]} />}
      chart={isLoading ? <Skeleton className="h-80 w-full" /> : <EChart className="h-80" option={option} label={`States with most fire hotspots: ${rows.slice(0, 3).map((r) => r[0]).join(", ")}`} />}
      table={{ columns: ["State", "Hotspots"], rows }} />
  )
}

// ---------------------------------------------------------------------------
function EventFrequency() {
  const dark = useDark()
  const { data, isLoading } = useEventsDaily()
  const { weeks, series } = useMemo(() => {
    const since = istDay(-364)
    const weekSet = new Set<string>()
    const by = new Map<string, number>()
    for (const r of data ?? []) {
      if (r.source === "FIRMS" || r.day < since) continue
      const w = weekOf(r.day)
      weekSet.add(w)
      const k = `${chartHazard(r.category)}|${w}`
      by.set(k, (by.get(k) ?? 0) + r.events)
    }
    // Every week in the year, including empty ones.
    const all: string[] = []
    for (let w = weekOf(since); w <= weekOf(istDay()); ) {
      all.push(w)
      const d = new Date(`${w}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 7); w = d.toISOString().slice(0, 10)
    }
    const present = CHART_ORDER.filter((h) => all.some((w) => by.get(`${h}|${w}`)))
    return { weeks: all, series: present.map((h) => ({ h, values: all.map((w) => by.get(`${h}|${w}`) ?? 0) })) }
  }, [data])
  const t = chartTheme(dark)
  const option = useMemo(() => ({
    ...baseOption(dark),
    grid: { left: 36, right: 12, top: 36, bottom: 56 },
    legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 10, itemHeight: 10, textStyle: { color: t.text, fontSize: 12 } },
    tooltip: { ...baseOption(dark).tooltip as object, trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: dark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)" } } },
    dataZoom: [{ type: "inside" }, { type: "slider", height: 18, bottom: 8, borderColor: "transparent", fillerColor: dark ? "rgba(120,160,255,0.15)" : "rgba(37,125,224,0.12)", textStyle: { color: t.muted } }],
    xAxis: { type: "category", data: weeks.map((w) => `w/c ${fmtDay(w)}`), ...axisStyle(dark), splitLine: { show: false } },
    yAxis: { type: "value", minInterval: 1, ...axisStyle(dark) },
    series: series.map(({ h, values }) => ({
      name: HAZARDS[h].plural,
      type: "bar", stack: "events", data: values, barMaxWidth: 14,
      itemStyle: { color: CHART_COLORS[h][dark ? "dark" : "light"], borderColor: dark ? "#151b2b" : "#ffffff", borderWidth: 1 },
      emphasis: { focus: "series" },
    })),
  }), [dark, weeks, series, t])
  return (
    <ChartCard index={2} className="lg:col-span-3" title="Event frequency"
      subtitle="Earthquakes, wildfires (NASA EONET), floods, cyclones and droughts per week over the last year. Drag or scroll to zoom. Satellite fire hotspots are charted separately."
      chart={isLoading ? <Skeleton className="h-80 w-full" /> : <EChart className="h-80" option={option} label="Weekly count of natural events by type over the last year" />}
      table={{ columns: ["Week of", ...series.map((s) => HAZARDS[s.h].plural)], rows: weeks.map((w, i) => [fmtDay(w), ...series.map((s) => s.values[i])]).filter((r) => r.slice(1).some((v) => Number(v) > 0)).reverse() }} />
  )
}

// ---------------------------------------------------------------------------
function Quakes() {
  const dark = useDark()
  const { data, isLoading } = useEvents()
  const quakes = useMemo(() => (data ?? []).filter((e) => e.category === "earthquake" && e.severity_value != null), [data])
  const color = CHART_COLORS.earthquake[dark ? "dark" : "light"]
  const t = chartTheme(dark)
  const option = useMemo(() => ({
    ...baseOption(dark),
    grid: { left: 40, right: 16, top: 20, bottom: 30 },
    tooltip: {
      ...baseOption(dark).tooltip as object, trigger: "item",
      formatter: (p: { data: [number, number, string, string] }) =>
        `<b>M${p.data[1].toFixed(1)}</b> · ${p.data[2]}<br/><span style="opacity:.7">${fmtDateTime(new Date(p.data[0]).toISOString())}</span>`,
    },
    xAxis: { type: "time", ...axisStyle(dark), splitLine: { show: false } },
    yAxis: { type: "value", min: (v: { min: number }) => Math.floor(v.min), ...axisStyle(dark), name: "magnitude", nameTextStyle: { color: t.muted, fontSize: 11, align: "left" } },
    series: [{
      type: "scatter",
      data: quakes.map((e) => [new Date(e.started_at).getTime(), e.severity_value, e.state ?? e.title.replace(/^M ?[\d.]+ - /, ""), e.id]),
      symbolSize: (v: [number, number]) => 4 + Math.pow(1.8, v[1] - 2.5) * 2.2,
      itemStyle: { color: `${color}b3`, borderColor: dark ? "#151b2b" : "#ffffff", borderWidth: 1.5 },
      emphasis: { scale: 1.3, itemStyle: { color } },
    }],
  }), [dark, quakes, color, t])
  return (
    <ChartCard index={3} title="Earthquakes by magnitude" subtitle={`${quakes.length} USGS earthquakes in and within 100 km of India over the past year. Larger circle, stronger quake.`}
      chart={isLoading ? <Skeleton className="h-80 w-full" /> : <EChart className="h-80" option={option} label={`Scatter of ${quakes.length} earthquakes over time by magnitude`} />}
      table={{ columns: ["When", "Magnitude", "Where"], rows: quakes.map((e) => [fmtDateTime(e.started_at), e.severity_value!.toFixed(1), e.state ?? e.title]) }} />
  )
}

// ---------------------------------------------------------------------------
function PollutantPicker({ value, onChange }: { value: Pollutant; onChange: (p: Pollutant) => void }) {
  return <Segmented label="Pollutant" value={value} onChange={onChange} options={POLLUTANT_ORDER.map((p) => ({ value: p, label: POLLUTANTS[p].short }))} />
}

function CityTrends({ pollutant }: { pollutant: Pollutant }) {
  const dark = useDark()
  const { data, isLoading } = useAqiCityDaily(pollutant)
  const cities = useMemo(() => {
    const totals = new Map<string, number>()
    for (const r of data ?? []) if (r.city) totals.set(r.city, (totals.get(r.city) ?? 0) + r.readings)
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c)
  }, [data])
  const [picked, setPicked] = useState<string[] | null>(null)
  const chosen = (picked ?? cities.slice(0, 4)).filter((c) => cities.includes(c)).slice(0, 5)
  const days = useMemo(() => [...new Set((data ?? []).map((r) => r.day))].sort(), [data])
  const t = chartTheme(dark)
  const unit = POLLUTANTS[pollutant].unit
  const cityDays = useMemo(() => (data ?? []).filter((r) => r.city && chosen.includes(r.city)).map((r) => r.day).sort(), [data, chosen])
  const firstDay = cityDays[0]
  const sparse = new Set(cityDays).size < 3
  const option = useMemo(() => {
    const lookup = new Map((data ?? []).filter((r) => r.city).map((r) => [`${r.city}|${r.day}`, r]))
    return {
      ...baseOption(dark),
      grid: { left: 44, right: 16, top: 40, bottom: 28 },
      legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 10, itemHeight: 10, textStyle: { color: t.text, fontSize: 12 } },
      tooltip: { ...baseOption(dark).tooltip as object, trigger: "axis", valueFormatter: (v: number | null) => (v == null ? "no data" : `${v} ${unit}`) },
      xAxis: { type: "category", data: days.map(fmtDay), boundaryGap: false, ...axisStyle(dark), splitLine: { show: false } },
      yAxis: { type: "value", ...axisStyle(dark) },
      series: chosen.map((city, i) => ({
        name: city, type: "line", smooth: 0.25, connectNulls: true, symbol: "circle", symbolSize: 7,
        // Short series (collection is recent) need visible points: one day is one dot.
        showSymbol: days.length <= 14,
        lineStyle: { width: 2 }, itemStyle: { color: SLOTS[i][dark ? "dark" : "light"] },
        data: days.map((d) => lookup.get(`${city}|${d}`)?.mean ?? null),
        ...(i === 0 ? {
          markLine: {
            symbol: "none", silent: true, lineStyle: { color: t.muted, type: "dashed", width: 1 },
            label: { color: t.muted, fontSize: 10, formatter: `National standard ${NAAQS[pollutant]} ${unit}`, position: "insideEndTop" },
            data: [{ yAxis: NAAQS[pollutant] }],
          },
        } : {}),
      })),
    }
  }, [dark, data, days, chosen, pollutant, t, unit])

  const toggle = (c: string) => setPicked((prev) => {
    const cur = (prev ?? cities.slice(0, 4)).filter((x) => cities.includes(x))
    return cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c].slice(-5)
  })

  return (
    <ChartCard index={4} className="lg:col-span-2" title={`${POLLUTANTS[pollutant].label} by city`}
      subtitle={`Daily mean concentration (IST days). Dashed line: CPCB national standard (${POLLUTANTS[pollutant].averaging} limit). Up to 5 cities.`}
      chart={isLoading ? <Skeleton className="h-80 w-full" /> : (
        <>
          <EChart className="h-80" option={option} label={`Daily ${POLLUTANTS[pollutant].label} in ${chosen.join(", ")}`} />
          {sparse && (
            <p className="mt-1 text-xs text-muted-foreground">
              Readings for these cities start on {fmtDay(firstDay!)}; the trend lines fill in as each day's readings arrive.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Cities">
            {cities.slice(0, 24).map((c) => {
              const i = chosen.indexOf(c)
              return (
                <button key={c} type="button" aria-pressed={i >= 0} onClick={() => toggle(c)}
                  className="flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors hover:bg-accent"
                  style={i >= 0 ? { borderColor: SLOTS[i][dark ? "dark" : "light"] } : undefined}>
                  <span className="size-2 rounded-full" style={{ background: i >= 0 ? SLOTS[i][dark ? "dark" : "light"] : "var(--muted-foreground)", opacity: i >= 0 ? 1 : 0.35 }} />
                  {c}
                </button>
              )
            })}
          </div>
        </>
      )}
      table={{ columns: ["Day", ...chosen], rows: days.map((d) => [fmtDay(d), ...chosen.map((c) => (data ?? []).find((r) => r.city === c && r.day === d)?.mean ?? "—")]).reverse() }} />
  )
}

function StateComparison({ pollutant }: { pollutant: Pollutant }) {
  const dark = useDark()
  const { data, isLoading } = useAqiStateDaily(pollutant)
  const rows = useMemo(() => {
    const since = istDay(-6)
    const by = new Map<string, { sum: number; n: number }>()
    for (const r of data ?? []) {
      if (!r.state || r.day < since) continue
      const s = by.get(r.state) ?? { sum: 0, n: 0 }
      s.sum += r.mean * r.readings; s.n += r.readings
      by.set(r.state, s)
    }
    return [...by.entries()].map(([state, s]) => ({ state, mean: s.sum / s.n, readings: s.n })).sort((a, b) => b.mean - a.mean)
  }, [data])
  const t = chartTheme(dark)
  const unit = POLLUTANTS[pollutant].unit
  const color = CHART_COLORS.flood[dark ? "dark" : "light"]
  const option = useMemo(() => ({
    ...baseOption(dark),
    grid: { left: 8, right: 56, top: 4, bottom: 4, containLabel: true },
    tooltip: { ...baseOption(dark).tooltip as object, trigger: "item", valueFormatter: (v: number) => `${v.toFixed(1)} ${unit}` },
    xAxis: { type: "value", show: false, max: (v: { max: number }) => Math.max(v.max, NAAQS[pollutant]) * 1.05 },
    yAxis: { type: "category", inverse: true, data: rows.map((r) => r.state), axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: t.text, fontSize: 12, interval: 0 } },
    series: [{
      type: "bar", barWidth: 14, data: rows.map((r) => ({ value: Number(r.mean.toFixed(1)), itemStyle: { color, opacity: r.mean > NAAQS[pollutant] ? 1 : 0.55 } })),
      itemStyle: { borderRadius: [0, 4, 4, 0] },
      label: { show: true, position: "right", color: t.text, fontSize: 11 },
      markLine: { symbol: "none", silent: true, lineStyle: { color: t.muted, type: "dashed" }, label: { color: t.muted, fontSize: 10, formatter: "standard" }, data: [{ xAxis: NAAQS[pollutant] }] },
    }],
  }), [dark, rows, color, t, unit, pollutant])
  return (
    <ChartCard index={5} title="State comparison" subtitle={`Mean ${POLLUTANTS[pollutant].short} over the last 7 days, ${unit}. Solid bars exceed the national standard.`}
      chart={isLoading ? <Skeleton className="h-96 w-full" /> : <EChart className="w-full" style={{ height: Math.max(240, rows.length * 24 + 16) }} option={option} label={`States ranked by mean ${POLLUTANTS[pollutant].short}; highest ${rows[0]?.state ?? "none"}`} />}
      table={{ columns: ["State", `Mean (${unit})`, "Readings"], rows: rows.map((r) => [r.state, r.mean.toFixed(1), r.readings]) }} />
  )
}

function AqiCheck({ cities }: { cities: string[] }) {
  const [city, setCity] = useState<string | null>(null)
  const chosen = city ?? cities[0] ?? null
  // The last complete IST day; if it has no readings (collection is recent), today so far.
  const yesterday = useAqiCityDay(chosen, istDay(-1))
  const today = useAqiCityDay(chosen, istDay())
  const useToday = !!yesterday.data && yesterday.data.length === 0
  const day = useToday ? istDay() : istDay(-1)
  const data = useToday ? today.data : yesterday.data
  const isLoading = yesterday.isLoading || (useToday && today.isLoading)
  const check = useMemo(() => (data ? stationAqis(data) : null), [data])
  const best = useMemo(() => {
    // The station closest to qualifying: most hourly values in its best pollutant.
    const per = (check?.stations ?? []).map((s) => Math.max(0, ...s.averages.map((a) => a.readings)))
    return per.length ? Math.max(...per) : 0
  }, [check])
  return (
    <Panel index={6} title={<span className="flex items-center gap-2"><Calculator className="size-4 text-primary" /> Can we compute an AQI?</span>}
      subtitle={`CPCB computes the AQI per station from 24-hour averages, each needing ≥${MIN_HOURLY_READINGS} hourly values, for at least 3 pollutants including PM2.5 or PM10. This checks ${fmtDay(day)}${useToday ? " (today so far, an incomplete day)" : ""} station by station.`}>
      <label className="mb-3 block text-xs text-muted-foreground">
        City
        <select value={chosen ?? ""} onChange={(e) => setCity(e.target.value)}
          className="mt-1 block w-full cursor-pointer rounded-lg border bg-background px-3 py-2 text-sm text-foreground">
          {cities.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      {isLoading || !check ? <Skeleton className="h-40 w-full" /> : check.stations.length === 0 ? (
        <p className="text-sm text-muted-foreground">No readings from {chosen} on {fmtDay(day)}.</p>
      ) : (
        <>
          {check.city !== null && check.cityBand ? (
            <div className="rounded-xl p-4" style={{ background: check.cityBand.color, color: check.cityBand.text }}>
              <p className="text-xs opacity-80">CPCB AQI, {fmtDay(day)} · mean of {check.qualifying} qualifying station{check.qualifying > 1 ? "s" : ""}</p>
              <p className="font-heading text-4xl font-semibold">{check.city}</p>
              <p className="text-sm">{check.cityBand.name}</p>
            </div>
          ) : (
            <div className="flex gap-3 rounded-xl border border-dashed p-4 text-sm">
              <Info className="mt-0.5 size-4 shrink-0 text-primary" />
              <p className="leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">No AQI for {chosen} on {fmtDay(day)}.</span>{" "}
                None of its {check.stations.length} stations has enough data: the best has {best} hourly value{best === 1 ? "" : "s"} for a
                pollutant, against the {MIN_HOURLY_READINGS} needed. Readings are fetched three times a day, so concentrations are shown instead.
              </p>
            </div>
          )}
          <div className="mt-3 max-h-48 overflow-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-card"><tr className="text-muted-foreground"><th scope="col" className="py-1 text-left font-medium">Station</th><th scope="col" className="text-right font-medium">Hourly values (best pollutant)</th><th scope="col" className="text-right font-medium">AQI</th></tr></thead>
              <tbody>
                {check.stations.map((s) => {
                  const n = Math.max(0, ...s.averages.map((a) => a.readings))
                  return (
                    <tr key={s.location_id} className="border-t border-border/60">
                      <td className="max-w-[12rem] truncate py-1" title={s.name ?? s.location_id}>{s.name ?? s.location_id}</td>
                      <td className={`tabular text-right ${n >= MIN_HOURLY_READINGS ? "text-[var(--ok)]" : "text-muted-foreground"}`}>{n}/{MIN_HOURLY_READINGS}</td>
                      <td className="tabular text-right">{s.result.aqi ?? "—"}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex overflow-hidden rounded-md text-[10px]">
            {BANDS.map((b) => <span key={b.name} className="flex-1 truncate px-1 py-0.5 text-center" style={{ background: b.color, color: b.text }}>{b.name}</span>)}
          </div>
        </>
      )}
    </Panel>
  )
}

function AirSection() {
  const [pollutant, setPollutant] = useState<Pollutant>("pm25")
  const { data } = useAqiCityDaily("pm25")
  const cities = useMemo(() => {
    const totals = new Map<string, number>()
    for (const r of data ?? []) if (r.city) totals.set(r.city, (totals.get(r.city) ?? 0) + r.readings)
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c)
  }, [data])
  return (
    <section id="air" className="scroll-mt-20 space-y-4">
      <div className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-semibold">Air pollution</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            OpenAQ concentrations from CPCB and state monitoring stations. These are pollutant concentrations with units,
            not an AQI, unless the check below finds enough data for one.
          </p>
        </div>
        <PollutantPicker value={pollutant} onChange={setPollutant} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <CityTrends pollutant={pollutant} />
        <AqiCheck cities={cities} />
        <div className="lg:col-span-3"><StateComparison pollutant={pollutant} /></div>
      </div>
    </section>
  )
}

export default function AnalyticsPage() {
  return (
    <Page kicker="Analytics" title="Trends and comparisons"
      description="How often hazards strike, where fires burn and how pollution compares across cities and states. Every chart has a table view.">
      <div className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-3">
          <FireTrend />
          <FiresByState />
          <EventFrequency />
          <div className="lg:col-span-3"><Quakes /></div>
        </div>
        <AirSection />
      </div>
    </Page>
  )
}
