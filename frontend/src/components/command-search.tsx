import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useNavigate } from "react-router"
import { CornerDownLeft, FileText, MapPin, Search, Wind } from "lucide-react"
import { useAqiLatest, useEvents } from "@/lib/api"
import { useStates } from "@/lib/states"
import { HAZARDS } from "@/lib/hazards"
import { eventHref, placeOf } from "@/lib/events"
import { fmtDay } from "@/lib/format"
import { cn } from "@/lib/utils"
import { MEMBERS, TEAM } from "@/lib/credits"

interface Item {
  id: string
  group: "Pages" | "States" | "Cities" | "Events"
  label: string
  detail?: string
  to: string
  icon: ReactNode
}

const PAGES: Item[] = [
  ["Overview", "/", "Today’s hazard brief"],
  ["Map", "/map", "Fires, earthquakes, floods, cyclones and air pollution"],
  ["Analytics", "/analytics", "Trends and comparisons"],
  ["Pipeline status", "/status", "Source freshness and recent runs"],
  ["Sources", "/sources", "Where the data comes from"],
].map(([label, to, detail]) => ({ id: `page:${to}`, group: "Pages", label, to, detail, icon: <FileText className="size-4" /> }))

const PER_GROUP = 6

/** Rank: 0 = starts with the query, 1 = a word starts with it, 2 = contains it. */
function rank(text: string, q: string): number {
  const t = text.toLowerCase()
  if (t.startsWith(q)) return 0
  if (t.includes(` ${q}`) || t.includes(`-${q}`)) return 1
  return t.includes(q) ? 2 : -1
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)

/** Search pages, states, cities and events, then jump there. Opens with ⌘K / Ctrl+K or "/". */
export function CommandSearch() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName))
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !open)) {
        e.preventDefault()
        setOpen((v) => !v)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Search" aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}
        className="flex h-10 items-center gap-2 px-2.5 text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground md:border md:bg-background md:pr-1.5">
        <Search className="size-[18px] md:size-4" />
        <span className="hidden text-[13px] md:inline">Search</span>
        <kbd className="hidden border bg-muted px-1.5 py-0.5 font-sans text-[11px] md:inline">{isMac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <dialog ref={dialog} onClose={() => setOpen(false)} aria-label="Search"
        onClick={(e) => { if (e.target === dialog.current) setOpen(false) }}
        className="search-dialog m-0 mx-auto mt-[12vh] w-[min(600px,calc(100%-1.5rem))] max-w-none overflow-hidden border-2 rule-ink bg-popover p-0 text-popover-foreground">
        {open && <Palette onDone={() => setOpen(false)} />}
      </dialog>
    </>
  )
}

function Palette({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate()
  const [q, setQ] = useState("")
  const [active, setActive] = useState(0)
  const { states } = useStates()
  const events = useEvents()
  const aqi = useAqiLatest()
  const list = useRef<HTMLUListElement>(null)

  const cities = useMemo(() => {
    const by = new Map<string, string | null>()
    for (const r of aqi.data ?? []) if (r.city && !by.has(r.city)) by.set(r.city, r.state)
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [aqi.data])

  const items = useMemo<Item[]>(() => {
    const query = q.trim().toLowerCase()
    const pick = <T,>(rows: T[], text: (r: T) => string, make: (r: T) => Item) => {
      if (!query) return []
      return rows.map((r) => ({ r, k: rank(text(r), query) })).filter((x) => x.k >= 0)
        .sort((a, b) => a.k - b.k).slice(0, PER_GROUP).map((x) => make(x.r))
    }
    const pages = query ? PAGES.filter((p) => rank(p.label, query) >= 0) : PAGES
    const st = pick(states, (s) => s.name, (s) => ({
      id: `state:${s.slug}`, group: "States" as const, label: s.name, detail: "State profile", to: `/state/${s.slug}`, icon: <MapPin className="size-4" />,
    }))
    const ct = pick(cities, ([c]) => c, ([c, s]) => ({
      id: `city:${c}`, group: "Cities" as const, label: c, detail: s ? `Air pollution in ${s}` : "Air pollution",
      to: s ? `/state/${states.find((x) => x.name === s)?.slug ?? ""}#air` : "/map?layers=air", icon: <Wind className="size-4" />,
    }))
    const ev = pick(events.data ?? [], (e) => `${e.title} ${HAZARDS[e.category].label} ${e.place_name ?? ""} ${e.state ?? ""} ${e.district ?? ""}`, (e) => {
      const Icon = HAZARDS[e.category].icon
      return {
        id: `event:${e.id}`, group: "Events" as const, label: e.title, detail: `${placeOf(e)} · ${fmtDay(e.started_at)}`, to: eventHref(e),
        icon: <Icon className="size-4" style={{ color: HAZARDS[e.category].css }} />,
      }
    })
    return [...pages, ...st, ...ct, ...ev]
  }, [q, states, cities, events.data])

  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" })
  }, [active])

  const go = (item: Item | undefined) => {
    if (!item) return
    onDone()
    navigate(item.to, { viewTransition: true })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(items.length - 1, i + 1)) }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === "Home") { e.preventDefault(); setActive(0) }
    else if (e.key === "End") { e.preventDefault(); setActive(items.length - 1) }
    else if (e.key === "Enter") { e.preventDefault(); go(items[active]) }
  }

  const loading = q.trim() && (events.isLoading || aqi.isLoading)
  let lastGroup = ""
  return (
    <div>
      <div className="flex items-center gap-3 border-b px-4">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }} onKeyDown={onKeyDown}
          role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list"
          aria-activedescendant={items[active] ? `opt-${active}` : undefined} aria-label="Search states, cities, events and pages"
          placeholder="Search states, cities, events…" spellCheck={false}
          className="h-14 w-full bg-transparent text-[15px] outline-none placeholder:text-muted-foreground" />
        <kbd className="shrink-0 rounded border bg-muted px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground">Esc</kbd>
      </div>
      <ul id="search-results" ref={list} role="listbox" aria-label="Results" className="max-h-[min(420px,60vh)] overflow-y-auto p-2">
        {items.map((item, i) => {
          const head = item.group !== lastGroup ? item.group : null
          lastGroup = item.group
          return (
            <li key={item.id} role="presentation">
              {head && <div role="presentation" className="px-2 pb-1 pt-3 text-xs font-medium text-muted-foreground first:pt-1">{head}</div>}
              <div id={`opt-${i}`} role="option" aria-selected={i === active} data-index={i}
                onMouseMove={() => setActive(i)} onClick={() => go(item)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-md px-2 py-2", i === active && "bg-accent")}>
                <span className="grid size-8 shrink-0 place-items-center rounded-md border bg-background text-muted-foreground">{item.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.label}</span>
                  {item.detail && <span className="block truncate text-[13px] text-muted-foreground">{item.detail}</span>}
                </span>
                {i === active && <CornerDownLeft aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
              </div>
            </li>
          )
        })}
        {!items.length && (
          <li role="presentation" className="px-3 py-8 text-center text-sm text-muted-foreground">
            {loading ? "Loading…" : <>Nothing matches “{q}”. Try a state, a city, or an event such as “earthquake”.</>}
          </li>
        )}
      </ul>
      <div className="border-t px-4 py-2.5 text-xs text-muted-foreground">
        <p className="flex gap-4"><span>↑ ↓ to move</span><span>Enter to open</span><span>Esc to close</span></p>
        <p className="mt-1.5 text-[11px] italic">Developed by <span className="not-italic font-semibold text-foreground">{TEAM}</span> ({MEMBERS.join(", ")})</p>
      </div>
    </div>
  )
}
