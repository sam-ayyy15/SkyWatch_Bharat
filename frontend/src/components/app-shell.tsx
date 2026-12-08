import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Link, NavLink, Outlet, useLocation } from "react-router"
import { AlertTriangle, CheckCircle2, Menu, Moon, Sun, X } from "lucide-react"
import { useTheme } from "@/lib/theme"
import { useSourceStatus } from "@/lib/api"
import { fmtAgo } from "@/lib/format"
import { cn } from "@/lib/utils"
import { CommandSearch } from "@/components/command-search"
import { SiteFooter } from "@/components/site-footer"
import { Ticker } from "@/components/ticker"
import { SECTIONS, issueNumber, sectionFor } from "@/lib/sections"
import { useHeadlines } from "@/lib/headlines"
import { fmtIn, nextEdition } from "@/lib/edition"
import { fmtNumber } from "@/lib/format"

const IST = "Asia/Kolkata"
const longDate = new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "long", day: "numeric", month: "long", year: "numeric" })

const NAME = "SkyWatch Bharat"
// The nameplate's letters rise once per visit, not on every return to a page.
let nameplatePlayed = false

/** The paper's name, set large, its letters rising into place on the first visit. */
function Nameplate() {
  const [shown, setShown] = useState(nameplatePlayed)
  useEffect(() => {
    if (nameplatePlayed) return
    nameplatePlayed = true
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)))
    return () => cancelAnimationFrame(id)
  }, [])
  return (
    <Link to="/" viewTransition aria-label="SkyWatch Bharat, overview"
      className={cn("nameplate block overflow-hidden pb-[0.16em] pt-[0.04em] text-center font-heading text-[clamp(2.6rem,9vw,6.5rem)] font-black leading-[0.9] tracking-[-0.015em] xl:text-[clamp(4rem,6.6vw,6.5rem)]", shown && "is-shown")}>
      <span aria-hidden className="whitespace-nowrap">
        {[...NAME].map((ch, i) => (
          <span key={i} className={cn("nameplate-ch inline-block", i >= 9 && "text-primary")} style={{ ["--i" as string]: i }}>
            {ch === " " ? "\u00a0" : ch}
          </span>
        ))}
      </span>
    </Link>
  )
}

/** The one-line name for the sections bar. */
function SmallName() {
  return (
    <Link to="/" viewTransition aria-label="SkyWatch Bharat, overview" className="block whitespace-nowrap font-heading text-[22px] font-black leading-none">
      SkyWatch <span className="text-primary">Bharat</span>
    </Link>
  )
}

/** An "ear": a small boxed teaser beside the nameplate, pointing inside the paper. */
function Ear({ kicker, figure, line, to, page, align }: {
  kicker: string; figure: string | null; line: string | null; to: string; page: number; align: "left" | "right"
}) {
  return (
    <Link to={to} viewTransition
      className={cn("ear group flex w-full max-w-[13rem] flex-col border rule-ink p-3 transition-colors duration-150 hover:bg-foreground hover:text-background",
        align === "right" ? "justify-self-end text-right" : "justify-self-start")}>
      <span className="kicker text-[11px] text-muted-foreground transition-colors duration-150 group-hover:text-background/70">{kicker}</span>
      <span className="mt-1 font-display text-[2rem] font-bold leading-none tabular">{figure ?? "…"}</span>
      <span className="mt-1.5 text-[13px] italic leading-snug">{line ?? "\u00a0"}</span>
      <span className={cn("kicker mt-2 flex items-center gap-1.5 text-[11px] text-primary transition-colors duration-150 group-hover:text-[var(--ink-accent)]", align === "right" && "justify-end")}>
        Page {page} <span aria-hidden>→</span>
      </span>
    </Link>
  )
}

function Ears() {
  const { fire, air } = useHeadlines()
  return {
    left: <Ear align="left" kicker="Fires, last 24 hours" to="/map?days=1" page={2}
      figure={fire ? fmtNumber(fire.day) : null} line={fire?.topState ? `hotspots, the most in ${fire.topState}` : fire ? "hotspots" : null} />,
    right: <Ear align="right" kicker="Air, latest readings" to="/analytics#air" page={3}
      figure={air ? `${air.pm25.toFixed(0)} µg/m³` : null} line={air ? `PM2.5 in ${air.city}, the highest; not an AQI` : null} />,
  }
}

