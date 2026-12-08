import { useEffect, useState } from "react"
import { NavLink, Outlet, useLocation } from "react-router"
import { AlertTriangle, CheckCircle2, Menu, Moon, Sun, X } from "lucide-react"
import { useTheme } from "@/lib/theme"
import { useSourceStatus } from "@/lib/api"
import { fmtAgo } from "@/lib/format"
import { cn } from "@/lib/utils"
import { CommandSearch } from "@/components/command-search"
import { SECTIONS, issueNumber, sectionFor } from "@/lib/sections"

const IST = "Asia/Kolkata"
const longDate = new Intl.DateTimeFormat("en-IN", { timeZone: IST, weekday: "long", day: "numeric", month: "long", year: "numeric" })

/** The paper's name, set large. `small` is the one-line version for the map. */
function Wordmark({ small }: { small?: boolean }) {
  return (
    <NavLink to="/" viewTransition aria-label="SkyWatch Bharat, front page"
      className={cn("block font-heading font-black leading-[0.9] tracking-[-0.01em]",
        small ? "whitespace-nowrap text-[22px]" : "text-center text-[clamp(2.6rem,10vw,6.75rem)]")}>
      SkyWatch <span className="text-primary">Bharat</span>
    </NavLink>
  )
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

export function AppShell() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const fullBleed = pathname === "/map"
  const section = sectionFor(pathname)
  const [now] = useState(() => Date.now())

  useEffect(() => {
    // Move focus to the page for screen-reader users after navigation.
    document.getElementById("main")?.focus({ preventScroll: true })
    if (!fullBleed) window.scrollTo({ top: 0 })
  }, [pathname, fullBleed])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>

      {!fullBleed && (
        <header id="masthead" className="mx-auto w-full max-w-[1440px] px-4 sm:px-6">
          <div className="kicker flex items-center justify-between gap-4 border-b py-2 text-[11px] text-muted-foreground">
            <time dateTime={new Date(now).toISOString()}>{longDate.format(now)}</time>
            <span className="max-sm:hidden">India’s fires, earthquakes, floods, cyclones and air</span>
          </div>
          <div className="py-4 sm:py-5"><Wordmark /></div>
          <div className="kicker rule-double flex items-center justify-between gap-4 border-b rule-ink py-1.5 text-[11px] text-muted-foreground">
            <span>No. {issueNumber(now)} · Three editions a day</span>
            <span className="flex items-center gap-3">
              <span className="max-sm:hidden"><Freshness /></span>
              <span className="flex items-center gap-1.5">Page <PageBox n={section.n} /></span>
            </span>
          </div>
        </header>
      )}

      <div className={cn("sections-bar sticky top-0 z-50 bg-background", fullBleed ? "border-b-4 border-double rule-ink" : "border-b rule-ink")}>
        <div className="mx-auto flex h-12 max-w-[1440px] items-center gap-4 px-4 sm:px-6">
          {fullBleed && <Wordmark small />}
          <nav aria-label="Sections" className={cn("hidden h-full items-stretch", fullBleed ? "lg:flex" : "md:flex")}>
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
          <span className={cn("kicker text-[13px]", fullBleed ? "lg:hidden" : "md:hidden")}>{fullBleed ? null : <>{section.label} <span className="text-primary">{section.n}</span></>}</span>
          <div className="ml-auto flex items-center gap-1">
            {fullBleed && <span className="kicker hidden text-[11px] lg:block"><Freshness /></span>}
            <CommandSearch />
            <ThemeToggle />
            <button
              type="button"
              className={cn("grid size-10 place-items-center hover:bg-accent", fullBleed ? "lg:hidden" : "md:hidden")}
              aria-label={open ? "Close sections" : "Open sections"}
              aria-expanded={open}
              aria-controls="mobile-nav"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        {open && (
          <nav id="mobile-nav" aria-label="Sections" className={cn("border-t rule-ink", fullBleed ? "lg:hidden" : "md:hidden")}>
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

      {!fullBleed && (
        <footer className="mx-auto w-full max-w-[1440px] px-4 sm:px-6">
          <div className="rule-double mt-16 grid gap-x-12 gap-y-3 py-6 text-[13px] text-muted-foreground lg:grid-cols-[auto_1fr_auto] lg:items-baseline">
            <span className="font-heading text-lg font-black text-foreground">SkyWatch <span className="text-primary">Bharat</span></span>
            <p className="max-w-prose">
              Data from USGS, NASA FIRMS, NASA EONET, GDACS and OpenAQ, fetched three times a day; it is not real-time.
              Pollutant values are concentrations, not an official AQI. Times are India Standard Time.
            </p>
            <p>Boundaries: geoBoundaries (ODbL). Base map © OpenStreetMap contributors.</p>
          </div>
        </footer>
      )}
    </div>
  )
}
