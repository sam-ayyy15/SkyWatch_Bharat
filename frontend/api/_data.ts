// Shared by the share-link functions. Reads only, with the public (publishable) key;
// Row Level Security allows reads and nothing else. Files starting with "_" are not
// deployed as functions.

export const STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh",
  "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
  "West Bengal",
]

/** Same rule as the dashboard's stateSlug. */
export const stateSlug = (name: string) =>
  name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")

export const stateBySlug = (slug: string) => STATES.find((s) => stateSlug(s) === slug) ?? null

export const HAZARD: Record<string, { label: string; color: string; layer: string }> = {
  fire: { label: "Fire", color: "#f47230", layer: "fires" },
  earthquake: { label: "Earthquake", color: "#e24d8b", layer: "earthquakes" },
  flood: { label: "Flood", color: "#257de0", layer: "floods" },
  cyclone: { label: "Cyclone", color: "#00a888", layer: "cyclones" },
  storm: { label: "Storm", color: "#00a888", layer: "cyclones" },
  drought: { label: "Drought", color: "#b45309", layer: "floods" },
  volcano: { label: "Volcano", color: "#dc2626", layer: "floods" },
  landslide: { label: "Landslide", color: "#b45309", layer: "floods" },
  other: { label: "Event", color: "#78716c", layer: "floods" },
}

export interface ShareEvent {
  id: string
  source: string
  category: string
  title: string
  severity_value: number | null
  severity_unit: string | null
  status: string
  started_at: string
  state: string | null
  district: string | null
  india_distance_km: number
  geometry: { type: string; coordinates?: number[] } | null
}

async function rest<T>(path: string): Promise<T> {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error("Supabase URL or publishable key is not set")
  const res = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Supabase: HTTP ${res.status}`)
  return (await res.json()) as T
}

/** Exact row count of a filter (PostgREST Content-Range), without the rows. */
async function count(path: string): Promise<number> {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error("Supabase URL or publishable key is not set")
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method: "HEAD", headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: "count=exact" }, signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`Supabase: HTTP ${res.status}`)
  return Number(res.headers.get("content-range")?.split("/")[1] ?? 0)
}

export async function getEvent(id: string): Promise<ShareEvent | null> {
  const rows = await rest<ShareEvent[]>(
    `events_canonical?id=eq.${encodeURIComponent(id)}&select=id,source,category,title,severity_value,severity_unit,status,started_at,state,district,india_distance_km,geometry&limit=1`,
  )
  return rows[0] ?? null
}

export interface StateSummary { name: string; slug: string; fires7: number; quakes30: number; worstCity: { city: string; pm25: number } | null }

export async function getStateSummary(name: string): Promise<StateSummary> {
  const s = encodeURIComponent(name)
  // The same windows as the state page: the last 7 x 24 and 30 x 24 hours.
  const since = (days: number) => encodeURIComponent(new Date(Date.now() - days * 86400_000).toISOString())
  const [fires7, quakes30, aqi] = await Promise.all([
    count(`events?select=id&source=eq.FIRMS&state=eq.${s}&started_at=gt.${since(7)}`),
    count(`events_canonical?select=id&category=eq.earthquake&state=eq.${s}&started_at=gt.${since(30)}`),
    rest<{ city: string | null; value: number }[]>(`aqi_latest?select=city,value&parameter=eq.pm25&state=eq.${s}`),
  ])
  const byCity = new Map<string, [number, number]>()
  for (const r of aqi) {
    if (!r.city) continue
    const c = byCity.get(r.city) ?? [0, 0]
    byCity.set(r.city, [c[0] + r.value, c[1] + 1])
  }
  const worst = [...byCity.entries()].map(([city, [sum, n]]) => ({ city, pm25: sum / n })).sort((a, b) => b.pm25 - a.pm25)[0] ?? null
  return {
    name, slug: stateSlug(name),
    fires7, quakes30,
    worstCity: worst,
  }
}

const fmtTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
export const whenIST = (iso: string) => `${fmtTime.format(new Date(iso))} IST`
export const num = (n: number) => new Intl.NumberFormat("en-IN").format(n)

export function placeOf(e: ShareEvent) {
  if (e.state) return e.district ? `${e.district}, ${e.state}` : e.state
  if (e.india_distance_km > 0) return `${Math.round(e.india_distance_km)} km outside India`
  return "India"
}

/** One line of facts for an event: magnitude and depth, wind speed, and so on. */
export function eventFacts(e: ShareEvent): string[] {
  const out: string[] = []
  if (e.category === "earthquake") {
    if (e.severity_value != null) out.push(`Magnitude ${e.severity_value.toFixed(1)}`)
    const depth = e.geometry?.type === "Point" ? e.geometry.coordinates?.[2] : undefined
    if (typeof depth === "number") out.push(`${depth.toFixed(0)} km deep`)
  } else {
    if (e.severity_value != null) out.push(`${num(Math.round(e.severity_value))}${e.severity_unit ? ` ${e.severity_unit}` : ""}`)
    out.push(e.status === "open" ? "Ongoing" : "Closed")
  }
  return out
}

export const eventPath = (e: ShareEvent) =>
  `/map?event=${encodeURIComponent(e.id)}&layers=${HAZARD[e.category]?.layer ?? "floods"}&days=30`
