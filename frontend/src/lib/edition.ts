const IST = "Asia/Kolkata"
const istParts = new Intl.DateTimeFormat("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false })
// The ingestion job's schedule (.github/workflows/ingest.yml), in IST minutes after midnight.
const EDITIONS = [5 * 60 + 47, 13 * 60 + 47, 21 * 60 + 47]

/** The next scheduled ingestion, as "13:47" IST and minutes until it. */
export function nextEdition(now: number) {
  const [h, m] = istParts.format(now).split(":").map(Number)
  const mins = h * 60 + m
  const next = EDITIONS.find((e) => e > mins) ?? EDITIONS[0] + 24 * 60
  const at = next % (24 * 60)
  return { at: `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`, in: next - mins }
}

export const fmtIn = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`)
