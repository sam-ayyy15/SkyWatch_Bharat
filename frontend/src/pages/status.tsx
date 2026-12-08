import { useMemo } from "react"
import { AlertTriangle, CheckCircle2, Clock, ExternalLink, XCircle } from "lucide-react"
import { useRecentRuns, useSourceStatus, type PipelineRun, type SourceStatus } from "@/lib/api"
import { CHART_COLORS } from "@/lib/hazards"
import { fmtAgo, fmtDateTime, fmtNumber } from "@/lib/format"
import { useTheme } from "@/lib/theme"
import { EChart, axisStyle, baseOption, chartTheme } from "@/components/charts/echart"
import { ErrorNote, Page, Panel, SectionHead } from "@/components/page"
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

const TONE_TEXT = { ok: "text-[var(--ok)]", warn: "text-[var(--warn)]", bad: "text-destructive" }

type Item = { key: string; name: string; what: string }

function StatusRow({ item, status, isSource }: { item: Item; status?: SourceStatus; isSource: boolean }) {
  const h = health(status, item.key)
  const Icon = h.icon
  const writtenLabel = item.key === "archive" ? "archived" : item.key === "dedupe" ? "links" : "rows"
  return (
    <tr className="border-t align-top">
      <th scope="row" className="py-3 pr-4 text-left font-normal">
        <span className="font-medium">{item.name}</span>
        <span className="block text-[13px] text-muted-foreground">{item.what}</span>
      </th>
      <td className="py-3 pr-4">
        <span className={cn("flex items-center gap-1.5 whitespace-nowrap font-medium", TONE_TEXT[h.tone])}>
          <Icon className="size-4 shrink-0" /> {h.label}
        </span>
        {status?.last_status === "failed" && status.last_error && (
          <span className="mt-1 block max-w-md text-[13px] leading-snug text-destructive">{status.last_error}</span>
        )}
      </td>
      <td className="whitespace-nowrap py-3 pr-4" title={fmtDateTime(status?.last_success_at)}>{fmtAgo(status?.last_success_at)}</td>
      <td className="whitespace-nowrap py-3 pr-4 text-muted-foreground" title={isSource ? fmtDateTime(status?.newest_data_at) : undefined}>{isSource ? fmtAgo(status?.newest_data_at) : "Not applicable"}</td>
      <td className="tabular whitespace-nowrap py-3 pr-4 text-right">{status?.last_success_written != null ? `${fmtNumber(status.last_success_written)} ${writtenLabel}` : "None yet"}</td>
      <td className="py-3 text-right">
        {status?.last_run_url && (
          <a href={status.last_run_url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 whitespace-nowrap text-[13px] font-medium text-primary hover:underline">
            Run log <ExternalLink className="size-3.5" />
          </a>
        )}
      </td>
    </tr>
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

  const allOk = healthy === SOURCES.length
  const HeadIcon = allOk ? CheckCircle2 : AlertTriangle

  return (
    <Page title="Pipeline status"
      description={<>A scheduled job fetches every source three times a day (05:47, 13:47 and 21:47 IST), validates, normalises and de-duplicates the records, then stores them. Nothing here is real-time; each figure shows when it was last updated.</>}
      actions={status.data && (
        <div className="flex items-center gap-3 rounded-lg border bg-card px-4 py-3">
          <HeadIcon className={cn("size-6", allOk ? "text-[var(--ok)]" : "text-[var(--warn)]")} />
          <div>
            <p className="font-heading text-lg font-semibold leading-tight">{healthy} of {SOURCES.length} sources healthy</p>
            <p className="text-[13px] text-muted-foreground">Last ingestion {fmtAgo(lastIngest?.finished)}</p>
          </div>
        </div>
      )}>
      {status.error ? <ErrorNote error={status.error} retry={() => status.refetch()} /> : (
        <>
          <section aria-labelledby="health-h">
            <SectionHead id="health-h" title="Sources and stages" />
            {status.isLoading ? <Skeleton className="h-80 w-full" /> : (
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th scope="col" className="pb-2 font-medium">Source</th>
                      <th scope="col" className="pb-2 font-medium">Health</th>
                      <th scope="col" className="pb-2 font-medium">Last success</th>
                      <th scope="col" className="pb-2 font-medium">Newest record</th>
                      <th scope="col" className="pb-2 text-right font-medium">Last written</th>
                      <th scope="col" className="pb-2"><span className="sr-only">Log</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {SOURCES.map((s) => <StatusRow key={s.key} item={s} status={by.get(s.key)} isSource />)}
                  </tbody>
                  <tbody>
                    <tr><th scope="rowgroup" colSpan={6} className="pb-1 pt-6 text-left text-xs font-medium text-muted-foreground">Pipeline stages</th></tr>
                    {STAGES.map((s) => <StatusRow key={s.key} item={s} status={by.get(s.key)} isSource={false} />)}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-labelledby="runs-h">
            <SectionHead id="runs-h" title="Runs" />
            <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <Panel title="Rows written per ingestion run" subtitle="Last 21 runs. Amber bars had a failing source.">
                {runs.isLoading ? <Skeleton className="h-56 w-full" /> : <WrittenChart groups={groups} />}
              </Panel>
              <Panel title="Recent runs" subtitle="One row per run, with each source or stage and the rows it wrote.">
                <div className="relative max-h-72 overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
                      <tr><th scope="col" className="py-2 text-left font-medium">Finished</th><th scope="col" className="text-left font-medium">Job</th><th scope="col" className="text-left font-medium">Results</th><th scope="col"><span className="sr-only">Log</span></th></tr>
                    </thead>
                    <tbody>
                      {groups.slice(0, 40).map((g) => (
                        <tr key={g.run_id} className="border-t align-top">
                          <td className="whitespace-nowrap py-2 pr-3 text-[13px]"><span title={fmtDateTime(g.finished)}>{fmtAgo(g.finished)}</span><span className="block text-xs text-muted-foreground">{g.trigger}</span></td>
                          <td className="py-2 pr-3 text-[13px] capitalize">{g.job}</td>
                          <td className="py-2">
                            <div className="flex flex-wrap gap-1">
                              {[...g.rows].sort((a, b) => a.source.localeCompare(b.source)).map((r) => (
                                <span key={r.id} title={r.error ?? `${r.written} written, ${r.fetched} fetched`}
                                  className={cn("inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs", r.status === "ok" ? "bg-muted" : "bg-destructive/10 text-destructive")}>
                                  {r.status === "ok" ? <CheckCircle2 className="size-3 text-[var(--ok)]" aria-label="ok" /> : <XCircle className="size-3" aria-label="failed" />}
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
          </section>
        </>
      )}
    </Page>
  )
}
