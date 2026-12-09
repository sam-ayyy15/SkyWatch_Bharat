import { useState, type ReactNode } from "react"
import { Panel } from "@/components/page"
import { cn } from "@/lib/utils"

/** A chart panel with a chart/table switch: every chart has a readable table view. */
export function ChartCard({ title, subtitle, chart, table, action, className }: {
  title: ReactNode
  subtitle?: ReactNode
  chart: ReactNode
  table: { columns: string[]; rows: (string | number)[][] }
  action?: ReactNode
  className?: string
}) {
  const [view, setView] = useState<"chart" | "table">("chart")
  return (
    <Panel title={title} subtitle={subtitle} className={className}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {action}
          <Segmented label="View" value={view} onChange={setView} options={[{ value: "chart", label: "Chart" }, { value: "table", label: "Table" }]} />
        </div>
      }>
      {view === "chart" ? chart : (
        <div className="max-h-80 overflow-auto border-y rule-ink">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background">
              <tr className="border-b rule-ink">{table.columns.map((c, i) => <th key={c} scope="col" className={cn("kicker px-3 py-2 text-left text-[11px] text-muted-foreground", i > 0 && "text-right")}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-t">
                  {r.map((v, j) => <td key={j} className={cn("px-3 py-1.5", j > 0 && "tabular text-right")}>{v}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

/** A row of mutually exclusive text buttons. */
export function Segmented<T extends string | number>({ value, options, onChange, label, className, columns }: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
  className?: string
  /** Lay the options out as a ruled grid of this many columns, for long option lists. */
  columns?: number
}) {
  const button = (o: { value: T; label: string }, ruled: boolean) => (
    <button key={String(o.value)} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
      className={cn("kicker px-2.5 py-1 text-[11px] transition-colors duration-150",
        ruled ? "border-b border-r rule-ink" : "border-r last:border-r-0 rule-ink",
        value === o.value ? "bg-foreground text-background" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>
      {o.label}
    </button>
  )
  if (columns) {
    // Each cell rules its right and bottom edge and the group rules the top and left,
    // so every row is lined and the cells stay transparent like the other pickers. An
    // incomplete last row is closed with blank cells so the grid stays a rectangle.
    const blanks = (columns - (options.length % columns)) % columns
    return (
      <div role="group" aria-label={label} className={cn("grid border-l border-t rule-ink", className)}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {options.map((o) => button(o, true))}
        {Array.from({ length: blanks }, (_, i) => <span key={`blank-${i}`} aria-hidden className="border-b border-r rule-ink" />)}
      </div>
    )
  }
  return (
    <div role="group" aria-label={label} className={cn("inline-flex flex-wrap border rule-ink", className)}>
      {options.map((o) => button(o, false))}
    </div>
  )
}
