import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/** Standard page frame: a ruled header with the title and what the page answers. */
export function Page({ title, description, actions, children, className }: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div>
      <header className="border-b">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-6 px-4 pb-8 pt-10 sm:px-6 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-3xl font-semibold leading-tight sm:text-[2.5rem]">{title}</h1>
            {description && <p className="mt-3 max-w-prose text-[15px] leading-relaxed text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>
      </header>
      <div className={cn("mx-auto max-w-[1440px] px-4 py-10 sm:px-6 [&>section:first-child>.section-head]:mt-0 [&>section:first-child>.section-head]:border-t-0 [&>section:first-child>.section-head]:pt-0", className)}>{children}</div>
    </div>
  )
}

/** A bordered block with an optional heading row. */
export function Panel({ children, className, title, subtitle, action, id }: {
  children: ReactNode
  className?: string
  title?: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
  id?: string
}) {
  return (
    <section id={id} className={cn("rounded-lg border bg-card p-5", className)}>
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="text-base font-semibold">{title}</h2>}
            {subtitle && <p className="mt-1 max-w-prose text-[13px] leading-snug text-muted-foreground">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

/** A section heading with a rule, for grouping panels on long pages. */
export function SectionHead({ id, title, children }: { id?: string; title: string; children?: ReactNode }) {
  return (
    <div className="section-head mb-5 mt-14 flex flex-col gap-3 border-t pt-6 sm:flex-row sm:items-end sm:justify-between">
      <h2 id={id} className="text-2xl font-semibold">{title}</h2>
      {children}
    </div>
  )
}

export function ErrorNote({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
      <p className="font-medium">Could not load this data.</p>
      <p className="mt-1 text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
      {retry && (
        <button type="button" onClick={retry} className="mt-3 rounded-md border bg-background px-3 py-1.5 text-[13px] font-medium transition-colors duration-150 hover:bg-accent">
          Try again
        </button>
      )}
    </div>
  )
}
