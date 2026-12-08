import { useEffect, useRef, type CSSProperties } from "react"
import * as echarts from "echarts/core"
import { BarChart, LineChart, ScatterChart } from "echarts/charts"
import {
  DataZoomComponent, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent,
} from "echarts/components"
import { CanvasRenderer } from "echarts/renderers"
import type { EChartsCoreOption } from "echarts/core"
import { useTheme } from "@/lib/theme"
import { cn } from "@/lib/utils"

// Only what the dashboard uses: keeps ECharts' share of the bundle small.
echarts.use([
  BarChart, LineChart, ScatterChart, DataZoomComponent, GridComponent, LegendComponent,
  MarkLineComponent, TooltipComponent, CanvasRenderer,
])

export { echarts }

/** Colours shared by every chart, per theme. */
export function chartTheme(dark: boolean) {
  return {
    text: dark ? "#f2f0ee" : "#1c1917",
    muted: dark ? "#a8a29e" : "#57534e",
    grid: dark ? "#2b2724" : "#efedeb",
    tooltipBg: dark ? "#1e1b19" : "#ffffff",
    tooltipBorder: dark ? "#34302c" : "#e7e5e4",
    empty: dark ? "#26221f" : "#f5f5f4",
  }
}

export function baseOption(dark: boolean): EChartsCoreOption {
  const t = chartTheme(dark)
  return {
    backgroundColor: "transparent",
    textStyle: { fontFamily: "'Source Serif 4 Variable', Georgia, serif", color: t.text },
    animationDuration: 700,
    animationEasing: "cubicOut",
    tooltip: {
      backgroundColor: t.tooltipBg,
      borderColor: t.tooltipBorder,
      textStyle: { color: t.text, fontSize: 12 },
      extraCssText: "border-radius:6px;box-shadow:0 4px 12px rgba(0,0,0,0.12);",
    },
  }
}

export function axisStyle(dark: boolean) {
  const t = chartTheme(dark)
  return {
    axisLine: { lineStyle: { color: t.grid } },
    axisTick: { show: false },
    axisLabel: { color: t.muted, fontSize: 11 },
    splitLine: { lineStyle: { color: t.grid } },
  }
}

interface Props {
  option: EChartsCoreOption
  className?: string
  /** Text alternative for screen readers: the chart's key insight. */
  label: string
  style?: CSSProperties
  onEvents?: Record<string, (params: unknown) => void>
}

export function EChart({ option, className, label, style, onEvents }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const { theme } = useTheme()

  useEffect(() => {
    if (!ref.current) return
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const instance = echarts.init(ref.current, undefined, { renderer: "canvas" })
    chart.current = instance
    if (reduced) instance.setOption({ animation: false })
    const ro = new ResizeObserver(() => instance.resize())
    ro.observe(ref.current)
    return () => {
      ro.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [theme])

  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true })
  }, [option, theme])

  useEffect(() => {
    const instance = chart.current
    if (!instance || !onEvents) return
    for (const [name, handler] of Object.entries(onEvents)) instance.on(name, handler)
    return () => {
      for (const [name, handler] of Object.entries(onEvents)) instance.off(name, handler)
    }
  }, [onEvents, theme])

  return <div ref={ref} role="img" aria-label={label} style={style} className={cn("h-72 w-full", className)} />
}
