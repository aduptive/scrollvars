# Liquid type

In a Next.js Server Component, import `LiquidType` from `scrollvars/react/liquid-type` and wrap one heading: `<LiquidType blur><h2>Your title</h2></LiquidType>`. A CMS component that renders a heading can be the child. Refraction defaults to on and progressive blur to off. Use `<LiquidType blur refraction={false}>` for blur alone. For a scroll panel, pass its selector as `scrollRoot`. Put a Suspense boundary around `<LiquidType>`, not inside it, so the effect starts only after React hydrates the heading. The client boundary, scroll subscription, WebGL renderer and cleanup live in the package. See `examples/liquid-type/next/app/page.tsx`.

Mount the recipe on an HTML heading after the DOM is ready. It follows the document scroll and paints the effect along the top and bottom 15% of the viewport. Use plain, uniformly styled left-to-right text with a solid background. Both normal wrapping and explicit line breaks work.

```js
import { mountLiquidType } from 'scrollvars/recipes/liquid-type'

const effect = mountLiquidType(document.querySelector('h1'), { blur: true, refraction: true })
```

| Appearance | Options |
| --- | --- |
| Liquid only (default) | `{ refraction: true, blur: false }` |
| Progressive blur only | `{ refraction: false, blur: true }` |
| Both | `{ refraction: true, blur: true }` |
| Native | `{ refraction: false, blur: false }` |

Call `effect.set({ blur: false })` to change a single option and `effect.destroy()` on unmount. The HTML heading remains readable before JavaScript runs and when WebGL is unavailable. Reduced motion turns off the wave and permits blur. The shader blends its final pixels back into native text as the glyphs leave each band.

## Run and measure

Build ScrollVars, serve the repository root and open `/examples/liquid-type/?medir`. Choose **Medir fluidez** and keep the tab visible. The page measures 120 animation-frame intervals per mode after warm-up using the same round trip, then restores the previous controls and scroll position. The display reports p95 in milliseconds.

On 2026-12-03 Andrea ran the reference study in Safari on a physical 2017 MacBook Air. The screenshot showed both controls enabled and a displayed p95 of **18 ms for native text and 18 ms for blur plus refraction**. This was the prototype driving the same shader from ScrollVars 1.22.1. The first texture upload, cold start and the extracted 1.23.0 package were outside that measurement.

## Pointer study

Open `/examples/liquid-type/ondas/` to try a local wake on mouse movement and an expanding radial wave on click or tap. **Gerar onda** plays a wave from the keyboard. The study shares Liquid Type's glyph rasterization and uses the ScrollVars canvas harness. A completed tap starts the wave, so dragging remains available for native scrolling. The canvas pauses after the last wake or ring fades. Reduced motion keeps the HTML heading static.
