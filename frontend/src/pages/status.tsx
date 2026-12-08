import { useMemo } from "react"
import { motion, useReducedMotion } from "motion/react"
import { AlertTriangle, CheckCircle2, Clock, ExternalLink, XCircle } from "lucide-react"
import { useRecentRuns, useSourceStatus, type PipelineRun, type SourceStatus } from "@/lib/api"
import { CHART_COLORS } from "@/lib/hazards"
import { fmtAgo, fmtDateTime, fmtNumber } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { EChart, axisStyle, baseOption, chartTheme } from "@/components/charts/echart"
import { ErrorNote, Page, Panel } from "@/components/page"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

// Mirrors pipeline/monitor.py.
const STALE_RUN_HOURS = 18
const STALE_DATA_HOURS: Record<string, number> = { FIRMS: 48, OpenAQ: 24 }
const SOURCES: { key: string; name: string; what: string }[] = [
  { key: "FIRMS", name: "NASA FIRMS", what: "Fire hotspots" },
  { key: "USGS", name: "USGS", what: "Earthquakes" },
  { key: "EONET", name: "NASA EONET", what: "Natural events" },
  { key: "GDACS", name: "GDACS", what: "Floods, cyclones, droughts" },
  { key: "OpenAQ", name: "OpenAQ", what: "Air pollution" },
]
const STAGES: { key: string; name: string; what: string }[] = [
  { key: "dedupe", name: "Cross-source dedupe", what: "Links the same event reported by two sources" },
  { key: "freshness", name: "Freshness check", what: "Flags sources that stopped delivering" },
  { key: "archive", name: "Archive & retention", what: "Moves old rows to compressed monthly archives" },
]

const hoursSince = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 3600_000 : Infinity)

function health(s: SourceStatus | undefined, key: string): { label: string; tone: "ok" | "warn" | "bad"; icon: typeof CheckCircle2 } {
  if (!s) return { label: "No runs yet", tone: "warn", icon: Clock }
  if (s.last_status === "failed") return { label: "Last run failed", tone: "bad", icon: XCircle }
  if (key !== "archive" && SOURCES.some((x) => x.key === key)) {
    if (hoursSince(s.last_success_at) > STALE_RUN_HOURS) return { label: "Stale: missed runs", tone: "warn", icon: AlertTriangle }
    const limit = STALE_DATA_HOURS[key]
    if (limit && hoursSince(s.newest_data_at) > limit) return { label: "Stale: no new data", tone: "warn", icon: AlertTriangle }
  }
  return { label: "Healthy", tone: "ok", icon: CheckCircle2 }
}

const TONE = {
  ok: "text-[var(--ok)] bg-[color-mix(in_oklch,var(--ok)_14%,transparent)]",
  warn: "text-[var(--warn)] bg-[color-mix(in_oklch,var(--warn)_14%,transparent)]",
  bad: "text-destructive bg-destructive/12",
}

