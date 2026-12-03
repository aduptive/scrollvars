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
      const upload = proto.uniform3fv
      proto.uniform3fv = function (location, values) {
        window.waveAges = Array.from(values).filter((age, index) => index > 2 && index % 3 === 2 && age >= 0)
        return upload.apply(this, arguments)
      }
      const draw = proto.drawArrays
      proto.drawArrays = function (...args) {
        window.draws++
        const result = draw.apply(this, args)
        if (window.captureMask) {
          const pixels = new Uint8Array(this.drawingBufferWidth * this.drawingBufferHeight * 4)
          this.readPixels(0, 0, this.drawingBufferWidth, this.drawingBufferHeight, this.RGBA, this.UNSIGNED_BYTE, pixels)
          window.coverage = pixels.filter((value, index) => index % 4 === 3 && value > 0).length
          window.captureMask = false
        }
        return result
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
    async function coveredPixels(target) {
      await page.evaluate(target => {
        window.captureMask = true
        window.effect.set({caustics: {target}})
      }, target)
      await page.waitForFunction(() => !window.captureMask)
      return page.evaluate(() => window.coverage)
    }
    const text = await coveredPixels('text')
    const background = await coveredPixels('background')
    assert(text > 0 && background > text * 2, 'text and background light must use different masks')
    await page.evaluate(() => window.effect.set(Water.waterPresets.rings))
    await canvas.waitFor({state: 'hidden'})
    await page.evaluate(() => { window.effect.set({click: {impact: 'stone'}}); window.effect.ripple() })
    await canvas.waitFor({state: 'visible'})
    await page.waitForFunction(() => window.waveAges[0] > .12)
    await page.evaluate(() => {
      for (let i = 0; i < 7; i++) window.effect.ripple()
    })
    await page.waitForFunction(() => window.waveAges.length === 8)
    const ages = await page.evaluate(() => window.waveAges)
    assert(ages[0] - ages[7] > .1, 'later impacts must preserve the first wave')
    await page.emulateMedia({reducedMotion: 'reduce'})
    await canvas.waitFor({state: 'hidden'})
    await page.evaluate(() => window.effect.destroy())
    assert.equal(await canvas.count(), 0)
    assert.equal(await page.locator('main').evaluate(el => el.style.position), '')
    console.log(engine.name(), 'ambient light, static light, impact, reduced motion and teardown passed')
  } finally { await browser.close() }
}
