import { lazy, Suspense, useEffect, useRef } from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { ExternalLink, MapPin, X } from "lucide-react"
import type { EventRow } from "@/lib/api"
import { HAZARDS, SEVERITY_LABEL } from "@/lib/hazards"
import { fmtAgo, fmtDateTime } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { quakeDepthKm } from "@/lib/events"
import { ShareButton } from "@/components/share-button"
import { shareUrl } from "@/lib/share"

// Three.js loads only when an earthquake is opened.
const QuakeDepth = lazy(() => import("./quake-depth"))

const SOURCE_NAME: Record<string, string> = {
  USGS: "USGS Earthquake Hazards Program",
  EONET: "NASA EONET",
  GDACS: "GDACS (UN / European Commission)",
  FIRMS: "NASA FIRMS",
}

function severityLine(e: EventRow) {
  if (e.severity_value == null) return null
  if (e.category === "earthquake") return `Magnitude ${e.severity_value.toFixed(1)}`
  const unit = e.severity_unit ? ` ${e.severity_unit}` : ""
  return `${e.severity_value.toLocaleString("en-IN")}${unit}`
}

/** A non-modal details panel: the map stays usable; Escape or the close button dismisses it. */
export function EventPanel({ event, onClose }: { event: EventRow | null; onClose: () => void }) {
  const reduce = useReducedMotion()
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!event) return
    ref.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [event, onClose])
  return (
    <AnimatePresence>
      {event && (
        <motion.aside
          ref={ref}
          key={event.id}
          tabIndex={-1}
          aria-label={`Details: ${event.title}`}
          initial={reduce ? false : { opacity: 0, x: 12 }}
          animate={{ opacity: 1, x: 0, transition: { duration: 0.2, ease: "easeOut" } }}
          exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, x: 8, transition: { duration: 0.15, ease: "easeIn" } }}
          className="absolute right-3 top-3 z-20 max-h-[calc(100%-1.5rem)] w-[min(360px,calc(100%-1.5rem))] overflow-y-auto rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg outline-none"
        >
          <EventBody event={event} onClose={onClose} />
        </motion.aside>
      )}
    </AnimatePresence>
  )
}

export function EventBody({ event: e, onClose }: { event: EventRow; onClose?: () => void }) {
  const meta = HAZARDS[e.category]
  const place = [e.district, e.state].filter(Boolean).join(", ")
  const depth = e.category === "earthquake" ? quakeDepthKm(e) : null
  return (
    <div>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: meta.css }} />{meta.label} · {e.source}
          </p>
          <h2 className="mt-1 text-lg font-semibold leading-snug">{e.title}</h2>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close details" className="-mr-2 -mt-2 grid size-9 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground">
            <X className="size-4" />
          </button>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge variant="outline" className="capitalize">{SEVERITY_LABEL[e.severity]} severity</Badge>
        {e.category !== "earthquake" && (
          <Badge variant={e.status === "open" ? "default" : "secondary"}>{e.status === "open" ? "Ongoing" : "Closed"}</Badge>
        )}
        {severityLine(e) && <Badge variant="outline" className="tabular">{severityLine(e)}</Badge>}
      </div>

      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t pt-4 text-[13px]">
        <dt className="text-muted-foreground">Started</dt>
        <dd>{fmtDateTime(e.started_at)} <span className="text-muted-foreground">({fmtAgo(e.started_at)})</span></dd>
        {e.closed_at && (<><dt className="text-muted-foreground">Ended</dt><dd>{fmtDateTime(e.closed_at)}</dd></>)}
        <dt className="text-muted-foreground">Where</dt>
        <dd className="flex items-start gap-1">
          <MapPin className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          {place || (e.india_distance_km > 0 ? `${Math.round(e.india_distance_km)} km from India's border` : "India")}
        </dd>
        <dt className="text-muted-foreground">Position</dt>
        <dd className="tabular">{e.latitude.toFixed(3)}°N, {e.longitude.toFixed(3)}°E</dd>
        <dt className="text-muted-foreground">Source</dt>
        <dd>{SOURCE_NAME[e.source] ?? e.source}</dd>
        <dt className="text-muted-foreground">Checked</dt>
        <dd>{fmtAgo(e.updated_at)}</dd>
      </dl>

      {e.description && <p className="mt-3 line-clamp-4 text-[13px] leading-relaxed text-muted-foreground">{e.description}</p>}

      {depth != null && depth >= 0 && (
        <Suspense fallback={<div className="mt-4 h-60 border-t" />}>
          <QuakeDepth depthKm={depth} magnitude={e.severity_value} />
        </Suspense>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        {e.source_url ? (
          <a href={e.source_url} target="_blank" rel="noreferrer noopener"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline">
            View at source <ExternalLink className="size-3.5" />
          </a>
        ) : <span />}
        <ShareButton url={shareUrl("event", e.id)} title={e.title} />
      </div>
    </div>
  )
}
