// /share/event/<id> and /share/state/<slug> (rewritten here by vercel.json).
// Chat apps and social sites read the link preview tags; people are sent straight
// on to the page itself.
import { eventFacts, eventPath, getEvent, getStateSummary, HAZARD, num, placeOf, stateBySlug, whenIST } from "./_data.js"

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

function page(origin: string, p: { title: string; description: string; path: string; image: string }) {
  const url = origin + p.path
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} · SkyWatch Bharat</title>
<meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="SkyWatch Bharat">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(origin + p.image)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(p.title)}">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0;url=${esc(url)}">
</head>
<body style="font-family:system-ui,sans-serif;padding:2rem">
<p><a href="${esc(url)}">Open ${esc(p.title)} on SkyWatch Bharat</a></p>
</body>
</html>`
}

export async function GET(request: Request) {
  const req = new URL(request.url)
  const kind = req.searchParams.get("kind")
  const id = req.searchParams.get("id") ?? ""
  const origin = req.origin
  const headers = { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0, s-maxage=1800, stale-while-revalidate=86400" }
  const fallback = (path: string) => new Response(null, { status: 302, headers: { location: origin + path } })

  try {
    if (kind === "event") {
      const e = await getEvent(id)
      if (!e) return fallback("/map")
      const label = HAZARD[e.category]?.label ?? "Event"
      const description = [label, placeOf(e), whenIST(e.started_at), ...eventFacts(e), `Source: ${e.source}`].join(" · ")
      return new Response(page(origin, {
        title: e.title, description, path: eventPath(e),
        image: `/api/og?kind=event&id=${encodeURIComponent(e.id)}`,
      }), { headers })
    }
    if (kind === "state") {
      const name = stateBySlug(id)
      if (!name) return fallback("/map")
      const s = await getStateSummary(name)
      const parts = [`${num(s.fires7)} fire hotspots in the last 7 days`, `${s.quakes30} earthquake${s.quakes30 === 1 ? "" : "s"} in 30 days`]
      if (s.worstCity) parts.push(`highest PM2.5 ${Math.round(s.worstCity.pm25)} µg/m³ in ${s.worstCity.city}`)
      return new Response(page(origin, {
        title: `${name}: hazards and air pollution`, description: parts.join(", ") + ".", path: `/state/${s.slug}`,
        image: `/api/og?kind=state&id=${encodeURIComponent(s.slug)}`,
      }), { headers })
    }
  } catch (err) {
    console.error("share:", err instanceof Error ? err.message : err)
    return fallback(kind === "state" && stateBySlug(id) ? `/state/${id}` : "/")
  }
  return fallback("/")
}
