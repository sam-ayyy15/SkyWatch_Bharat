import type { Pollutant } from "./api"

// CPCB National Air Quality Index (2014). Breakpoints are concentrations: 24-hour
// averages for PM10, PM2.5, NO2, SO2, NH3; 8-hour for CO (mg/m³) and O3.
// The upper bound of each band, in CPCB units.
export const BANDS = [
  { name: "Good", aqi: [0, 50], color: "#1f9e57", text: "#ffffff" },
  { name: "Satisfactory", aqi: [51, 100], color: "#8cc63f", text: "#0b1a00" },
  { name: "Moderate", aqi: [101, 200], color: "#f2c318", text: "#231a00" },
  { name: "Poor", aqi: [201, 300], color: "#f28c28", text: "#2a1300" },
  { name: "Very Poor", aqi: [301, 400], color: "#e0352b", text: "#ffffff" },
  { name: "Severe", aqi: [401, 500], color: "#8e1b1b", text: "#ffffff" },
] as const

export type BandName = (typeof BANDS)[number]["name"]

const BREAKPOINTS: Record<Pollutant, number[]> = {
  pm10: [50, 100, 250, 350, 430],
  pm25: [30, 60, 90, 120, 250],
  no2: [40, 80, 180, 280, 400],
  o3: [50, 100, 168, 208, 748],
  co: [1, 2, 10, 17, 34],
  so2: [40, 80, 380, 800, 1600],
  nh3: [200, 400, 800, 1200, 1800],
}

export const POLLUTANTS: Record<Pollutant, { label: string; short: string; unit: string; averaging: string }> = {
  pm25: { label: "PM2.5", short: "PM2.5", unit: "µg/m³", averaging: "24-hour" },
  pm10: { label: "PM10", short: "PM10", unit: "µg/m³", averaging: "24-hour" },
  no2: { label: "Nitrogen dioxide", short: "NO₂", unit: "µg/m³", averaging: "24-hour" },
  so2: { label: "Sulphur dioxide", short: "SO₂", unit: "µg/m³", averaging: "24-hour" },
  o3: { label: "Ozone", short: "O₃", unit: "µg/m³", averaging: "8-hour" },
  co: { label: "Carbon monoxide", short: "CO", unit: "mg/m³", averaging: "8-hour" },
  nh3: { label: "Ammonia", short: "NH₃", unit: "µg/m³", averaging: "24-hour" },
}

// The pollutants the pickers offer. NH₃ keeps its CPCB breakpoints above for the AQI
// calculation, but no station in OpenAQ's India data reports ammonia, so offering it
// would only ever show an empty map.
export const POLLUTANT_ORDER: Pollutant[] = ["pm25", "pm10", "no2", "o3", "so2", "co"]

/** The CPCB band a concentration falls in. For a single reading this is indicative
 *  only: the official index uses 24-hour (or 8-hour) averages. */
export function bandFor(parameter: Pollutant, value: number) {
  const limits = BREAKPOINTS[parameter]
  const i = limits.findIndex((limit) => value <= limit)
  return BANDS[i === -1 ? BANDS.length - 1 : i]
}

/** CPCB sub-index for an averaged concentration (linear within its band). */
export function subIndex(parameter: Pollutant, average: number): number {
  const limits = BREAKPOINTS[parameter]
  const i = limits.findIndex((limit) => average <= limit)
  const band = i === -1 ? BANDS.length - 1 : i
  const lo = band === 0 ? 0 : limits[band - 1]
  const hi = i === -1 ? limits[limits.length - 1] * 1.5 : limits[band]
  const [ilo, ihi] = BANDS[band].aqi
  const clamped = Math.min(average, hi)
  return Math.round(ilo + ((ihi - ilo) * (clamped - lo)) / Math.max(hi - lo, 1e-9))
}

export interface DailyAverage {
  parameter: Pollutant
  mean: number
  readings: number
}

