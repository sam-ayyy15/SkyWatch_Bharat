import { useEffect, useState } from "react"
import { NavLink, Outlet, useLocation } from "react-router"
import { AlertTriangle, CheckCircle2, Menu, Moon, Sun, X } from "lucide-react"
import { useTheme } from "@/lib/theme"
import { useSourceStatus } from "@/lib/api"
import { fmtAgo } from "@/lib/format"
import { cn } from "@/lib/utils"
import { CommandSearch } from "@/components/command-search"

const NAV = [
  { to: "/", label: "Overview", end: true },
  { to: "/map", label: "Map" },
  { to: "/analytics", label: "Analytics" },
  { to: "/status", label: "Pipeline" },
  { to: "/sources", label: "Sources" },
]

/** Two arcs of sky over a point on the ground. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("text-primary", className)} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
      <path d="M3 17a9 9 0 0 1 18 0" />
      <path d="M7.5 17a4.5 4.5 0 0 1 9 0" />
      <circle cx="12" cy="17" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  )
}

function Logo() {
  return (
    <NavLink to="/" viewTransition className="flex items-center gap-2 rounded-md" aria-label="SkyWatch Bharat, overview">
      <Mark className="size-6" />
      <span className="font-heading text-[17px] font-semibold leading-none">
        SkyWatch <span className="text-primary">Bharat</span>
      </span>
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
      className="grid size-10 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground"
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
      className="flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1.5 text-[13px] text-muted-foreground transition-colors duration-150 hover:text-foreground"
      title="Each source is fetched three times a day. Not real-time."
    >
      <Icon className={cn("size-4", failing ? "text-[var(--warn)]" : "text-[var(--ok)]")} />
      {data ? <>Updated {fmtAgo(last)}{failing ? `, ${failing} failing` : ""}</> : "Checking sources"}
    </NavLink>
  )
}

export function AppShell() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const fullBleed = pathname === "/map"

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
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>
      <header className="sticky top-0 z-50 border-b bg-background">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-6 px-4 sm:px-6">
          <Logo />
          <nav aria-label="Main" className="hidden h-full items-stretch gap-1 md:flex">
            {NAV.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                viewTransition
                className={({ isActive }) =>
                  cn(
                    "relative flex items-center px-2.5 text-sm transition-colors duration-150",
                    "after:absolute after:inset-x-2.5 after:-bottom-px after:h-0.5 after:rounded-full",
                    isActive ? "font-medium text-foreground after:bg-primary" : "text-muted-foreground hover:text-foreground",
                  )
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <div className="hidden lg:block"><Freshness /></div>
            <CommandSearch />
            <ThemeToggle />
            <button
              type="button"
              className="grid size-10 place-items-center rounded-md hover:bg-accent md:hidden"
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              aria-controls="mobile-nav"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        {open && (
          <nav id="mobile-nav" aria-label="Main" className="border-t md:hidden">
            <ul className="divide-y px-4">
              {NAV.map(({ to, label, end }) => (
                <li key={to}>
                  <NavLink to={to} end={end} viewTransition onClick={() => setOpen(false)}
                    className={({ isActive }) => cn("flex items-center justify-between py-3.5 text-[15px]", isActive ? "font-medium text-foreground" : "text-muted-foreground")}>
                    {({ isActive }) => <>{label}{isActive && <span className="size-1.5 rounded-full bg-primary" aria-hidden />}</>}
                  </NavLink>
                </li>
              ))}
              <li className="py-2"><Freshness /></li>
            </ul>
          </nav>
        )}
      </header>

      <main id="main" tabIndex={-1} className={cn("flex-1 outline-none", fullBleed && "flex flex-col")}>
        <Outlet />
      </main>

      {!fullBleed && (
        <footer className="border-t">
          <div className="mx-auto grid max-w-[1440px] gap-x-12 gap-y-3 px-4 py-8 text-[13px] text-muted-foreground sm:px-6 md:grid-cols-[1fr_auto]">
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
