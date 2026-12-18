import { clamp } from '../core/math.js'
import { reducedMotion } from '../core/motion.js'
import { locked } from './input.js'

/** One writer while moving. The ordinary driver observes real scroll events. */
export function createGlide(lerp: number, interrupted: () => boolean) {
  let frame: number | undefined
  let last = 0
  let current = 0
  let expected = 0
  let target = 0
  let direction = 0

  function stop() {
    direction = 0
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }

  function step() {
    frame = undefined
    if (interrupted() || window.scrollY !== expected || reducedMotion() || locked()) return stop()
    // A rAF stamp may precede the wheel delivered in this same frame.
    // Use one monotonic clock for both ends, including on reversal.
    const elapsed = Math.max(0, performance.now() - last)
    last += elapsed
    const remaining = (target - current) * (1 - lerp) ** (elapsed * 60 / 1000)
    current = Math.abs(remaining) <= 0.5 ? target : target - remaining
    if (current !== expected) {
      window.scrollTo({ top: current, behavior: 'instant' })
      // Keep the fraction in the integrator, but compare against the browser's rounded coordinate.
      expected = window.scrollY
    }
    if (current !== target) frame = requestAnimationFrame(step)
  }

  function push(event: WheelEvent, delta: number, max: number) {
    const y = window.scrollY
    if (frame !== undefined && y !== expected) return false
    // Preserve fractions lost to viewport rounding across adjacent samples.
    const active = frame !== undefined
    const residual = y === expected && Math.abs(target - y) <= 0.5 && performance.now() - last < 200
    const accumulate = direction * delta > 0 && (active || residual)
    const next = clamp((accumulate ? target : y) + delta, 0, max)
    if (delta > 0 ? y >= max : y <= 0) return false
    event.preventDefault()
    if (!event.defaultPrevented) return false
    if (!active || !accumulate) {
      current = expected = y
      last = performance.now()
    }
    direction = Math.sign(delta)
    target = next
    if (frame === undefined) frame = requestAnimationFrame(step)
    return true
  }
  return { push, stop }
}
