import { mountLiquidType } from '../../dist/recipes/liquid-type.js'
import { onMotionChange, prefersReducedMotion } from '../../dist/index.js'

const effect = mountLiquidType(document.querySelector('.scene h1'))
const refraction = document.querySelector('#refraction')
const blur = document.querySelector('#blur')

function updateControls() {
  blur.hidden = !effect.available
  refraction.hidden = !effect.available || prefersReducedMotion()
}
for (const [control, option] of [[refraction, 'refraction'], [blur, 'blur']]) {
  control.addEventListener('click', () => {
    const enabled = control.getAttribute('aria-pressed') !== 'true'
    effect.set({ [option]: enabled })
    control.setAttribute('aria-pressed', String(enabled))
  })
}
updateControls()
onMotionChange(updateControls)
document.querySelector('.scene').addEventListener('webglcontextlost', () => queueMicrotask(updateControls), true)
