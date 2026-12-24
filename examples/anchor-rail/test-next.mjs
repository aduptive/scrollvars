// Run against the production preview. Uses the existing ScrollVars browser harness.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../demo/bench/harness/package.json', import.meta.url))
const { chromium, webkit, devices } = require('playwright')
const base = process.env.RAIL_URL || 'http://127.0.0.1:57420'

async function check(browser, options) {
  const page = await browser.newPage(options)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    window.commits = 0
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, renderers: new Map(),
      inject(renderer) {
        const id = this.renderers.size + 1
        this.renderers.set(id, renderer)
        return id
      },
      onCommitFiberRoot() { window.commits++ },
      onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    }
  })
  await page.goto(base + '/horizontal#s-3')
  await page.waitForFunction(() => window.commits > 0 && document.querySelector('nav [aria-current]')?.hash === '#s-3')

  for (const axis of ['horizontal', 'vertical']) {
    if (axis === 'vertical') await page.locator('header a[href="/vertical"]').click()
    await page.waitForSelector(`nav[data-axis="${axis}"]`)
    await page.locator('#s-2').evaluate(section => section.scrollIntoView())
    await page.waitForFunction(() => document.querySelector('nav [aria-current]')?.hash === '#s-2')
    await page.waitForLoadState('networkidle')
    const before = await page.evaluate(() => window.commits)
    await page.evaluate(async () => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const end = document.querySelector('#s-12').getBoundingClientRect().top + scrollY
      for (let step = 0; step <= 120; step++) {
        const fraction = 1 - Math.abs(step - 60) / 60
        scrollTo(0, Math.round(160 + (end - 160) * fraction))
        await frame()
      }
      await frame()
    })
    assert.equal(await page.evaluate(() => window.commits), before)
    await page.locator('nav a[href="#s-12"]').click()
    await page.waitForFunction(axis => {
      const links = document.querySelectorAll('nav [aria-current="location"]')
      const edge = axis === 'vertical' ? 'top' : 'left'
      const nav = document.querySelector('nav').getBoundingClientRect()
      return links.length === 1 && links[0].hash === '#s-12' && Math.abs(links[0].getBoundingClientRect()[edge] - nav[edge]) < 2
    }, axis)
    console.log(browser.browserType().name(), axis, 'zero scroll commits, last anchor aligned')
  }
  assert.deepEqual(errors, [])
  await page.close()

  const staticPage = await browser.newPage({ ...options, javaScriptEnabled: false })
  for (const axis of ['horizontal', 'vertical']) {
    await staticPage.goto(base + '/' + axis)
    assert.equal(await staticPage.locator('nav a[href^="#"]').count(), 12)
    assert.equal(await staticPage.locator('main section[id]').count(), 12)
    await staticPage.locator('nav a[href="#s-7"]').click()
    assert.equal(new URL(staticPage.url()).hash, '#s-7')
    assert.ok(Math.abs(await staticPage.locator('#s-7').evaluate(el => el.getBoundingClientRect().top)) < 65)
  }
  await staticPage.close()
}

const desktop = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
try { await check(desktop, { viewport: { width: 1280, height: 800 } }) } finally { await desktop.close() }
const mobile = await webkit.launch({ executablePath: process.env.WEBKIT_EXECUTABLE || undefined })
try { await check(mobile, devices['iPhone 13']) } finally { await mobile.close() }
