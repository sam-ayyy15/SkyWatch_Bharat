import { useQuery } from "@tanstack/react-query"
import { supabase } from "./supabase"

// ---------------------------------------------------------------------------
// Row types (match the Supabase views; see pipeline/migrations)
// ---------------------------------------------------------------------------
export type Category =
  | "earthquake" | "fire" | "flood" | "cyclone" | "storm" | "volcano"
  | "landslide" | "drought" | "other"
export type Severity = "low" | "medium" | "high" | "extreme"
export type Source = "USGS" | "EONET" | "GDACS" | "FIRMS"

export interface EventRow {
  id: string
  source: Source
  category: Category
  title: string
  description: string | null
  severity: Severity
  severity_value: number | null
  severity_unit: string | null
  status: "open" | "closed"
  started_at: string
  closed_at: string | null
  latitude: number
  longitude: number
  place_name: string | null
  state: string | null
  district: string | null
  india_distance_km: number
  geometry: GeoJSON.Geometry | null
  source_url: string | null
  updated_at: string
}

/** [lon, lat, frp_mw, epoch_s, state] */
export type FirePoint = [number, number, number, number, string | null]

export interface EventsDaily {
  day: string
  source: Source
  category: Category
  state: string
  events: number
  severe: number
}

export interface AqiLatest {
  location_id: string
  location_name: string | null
  city: string | null
  state: string | null
  district: string | null
  latitude: number
  longitude: number
  parameter: Pollutant
  value: number
  unit: string
  recorded_at: string
}

export interface AqiDaily {
  day: string
  state: string | null
  city?: string | null
  parameter: Pollutant
  unit: string
  mean: number
  max: number
  readings: number
  stations: number
}

export type Pollutant = "pm25" | "pm10" | "no2" | "so2" | "o3" | "co" | "nh3"

export interface SourceStatus {
  source: string
  last_status: "ok" | "failed"
  last_run_at: string
  last_error: string | null
  last_run_url: string | null
  last_success_at: string | null
  last_success_written: number | null
  newest_data_at: string | null
}

export interface PipelineRun {
  id: number
  run_id: string
  job: "ingest" | "archive"
  source: string
  status: "ok" | "failed"
  started_at: string
  finished_at: string
  fetched: number
  invalid: number
  out_of_scope: number
  written: number
  error: string | null
  trigger: "schedule" | "manual" | "local"
  run_url: string | null
}

// ---------------------------------------------------------------------------
// Fetchers
// ---------------------------------------------------------------------------
const PAGE = 1000 // PostgREST's per-request cap

/** Every row of a query. The first page brings the total count with it; any further
 *  pages of 1,000 are then fetched in parallel. */
async function fetchAll<T>(
  table: string,
  build: (q: ReturnType<ReturnType<typeof supabase.from>["select"]>) => typeof q,
  columns = "*",
): Promise<T[]> {
  const first = await build(supabase.from(table).select(columns, { count: "exact" })).range(0, PAGE - 1)
  if (first.error) throw first.error
  const rows = [...((first.data ?? []) as T[])]
  const pages = Math.ceil((first.count ?? rows.length) / PAGE)
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
      build(supabase.from(table).select(columns)).range((i + 1) * PAGE, (i + 2) * PAGE - 1),
    ),
  )
  for (const r of rest) {
    if (r.error) throw r.error
    rows.push(...((r.data ?? []) as T[]))
  }
  return rows
}

const EVENT_COLUMNS =
  "id,source,category,title,description,severity,severity_value,severity_unit,status," +
  "started_at,closed_at,latitude,longitude,place_name,state,district,india_distance_km," +
  "geometry,source_url,updated_at"

/** Non-FIRMS events (earthquakes, floods, cyclones, EONET wildfires...): a few hundred rows. */
export function useEvents() {
  return useQuery({
    queryKey: ["events"],
    queryFn: () =>
      fetchAll<EventRow>(
        "events_canonical",
        (q) => q.neq("source", "FIRMS").order("started_at", { ascending: false }),
        EVENT_COLUMNS,
      ),
  })
}

export function useFirePoints(days: number) {
  return useQuery({
    queryKey: ["fire_points", days],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("fire_points", { days })
      if (error) throw error
      return (data ?? []) as FirePoint[]
    },
  })
}

