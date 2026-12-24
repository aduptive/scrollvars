// Run after building ScrollVars. Mount the public React wrapper in real browsers with WebGL.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { chromium, webkit } from 'playwright'

const script = buildSync({
  stdin: {
    contents: `
      import { createElement as h } from 'react'
      import { createRoot } from 'react-dom/client'
      import { flushSync } from 'react-dom'
      import { LiquidType } from 'scrollvars/react/liquid-type'
      export function render(container, props) {
        const root = createRoot(container)
        const update = next => flushSync(() => root.render(h(LiquidType, next.wrapper, h('h2', { key: next.key }, next.text))))
        update(props)
        return { update, unmount: () => flushSync(() => root.unmount()) }
      }`,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'iife', globalName: 'Liquid', write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
}).outputFiles[0].text

const engines = process.env.LIQUID_ENGINES ? process.env.LIQUID_ENGINES.split(',') : ['chromium', 'webkit']
for (const engine of engines.map(name => ({ chromium, webkit })[name])) {
  const browser = await engine.launch({
    headless: process.env.GL_HEADFUL !== '1',
    ...(engine === webkit && process.env.WEBKIT ? { executablePath: process.env.WEBKIT } : {}),
  })
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setContent(`
      <div class="panel" style="height:300px;overflow:auto;margin-top:2000px">
        <div style="height:600px"></div><div id="app"></div><div style="height:900px"></div>
      </div>`)
    await page.addScriptTag({ content: script })
    const result = await page.evaluate(async () => {
      const app = document.getElementById('app')
      const panel = document.querySelector('.panel')
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const canvases = () => app.querySelectorAll('canvas').length
      const wrapper = { blur: true, scrollRoot: '.panel' }
      const view = Liquid.render(app, { wrapper, key: 'a', text: 'First title' })
      await frame()
      const first = app.querySelector('h2')
      const states = { mounted: !!first.querySelector('canvas'), positioned: first.style.position === 'relative' }
      panel.scrollTop = 500
      await frame()
      view.update({ wrapper: { ...wrapper, refraction: false }, key: 'a', text: 'First title' })
      await frame()
      states.singleCanvas = canvases() === 1
      view.update({ wrapper, key: 'b', text: 'Replaced title' })
      await frame()
      const second = app.querySelector('h2')
      states.remounted = second !== first && !!second.querySelector('canvas') && canvases() === 1
      view.unmount()
      await frame()
      states.cleaned = canvases() === 0 && !app.querySelector('h2')
      return states
    })
    assert.deepEqual(errors, [], engine.name() + ' page errors')
    assert(Object.values(result).every(Boolean), engine.name() + ': ' + JSON.stringify(result))
    console.log(engine.name(), 'React mount, scroll panel, option update, heading replacement, unmount passed')
  } finally {
    await browser.close()
  }
}
