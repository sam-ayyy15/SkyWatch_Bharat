import { ExternalLink } from "lucide-react"
import { AIR, HAZARDS } from "@/lib/hazards"
import { Page, Panel } from "@/components/page"

const SOURCES = [
  {
    name: "NASA FIRMS", url: "https://firms.modaps.eosdis.nasa.gov/", icon: HAZARDS.fire.icon, css: HAZARDS.fire.css,
    what: "Satellite fire hotspots from the VIIRS instrument on NOAA-20: thermal anomalies at ~375 m resolution, with fire radiative power (MW).",
    cadence: "Fetched 3× daily; missed windows are recovered on the next run.", kept: "30 days online, then archived.",
    credit: "We acknowledge the use of data from NASA's Fire Information for Resource Management System (FIRMS), part of NASA's Earth Science Data and Information System (ESDIS).",
  },
  {
    name: "USGS Earthquake Hazards Program", url: "https://earthquake.usgs.gov/", icon: HAZARDS.earthquake.icon, css: HAZARDS.earthquake.css,
    what: "Earthquakes in India and within 100 km of its border, with magnitude, depth and time.",
    cadence: "Fetched 3× daily.", kept: "365 days online, then archived.", credit: "U.S. Geological Survey (public domain).",
  },
  {
    name: "NASA EONET", url: "https://eonet.gsfc.nasa.gov/", icon: HAZARDS.flood.icon, css: HAZARDS.flood.css,
    what: "Curated natural events (wildfires, floods, storms) with links to their original reports.",
    cadence: "Fetched 3× daily.", kept: "365 days online, then archived.", credit: "NASA Earth Observatory Natural Event Tracker.",
  },
  {
    name: "GDACS", url: "https://www.gdacs.org/", icon: HAZARDS.cyclone.icon, css: HAZARDS.cyclone.css,
    what: "Flood, tropical-cyclone (with forecast tracks), drought and volcano alerts with Green/Orange/Red alert levels.",
    cadence: "Fetched 3× daily.", kept: "365 days online, then archived.",
    credit: "Global Disaster Alert and Coordination System, a cooperation of the United Nations and the European Commission.",
  },
  {
    name: "OpenAQ", url: "https://openaq.org/", icon: AIR.icon, css: AIR.css,
    what: "Pollutant concentrations (PM2.5, PM10, NO₂, SO₂, O₃, CO, NH₃) from CPCB and state pollution control board reference monitors.",
    cadence: "Latest readings fetched 3× daily.", kept: "30 days online, then archived.",
    credit: "OpenAQ, and the originating agency (CPCB / SPCBs). Licences vary by provider.",
  },
]

const NOTES = [
  { t: "Not real-time", d: "Every source is fetched by a scheduled job three times a day. Pages show when each record was observed and when the source was last checked." },
  { t: "Concentrations, not AQI", d: "OpenAQ provides pollutant concentrations. The CPCB AQI needs 24-hour averages (8-hour for O₃ and CO) of at least three pollutants including PM2.5 or PM10, each from at least 16 hourly values. The dashboard computes an AQI only when the data meets that; otherwise it shows concentrations with units. Colour bands on single readings are indicative only." },
  { t: "Within India", d: "Records are kept when they fall inside India's official boundary (district-level point-in-polygon), with earthquakes kept up to 100 km and cyclone tracks up to 300 km from the border." },
  { t: "Validated and de-duplicated", d: "Every record is checked (coordinates, times, units) before it is stored. The same event reported by two sources (for example a flood in both GDACS and EONET) is linked and shown once." },
  { t: "Times in IST", d: "All times are shown in India Standard Time (UTC+5:30); daily figures use IST calendar days." },
  { t: "Archived, not deleted", d: "Rows past their retention period are moved to compressed monthly archives in private storage before they are removed from the live database." },
]

export default function SourcesPage() {
  return (
    <Page kicker="Sources & method" title="Where the data comes from"
      description="Five free, public data services, fetched on a schedule and checked before anything reaches the map.">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SOURCES.map((s, i) => {
          const Icon = s.icon
          return (
            <Panel key={s.name} index={i}>
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in oklch, ${s.css} 16%, transparent)`, color: s.css }}>
                  <Icon className="size-5" />
                </span>
                <div>
                  <h2 className="font-semibold">{s.name}</h2>
                  <a href={s.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">{s.url.replace(/^https:\/\//, "").replace(/\/$/, "")} <ExternalLink className="size-3" /></a>
                </div>
              </div>
              <p className="mt-3 text-sm leading-relaxed">{s.what}</p>
              <dl className="mt-3 space-y-1 text-xs text-muted-foreground">
                <div><dt className="inline font-medium text-foreground">Updates: </dt><dd className="inline">{s.cadence}</dd></div>
                <div><dt className="inline font-medium text-foreground">Kept: </dt><dd className="inline">{s.kept}</dd></div>
              </dl>
              <p className="mt-3 border-t pt-3 text-xs italic text-muted-foreground">{s.credit}</p>
            </Panel>
          )
        })}
        <Panel index={5}>
          <h2 className="font-semibold">Maps and boundaries</h2>
          <p className="mt-3 text-sm leading-relaxed">
            India's national and state boundaries follow the official boundary: geoBoundaries (ODbL 1.0) with DataMeet / ECI state boundaries (CC BY 2.5 IN).
            Base maps: OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors.
          </p>
        </Panel>
      </div>

      <h2 className="mb-4 mt-12 text-2xl font-semibold">How to read it</h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {NOTES.map((n, i) => (
          <Panel key={n.t} index={i}>
            <h3 className="font-semibold">{n.t}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{n.d}</p>
          </Panel>
        ))}
      </div>
    </Page>
  )
}
