import { useState, type ReactNode } from "react"
import { BarChart3, Table2 } from "lucide-react"
import { Panel } from "@/components/page"
import { cn } from "@/lib/utils"

/** A chart panel with a chart/table switch: every chart has a readable table view. */
export function ChartCard({ title, subtitle, chart, table, action, className, index }: {
  title: ReactNode
  subtitle?: ReactNode
  chart: ReactNode
  table: { columns: string[]; rows: (string | number)[][] }
  action?: ReactNode
  className?: string
  index?: number
}) {
  const [view, setView] = useState<"chart" | "table">("chart")
  return (
    <Panel index={index} title={title} subtitle={subtitle} className={className}
      action={
        <div className="flex items-center gap-2">
          {action}
          <div className="flex rounded-lg bg-muted/70 p-0.5" role="group" aria-label="View">
            {(["chart", "table"] as const).map((v) => {
              const Icon = v === "chart" ? BarChart3 : Table2
              return (
                <button key={v} type="button" aria-pressed={view === v} aria-label={`Show as ${v}`} onClick={() => setView(v)}
                  className={cn("grid size-8 cursor-pointer place-items-center rounded-md transition-colors", view === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                  <Icon className="size-3.5" />
                </button>
              )
            })}
          </div>
        </div>
      }>
      {view === "chart" ? chart : (
        <div className="max-h-80 overflow-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted/90 backdrop-blur">
              <tr>{table.columns.map((c, i) => <th key={c} scope="col" className={cn("px-3 py-2 text-left text-xs font-medium text-muted-foreground", i > 0 && "text-right")}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {table.rows.map((r, i) => (
                <tr key={i} className="border-t border-border/60">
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

export function Segmented<T extends string | number>({ value, options, onChange, label }: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-0.5 rounded-lg bg-muted/70 p-0.5">
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}
          className={cn("cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors", value === o.value ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
