import { useEffect, useMemo, useRef } from "react"
import { Pause, Play, RotateCcw } from "lucide-react"
import { fmtDateTime } from "@/lib/format"
import type { FirePoint } from "@/lib/api"
import { cn } from "@/lib/utils"

const HOUR = 3600

/** Playback over the selected window. `cursor` null = show everything (no playback). */
export function Timeline({
  start, end, cursor, onCursor, playing, onPlaying, fires,
}: {
  start: number
  end: number
  cursor: number | null
  onCursor: (t: number | null) => void
  playing: boolean
  onPlaying: (p: boolean) => void
  fires: FirePoint[]
}) {
  const span = Math.max(end - start, HOUR)
  const raf = useRef(0)

  // Hourly hotspot counts behind the slider: where the activity is.
  const bins = useMemo(() => {
    const n = 96
    const out = new Array<number>(n).fill(0)
    for (const f of fires) {
      const i = Math.floor(((f[3] - start) / span) * n)
      if (i >= 0 && i < n) out[i] += 1
    }
    return out
  }, [fires, start, span])
  const max = Math.max(1, ...bins)

  // Advance ~one day of data every 1.6 s.
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    const tick = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      const step = (86400 / 1.6) * dt
      const next = (cursor ?? start) + step
      if (next >= end) {
        onCursor(end)
        onPlaying(false)
        return
      }
      onCursor(next)
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  }, [playing, cursor, start, end, onCursor, onPlaying])

  const value = cursor ?? end
  const pct = ((value - start) / span) * 100

  return (
    <div className="glass flex items-center gap-3 rounded-2xl px-3 py-2.5 shadow-xl">
      <button
        type="button"
        onClick={() => {
          if (!playing && (cursor === null || cursor >= end)) onCursor(start)
          onPlaying(!playing)
        }}
        aria-label={playing ? "Pause playback" : "Play the last days"}
        className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_0_24px_-6px_var(--primary)] transition-transform active:scale-95"
      >
        {playing ? <Pause className="size-4" /> : <Play className="ml-0.5 size-4" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
          <span className="tabular font-medium text-foreground">
            {cursor === null ? "All of the window" : fmtDateTime(new Date(value * 1000).toISOString())}
          </span>
          <span className="hidden sm:inline">{cursor === null ? "Press play to replay it" : "Showing the 24 h up to this moment"}</span>
        </div>
        <div className="relative h-8">
          <div aria-hidden className="absolute inset-x-0 bottom-0 flex h-6 items-end gap-px">
            {bins.map((b, i) => (
              <span
                key={i}
                className={cn("flex-1 rounded-[1px] transition-colors", (i / bins.length) * 100 <= pct ? "bg-[var(--fire)]" : "bg-muted-foreground/25")}
                style={{ height: `${Math.max(4, (b / max) * 100)}%`, opacity: 0.35 + 0.65 * (b / max) }}
              />
            ))}
          </div>
          <input
            type="range"
            min={start}
            max={end}
            step={HOUR}
            value={value}
            aria-label="Time"
            aria-valuetext={fmtDateTime(new Date(value * 1000).toISOString())}
            onChange={(e) => { onPlaying(false); onCursor(Number(e.target.value)) }}
            className="timeline-range absolute inset-0 w-full cursor-pointer"
          />
        </div>
      </div>
      <button
        type="button"
        onClick={() => { onPlaying(false); onCursor(null) }}
        disabled={cursor === null}
        aria-label="Show the whole window"
        className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-default disabled:opacity-40"
      >
        <RotateCcw className="size-4" />
      </button>
    </div>
  )
}
