// /api/og?kind=event|state&id=… : the 1200×630 link-preview picture.
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createElement as h, type ReactElement, type ReactNode } from "react"
import { eventFacts, getEvent, getStateSummary, HAZARD, num, placeOf, stateBySlug, whenIST } from "./_data.js"

const C = { bg: "#fafaf9", card: "#ffffff", text: "#1c1917", muted: "#57534e", border: "#e7e5e4", clay: "#b45309" }

// Fonts (SIL Open Font License) and resvg's WebAssembly build (MPL-2.0) ship with the
// function: vercel.json includes _assets/, at the same path under the working directory.
// The tracer copies files referenced next to the module; the cwd paths are fallbacks.
const ASSET_DIRS = [
  fileURLToPath(new URL("./_assets/", import.meta.url)),
  join(process.cwd(), "api", "_assets"),
  join(process.cwd(), "frontend", "api", "_assets"),
]
const ASSETS = ASSET_DIRS.find((d) => existsSync(join(d, "resvg.wasm"))) ?? ASSET_DIRS[0]
// Reference each file statically so the function's file tracer bundles it.
const FONT_HEAD = new URL("./_assets/bricolage-grotesque-latin-600-normal.woff", import.meta.url)
const FONT_BODY = new URL("./_assets/inter-latin-400-normal.woff", import.meta.url)
const RESVG_WASM = new URL("./_assets/resvg.wasm", import.meta.url)
const asset = (u: URL, name: string) => (existsSync(u) ? readFileSync(u) : readFileSync(join(ASSETS, name)))
type Font = { name: string; weight: 400 | 600; style: "normal"; data: Buffer }
let fonts: Font[] | null = null
function loadFonts(): Font[] {
  fonts ??= [
    { name: "Bricolage Grotesque", weight: 600, style: "normal", data: asset(FONT_HEAD, "bricolage-grotesque-latin-600-normal.woff") },
    { name: "Inter", weight: 400, style: "normal", data: asset(FONT_BODY, "inter-latin-400-normal.woff") },
  ]
  return fonts
}

// Heavy modules load on first use, inside the error handling below.
let wasmReady: Promise<unknown> | null = null
async function renderer() {
  const resvg = await import("@resvg/resvg-wasm")
  wasmReady ??= resvg.initWasm(asset(RESVG_WASM, "resvg.wasm"))
  await wasmReady
  return resvg.Resvg
}
const HEAD = { fontFamily: "Bricolage Grotesque", fontWeight: 600 }

type Style = Record<string, string | number>
const div = (style: Style, ...children: ReactNode[]) => h("div", { style: { display: "flex", ...style } }, ...children)

function mark() {
  return h("svg", { width: 44, height: 44, viewBox: "0 0 24 24", fill: "none", stroke: C.clay, strokeWidth: 2.2, strokeLinecap: "round" },
    h("path", { d: "M3 17a9 9 0 0 1 18 0" }),
    h("path", { d: "M7.5 17a4.5 4.5 0 0 1 9 0" }),
    h("circle", { cx: 12, cy: 17, r: 1.6, fill: C.clay, stroke: "none" }))
}

function frame(kicker: { label: string; color: string }, title: string, sub: string, figures: [string, string][]) {
  // The outer box is exactly the image; the margins sit on a column that fills it.
  return div({ width: 1200, height: 630, background: C.bg, color: C.text, fontFamily: "Inter" }, div({ flexDirection: "column", flexGrow: 1, margin: "48px 64px 44px" },
    div({ alignItems: "center", gap: 14 }, mark(),
      div({ ...HEAD, fontSize: 30 }, "SkyWatch ", h("span", { style: { color: C.clay, marginLeft: 8 } }, "Bharat"))),
    div({ marginTop: 40, alignItems: "center", gap: 12, fontSize: 26, color: C.muted },
      div({ width: 18, height: 18, borderRadius: 9, background: kicker.color }), kicker.label),
    div({ ...HEAD, marginTop: 10, fontSize: title.length > 40 ? 52 : 64, lineHeight: 1.08, maxWidth: 1072 }, title),
    div({ marginTop: 14, fontSize: 26, color: C.muted }, sub),
    div({ marginTop: "auto", gap: 18 },
      ...figures.map(([value, label]) => div({ flexDirection: "column", background: C.card, border: `2px solid ${C.border}`, borderRadius: 12, padding: "14px 24px" },
        div({ ...HEAD, fontSize: 40 }, value),
        div({ fontSize: 22, color: C.muted, marginTop: 4 }, label)))),
    div({ marginTop: 20, fontSize: 19, color: C.muted }, "Public satellite and agency data, fetched three times a day. Not real-time.")))
}

const fallbackCard = () => frame({ label: "India", color: C.clay }, "Fires, earthquakes, floods, cyclones and air pollution across India", "Maps, trends and source freshness", [])

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams
  const kind = q.get("kind")
  const id = q.get("id") ?? ""
  let card: ReactNode = null
  try {
    if (kind === "event") {
      const e = await getEvent(id)
      if (e) {
        const meta = HAZARD[e.category] ?? HAZARD.other
        const facts = eventFacts(e)
        const figures: [string, string][] = e.category === "earthquake"
          ? facts.map((f) => f.startsWith("Magnitude") ? [f.replace("Magnitude ", "M"), "magnitude"] : [f.replace(" deep", ""), "below the surface"])
          : facts.slice(0, 1).map((f) => [f, e.category === "cyclone" || e.category === "storm" ? "maximum wind" : "severity"])
        card = frame({ label: `${meta.label} · ${e.source}`, color: meta.color }, e.title, `${placeOf(e)} · ${whenIST(e.started_at)}`, figures)
      }
    } else if (kind === "state") {
      const name = stateBySlug(id)
      if (name) {
        const s = await getStateSummary(name)
        const figures: [string, string][] = [[num(s.fires7), "fire hotspots, 7 days"], [String(s.quakes30), "earthquakes, 30 days"]]
        if (s.worstCity) figures.push([`${Math.round(s.worstCity.pm25)} µg/m³`, `PM2.5 in ${s.worstCity.city}`])
        card = frame({ label: "State profile", color: C.clay }, name, "Fire hotspots, earthquakes and air pollution", figures)
      }
    }
  } catch (err) {
    console.error("og:", err instanceof Error ? err.message : err)
  }
  // Each step is named so a failure in production says where it happened; the
  // picture then falls back to the static default card.
  let stage = "fonts"
  try {
    const f = loadFonts()
    stage = "load satori"
    const { default: satori } = await import("satori")
    stage = "load resvg"
    const Resvg = await renderer()
    stage = "layout"
    const svg = await satori((card ?? fallbackCard()) as ReactElement, { width: 1200, height: 630, fonts: f })
    stage = "png"
    const png = new Resvg(svg, { fitTo: { mode: "width", value: 1200 } }).render().asPng()
    return new Response(new Uint8Array(png), {
      headers: { "content-type": "image/png", "cache-control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400" },
    })
  } catch (err) {
    console.error(`og: ${stage} failed:`, err instanceof Error ? err.message : err)
    return new Response(null, {
      status: 302,
      // Which step failed, and the asset folder it settled on: no secrets, only paths.
      headers: { location: "/og-default.png", "x-og-stage": stage, "x-og-assets": existsSync(ASSETS) ? ASSETS : `missing: ${ASSETS}`, "cache-control": "no-store" },
    })
  }
}
