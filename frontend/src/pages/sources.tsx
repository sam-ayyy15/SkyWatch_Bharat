import { ExternalLink } from "lucide-react"
import { AIR, HAZARDS } from "@/lib/hazards"
import { Page, SectionHead } from "@/components/page"
import type { ReactNode } from "react"

const SOURCES = [
  {
    name: "NASA FIRMS", url: "https://firms.modaps.eosdis.nasa.gov/", css: HAZARDS.fire.css,
    what: "Satellite fire hotspots from the VIIRS instrument on NOAA-20: thermal anomalies at ~375 m resolution, with fire radiative power (MW).",
    cadence: "Fetched three times a day; a missed window is recovered on the next run.", kept: "30 days online, then archived.",
    credit: "We acknowledge the use of data from NASA's Fire Information for Resource Management System (FIRMS), part of NASA's Earth Science Data and Information System (ESDIS).",
  },
  {
    name: "USGS Earthquake Hazards Program", url: "https://earthquake.usgs.gov/", css: HAZARDS.earthquake.css,
    what: "Earthquakes in India and within 100 km of its border, with magnitude, depth and time.",
    cadence: "Fetched three times a day.", kept: "365 days online, then archived.", credit: "U.S. Geological Survey (public domain).",
  },
  {
    name: "NASA EONET", url: "https://eonet.gsfc.nasa.gov/", css: HAZARDS.flood.css,
    what: "Curated natural events (wildfires, floods, storms) with links to their original reports.",
    cadence: "Fetched three times a day.", kept: "365 days online, then archived.", credit: "NASA Earth Observatory Natural Event Tracker.",
  },
  {
    name: "GDACS", url: "https://www.gdacs.org/", css: HAZARDS.cyclone.css,
    what: "Flood, tropical-cyclone (with forecast tracks), drought and volcano alerts with Green/Orange/Red alert levels.",
    cadence: "Fetched three times a day.", kept: "365 days online, then archived.",
    credit: "Global Disaster Alert and Coordination System, a cooperation of the United Nations and the European Commission.",
  },
  {
    name: "OpenAQ", url: "https://openaq.org/", css: AIR.css,
    what: "Pollutant concentrations (PM2.5, PM10, NO₂, SO₂, O₃, CO, NH₃) from CPCB and state pollution control board reference monitors.",
    cadence: "Latest readings fetched three times a day.", kept: "30 days online, then archived.",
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

/** A label column beside the content on wide screens; stacked on narrow ones. */
function Block({ id, title, intro, children }: { id: string; title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <SectionHead id={id} title={title} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-16">
        <p className="max-w-sm text-[15px] italic leading-relaxed text-muted-foreground lg:sticky lg:top-16 lg:self-start">{intro}</p>
        <div className="max-w-3xl">{children}</div>
      </div>
    </section>
  )
}

export default function SourcesPage() {
  return (
    <Page title="Where the data comes from"
      description="Five free, public data services, fetched on a schedule and checked before anything reaches the map.">
      <Block id="src-h" title="Sources" intro="Each record on the map links back to the page it came from. Credits below are the wording each provider asks for.">
        <ol className="divide-y">
          {SOURCES.map((s) => (
            <li key={s.name} className="py-6 first:pt-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="flex items-center gap-2 text-[1.35rem] font-bold">
                  <span aria-hidden className="size-2.5" style={{ background: s.css }} />{s.name}
                </h3>
                <a href={s.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-[13px] text-primary hover:underline">
                  {s.url.replace(/^https:\/\//, "").replace(/\/$/, "")} <ExternalLink className="size-3.5" />
                </a>
              </div>
              <p className="mt-2 max-w-prose leading-relaxed">{s.what}</p>
              <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[6rem_1fr]">
                <dt className="kicker text-[11px] leading-5 text-muted-foreground">Updates</dt><dd>{s.cadence}</dd>
                <dt className="kicker text-[11px] leading-5 text-muted-foreground">Kept</dt><dd>{s.kept}</dd>
                <dt className="kicker text-[11px] leading-5 text-muted-foreground">Credit</dt><dd className="text-muted-foreground">{s.credit}</dd>
              </dl>
            </li>
          ))}
        </ol>
      </Block>

      <Block id="read-h" title="How to read it" intro="What the numbers are, and what they are not.">
        <dl className="grid gap-x-10 gap-y-7 sm:grid-cols-2">
          {NOTES.map((n) => (
            <div key={n.t}>
              <dt className="font-heading text-[1.15rem] font-bold">{n.t}</dt>
              <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{n.d}</dd>
            </div>
          ))}
        </dl>
      </Block>

      <Block id="maps-h" title="Maps and boundaries" intro="Drawn by the dashboard, not by the base map.">
        <p className="max-w-prose leading-relaxed">
          India’s national and state boundaries follow the official boundary: geoBoundaries (ODbL 1.0) with DataMeet / ECI state boundaries (CC BY 2.5 IN).
          Base maps: OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors.
        </p>
      </Block>
    </Page>
  )
}