function ThemeToggle() {
  const { theme, toggle } = useTheme()
  const Icon = theme === "dark" ? Sun : Moon
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
      className="grid size-10 place-items-center text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
    >
      <Icon className="size-[18px]" />
    </button>
  )
}

/** When the newest successful ingestion finished, and whether any source is failing. */
function Freshness() {
  const { data } = useSourceStatus()
  const sources = (data ?? []).filter((s) => ["USGS", "EONET", "GDACS", "FIRMS", "OpenAQ"].includes(s.source))
  const last = sources.map((s) => s.last_success_at).filter(Boolean).sort().at(-1) ?? null
  const failing = sources.filter((s) => s.last_status === "failed").length
  const Icon = failing ? AlertTriangle : CheckCircle2
  return (
    <NavLink
      to="/status"
      className="flex items-center gap-1.5 whitespace-nowrap py-1 text-muted-foreground transition-colors duration-150 hover:text-foreground"
      title="Each source is fetched three times a day. Not real-time."
    >
      <Icon className={cn("size-3.5", failing ? "text-[var(--warn)]" : "text-[var(--ok)]")} />
      {data ? <>Updated {fmtAgo(last)}{failing ? `, ${failing} failing` : ""}</> : "Checking sources"}
    </NavLink>
  )
}

/** The current section's page number, boxed like a newspaper folio. */
function PageBox({ n, className }: { n: number; className?: string }) {
  return (
    <span className={cn("inline-grid min-w-6 place-items-center bg-primary px-1 font-display text-[13px] font-semibold leading-6 text-primary-foreground tabular", className)}>
      {n}
    </span>
  )
}

function Masthead({ n, now }: { n: number; now: number }) {
  const ears = Ears()
  const next = nextEdition(now)
  return (
    <header id="masthead" className="mx-auto w-full max-w-[1440px] px-4 sm:px-6">
      <div className="kicker flex items-center justify-between gap-4 border-b py-2 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-3">
          <time dateTime={new Date(now).toISOString()}>{longDate.format(now)}</time>
          <span aria-hidden className="max-sm:hidden">·</span>
          <span className="max-sm:hidden">No. {issueNumber(now)}</span>
        </span>
        <span className="tabular">Next update {next.at} IST<span className="max-sm:hidden">, in {fmtIn(next.in)}</span></span>
      </div>
      <div className="grid items-center gap-6 py-4 xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="hidden xl:flex">{ears.left}</div>
        <Nameplate />
        <div className="hidden xl:flex xl:justify-end">{ears.right}</div>
      </div>
      <div className="rule-double flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b rule-ink py-1.5">
        <p className="text-[13px] italic text-muted-foreground">India’s fires, earthquakes, floods, cyclones and air pollution, from public satellite and agency data.</p>
        <span className="kicker flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="max-sm:hidden"><Freshness /></span>
          <span className="flex items-center gap-1.5">Page <PageBox n={n} /></span>
        </span>
      </div>
    </header>
  )
}

