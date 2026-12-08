import { Activity, CloudLightning, Droplets, Flame, Mountain, Sun, Tornado, Waves, Wind, type LucideIcon } from "lucide-react"
import type { Category, Severity } from "./api"

export type Rgb = [number, number, number]

export interface HazardMeta {
  label: string
  plural: string
  icon: LucideIcon
  /** CSS colour (theme token) for UI chrome. */
  css: string
  /** RGB for WebGL layers (deck.gl), tuned to read on both base maps. */
  rgb: Rgb
}

export const HAZARDS: Record<Category, HazardMeta> = {
  fire: { label: "Fire", plural: "Fires", icon: Flame, css: "var(--fire)", rgb: [255, 122, 41] },
  earthquake: { label: "Earthquake", plural: "Earthquakes", icon: Activity, css: "var(--quake)", rgb: [238, 127, 172] },
  flood: { label: "Flood", plural: "Floods", icon: Waves, css: "var(--flood)", rgb: [64, 156, 255] },
  cyclone: { label: "Cyclone", plural: "Cyclones", icon: Tornado, css: "var(--cyclone)", rgb: [32, 214, 196] },
  storm: { label: "Storm", plural: "Storms", icon: CloudLightning, css: "var(--cyclone)", rgb: [32, 214, 196] },
  drought: { label: "Drought", plural: "Droughts", icon: Sun, css: "var(--warn)", rgb: [242, 166, 0] },
  volcano: { label: "Volcano", plural: "Volcanoes", icon: Mountain, css: "var(--destructive)", rgb: [244, 63, 94] },
  landslide: { label: "Landslide", plural: "Landslides", icon: Mountain, css: "var(--warn)", rgb: [190, 140, 80] },
  other: { label: "Other", plural: "Other events", icon: Droplets, css: "var(--muted-foreground)", rgb: [148, 163, 184] },
}

export const AIR = { label: "Air quality", icon: Wind, css: "var(--air)", rgb: [52, 211, 153] as Rgb }

export const SEVERITY_ORDER: Severity[] = ["low", "medium", "high", "extreme"]
export const SEVERITY_LABEL: Record<Severity, string> = {
  low: "Low", medium: "Medium", high: "High", extreme: "Extreme",
}

/** Map-layer groups the user toggles. EONET wildfires join "fires". */
export type LayerKey = "fires" | "earthquakes" | "floods" | "cyclones" | "air"
export const LAYER_CATEGORIES: Record<Exclude<LayerKey, "air">, Category[]> = {
  fires: ["fire"],
  earthquakes: ["earthquake"],
  floods: ["flood", "drought", "landslide", "volcano", "other"],
  cyclones: ["cyclone", "storm"],
}

/** Chart colours per hazard, from a palette validated for colour-vision deficiency in
 *  both themes. Series are always drawn in CHART_ORDER (adjacent pairs were checked
 *  in this order), and a hazard keeps its colour whatever else is shown. */
export const CHART_ORDER = ["flood", "fire", "cyclone", "drought", "earthquake"] as const
export type ChartHazard = (typeof CHART_ORDER)[number]
export const CHART_COLORS: Record<ChartHazard, { light: string; dark: string }> = {
  flood: { light: "#257de0", dark: "#338ced" },
  fire: { light: "#f47230", dark: "#e76624" },
  cyclone: { light: "#00b894", dark: "#00a888" },
  drought: { light: "#f2a600", dark: "#d28e05" },
  earthquake: { light: "#ee7fac", dark: "#e24d8b" },
}
/** Which chart series a category counts towards. */
export function chartHazard(c: Category): ChartHazard {
  if (c === "earthquake") return "earthquake"
  if (c === "fire") return "fire"
  if (c === "cyclone" || c === "storm") return "cyclone"
  if (c === "drought") return "drought"
  return "flood"
}
/** Single-hue sequential ramp (light to dark) for magnitudes, per theme. */
export const SEQ_BLUE = {
  light: ["#dbeafe", "#93c5fd", "#4f97ea", "#257de0", "#1a5aa8", "#123d73"],
  dark: ["#16233a", "#1d3b66", "#2a5c9c", "#338ced", "#7ab4f5", "#c7e0fc"],
}
