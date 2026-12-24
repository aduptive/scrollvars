// Run after building ScrollVars. Exercise the public import against real browser layout and WebGL.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { firefox, webkit } from 'playwright'

const script = buildSync({
  stdin: { contents: "export { mountLiquidType } from 'scrollvars/recipes/liquid-type'", resolveDir: process.cwd() },
  bundle: true, format: 'iife', globalName: 'Liquid', write: false,
}).outputFiles[0].text

for (const engine of [webkit, firefox]) {
  const browser = await engine.launch({
    headless: process.env.GL_HEADFUL !== '1',
    ...(engine === firefox && process.env.FIREFOX ? { executablePath: process.env.FIREFOX } : {}),
    ...(engine === webkit && process.env.WEBKIT ? { executablePath: process.env.WEBKIT } : {}),
  })
  try {
    const page = await browser.newPage()
    await page.setContent('<h2 style="width:8em">Text that wraps onto a second line</h2>')
    await page.addScriptTag({ content: script })
    const result = await page.evaluate(async () => {
      const title = document.querySelector('h2')
      const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const first = Liquid.mountLiquidType(title, { refraction: false, blur: true })
      const visible = () => title.querySelector('canvas')?.hidden === false
      const states = [first.available, visible()]
      first.set({ blur: false })
      states.push(!visible())
      first.set({ refraction: true })
      states.push(visible())
      first.set({ blur: true })
      first.set({ refraction: false })
      states.push(visible())
      title.textContent = 'Updated content'
      await nextFrame()
      states.push(visible())
      const second = Liquid.mountLiquidType(title)
      first.destroy()
      states.push(!first.available, second.available, title.querySelectorAll('canvas').length === 1)
      second.destroy()
      second.destroy()
      states.push(!second.available, !title.querySelector('canvas'), !title.style.position)
      const original = HTMLCanvasElement.prototype.getContext
      try {
        HTMLCanvasElement.prototype.getContext = function (type, ...args) {
          return type === 'webgl' ? null : original.call(this, type, ...args)
        }
        const fallback = Liquid.mountLiquidType(title)
        fallback.set({ blur: true })
        fallback.destroy()
        states.push(!fallback.available, !title.querySelector('canvas'), title.textContent === 'Updated content')
      } finally {
        HTMLCanvasElement.prototype.getContext = original
      }
      return states
    })
    assert(result.every(Boolean), engine.name() + ': ' + JSON.stringify(result))
    console.log(engine.name(), 'modes, text replacement, remount, cleanup, WebGL fallback passed')
  } finally {
    await browser.close()
  }
}
