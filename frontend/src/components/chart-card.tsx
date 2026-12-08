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
        <div className="max-h-80 overflow-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted">
              <tr>{table.columns.map((c, i) => <th key={c} scope="col" className={cn("px-3 py-2 text-left text-xs font-medium text-muted-foreground", i > 0 && "text-right")}>{c}</th>)}</tr>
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
export function Segmented<T extends string | number>({ value, options, onChange, label, className }: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex flex-wrap rounded-md border bg-muted p-0.5", className)}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
          className={cn("rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors duration-150",
            value === o.value ? "bg-card text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
