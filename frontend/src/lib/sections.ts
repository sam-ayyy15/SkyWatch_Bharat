/** The site as a newspaper: each top-level page is a numbered section. */
export const SECTIONS = [
  { to: "/", label: "Overview", short: "Overview", n: 1, end: true },
  { to: "/map", label: "Map", short: "Map", n: 2 },
  { to: "/analytics", label: "Analytics", short: "Analytics", n: 3 },
  { to: "/status", label: "Pipeline", short: "Pipeline", n: 4 },
  { to: "/sources", label: "Sources", short: "Sources", n: 5 },
] as const

/** The section a path belongs to; state profiles file under Analytics. */
export function sectionFor(pathname: string) {
  if (pathname.startsWith("/state/")) return SECTIONS[2]
  return SECTIONS.find((s) => s.to !== "/" && pathname.startsWith(s.to)) ?? SECTIONS[0]
}

const IST = "Asia/Kolkata"
const dayOfYearFmt = new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" })

/** Issue number: the day of the year in IST, so each day is one issue. */
export function issueNumber(now = Date.now()) {
  const [y, m, d] = dayOfYearFmt.format(now).split("-").map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1
}
