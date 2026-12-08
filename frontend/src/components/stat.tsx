import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { fmtNumber } from "@/lib/format"
import { Skeleton } from "@/components/ui/skeleton"

/** One headline figure in a ruled row: label, number, and where it comes from. */
export function Figure({ label, value, hint, swatch, spark, sparkLabel, className }: {
  label: string
  value: number | null | undefined
  hint?: ReactNode
  swatch?: string
  spark?: number[]
  sparkLabel?: string
  className?: string
}) {
  const max = Math.max(1, ...(spark ?? [1]))
  return (
    <div className={cn("flex flex-col py-5 sm:px-6 sm:first:pl-0 sm:last:pr-0", className)}>
      <dt className="flex items-center gap-2 text-[13px] text-muted-foreground">
        {swatch && <span aria-hidden className="size-2.5 rounded-full" style={{ background: swatch }} />}
        {label}
      </dt>
      <dd className="mt-2 flex items-end justify-between gap-4">
        <span className="font-heading text-4xl font-semibold leading-none tabular">
          {value == null ? <Skeleton className="h-9 w-20" /> : fmtNumber(value)}
        </span>
        {spark && spark.length > 1 && (
          <span role="img" aria-label={sparkLabel} className="flex h-8 w-24 items-end gap-px">
            {spark.map((v, i) => (
              <span key={i} className="flex-1 rounded-t-[1px] bg-muted-foreground/40 last:bg-foreground" style={{ height: `${Math.max(6, (v / max) * 100)}%` }} />
            ))}
          </span>
        )}
      </dd>
      {hint && <dd className="mt-2 text-[13px] text-muted-foreground">{hint}</dd>}
    </div>
  )
}
