import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { ExternalLink, MapPin, X } from "lucide-react"
import type { EventRow } from "@/lib/api"
import { HAZARDS, SEVERITY_LABEL } from "@/lib/hazards"
import { fmtAgo, fmtDateTime } from "@/lib/format"
import { Badge } from "@/components/ui/badge"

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

export function EventPanel({ event, onClose }: { event: EventRow | null; onClose: () => void }) {
  const reduce = useReducedMotion()
  return (
    <AnimatePresence>
      {event && (
        <motion.aside
          key={event.id}
          role="dialog"
          aria-label={event.title}
          initial={reduce ? { opacity: 0 } : { opacity: 0, x: 24, scale: 0.98 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, x: 16, transition: { duration: 0.15 } }}
          transition={{ type: "spring", stiffness: 380, damping: 32 }}
          className="absolute right-3 top-3 z-20 w-[min(360px,calc(100%-1.5rem))] rounded-2xl border bg-popover/95 p-4 text-popover-foreground shadow-2xl backdrop-blur-xl"
        >
          <EventBody event={event} onClose={onClose} />
        </motion.aside>
      )}
    </AnimatePresence>
  )
}

export function EventBody({ event: e, onClose }: { event: EventRow; onClose?: () => void }) {
  const meta = HAZARDS[e.category]
  const Icon = meta.icon
  const place = [e.district, e.state].filter(Boolean).join(", ")
  return (
    <div>
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in oklch, ${meta.css} 18%, transparent)`, color: meta.css }}>
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{meta.label} · {e.source}</p>
          <h3 className="mt-0.5 text-[15px] font-semibold leading-snug">{e.title}</h3>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close details" className="-mr-1 -mt-1 grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">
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

      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
        <dt className="text-muted-foreground">Started</dt>
        <dd>{fmtDateTime(e.started_at)} <span className="text-muted-foreground">({fmtAgo(e.started_at)})</span></dd>
        {e.closed_at && (<><dt className="text-muted-foreground">Ended</dt><dd>{fmtDateTime(e.closed_at)}</dd></>)}
        <dt className="text-muted-foreground">Where</dt>
        <dd className="flex items-start gap-1">
          <MapPin className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          {place || (e.india_distance_km > 0 ? `${Math.round(e.india_distance_km)} km from India's border` : "India")}
        </dd>
        <dt className="text-muted-foreground">Position</dt>
        <dd className="font-mono text-xs tabular">{e.latitude.toFixed(3)}°N, {e.longitude.toFixed(3)}°E</dd>
        <dt className="text-muted-foreground">Source</dt>
        <dd>{SOURCE_NAME[e.source] ?? e.source}</dd>
        <dt className="text-muted-foreground">Checked</dt>
        <dd>{fmtAgo(e.updated_at)}</dd>
      </dl>

      {e.description && <p className="mt-3 line-clamp-4 text-[13px] leading-relaxed text-muted-foreground">{e.description}</p>}

      {e.source_url && (
        <a href={e.source_url} target="_blank" rel="noreferrer noopener"
          className="mt-4 inline-flex items-center gap-1.5 text-[13px] font-medium text-primary hover:underline">
          View at source <ExternalLink className="size-3.5" />
        </a>
      )}
    </div>
  )
}
