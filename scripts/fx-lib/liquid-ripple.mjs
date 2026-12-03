import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const painter = read('../../src/recipes/paint-text.ts').replace('export function paintText', 'function paintText')
export const rippleSource = read('./liquid-ripple.ts').replace(
  "import { paintText } from '../../src/recipes/paint-text.js'", () => painter
)
export const rippleComponent = {
  file: 'LiquidRipple.tsx',
  content: `'use client'
import * as React from 'react'

${rippleSource.replace('export function mountLiquidRipple', 'function mountLiquidRipple')}

type Props = React.HTMLAttributes<HTMLHeadingElement> & { as?: 'h1' | 'h2' | 'h3', motion?: LiquidRippleOptions }

export function LiquidRipple({ as: Heading = 'h2', motion, children, ...props }: Props) {
  const ref = React.useRef<HTMLHeadingElement>(null)
  const handle = React.useRef<ReturnType<typeof mountLiquidRipple> | null>(null)
  React.useEffect(() => {
    if (!ref.current) return
    const effect = mountLiquidRipple(ref.current)
    handle.current = effect
    return () => { handle.current = null; effect.destroy() }
  }, [Heading])
  React.useEffect(() => {
    handle.current?.set({
      hover: { ...rippleDefaults.hover, ...motion?.hover },
      click: { ...rippleDefaults.click, ...motion?.click },
    })
  }, [Heading, motion])
  return <Heading {...props} ref={ref}>{children}</Heading>
}
`,
}

const usage = `import { LiquidRipple } from './components/fx/LiquidRipple'

export default function Hero() {
  return <LiquidRipple as="h1" className="hero-title">Move the waters.</LiquidRipple>
}`
export const rippleEffect = {
  slug: 'liquid-ripple', title: 'Liquid Type · Pointer ripples', category: 'Pointer',
  requires: { styles: [], min: '1.22.1' },
  tagline: 'Move through the letters to leave a wake. Click or tap to send a wave outwards.',
  when: 'A hero heading over a solid color, photo or video, with uniformly styled left-to-right text.',
  knobs: 'Tune hover and click independently with radius (CSS pixels), strength (pixels), speed (multiplier) and duration (seconds). Pass motion in React or call effect.set({ click: { duration: 4 } }) in vanilla. In vanilla, pass a second element to extend the interactive area.',
  preview: `<style>
.ripple-stage {display:grid;place-items:center;padding:clamp(2rem,7vw,5rem) 1rem;background:#103416;color:#f8fb20;border-radius:1rem;text-align:center}
.ripple-stage h2 {font:900 clamp(2.5rem,9vw,7rem)/.98 system-ui,sans-serif;letter-spacing:-.045em;margin:0;padding:.12em 0;color:inherit}
</style><div class="ripple-stage"><h2>MOVE THE<br>WATERS.</h2></div>
<p><button type="button" id="ripple-trigger" hidden>Send a wave</button></p>
<p><a href="LiquidRipple.tsx" download>Download the React component</a> · <a href="liquid-ripple.ts" download>Download the vanilla TypeScript recipe</a></p>
<script type="module">
import { mountLiquidRipple } from './liquid-ripple.js'
const stage = document.querySelector('.ripple-stage')
const effect = mountLiquidRipple(stage.querySelector('h2'), stage)
const trigger = document.getElementById('ripple-trigger')
function sync() { trigger.hidden = !effect.available || window.SV.prefersReducedMotion() }
sync()
window.SV.onMotionChange(sync)
stage.addEventListener('webglcontextlost', () => queueMicrotask(sync), true)
trigger.addEventListener('click', () => effect.ripple())
</script>`,
  tailwind: usage.replace('className="hero-title"', 'className="text-6xl font-black"'),
  css: `<!-- Download liquid-ripple.ts alongside your app entry. Install scrollvars@1.22.1. -->
<h1 id="hero-title">Move the waters.</h1>
<script type="module">
import { mountLiquidRipple } from './liquid-ripple'
const effect = mountLiquidRipple(document.querySelector('#hero-title'))
// On unmount: effect.destroy()
</script>`,
  react: usage,
}
