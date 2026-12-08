import { useEffect, useState } from "react"
import { useReducedMotion } from "motion/react"

/** Progress 0..1 of a one-off animation that restarts whenever `key` changes and
 *  begins after `delayMs`. Under reduced motion it is always 1 (the end state). */
export function useOneShot(key: string | null, ms: number, delayMs = 0): number {
  const reduce = useReducedMotion()
  const [state, setState] = useState<{ key: string | null; p: number }>({ key: null, p: 1 })
  useEffect(() => {
    if (!key || reduce) return
    const start = performance.now() + delayMs
    let raf = 0
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / ms))
      setState({ key, p })
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [key, ms, delayMs, reduce])
  if (!key || reduce) return 1
  return state.key === key ? state.p : 0
}

/** Fast start, gentle finish. */
export const easeOut = (p: number) => 1 - (1 - p) ** 3
