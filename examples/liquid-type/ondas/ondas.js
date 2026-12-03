import { mountLiquidRipple } from '../../../demo/fx/liquid-ripple.js'
import { onMotionChange, prefersReducedMotion } from '../../../dist/index.js'

const stage = document.querySelector('main')
const effect = mountLiquidRipple(stage.querySelector('h1'), stage)
const button = document.querySelector('button')
const hint = document.querySelector('#hint')
const instructions = hint.textContent
function sync() {
  button.hidden = !effect.available || prefersReducedMotion()
  if (!effect.available) hint.textContent = 'A animação precisa de WebGL neste navegador.'
  else hint.textContent = button.hidden ? 'Movimento reduzido ativado.' : instructions
}
sync()
onMotionChange(sync)
stage.addEventListener('webglcontextlost', () => queueMicrotask(sync), true)
button.addEventListener('click', () => effect.ripple())