export type AqiResult =
  | { aqi: number; band: (typeof BANDS)[number]; dominant: Pollutant; used: Pollutant[] }
  | { aqi: null; reason: string }

/** Minimum hourly values for a valid 24-hour average (CPCB: 16 of 24). `readings`
 *  must count one station's distinct hours, never readings pooled across stations. */
export const MIN_HOURLY_READINGS = 16

/** CPCB AQI, only when the methodology's data requirements are met: at least three
 *  pollutants, one of them PM2.5 or PM10, each from a sufficiently complete average.
 *  Otherwise null with the reason, and the dashboard shows concentrations instead. */
export function computeAqi(averages: DailyAverage[]): AqiResult {
  const valid = averages.filter((a) => a.readings >= MIN_HOURLY_READINGS)
  if (valid.length < 3) {
    const best = Math.max(0, ...averages.map((a) => a.readings))
    return {
      aqi: null,
      reason:
        `An AQI needs 24-hour averages of at least 3 pollutants, each from ≥${MIN_HOURLY_READINGS} ` +
        `hourly values. These readings are periodic snapshots (at most ${best} per day), so ` +
        `concentrations are shown instead.`,
    }
  }
  if (!valid.some((a) => a.parameter === "pm25" || a.parameter === "pm10")) {
    return { aqi: null, reason: "An AQI needs PM2.5 or PM10 among its pollutants." }
  }
  let best = { aqi: -1, parameter: valid[0].parameter }
  for (const a of valid) {
    const s = subIndex(a.parameter, a.mean)
    if (s > best.aqi) best = { aqi: s, parameter: a.parameter }
  }
  const band = BANDS.find((b) => best.aqi <= b.aqi[1]) ?? BANDS[BANDS.length - 1]
  return { aqi: best.aqi, band, dominant: best.parameter, used: valid.map((a) => a.parameter) }
}

/** National Ambient Air Quality Standards (CPCB, 2009): the 24-hour limit (8-hour for
 *  O3 and CO), in the same units as POLLUTANTS. The top of the "Satisfactory" band. */
export interface StationAqi {
  location_id: string
  name: string | null
  averages: DailyAverage[]
  result: AqiResult
}

/** Per-station CPCB AQI for one day from raw readings, and the city figure: the mean
 *  of the AQIs of the stations that qualify (null when none does). */
export function stationAqis(readings: { location_id: string; location_name: string | null; parameter: Pollutant; value: number; recorded_at: string }[]) {
  const stations = new Map<string, { name: string | null; byParam: Map<Pollutant, Map<string, number[]>> }>()
  for (const r of readings) {
    const s = stations.get(r.location_id) ?? { name: r.location_name, byParam: new Map() }
    const hours = s.byParam.get(r.parameter) ?? new Map<string, number[]>()
    const hour = r.recorded_at.slice(0, 13) // one value per clock hour
    hours.set(hour, [...(hours.get(hour) ?? []), r.value])
    s.byParam.set(r.parameter, hours)
    stations.set(r.location_id, s)
  }
  const out: StationAqi[] = []
  for (const [id, s] of stations) {
    const averages: DailyAverage[] = [...s.byParam].map(([parameter, hours]) => {
      const hourly = [...hours.values()].map((v) => v.reduce((a, b) => a + b, 0) / v.length)
      return { parameter, mean: hourly.reduce((a, b) => a + b, 0) / hourly.length, readings: hourly.length }
    })
    out.push({ location_id: id, name: s.name, averages, result: computeAqi(averages) })
  }
  const valid = out.flatMap((s) => (s.result.aqi !== null ? [s.result.aqi] : []))
  const city = valid.length ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length) : null
  return { stations: out, qualifying: valid.length, city, cityBand: city === null ? null : BANDS.find((b) => city <= b.aqi[1]) ?? BANDS[BANDS.length - 1] }
}

export const NAAQS: Record<Pollutant, number> = {
  pm25: 60, pm10: 100, no2: 80, so2: 80, o3: 100, co: 2, nh3: 400,
}
