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

type Props = React.HTMLAttributes<HTMLHeadingElement> & { as?: 'h1' | 'h2' | 'h3', motion?: LiquidRippleOptions, surfaceSelector?: string }

export function LiquidRipple({ as: Heading = 'h2', motion, children, surfaceSelector, ...props }: Props) {
  const ref = React.useRef<HTMLHeadingElement>(null)
  const handle = React.useRef<ReturnType<typeof mountLiquidRipple> | null>(null)
  React.useEffect(() => {
    if (!ref.current) return
    const surface = surfaceSelector ? ref.current.closest<HTMLElement>(surfaceSelector) : null
    const effect = mountLiquidRipple(ref.current, surface ?? ref.current)
    handle.current = effect
    return () => { handle.current = null; effect.destroy() }
  }, [Heading, surfaceSelector])
  React.useEffect(() => {
    handle.current?.set({
      caustics: { ...rippleDefaults.caustics, ...motion?.caustics },
      hover: { ...rippleDefaults.hover, ...motion?.hover },
      click: { ...rippleDefaults.click, ...motion?.click },
    })
  }, [Heading, surfaceSelector, motion])
  return <Heading {...props} ref={ref}>{children}</Heading>
}
`,
}

const usage = `import { LiquidRipple } from './components/fx/LiquidRipple'

export default function Hero() {
  return <LiquidRipple as="h1" className="hero-title">Move the waters.</LiquidRipple>
}`
const motionFields = [
  { key: 'radius', label: 'Radius', unit: ' px', min: 30, max: 1400, step: 5 },
  { key: 'strength', label: 'Strength', unit: ' px', min: 0, max: 28, step: .5 },
  { key: 'speed', label: 'Speed', unit: '×', min: .1, max: 2.5, step: .05 },
  { key: 'duration', label: 'Duration', unit: ' s', min: .2, max: 12, step: .05 },
]

const lightFields = [
  { key: 'intensity', label: 'Brightness', unit: '', min: 0, max: 1, step: .01 },
  { key: 'scale', label: 'Cell size', unit: ' px', min: 20, max: 420, step: 1 },
  { key: 'speed', label: 'Drift speed', unit: '×', min: 0, max: 3, step: .01 },
  { key: 'sharpness', label: 'Sharpness', unit: '', min: 0, max: 1, step: .01 },
  { key: 'turbulence', label: 'Turbulence', unit: '', min: 0, max: 1, step: .01 },
  { key: 'angle', label: 'Light angle', unit: '°', min: 0, max: 360, step: 1 },
]
function motionGroup(kind, title) {
  const fields = kind === 'caustics' ? lightFields : motionFields
  const sliders = fields.map(({ key, label, unit, min, max, step }) => {
    const id = `ripple-${kind}-${key}`
    return `<div class="ripple-field">
      <label for="${id}">${label}</label><output for="${id}"></output>
      <input type="range" id="${id}" name="${kind}.${key}" data-unit="${unit}" min="${min}" max="${max}" step="${step}">
    </div>`
  })
  const toggle = `<label><input type="checkbox" name="${kind}.enabled"> Enable ${title.toLowerCase()}</label>`
  const impact = '<label>Impact <select name="click.impact"><option value="ring">Circular wave</option><option value="drop">Drop</option><option value="stone">Stone</option></select></label>'
  const color = '<label>Apply light to <select name="caustics.target"><option value="background">Background</option><option value="text">Letters only</option></select></label><label>Light color <input type="color" name="caustics.color"></label>'
  return `<fieldset disabled><legend>${title}</legend>${toggle}${kind === 'click' ? impact : kind === 'caustics' ? color : ''}${sliders.join('')}</fieldset>`
}

export const rippleEffect = {
  slug: 'liquid-ripple', title: 'Liquid Type · Pointer ripples', category: 'Pointer',
  requires: { styles: [], min: '1.22.1' },
  tagline: 'Move through the letters to leave a wake. Click or tap to send a wave outwards.',
  when: 'A hero heading over a solid color, photo or video, with uniformly styled left-to-right text.',
  knobs: 'Choose a water preset or tune caustic light independently of hover and impact. Apply light to the letters or the background. Set the light color, brightness, cell size, speed, sharpness, turbulence and direction. Tune hover and click independently with radius (CSS pixels), strength (pixels), speed (multiplier) and duration (seconds). Pass motion in React or call effect.set({ click: { duration: 4 } }) in vanilla. In vanilla, pass a second element to extend the interactive area.',
  preview: `<style>
