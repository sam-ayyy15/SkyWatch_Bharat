const IST = "Asia/Kolkata"

const dateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
})
const dateOnly = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short" })
const dateYear = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST, day: "numeric", month: "short", year: "numeric",
})
const number = new Intl.NumberFormat("en-IN")
const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 })

/** "8 Dec 2026, 10:17 pm IST" */
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? `${dateTime.format(new Date(iso))} IST` : "—"
export const fmtDay = (iso: string) => dateOnly.format(new Date(iso))
export const fmtDayYear = (iso: string) => dateYear.format(new Date(iso))
export const fmtNumber = (n: number) => number.format(n)
export const fmtCompact = (n: number) => compact.format(n)

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" })
/** "3 hours ago" */
export function fmtAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "never"
  const s = (new Date(iso).getTime() - now) / 1000
  const abs = Math.abs(s)
  if (abs < 60) return "just now"
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute")
  if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour")
  if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), "day")
  return rtf.format(Math.round(s / (86400 * 30)), "month")
}

/** Today's date in India as YYYY-MM-DD (the views' `day` column is an IST date). */
export function istDay(offsetDays = 0, now = Date.now()): string {
  const d = new Date(now + offsetDays * 86400_000)
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(d)
}

export const pluralize = (n: number, one: string, many = `${one}s`) =>
  `${fmtNumber(n)} ${n === 1 ? one : many}`