function SourceCard({ item, status, index, isSource }: { item: { key: string; name: string; what: string }; status?: SourceStatus; index: number; isSource: boolean }) {
  const reduce = useReducedMotion()
  const h = health(status, item.key)
  const Icon = h.icon
  return (
    <motion.article
      initial={reduce ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05, duration: 0.4 }}
      className="relative flex flex-col overflow-hidden rounded-2xl border bg-card/80 p-4 backdrop-blur-sm"
    >
      <div className={cn("absolute inset-x-0 top-0 h-0.5", h.tone === "ok" ? "bg-[var(--ok)]" : h.tone === "warn" ? "bg-[var(--warn)]" : "bg-destructive")} />
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{item.name}</h3>
          <p className="text-xs text-muted-foreground">{item.what}</p>
        </div>
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", TONE[h.tone])}>
          <Icon className="size-3" /> {h.label}
        </span>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
        <div><dt className="text-muted-foreground">Last success</dt><dd className="font-medium" title={fmtDateTime(status?.last_success_at)}>{fmtAgo(status?.last_success_at)}</dd></div>
        <div><dt className="text-muted-foreground">Last run</dt><dd className="font-medium" title={fmtDateTime(status?.last_run_at)}>{fmtAgo(status?.last_run_at)}</dd></div>
        {isSource && <div><dt className="text-muted-foreground">Newest record</dt><dd className="font-medium" title={fmtDateTime(status?.newest_data_at)}>{fmtAgo(status?.newest_data_at)}</dd></div>}
        <div><dt className="text-muted-foreground">{item.key === "archive" ? "Rows archived" : item.key === "dedupe" ? "Links made" : "Rows written"}</dt><dd className="tabular font-medium">{status?.last_success_written != null ? fmtNumber(status.last_success_written) : "—"}</dd></div>
      </dl>
      {status?.last_status === "failed" && status.last_error && (
        <p className="mt-3 line-clamp-3 rounded-lg bg-destructive/10 p-2 font-mono text-[11px] leading-snug text-destructive">{status.last_error}</p>
      )}
      {status?.last_run_url && (
        <a href={status.last_run_url} target="_blank" rel="noreferrer noopener" className="mt-auto inline-flex items-center gap-1 pt-3 text-xs font-medium text-primary hover:underline">
          Run log <ExternalLink className="size-3" />
        </a>
      )}
    </motion.article>
  )
}

interface RunGroup { run_id: string; job: string; trigger: string; finished: string; url: string | null; rows: PipelineRun[] }

function groupRuns(runs: PipelineRun[]): RunGroup[] {
  const by = new Map<string, RunGroup>()
  for (const r of runs) {
    const g = by.get(r.run_id) ?? { run_id: r.run_id, job: r.job, trigger: r.trigger, finished: r.finished_at, url: r.run_url, rows: [] }
    g.rows.push(r)
    if (r.finished_at > g.finished) g.finished = r.finished_at
    by.set(r.run_id, g)
  }
  return [...by.values()].sort((a, b) => b.finished.localeCompare(a.finished))
}

function WrittenChart({ groups }: { groups: RunGroup[] }) {
  const dark = useTheme().theme === "dark"
  const ingest = groups.filter((g) => g.job === "ingest").slice(0, 21).reverse()
  const t = chartTheme(dark)
  const color = CHART_COLORS.flood[dark ? "dark" : "light"]
  const option = useMemo(() => ({
    ...baseOption(dark),
    grid: { left: 48, right: 12, top: 16, bottom: 28 },
    tooltip: { ...baseOption(dark).tooltip as object, trigger: "axis", valueFormatter: (v: number) => `${fmtNumber(v)} rows` },
    xAxis: { type: "category", data: ingest.map((g) => fmtDateTime(g.finished).replace(/, \d{4}/, "").replace(" IST", "")), ...axisStyle(dark), splitLine: { show: false }, axisLabel: { color: t.muted, fontSize: 10, hideOverlap: true } },
    yAxis: { type: "value", ...axisStyle(dark), name: "rows written", nameTextStyle: { color: t.muted, fontSize: 11, align: "left" } },
    series: [{
      type: "bar", barMaxWidth: 18, itemStyle: { color, borderRadius: [4, 4, 0, 0] },
      data: ingest.map((g) => ({
        value: g.rows.filter((r) => SOURCES.some((s) => s.key === r.source)).reduce((n, r) => n + r.written, 0),
        itemStyle: g.rows.some((r) => r.status === "failed") ? { color: dark ? "#d28e05" : "#f2a600" } : undefined,
      })),
    }],
  }), [dark, ingest, color, t])
  return <EChart className="h-56" option={option} label={`Rows written by the last ${ingest.length} ingestion runs`} />
}

