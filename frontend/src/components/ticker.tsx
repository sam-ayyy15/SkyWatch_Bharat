import { useMemo, useState } from "react"
import { Pause, Play } from "lucide-react"
import { useHeadlines } from "@/lib/headlines"
import { fmtNumber } from "@/lib/format"
import { cn } from "@/lib/utils"

/** A running line of the day's figures across the top of the page, as news sites do.
 *  Pauses on hover, focus or its button; holds still under reduced motion. */
export function Ticker() {
  const { fire, ev, air } = useHeadlines()
  const [paused, setPaused] = useState(false)
  const items = useMemo(() => {
    const out: string[] = []
    if (fire) {
      out.push(`${fmtNumber(fire.week)} fire hotspots in 7 days`)
      if (fire.topState) out.push(`${fmtNumber(fire.day)} in the last 24 hours, the most in ${fire.topState}`)
    }
    if (ev) {
      if (ev.strongest) out.push(`Strongest quake in 30 days: ${ev.strongest.title}`)
      out.push(`${ev.openAlerts} open flood, cyclone or drought alert${ev.openAlerts === 1 ? "" : "s"}`)
      for (const e of ev.latest) if (e.id !== ev.strongest?.id) out.push(e.title)
    }
    if (air) out.push(`Highest PM2.5: ${air.city}, ${air.pm25.toFixed(0)} µg/m³`)
    return out
  }, [fire, ev, air])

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
    <div role="region" aria-label="Latest figures" className="bg-foreground text-background">
      <div className="mx-auto flex h-9 max-w-[1440px] items-stretch">
        <span className="kicker flex shrink-0 items-center bg-[var(--ink-accent)] px-3 text-[12px] text-foreground">Latest</span>
        <div className={cn("ticker relative min-w-0 flex-1 overflow-hidden", paused && "is-paused")}>
          {items.length > 0 && (
            <div className="ticker-track kicker flex h-full w-max items-center text-[12.5px]" style={{ ["--ticker-time" as string]: `${Math.max(30, items.length * 7)}s` }}>
              {run()}
              {run(true)}
            </div>
          )}
        </div>
        <button type="button" onClick={() => setPaused((p) => !p)} aria-pressed={paused}
          aria-label={paused ? "Play the ticker" : "Pause the ticker"}
          className="ticker-toggle grid w-9 shrink-0 place-items-center border-l border-background/20 transition-colors duration-150 hover:bg-background/10">
          {paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
        </button>
      </div>
    </div>
  )
}
