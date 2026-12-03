// Run from the package root after demo:sync.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { firefox, webkit } from 'playwright'

const bundle = buildSync({
  entryPoints: ['demo/fx/liquid-ripple.ts'], bundle: true, format: 'iife',
  globalName: 'Water', write: false,
}).outputFiles[0].text

for (const engine of [webkit, firefox]) {
  const browser = await engine.launch({
    headless: process.env.GL_HEADFUL !== '1',
    executablePath: engine === webkit ? process.env.WEBKIT : process.env.FIREFOX,
  })
  try {
    const page = await browser.newPage()
    await page.setContent('<main style="padding:2rem"><h2>Water surface</h2></main>')
    await page.addScriptTag({ content: bundle })
    await page.evaluate(() => {
      window.draws = 0
      const proto = WebGLRenderingContext.prototype
      const draw = proto.drawArrays
      proto.drawArrays = function (...args) {
        window.draws++
        return draw.apply(this, args)
      }
      window.effect = Water.mountLiquidRipple(document.querySelector('h2'), document.querySelector('main'), Water.waterPresets.reflections)
    })
    await page.waitForFunction(() => window.draws > 2)
    const canvas = page.locator('main > canvas')
    assert(await canvas.isVisible())
    assert.equal(await page.locator('h2').evaluate(el => el.style.webkitTextFillColor), '')
    await page.evaluate(() => window.effect.set({caustics: {speed: 0}}))
    // Include the final frame used to paint new controls.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const frozen = await page.evaluate(() => window.draws)
    await page.waitForTimeout(100)
    assert.equal(await page.evaluate(() => window.draws), frozen)
    await page.evaluate(() => window.effect.set(Water.waterPresets.rings))
    await canvas.waitFor({state: 'hidden'})
    await page.evaluate(() => { window.effect.set({click: {impact: 'stone'}}); window.effect.ripple() })
    await canvas.waitFor({state: 'visible'})
    await page.emulateMedia({reducedMotion: 'reduce'})
    await canvas.waitFor({state: 'hidden'})
    await page.evaluate(() => window.effect.destroy())
    assert.equal(await canvas.count(), 0)
    assert.equal(await page.locator('main').evaluate(el => el.style.position), '')
    console.log(engine.name(), 'ambient light, static light, impact, reduced motion and teardown passed')
  } finally { await browser.close() }
}
