import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router"
import { Pause, Play } from "lucide-react"
import { useAqiLatest, useEvents, useFirePoints, useSourceStatus } from "@/lib/api"
import { SECTIONS, issueNumber } from "@/lib/sections"
import { fmtNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

const IST = "Asia/Kolkata"
const DAY = 86400
const clock = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })
const istParts = new Intl.DateTimeFormat("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false })
// The ingestion job's schedule (.github/workflows/ingest.yml), in IST minutes after midnight.
const EDITIONS = [5 * 60 + 47, 13 * 60 + 47, 21 * 60 + 47]

/** The next scheduled ingestion, as "13:47" and minutes until it. */
function nextEdition(now: number) {
  const [h, m] = istParts.format(now).split(":").map(Number)
  const mins = h * 60 + m
  const next = EDITIONS.find((e) => e > mins) ?? EDITIONS[0] + 24 * 60
  const at = next % (24 * 60)
  return { at: `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`, in: next - mins }
}
const fmtIn = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`)

/** Headlines and figures for the ticker, all from the data. */
function useTickerItems() {
  const fires = useFirePoints(7)
  const events = useEvents()
  const aqi = useAqiLatest()
  const [now] = useState(() => Date.now() / 1000)
  return useMemo(() => {
    const out: string[] = []
    if (fires.data) {
      const day = fires.data.filter((f) => f[3] > now - DAY)
      const by = new Map<string, number>()
      for (const f of day) if (f[4]) by.set(f[4], (by.get(f[4]) ?? 0) + 1)
      const top = [...by.entries()].sort((a, b) => b[1] - a[1])[0]
      out.push(`${fmtNumber(fires.data.length)} fire hotspots in 7 days`)
      if (top) out.push(`${fmtNumber(day.length)} in the last 24 hours, the most in ${top[0]}`)
    }
    if (events.data) {
      const quakes = events.data.filter((e) => e.category === "earthquake" && now - new Date(e.started_at).getTime() / 1000 < 30 * DAY)
      const strongest = [...quakes].sort((a, b) => (b.severity_value ?? 0) - (a.severity_value ?? 0))[0]
      if (strongest) out.push(`Strongest quake in 30 days: ${strongest.title}`)
      const open = events.data.filter((e) => e.status === "open" && ["flood", "cyclone", "storm", "drought"].includes(e.category)).length
      out.push(`${open} open flood, cyclone or drought alert${open === 1 ? "" : "s"}`)
      for (const e of events.data.slice(0, 3)) if (e !== strongest) out.push(e.title)
    }
    if (aqi.data) {
      const by = new Map<string, { sum: number; n: number }>()
      for (const r of aqi.data) {
        if (r.parameter !== "pm25" || !r.city) continue
        const c = by.get(r.city) ?? { sum: 0, n: 0 }
        c.sum += r.value; c.n += 1
        by.set(r.city, c)
      }
      const worst = [...by.entries()].map(([city, c]) => [city, c.sum / c.n] as const).sort((a, b) => b[1] - a[1])[0]
      if (worst) out.push(`Highest PM2.5: ${worst[0]}, ${worst[1].toFixed(0)} µg/m³`)
    }
    return out
  }, [fires.data, events.data, aqi.data, now])
}

/** A running line of the day's figures. Pauses on hover, focus or the button; static under reduced motion. */
function Ticker() {
  const items = useTickerItems()
  const [paused, setPaused] = useState(false)
  if (!items.length) return <div className="h-10 border-b border-background/20" />
  const run = (hidden?: boolean) => (
    <span aria-hidden={hidden || undefined} className="flex shrink-0 items-center">
      {items.map((t, i) => (
        <span key={i} className="flex items-center whitespace-nowrap">
          <span className="px-5">{t}</span>
          <span aria-hidden className="text-[var(--ink-accent)]">◆</span>
        </span>
      ))}
    </span>
  )
  return (
    <div className="flex h-10 items-stretch border-b border-background/20">
      <span className="kicker flex shrink-0 items-center bg-[var(--ink-accent)] px-3 text-[12px] text-foreground">Latest</span>
      <div className={cn("ticker group relative min-w-0 flex-1 overflow-hidden", paused && "is-paused")}>
        <div className="ticker-track kicker flex h-full w-max items-center text-[13px]" style={{ ["--ticker-time" as string]: `${Math.max(30, items.length * 7)}s` }}>
          {run()}
          {run(true)}
        </div>
      </div>
      <button type="button" onClick={() => setPaused((p) => !p)} aria-pressed={paused}
        aria-label={paused ? "Play the ticker" : "Pause the ticker"}
        className="ticker-toggle grid w-10 shrink-0 place-items-center border-l border-background/20 transition-colors duration-150 hover:bg-background/10">
        {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
      </button>
    </div>
  )
}

const WORD = "SkyWatch Bharat"

/** The paper's name across the foot of the page; its letters rise when it scrolls into view. */
function Nameplate() {
  const ref = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const text = useRef<HTMLParagraphElement>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setShown(true); io.disconnect() } }, { threshold: 0.35 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  // Set the name to exactly the column width: measure it at 100px, then scale.
  useLayoutEffect(() => {
    const b = box.current, t = text.current
    if (!b || !t) return
    const fit = () => {
      t.style.fontSize = "100px"
      const w = t.scrollWidth
      const avail = b.clientWidth - parseFloat(getComputedStyle(b).paddingLeft) - parseFloat(getComputedStyle(b).paddingRight)
      if (w > 0) t.style.fontSize = `${Math.min(200, (100 * avail) / w)}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(b)
    document.fonts?.ready.then(fit).catch(() => {})
    return () => ro.disconnect()
  }, [])
  return (
    <div ref={ref} aria-hidden className={cn("nameplate select-none overflow-hidden border-t border-background/20", shown && "is-shown")}>
      <div ref={box} className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <p ref={text} className="w-max whitespace-nowrap pb-[0.16em] pt-[0.1em] font-heading text-[100px] font-black leading-[0.86] tracking-[-0.02em]">
          {[...WORD].map((ch, i) => (
            <span key={i} className={cn("nameplate-ch inline-block", i >= 9 && "text-[var(--ink-accent)]")} style={{ ["--i" as string]: i }}>
              {ch === " " ? "\u00a0" : ch}
            </span>
          ))}
        </p>
      </div>
    </div>
  )
}

