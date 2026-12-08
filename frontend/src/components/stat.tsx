import { useEffect, useRef } from "react"
import { animate, motion, useInView, useMotionValue, useReducedMotion, useTransform } from "motion/react"
import type { LucideIcon } from "lucide-react"
import { fmtNumber } from "@/lib/format"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/** A number that counts up when it scrolls into view. */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true })
  const reduce = useReducedMotion()
  const mv = useMotionValue(0)
  const text = useTransform(mv, (v) => fmtNumber(Math.round(v)))
  useEffect(() => {
    if (!inView) return
    if (reduce) { mv.set(value); return }
    const controls = animate(mv, value, { duration: 1.1, ease: [0.16, 1, 0.3, 1] })
    return () => controls.stop()
  }, [inView, value, reduce, mv])
  return <motion.span ref={ref} className={cn("tabular", className)}>{text}</motion.span>
}

export function StatCard({ label, value, hint, icon: Icon, color, loading, index = 0, spark }: {
  label: string
  value: number | null | undefined
  hint?: string
  icon: LucideIcon
  color: string
  loading?: boolean
  index?: number
  spark?: number[]
}) {
  const reduce = useReducedMotion()
  const max = Math.max(1, ...(spark ?? [1]))
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: index * 0.06, ease: "easeOut" }}
      whileHover={reduce ? undefined : { y: -3 }}
      className="group relative overflow-hidden rounded-2xl border bg-card/80 p-4 backdrop-blur-sm"
    >
      <div aria-hidden className="pointer-events-none absolute -right-10 -top-10 size-32 rounded-full opacity-20 blur-2xl transition-opacity group-hover:opacity-35" style={{ background: color }} />
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <span className="grid size-8 place-items-center rounded-lg" style={{ background: `color-mix(in oklch, ${color} 16%, transparent)`, color }}>
          <Icon className="size-4" />
        </span>
      </div>
      <div className="mt-3 font-heading text-3xl font-semibold">
        {loading || value == null ? <Skeleton className="h-9 w-20" /> : <CountUp value={value} />}
      </div>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      {spark && spark.length > 1 && (
        <div aria-hidden className="mt-3 flex h-8 items-end gap-[3px]">
          {spark.map((v, i) => (
            <motion.span
              key={i}
              initial={reduce ? false : { scaleY: 0 }}
              animate={{ scaleY: 1 }}
              transition={{ duration: 0.5, delay: 0.2 + i * 0.015 }}
              className="flex-1 origin-bottom rounded-sm"
              style={{ height: `${Math.max(6, (v / max) * 100)}%`, background: color, opacity: 0.35 + 0.65 * (v / max) }}
            />
          ))}
        </div>
      )}
    </motion.div>
  )
}
