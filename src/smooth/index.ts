import { lifetime } from '../core/lifetime.js'
import { onMotionChange, reducedMotion } from '../core/motion.js'
import { createGlide } from './glide.js'
import { eligible, locked, ownsWheel } from './input.js'

export interface SmoothOptions {
  /** Fraction of the remaining distance covered in 1/60 s. Default 0.35, range 0.01–1. */
  lerp?: number
  /** 'discrete' takes whole lines only. 'always' also takes vertical pixels, including trackpads. */
  mode?: 'discrete' | 'always'
  /** Positive distance factor for both units. Default 1. */
  multiplier?: number
  /** CSS pixels per wheel line. Default 16. */
  lineHeight?: number
}

const quiet = 200
let release: (() => void) | undefined

function wheelInput(options: Required<SmoothOptions>, life: ReturnType<typeof lifetime>) {
  let nativeUntil = 0
  let pendingUntil = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const glide = createGlide(options.lerp, () => pendingUntil > 0)

  // Only the passive capture listener needs to see the rest of a native burst.
  function sync() {
    clearTimeout(timer)
    timer = undefined
    window.removeEventListener('wheel', wheel)
    if (life.stopped || reducedMotion()) return
    const remaining = nativeUntil - performance.now()
    if (remaining > 0) timer = setTimeout(sync, Math.ceil(remaining))
    else window.addEventListener('wheel', wheel, { passive: false })
  }

  function native(now: number) {
    glide.stop()
    nativeUntil = now + quiet
    pendingUntil = 0
    if (timer === undefined) sync()
  }

  // A widget may stop propagation before the bubble listener. Keep its burst native.
  function capture(event: WheelEvent) {
    const now = performance.now()
    if (now < Math.max(nativeUntil, pendingUntil) || !eligible(event, options.mode) || reducedMotion()) return native(now)
    if (timer !== undefined) sync()
    pendingUntil = now + quiet
  }

  const wheel = life.guard((event: WheelEvent) => {
    pendingUntil = 0
    const root = document.scrollingElement
    if (event.defaultPrevented || !root || !document.body || locked() || ownsWheel(event)) return native(performance.now())
    const unit = event.deltaMode === 1 ? options.lineHeight : 1
    const delta = event.deltaY * unit * options.multiplier
    const max = root.scrollHeight - document.documentElement.clientHeight
    if (!Number.isFinite(delta) || !glide.push(event, delta, max)) native(performance.now())
  })

  function motion() {
    glide.stop()
    sync()
  }
  life.defer(() => { clearTimeout(timer); window.removeEventListener('wheel', wheel) })
  life.defer(onMotionChange(motion))
  return { capture, stop: glide.stop, sync }
}

/** Ease real vertical page scrolling. Mount once per page and call the returned function on cleanup. */
export function smoothScroll(options: SmoothOptions = {}): () => void {
  const { lerp = 0.35, mode = 'discrete', multiplier = 1, lineHeight = 16 } = options
  if (mode !== 'discrete' && mode !== 'always') throw new RangeError('mode must be discrete or always')
  for (const [name, value] of Object.entries({ multiplier, lineHeight })) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(name + ' must be finite and positive')
  }
  if (!Number.isFinite(lerp) || lerp < 0.01 || lerp > 1) throw new RangeError('lerp must be between 0.01 and 1')
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  release?.()
  const life = lifetime()
  life.setup(() => {
    life.defer(() => { release = undefined })
    const input = wheelInput({ lerp, mode, multiplier, lineHeight }, life)
    life.defer(input.stop)
    const listen = (name: string, handler: EventListener) => {
      window.addEventListener(name, handler, { capture: true, passive: true })
      life.defer(() => window.removeEventListener(name, handler, { capture: true }))
    }
    for (const name of ['pointerdown', 'touchstart', 'keydown', 'click', 'hashchange', 'popstate',
      'pagehide', 'blur', 'visibilitychange']) listen(name, input.stop)
    listen('wheel', life.guard(input.capture) as EventListener)
    input.sync()
  })
  release = life.stop
  return life.stop
}