export function SiteFooter() {
  const { data } = useSourceStatus()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const last = (data ?? []).map((s) => s.last_success_at).filter(Boolean).sort().at(-1) ?? null
  const next = nextEdition(now)

  return (
    <footer className="site-footer mt-12 bg-foreground text-background">
      <Ticker />
      <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
        <div className="grid gap-10 py-10 md:grid-cols-2 lg:grid-cols-[minmax(0,4fr)_minmax(0,3fr)_minmax(0,5fr)] lg:gap-0">
          <section aria-labelledby="ft-ed" className="footer-col lg:pr-8">
            <h2 id="ft-ed" className="kicker border-b-2 border-background pb-1.5 text-[13px]">This edition</h2>
            <p className="mt-4 font-heading text-[3.25rem] font-black leading-none">No. {issueNumber(now)}</p>
            <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[14px]">
              <dt className="kicker text-[11px] leading-6 text-background/70">Last update</dt>
              <dd className="tabular">{last ? `${clock.format(new Date(last))} IST` : "…"}</dd>
              <dt className="kicker text-[11px] leading-6 text-background/70">Next update</dt>
              <dd className="tabular">About {next.at} IST, in {fmtIn(next.in)}</dd>
            </dl>
            <p className="mt-4 text-[13px] italic text-background/70">Three editions a day, on a schedule. Nothing here is real-time.</p>
          </section>

          <nav aria-labelledby="ft-toc" className="footer-col lg:border-l lg:border-background/20 lg:px-8">
            <h2 id="ft-toc" className="kicker border-b-2 border-background pb-1.5 text-[13px]">Contents</h2>
            <ul className="mt-2">
              {SECTIONS.map((s) => (
                <li key={s.to}>
                  <Link to={s.to} viewTransition className="toc-row group flex items-baseline gap-2 py-1.5 font-heading text-[18px] font-bold">
                    <span className="transition-colors duration-150 group-hover:text-[var(--ink-accent)]">{s.label}</span>
                    <span aria-hidden className="toc-leader relative flex-1 border-b-2 border-dotted border-background/35" />
                    <span className="font-display text-[15px] font-medium tabular transition-colors duration-150 group-hover:text-[var(--ink-accent)]">{s.n}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <section aria-labelledby="ft-read" className="footer-col md:col-span-2 lg:col-span-1 lg:border-l lg:border-background/20 lg:pl-8">
            <h2 id="ft-read" className="kicker border-b-2 border-background pb-1.5 text-[13px]">Reading the numbers</h2>
            <ul className="mt-3 grid gap-3 text-[14px] leading-relaxed sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <li><b className="font-heading">Not real-time.</b> <span className="text-background/75">Each source is fetched three times a day; every page shows when.</span></li>
              <li><b className="font-heading">Concentrations, not AQI.</b> <span className="text-background/75">Pollutant values come with units; a CPCB AQI appears only when the data allows one.</span></li>
              <li><b className="font-heading">Times in IST.</b> <span className="text-background/75">Daily figures use India Standard Time calendar days.</span></li>
              <li><b className="font-heading">From the source.</b> <span className="text-background/75">USGS, NASA FIRMS, NASA EONET, GDACS and OpenAQ. <Link to="/sources" viewTransition className="text-[var(--ink-accent)] underline-offset-2 hover:underline">Credits, page 5</Link></span></li>
            </ul>
          </section>
        </div>
      </div>

      <Nameplate />

      <div className="border-t border-background/20">
        <div className="kicker mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3 text-[11px] text-background/70 sm:px-6">
          <span>Boundaries: geoBoundaries (ODbL) · Base map © OpenStreetMap contributors</span>
          <a href="#main" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }) }}
            className="text-background transition-colors duration-150 hover:text-[var(--ink-accent)]">Back to the top ↑</a>
        </div>
      </div>
    </footer>
  )
}