export default function StatusPage() {
  const status = useSourceStatus()
  const runs = useRecentRuns(200)
  const groups = useMemo(() => groupRuns(runs.data ?? []), [runs.data])
  const by = new Map((status.data ?? []).map((s) => [s.source, s]))
  const healthy = SOURCES.filter((s) => health(by.get(s.key), s.key).tone === "ok").length
  const lastIngest = groups.find((g) => g.job === "ingest")

  return (
    <Page kicker="Pipeline" title="Pipeline status"
      description={<>A scheduled job fetches every source three times a day (05:47, 13:47 and 21:47 IST), validates, normalises and de-duplicates the records, then stores them. Nothing here is real-time; each figure shows when it was last updated.</>}
      actions={status.data && (
        <div className="glass flex items-center gap-3 rounded-2xl px-4 py-3">
          <span className="relative flex size-3">
            <span className={cn("absolute inline-flex size-full animate-ping-soft rounded-full", healthy === SOURCES.length ? "bg-[var(--ok)]" : "bg-[var(--warn)]")} />
            <span className={cn("relative inline-flex size-3 rounded-full", healthy === SOURCES.length ? "bg-[var(--ok)]" : "bg-[var(--warn)]")} />
          </span>
          <div>
            <p className="text-sm font-semibold">{healthy}/{SOURCES.length} sources healthy</p>
            <p className="text-xs text-muted-foreground">Last ingestion {fmtAgo(lastIngest?.finished)}</p>
          </div>
        </div>
      )}>
      {status.error ? <ErrorNote error={status.error} retry={() => status.refetch()} /> : (
        <div className="space-y-6">
          <section aria-labelledby="sources-h">
            <h2 id="sources-h" className="mb-3 text-sm font-medium uppercase tracking-wider text-muted-foreground">Sources</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {status.isLoading ? Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-44 rounded-2xl" />)
                : SOURCES.map((s, i) => <SourceCard key={s.key} item={s} status={by.get(s.key)} index={i} isSource />)}
            </div>
          </section>
          <section aria-labelledby="stages-h">
            <h2 id="stages-h" className="mb-3 text-sm font-medium uppercase tracking-wider text-muted-foreground">Stages</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              {STAGES.map((s, i) => <SourceCard key={s.key} item={s} status={by.get(s.key)} index={i + 5} isSource={false} />)}
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-5">
            <Panel index={1} className="lg:col-span-2" title="Rows written per ingestion run" subtitle="Last 21 runs; amber bars had a failing source">
              {runs.isLoading ? <Skeleton className="h-56 w-full" /> : <WrittenChart groups={groups} />}
            </Panel>
            <Panel index={2} className="lg:col-span-3" title="Recent runs" subtitle="One row per run; each chip is a source or stage">
              <div className="max-h-72 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                    <tr><th scope="col" className="py-2 text-left font-medium">Finished</th><th scope="col" className="text-left font-medium">Job</th><th scope="col" className="text-left font-medium">Results</th><th scope="col" className="sr-only">Log</th></tr>
                  </thead>
                  <tbody>
                    {groups.slice(0, 40).map((g) => (
                      <tr key={g.run_id} className="border-t border-border/60 align-top">
                        <td className="whitespace-nowrap py-2 pr-3 text-xs"><span title={fmtDateTime(g.finished)}>{fmtAgo(g.finished)}</span><span className="block text-[11px] text-muted-foreground">{g.trigger}</span></td>
                        <td className="py-2 pr-3 text-xs capitalize">{g.job}</td>
                        <td className="py-2">
                          <div className="flex flex-wrap gap-1">
                            {g.rows.sort((a, b) => a.source.localeCompare(b.source)).map((r) => (
                              <span key={r.id} title={r.error ?? `${r.written} written, ${r.fetched} fetched`}
                                className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]", r.status === "ok" ? "bg-muted" : "bg-destructive/15 text-destructive")}>
                                {r.status === "ok" ? <CheckCircle2 className="size-3 text-[var(--ok)]" /> : <XCircle className="size-3" />}
                                {r.source}<span className="tabular text-muted-foreground">{r.written > 0 ? `+${fmtNumber(r.written)}` : ""}</span>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-2 pl-2">{g.url && <a href={g.url} target="_blank" rel="noreferrer noopener" aria-label="Run log" className="text-muted-foreground hover:text-primary"><ExternalLink className="size-3.5" /></a>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        </div>
      )}
    </Page>
  )
}
