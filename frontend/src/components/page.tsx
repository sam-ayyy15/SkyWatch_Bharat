import type { ReactNode } from "react"
import { motion, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

/** Standard page frame: aurora wash, survey grid, animated heading. */
export function Page({ title, kicker, description, actions, children, className }: {
  title: string
  kicker?: string
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  const reduce = useReducedMotion()
  return (
    <div className="relative">
      <div aria-hidden className="bg-aurora pointer-events-none absolute inset-x-0 top-0 h-[420px]" />
      <div aria-hidden className="bg-grid pointer-events-none absolute inset-x-0 top-0 h-[420px]" />
      <div className={cn("relative mx-auto max-w-[1500px] px-4 pb-16 pt-8 sm:px-6 sm:pt-10", className)}>
        <motion.div
          initial={reduce ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
          className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"
        >
          <div className="max-w-3xl">
            {kicker && <p className="mb-2 font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-primary">{kicker}</p>}
            <h1 className="text-3xl font-semibold sm:text-4xl">{title}</h1>
            {description && <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </motion.div>
        {children}
      </div>
    </div>
  )
}

/** A card that fades up into place, staggered by `index`. */
export function Panel({ children, className, index = 0, title, subtitle, action }: {
  children: ReactNode
  className?: string
  index?: number
  title?: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
}) {
  const reduce = useReducedMotion()
  return (
    <motion.section
      initial={reduce ? false : { opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.45, delay: Math.min(index * 0.05, 0.3), ease: "easeOut" }}
      className={cn("rounded-2xl border bg-card/80 p-5 shadow-sm backdrop-blur-sm", className)}
    >
      {(title || action) && (
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            {title && <h2 className="text-base font-semibold">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </motion.section>
  )
}

export function ErrorNote({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
      <p className="font-medium">Could not load this data.</p>
      <p className="mt-1 text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
      {retry && (
        <button type="button" onClick={retry} className="mt-3 cursor-pointer rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground">
          Try again
        </button>
      )}
    </div>
  )
}