.ripple-stage {display:grid;place-items:center;padding:clamp(2rem,7vw,5rem) 1rem;background:#103416;color:#f8fb20;border-radius:1rem;text-align:center}
.ripple-stage h2 {font:900 clamp(2.5rem,9vw,7rem)/.98 system-ui,sans-serif;letter-spacing:-.045em;margin:0;padding:.12em 0;color:inherit}
.ripple-controls {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem;margin:1rem 0}
.ripple-controls fieldset {min-width:0;border:1px solid var(--line);border-radius:.75rem;padding:.5rem 1rem 1rem}
.ripple-controls fieldset > label {display:block;margin:.5rem 0}
.ripple-preset,.ripple-controls details {grid-column:1/-1}
.ripple-controls pre {max-height:15rem;overflow:auto}
.ripple-controls legend {padding:0 .35rem}
.ripple-field {display:grid;grid-template-columns:1fr auto;align-items:center;gap:0 .75rem;margin-top:.45rem}
.ripple-field output {color:var(--muted);font-variant-numeric:tabular-nums}
.ripple-field input {grid-column:1/-1;width:100%;min-height:1.5rem;accent-color:var(--accent)}
</style><div class="ripple-stage"><h2>MOVE THE<br>WATERS.</h2></div>
<form class="ripple-controls" aria-label="Ripple settings">
  <label class="ripple-preset">Water preset <select name="preset" disabled>
    <option value="rings" selected>Ripples only</option><option value="lagoon">Calm lagoon</option><option value="pool">Sunlit pool</option><option value="reflections">Light reflections only</option><option value="custom" disabled>Custom</option>
  </select></label>
  ${motionGroup('caustics', 'Caustic light')}
  ${motionGroup('hover', 'Mouse hover')}
  ${motionGroup('click', 'Click or tap')}
  <details><summary>Water settings (JSON)</summary><pre></pre></details>
</form>
<p><button type="button" id="ripple-trigger" disabled>Send a wave</button> <button type="button" id="ripple-reset" disabled>Reset settings</button></p>
<p><a href="LiquidRipple.tsx" download>Download the React component</a> · <a href="liquid-ripple.ts" download>Download the vanilla TypeScript recipe</a> · <a href="liquid-ripple.js" download>Download browser JavaScript</a></p>
<script type="module">
import { mountLiquidRipple } from './liquid-ripple.js'
import { mountWaterControls } from './water-controls.js'
const stage = document.querySelector('.ripple-stage')
const effect = mountLiquidRipple(stage.querySelector('h2'), stage)
const sync = mountWaterControls(document.querySelector('.ripple-controls'), effect,
  document.getElementById('ripple-trigger'), document.getElementById('ripple-reset'))
window.SV.onMotionChange(sync)
stage.addEventListener('webglcontextlost', () => queueMicrotask(sync), true)
</script>`,
  tailwind: usage.replace('className="hero-title"', 'className="text-6xl font-black"'),
  css: `<!-- Save liquid-ripple.js next to this HTML file. -->
<h1 id="hero-title">Move the waters.</h1>
<script type="module">
import { mountLiquidRipple } from './liquid-ripple.js'
const effect = mountLiquidRipple(document.querySelector('#hero-title'))
// On unmount: effect.destroy()
</script>`,
  react: usage,
}
