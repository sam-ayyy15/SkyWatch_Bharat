import type { ReactNode } from "react"
import { useLocation } from "react-router"
import { cn } from "@/lib/utils"
import { sectionFor } from "@/lib/sections"

/** A page opens like a newspaper section: a numbered kicker, a large serif headline,
 *  an italic standfirst, and a double rule. */
export function Page({ title, description, actions, children, className, kicker }: {
  title: string
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  kicker?: string
}) {
  const section = sectionFor(useLocation().pathname)
  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-6">
      <header className="rule-double-b flex flex-col gap-6 pb-7 pt-8 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <p className="kicker flex items-center gap-2 text-[12px] text-primary">
            <span className="inline-grid min-w-5 place-items-center bg-primary px-1 leading-5 text-primary-foreground tabular">{section.n}</span>
            {kicker ?? section.label}
          </p>
          <h1 className="mt-3 text-[2.5rem] font-black leading-[1.02] sm:text-6xl">{title}</h1>
          {description && <p className="mt-4 max-w-[62ch] text-[17px] italic leading-relaxed text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="shrink-0">{actions}</div>}
      </header>
      <div className={cn("news-sections py-8 [&>section:first-child>.section-head]:mt-0", className)}>{children}</div>
    </div>
  )
}

/** A story block: an ink rule across the top, a serif headline, an italic deck. */
export function Panel({ children, className, title, subtitle, action, id }: {
  children: ReactNode
  className?: string
  title?: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
  id?: string
}) {
  return (
    <section id={id} className={cn("min-w-0 border-t-2 rule-ink pt-3", className)}>
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            {title && <h2 className="text-[1.35rem] font-bold leading-tight">{title}</h2>}
            {subtitle && <p className="mt-1 max-w-prose text-[14px] italic leading-snug text-muted-foreground">{subtitle}</p>}
          </div>
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

/** A section label in capitals with its number in a clay box, numbered by CSS counter. */
export function SectionHead({ id, title, children }: { id?: string; title: string; children?: ReactNode }) {
  return (
    <div className="section-head rule-double mb-6 mt-14 flex flex-col gap-3 pt-3 sm:flex-row sm:items-end sm:justify-between">
      <h2 id={id} className="flex items-baseline gap-3 text-[1.6rem] font-bold uppercase leading-none tracking-[0.02em] sm:text-[2rem]">
        {title}
        <span aria-hidden className="section-no inline-grid min-w-9 place-items-center bg-primary px-1.5 font-display text-[1.1rem] font-medium leading-8 tracking-normal text-primary-foreground tabular" />
      </h2>
      {children}
    </div>
  )
}

export function ErrorNote({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="border-l-4 border-destructive bg-destructive/5 p-4 text-sm">
      <p className="font-bold">Could not load this data.</p>
      <p className="mt-1 text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
      {retry && (
        <button type="button" onClick={retry} className="kicker mt-3 border rule-ink bg-background px-3 py-1.5 text-[12px] transition-colors duration-150 hover:bg-foreground hover:text-background">
          Try again
        </button>
      )}
    </div>
  )
}