export function AppShell() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const fullBleed = pathname === "/map"
  const section = sectionFor(pathname)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  // Runs inside the page-change commit, before the new page is captured for the
  // transition: scroll to the top, and record whether we turned forward or back.
  const prevN = useRef(section.n)
  const prevFull = useRef(fullBleed)
  const pastRef = useRef(false)
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.dir = section.n < prevN.current ? "back" : "forward"
    // Entering or leaving the map with the masthead in view: the header slides away
    // (or back) instead of the page turning sideways. See index.css.
    root.dataset.vt = fullBleed !== prevFull.current && !pastRef.current ? (fullBleed ? "map-in" : "map-out") : ""
    prevN.current = section.n
    prevFull.current = fullBleed
    if (!fullBleed) window.scrollTo({ top: 0 })
    // Move focus to the page for screen-reader users after navigation.
    document.getElementById("main")?.focus({ preventScroll: true })
  }, [pathname, fullBleed, section.n])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  // Once the masthead scrolls away, the small name slides into the sections bar.
  const [past, setPast] = useState(false)
  useEffect(() => {
    if (fullBleed) return
    const el = document.getElementById("masthead")
    if (!el) return
    const io = new IntersectionObserver(([e]) => setPast(!e.isIntersecting), { rootMargin: "-48px 0px 0px 0px" })
    io.observe(el)
    return () => { io.disconnect(); setPast(false) }
  }, [fullBleed])
  useEffect(() => { pastRef.current = past }, [past])
  const showSmall = fullBleed || past
  const navAt = fullBleed ? "lg" : "md"

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>

      {!fullBleed && (
        <div className="masthead-block">
          <Ticker />
          <Masthead n={section.n} now={now} />
        </div>
      )}

      <div className={cn("sections-bar sticky top-0 z-50 bg-background", fullBleed ? "border-b-4 border-double rule-ink" : "border-b rule-ink")}>
        <div className="mx-auto flex h-12 max-w-[1440px] items-center gap-4 px-4 sm:px-6">
          <div key={fullBleed ? "map" : "page"} className={cn("small-name grid transition-[grid-template-columns,opacity] duration-200 ease-out motion-reduce:transition-none",
            showSmall ? "grid-cols-[1fr] opacity-100" : "grid-cols-[0fr] opacity-0")} aria-hidden={!showSmall || undefined} inert={!showSmall || undefined}>
            <div className="min-w-0 overflow-hidden"><SmallName /></div>
          </div>
          <nav aria-label="Sections" className={cn("sections-nav hidden h-full items-stretch", navAt === "lg" ? "lg:flex" : "md:flex")}>
            {SECTIONS.map(({ to, label, n, ...rest }) => (
              <NavLink key={to} to={to} end={"end" in rest} viewTransition
                className={({ isActive }) => cn(
                  "kicker relative flex items-center gap-1.5 border-r px-3 text-[13px] transition-colors duration-150 first:pl-0 last:border-r-0",
                  isActive ? "text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-[3px] after:bg-primary first:after:left-0" : "text-muted-foreground hover:text-foreground",
                )}>
                {({ isActive }) => <>{label}<span className={cn("tabular text-[11px]", isActive ? "text-primary" : "text-muted-foreground")}>{n}</span></>}
              </NavLink>
            ))}
          </nav>
          {!fullBleed && !showSmall && (
            <span className="kicker text-[13px] md:hidden">{section.label} <span className="text-primary">{section.n}</span></span>
          )}
          <div className="ml-auto flex items-center gap-1">
            {fullBleed && <span className="kicker hidden text-[11px] xl:block"><Freshness /></span>}
            <CommandSearch />
            <ThemeToggle />
            <button type="button"
              className={cn("grid size-10 place-items-center hover:bg-accent", navAt === "lg" ? "lg:hidden" : "md:hidden")}
              aria-label={open ? "Close sections" : "Open sections"} aria-expanded={open} aria-controls="mobile-nav"
              onClick={() => setOpen((v) => !v)}>
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        {open && (
          <nav id="mobile-nav" aria-label="Sections" className={cn("border-t rule-ink", navAt === "lg" ? "lg:hidden" : "md:hidden")}>
            <ul className="divide-y px-4">
              {SECTIONS.map(({ to, label, n, ...rest }) => (
                <li key={to}>
                  <NavLink to={to} end={"end" in rest} viewTransition onClick={() => setOpen(false)}
                    className={({ isActive }) => cn("kicker flex items-center justify-between py-3.5 text-[15px]", isActive ? "text-foreground" : "text-muted-foreground")}>
                    {({ isActive }) => <>{label}{isActive ? <PageBox n={n} /> : <span className="tabular w-6 text-center">{n}</span>}</>}
                  </NavLink>
                </li>
              ))}
              <li className="kicker py-3 text-[13px]"><Freshness /></li>
            </ul>
          </nav>
        )}
      </div>

      <main id="main" tabIndex={-1} className={cn("flex-1 outline-none", fullBleed && "flex flex-col")}>
        <Outlet />
      </main>

      {!fullBleed && <SiteFooter />}
    </div>
  )
}
