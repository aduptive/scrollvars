import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

// Serve only the committed static demo. The same test works in offline CI.
export async function checkPlayground(browser) {
  const page = await browser.newPage()
  const errors = []
  let reference = false
  const base = 'https://example.test/smooth/'
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const file = route.request().url().slice(base.length) || 'index.html'
    if (!/^[\w.-]+\.(html|js|css|svg)$/.test(file)) return route.abort()
    if (file.startsWith('lenis-')) reference = true
    const path = fileURLToPath(new URL('../../smooth/' + file, import.meta.url))
    await route.fulfill({ path })
  })
  try {
    await page.goto(base)
    await page.locator('form').waitFor()
    assert.equal(reference, false)
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await page.waitForFunction(w => innerWidth === w, width)
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
    for (const mode of ['always', 'native', 'discrete', 'lenis', 'always']) {
      await page.selectOption('#mode', mode)
      await page.waitForFunction(() => !document.querySelector('#status').textContent.includes('Loading'))
      const taken = await page.evaluate(() => !document.querySelector('.type').dispatchEvent(
        new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })))
      assert.equal(taken, ['always', 'lenis'].includes(mode), mode)
    }
    assert.equal(reference, true)
    await page.locator('#lerp').press('ArrowRight')
    assert.equal(await page.locator('output').first().innerText(), '0.11')
    await page.evaluate(() => scrollTo(0, innerHeight * 1.65))
    await page.waitForFunction(() => parseFloat(document.querySelector('.pass').style.getPropertyValue('--sv-pin')) > 0.2)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForFunction(() => document.querySelector('#lerp').disabled)
    assert.deepEqual(errors, [])
  } finally { await page.close() }
}