export function useEventsDaily() {
  return useQuery({
    queryKey: ["events_daily"],
    queryFn: () => fetchAll<EventsDaily>("events_daily", (q) => q.order("day")),
  })
}

export function useAqiLatest() {
  return useQuery({
    queryKey: ["aqi_latest"],
    queryFn: () => fetchAll<AqiLatest>("aqi_latest", (q) => q.order("location_id")),
  })
}

export function useAqiCityDaily(parameter: Pollutant) {
  return useQuery({
    queryKey: ["aqi_city_daily", parameter],
    queryFn: () =>
      fetchAll<AqiDaily>("aqi_city_daily", (q) => q.eq("parameter", parameter).order("day")),
  })
}

export function useAqiStateDaily(parameter: Pollutant) {
  return useQuery({
    queryKey: ["aqi_state_daily", parameter],
    queryFn: () =>
      fetchAll<AqiDaily>("aqi_state_daily", (q) => q.eq("parameter", parameter).order("day")),
  })
}

export function useSourceStatus() {
  return useQuery({
    queryKey: ["source_status"],
    queryFn: async () => {
      const { data, error } = await supabase.from("source_status").select("*")
      if (error) throw error
      return (data ?? []) as SourceStatus[]
    },
    refetchInterval: 5 * 60_000,
  })
}

export function useRecentRuns(limit = 60) {
  return useQuery({
    queryKey: ["pipeline_runs", limit],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pipeline_runs")
        .select("id,run_id,job,source,status,started_at,finished_at,fetched,invalid,out_of_scope,written,error,trigger,run_url")
        .order("finished_at", { ascending: false })
        .limit(limit)
      if (error) throw error
      return (data ?? []) as PipelineRun[]
    },
  })
}

/** India's boundary files (official boundary, geoBoundaries / ODbL). */
export function useGeo(name: "india_states" | "india_outline") {
  return useQuery({
    queryKey: ["geo", name],
    queryFn: async () => {
      const res = await fetch(`/data/${name}.geojson`)
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`)
      return (await res.json()) as GeoJSON.FeatureCollection
    },
    staleTime: Infinity,
  })
}

export interface AqiReading {
  location_id: string
  location_name: string | null
  parameter: Pollutant
  value: number
  recorded_at: string
}

/** One city's raw readings for one IST day: the CPCB AQI is computed per station,
 *  from each station's own hourly values, so the check needs them unaggregated. */
export function useAqiCityDay(city: string | null, day: string) {
  return useQuery({
    queryKey: ["aqi_city_day", city, day],
    enabled: !!city,
    queryFn: () => {
      const next = new Date(`${day}T00:00:00+05:30`)
      next.setUTCDate(next.getUTCDate() + 1)
      return fetchAll<AqiReading>(
        "aqi_readings",
        (q) => q.eq("city", city!).gte("recorded_at", `${day}T00:00:00+05:30`).lt("recorded_at", next.toISOString()).order("recorded_at"),
        "location_id,location_name,parameter,value,recorded_at",
      )
    },
  })
}

export type Track = [number, number][]

/** Observed storm tracks. GDACS rows carry only the storm's position; the same storm
 *  from NASA EONET (linked by the pipeline's dedupe as `duplicate_of`) carries the
 *  track. Keyed by the canonical event's id. */
export function useStormTracks() {
  return useQuery({
    queryKey: ["storm_tracks"],
    queryFn: async () => {
      const { data, error } = await supabase.from("events")
        .select("duplicate_of,geometry")
        .in("category", ["cyclone", "storm"])
        .not("duplicate_of", "is", null)
      if (error) throw error
      const out = new Map<string, Track>()
      for (const r of (data ?? []) as { duplicate_of: string; geometry: GeoJSON.Geometry | null }[]) {
        const g = r.geometry
        if (g?.type !== "GeometryCollection") continue
        const pts = g.geometries.filter((p) => p.type === "Point").map((p) => (p as GeoJSON.Point).coordinates.slice(0, 2) as [number, number])
        if (pts.length > 1) out.set(r.duplicate_of, pts)
      }
      return out
    },
    staleTime: 30 * 60_000,
  })
}
