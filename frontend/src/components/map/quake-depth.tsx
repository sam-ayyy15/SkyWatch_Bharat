import { useEffect, useRef, useState } from "react"
import * as THREE from "three"
import { useTheme } from "@/lib/theme"

// A cutaway block of ground, 240 km wide, sliced through the epicentre: the
// hypocentre sits on the front face at its depth. 1 scene unit = 1 km.
const WIDTH = 240
const THICK = 90
const CRUST_KM = 35 // a typical continental crust; thicker under the Himalaya

const COLORS = {
  light: { top: "#efe6d8", crust: "#e2cfb3", mantle: "#c49a74", line: "#57534e", label: "#44403c" },
  dark: { top: "#5c4f43", crust: "#4a3f35", mantle: "#6e4b33", line: "#d6d3d1", label: "#d6d3d1" },
}

function depthClass(km: number) {
  if (km < 70) return { name: "a shallow", range: "less than 70 km" }
  if (km < 300) return { name: "an intermediate-depth", range: "70 to 300 km" }
  return { name: "a deep", range: "more than 300 km" }
}

/** The block's depth: room below the hypocentre, rounded up to 50 km. */
const blockDepth = (km: number) => Math.max(100, Math.ceil((km * 1.3) / 50) * 50)

export default function QuakeDepth({ depthKm, magnitude }: { depthKm: number; magnitude: number | null }) {
  const host = useRef<HTMLDivElement>(null)
  const labels = useRef<Record<string, HTMLSpanElement | null>>({})
  const turn = useRef<(dAz: number) => void>(() => {})
  // No WebGL (old device, or disabled): show the words without the block.
  const [failed] = useState(() => {
    try { return !document.createElement("canvas").getContext("webgl2") } catch { return true }
  })
  const dark = useTheme().theme === "dark"

  useEffect(() => {
    const el = host.current
    if (!el || failed) return
    const c = COLORS[dark ? "dark" : "light"]
    const D = blockDepth(depthKm)
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    } catch {
      return
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    el.prepend(renderer.domElement)
    renderer.domElement.style.display = "block"

    const scene = new THREE.Scene()
    scene.add(new THREE.AmbientLight(0xffffff, 1.6))
    const sun = new THREE.DirectionalLight(0xffffff, 1.6)
    sun.position.set(-120, 300, 200)
    scene.add(sun)

    const disposables: { dispose(): void }[] = []
    const box = (h: number, y: number, color: string) => {
      const g = new THREE.BoxGeometry(WIDTH, h, THICK)
      const m = new THREE.MeshLambertMaterial({ color })
      disposables.push(g, m)
      const mesh = new THREE.Mesh(g, m)
      mesh.position.set(0, y - h / 2, -THICK / 2)
      scene.add(mesh)
      const eg = new THREE.EdgesGeometry(g)
      const em = new THREE.LineBasicMaterial({ color: c.line, transparent: true, opacity: 0.35 })
      disposables.push(eg, em)
      const edges = new THREE.LineSegments(eg, em)
      edges.position.copy(mesh.position)
      scene.add(edges)
    }
    box(CRUST_KM, 0, c.crust)
    box(D - CRUST_KM, -CRUST_KM, c.mantle)
    // A thin lighter skin for the ground surface.
    {
      const g = new THREE.PlaneGeometry(WIDTH, THICK)
      const m = new THREE.MeshLambertMaterial({ color: c.top })
      disposables.push(g, m)
      const top = new THREE.Mesh(g, m)
      top.rotation.x = -Math.PI / 2
      top.position.set(0, 0.2, -THICK / 2)
      scene.add(top)
    }

    const quake = new THREE.Color("#e24d8b")
    // Epicentre ring on the surface, and the drop line to the hypocentre.
    const ringG = new THREE.RingGeometry(6, 9, 48)
    const ringM = new THREE.MeshBasicMaterial({ color: quake, side: THREE.DoubleSide })
    disposables.push(ringG, ringM)
    const ring = new THREE.Mesh(ringG, ringM)
    ring.rotation.x = -Math.PI / 2
    ring.position.set(0, 0.6, -0.5)
    scene.add(ring)

    const lineG = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0.5), new THREE.Vector3(0, -depthKm, 0.5)])
    const lineM = new THREE.LineDashedMaterial({ color: c.line, dashSize: 4, gapSize: 3 })
    disposables.push(lineG, lineM)
    const line = new THREE.Line(lineG, lineM)
    line.computeLineDistances()
    scene.add(line)

    const r = 5 + Math.max(0, (magnitude ?? 4) - 3) * 2
    const dotG = new THREE.SphereGeometry(r, 32, 16)
    const dotM = new THREE.MeshBasicMaterial({ color: quake })
    const haloG = new THREE.SphereGeometry(r * 2.2, 32, 16)
    const haloM = new THREE.MeshBasicMaterial({ color: quake, transparent: true, opacity: 0.18, depthWrite: false })
    disposables.push(dotG, dotM, haloG, haloM)
    const dot = new THREE.Mesh(dotG, dotM)
    const halo = new THREE.Mesh(haloG, haloM)
    dot.position.set(0, -depthKm, 1)
    halo.position.copy(dot.position)
    scene.add(dot, halo)

    // Camera: orthographic, looking down at the front-right corner.
    const camera = new THREE.OrthographicCamera()
    const center = new THREE.Vector3(0, -D / 2, -THICK / 2)
    let az = 0.55
    const el0 = 0.42
    const anchors: Record<string, THREE.Vector3> = {
      surface: new THREE.Vector3(-WIDTH / 2, 0, 0),
      moho: new THREE.Vector3(-WIDTH / 2, -CRUST_KM, 0),
      bottom: new THREE.Vector3(-WIDTH / 2, -D, 0),
      hypo: new THREE.Vector3(0, -depthKm, 0),
    }
    const tmp = new THREE.Vector3()

    let grow = reduce ? 1 : 0
    const render = () => {
      const w = el.clientWidth, h = el.clientHeight
      renderer.setSize(w, h, false)
      renderer.domElement.style.width = `${w}px`
      renderer.domElement.style.height = `${h}px`
      const span = Math.max(WIDTH * 1.05, D * 1.25 * (w / h)) / 2
      camera.left = -span; camera.right = span
      camera.top = span * (h / w); camera.bottom = -span * (h / w)
      camera.near = -2000; camera.far = 2000
      camera.position.set(
        center.x + Math.sin(az) * Math.cos(el0) * 500,
        center.y + Math.sin(el0) * 500,
        center.z + Math.cos(az) * Math.cos(el0) * 500,
      )
      camera.lookAt(center)
      camera.updateProjectionMatrix()

      const e = 1 - (1 - grow) ** 3
      line.scale.y = Math.max(0.001, e)
      dot.visible = halo.visible = grow >= 0.95
      renderer.render(scene, camera)

      for (const [k, v] of Object.entries(anchors)) {
        const span = labels.current[k]
        if (!span) continue
        tmp.copy(v).project(camera)
        span.style.transform = `translate(${((tmp.x + 1) / 2) * w}px, ${((1 - tmp.y) / 2) * h}px)`
      }
    }

    let raf = 0
    if (!reduce) {
      const start = performance.now() + 250
      const tick = (now: number) => {
        grow = Math.min(1, Math.max(0, (now - start) / 900))
        render()
        if (grow < 1) raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    } else render()

    turn.current = (dAz: number) => {
      az = Math.max(-1.2, Math.min(1.2, az + dAz))
      render()
    }
    let dragX: number | null = null
    const down = (ev: PointerEvent) => { dragX = ev.clientX; renderer.domElement.setPointerCapture(ev.pointerId) }
    const move = (ev: PointerEvent) => {
      if (dragX === null) return
      turn.current((ev.clientX - dragX) * 0.01)
      dragX = ev.clientX
    }
    const up = () => { dragX = null }
    renderer.domElement.addEventListener("pointerdown", down)
    renderer.domElement.addEventListener("pointermove", move)
    renderer.domElement.addEventListener("pointerup", up)
    renderer.domElement.style.touchAction = "pan-y"
    renderer.domElement.style.cursor = "grab"
    const ro = new ResizeObserver(() => render())
    ro.observe(el)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      for (const d of disposables) d.dispose()
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [depthKm, magnitude, dark, failed])

  const D = blockDepth(depthKm)
  const cls = depthClass(depthKm)
  return (
    <figure className="mt-4 border-t pt-4">
      <figcaption className="text-[13px] font-medium">How deep it was</figcaption>
      {!failed && (
        <div ref={host} tabIndex={0} role="img"
          aria-label={`Cutaway of the ground: the earthquake started ${depthKm.toFixed(0)} km below the surface, ${depthKm > CRUST_KM ? "below" : "within"} a typical ${CRUST_KM} km crust. Use the left and right arrow keys to turn it.`}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") { e.preventDefault(); turn.current(-0.15) }
            if (e.key === "ArrowRight") { e.preventDefault(); turn.current(0.15) }
          }}
          className="relative mt-2 h-44 select-none overflow-hidden rounded-md bg-muted/50">
          {([
            ["surface", "Surface"],
            ["moho", `${CRUST_KM} km, base of crust`],
            ["bottom", `${D} km`],
          ] as const).map(([k, text]) => (
            <span key={k} ref={(n) => { labels.current[k] = n }} aria-hidden
              className="pointer-events-none absolute left-0 top-0 whitespace-nowrap pl-1 text-[10px] leading-none text-muted-foreground [translate:4px_-50%]">
              {text}
            </span>
          ))}
          <span ref={(n) => { labels.current.hypo = n }} aria-hidden
            className="pointer-events-none absolute left-0 top-0 whitespace-nowrap rounded-sm bg-popover px-1 py-0.5 text-[11px] font-semibold leading-none tabular shadow-sm [translate:14px_-50%]">
            {depthKm.toFixed(0)} km
          </span>
        </div>
      )}
      <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
        It started {depthKm.toFixed(1)} km down: {cls.name} earthquake ({cls.range}). Deeper earthquakes usually shake the surface less than shallow ones of the same magnitude.
        {!failed && " Drag or use the arrow keys to turn the block."} Crust drawn at a typical {CRUST_KM} km; it is thicker under the Himalaya.
      </p>
    </figure>
  )
}
