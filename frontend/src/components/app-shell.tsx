import { useEffect, useState } from "react"
import { NavLink, Outlet, useLocation } from "react-router"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { BarChart3, Database, Gauge, Map as MapIcon, Menu, Moon, Radar, Sun, X } from "lucide-react"
import { useTheme } from "@/lib/theme"
import { useSourceStatus } from "@/lib/api"
import { fmtAgo } from "@/lib/format"
import { cn } from "@/lib/utils"

const NAV = [
  { to: "/", label: "Overview", icon: Gauge, end: true },
  { to: "/map", label: "Live map", icon: MapIcon },
  { to: "/analytics", label: "Analytics", icon: BarChart3 },
  { to: "/status", label: "Pipeline", icon: Radar },
  { to: "/sources", label: "Sources", icon: Database },
]

function Logo() {
  return (
    <NavLink to="/" className="group flex items-center gap-2.5 rounded-lg focus-visible:outline-2" aria-label="SkyWatch Bharat home">
      <span className="relative grid size-8 place-items-center rounded-lg bg-gradient-to-br from-[var(--fire)] via-[var(--primary)] to-[var(--cyclone)] shadow-[0_0_20px_-4px_var(--primary)]">
        <Radar className="size-4.5 text-white" strokeWidth={2.2} />
      </span>
      <span className="font-heading text-[15px] font-semibold leading-none tracking-tight">
        SkyWatch <span className="text-muted-foreground font-medium">Bharat</span>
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
      className="grid size-10 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2"
    >
      <Icon className="size-[18px]" />
    </button>
  )
}

/** "Updated 2 hours ago": the newest successful ingestion across sources. */
function Freshness({ compact = false }: { compact?: boolean }) {
  const { data } = useSourceStatus()
  const sources = (data ?? []).filter((s) => ["USGS", "EONET", "GDACS", "FIRMS", "OpenAQ"].includes(s.source))
  const last = sources.map((s) => s.last_success_at).filter(Boolean).sort().at(-1) ?? null
  const failing = sources.filter((s) => s.last_status === "failed").length
  return (
    <NavLink
      to="/status"
      className="flex items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
      title="Data is fetched three times a day; it is not real-time."
    >
      <span className="relative flex size-2">
        <span className={cn("absolute inline-flex size-full rounded-full animate-ping-soft", failing ? "bg-[var(--warn)]" : "bg-[var(--ok)]")} />
        <span className={cn("relative inline-flex size-2 rounded-full", failing ? "bg-[var(--warn)]" : "bg-[var(--ok)]")} />
      </span>
      {compact ? <>Updated {fmtAgo(last)}</> : <>Updated {fmtAgo(last)}{failing ? ` · ${failing} source${failing > 1 ? "s" : ""} failing` : ""}</>}
    </NavLink>
  )
}

export function AppShell() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const reduce = useReducedMotion()
  const fullBleed = pathname === "/map"

  useEffect(() => {
    // Move focus to the page for screen-reader users after navigation.
    document.getElementById("main")?.focus({ preventScroll: true })
    if (!fullBleed) window.scrollTo({ top: 0 })
  }, [pathname, fullBleed])

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>
      <header className="glass sticky top-0 z-50 border-x-0 border-t-0">
        <div className="mx-auto flex h-14 max-w-[1500px] items-center gap-4 px-4 sm:px-6">
          <Logo />
          <nav aria-label="Main" className="ml-2 hidden items-center gap-0.5 lg:flex xl:ml-4 xl:gap-1">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    "relative flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-2 text-sm transition-colors focus-visible:outline-2 xl:px-3.5",
                    isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <motion.span
                        layoutId="nav-pill"
                        className="absolute inset-0 rounded-full bg-accent"
                        transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }}
                      />
                    )}
                    <Icon className="relative size-4" />
                    <span className="relative">{label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <div className="hidden sm:block xl:hidden"><Freshness compact /></div>
            <div className="hidden xl:block"><Freshness /></div>
            <ThemeToggle />
            <button
              type="button"
              className="grid size-10 cursor-pointer place-items-center rounded-full hover:bg-accent lg:hidden"
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        <AnimatePresence>
          {open && (
            <motion.nav
              aria-label="Main"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.22 }}
              className="overflow-hidden border-t lg:hidden"
            >
              <div className="grid gap-1 p-3">
                {NAV.map(({ to, label, icon: Icon, end }) => (
                  <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
                    className={({ isActive }) => cn("flex items-center gap-3 rounded-xl px-3 py-3 text-sm", isActive ? "bg-accent text-foreground" : "text-muted-foreground")}>
                    <Icon className="size-4" /> {label}
                  </NavLink>
                ))}
                <div className="px-1 pt-2"><Freshness /></div>
              </div>
            </motion.nav>
          )}
        </AnimatePresence>
      </header>

      <main id="main" tabIndex={-1} className={cn("flex-1 outline-none", fullBleed && "flex flex-col")}>
        <Outlet />
      </main>

      {!fullBleed && (
        <footer className="border-t">
          <div className="mx-auto flex max-w-[1500px] flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>
              Data from USGS, NASA FIRMS, NASA EONET, GDACS and OpenAQ, fetched three times a day. Not real-time.
              Pollutant values are concentrations, not an official AQI.
            </p>
            <p>Boundaries: geoBoundaries (ODbL). Base map © OpenStreetMap contributors.</p>
          </div>
        </footer>
      )}
    </div>
  )
}
