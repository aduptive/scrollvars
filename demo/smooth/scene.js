import { onMotionChange, prefersReducedMotion, track } from 'scrollvars'
import { smoothScroll } from 'scrollvars/smooth'

const form = document.querySelector('form')
const mode = form.querySelector('#mode')
const lerp = form.querySelector('#lerp')
const distance = form.querySelector('#distance')
const status = form.querySelector('#status')
let cleanup
let revision = 0

function report(value) {
  if (status.textContent !== value) status.textContent = value
}

async function configure() {
  const id = ++revision
  cleanup?.()
  cleanup = undefined
  const reduced = prefersReducedMotion()
  const native = mode.value === 'native'
  lerp.disabled = distance.disabled = reduced || native
  lerp.previousElementSibling.value = lerp.valueAsNumber.toFixed(2)
  distance.previousElementSibling.value = distance.valueAsNumber.toFixed(1) + '×'
  if (reduced) return report('Reduced motion · Native')
  report('Scroll to test')
  if (native) return
  const options = { lerp: lerp.valueAsNumber, multiplier: distance.valueAsNumber }
  if (mode.value !== 'lenis') {
    cleanup = smoothScroll({ ...options, mode: mode.value })
    return
  }
  report('Loading Lenis')
  try {
    const { default: Lenis } = await import('./lenis-1.3.30.js')
    if (revision !== id) return
    const engine = new Lenis({
      lerp: options.lerp, wheelMultiplier: options.multiplier,
      autoRaf: true, allowNestedScroll: true, stopInertiaOnNavigate: true,
      prevent: node => node.hasAttribute('data-sv-native'),
    })
    cleanup = () => engine.destroy()
    report('Scroll to test')
  } catch {
    if (revision === id) report('Lenis unavailable · Native')
  }
}

track(document.querySelector('.sky'), { travel: true, view: false })
track(document.querySelector('.pass'), { pin: true, view: false })
form.addEventListener('input', configure)
form.addEventListener('submit', event => event.preventDefault())
onMotionChange(configure)
form.hidden = false
configure()
window.addEventListener('wheel', event => {
  if (prefersReducedMotion() || form.contains(event.target) || (mode.value === 'lenis' && !cleanup)) return
  const id = revision
  const unit = ['Pixels', 'Lines', 'Pages'][event.deltaMode]
  // Let the current engine handle the event before reading cancellation.
  requestAnimationFrame(() => {
    if (id === revision) report(unit + (event.defaultPrevented ? ' · Eased' : ' · Native'))
  })
}, { passive: true })
