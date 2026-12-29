// Opens the envelope and Glass comparison studies in real browsers.
// ENGINES=chromium,firefox,webkit selects engines; SHOTS=<dir> saves screenshots.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as playwright from 'playwright'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' }
const server = createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'http://local').pathname))
  try {
    const body = await readFile(join(root, path.endsWith('/') ? path + 'index.html' : path))
    response.setHeader('content-type', types[extname(path) || '.html'] ?? 'application/octet-stream')
    response.end(body)
  } catch {
    response.writeHead(404).end()
  }
}).listen(0, '127.0.0.1')
await new Promise(resolve => server.once('listening', resolve))
const base = 'http://127.0.0.1:' + server.address().port + '/examples/'

async function open(browser, path, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, ...options })
  const page = await context.newPage()
  page.problems = []
  page.on('pageerror', error => page.problems.push(error.message))
  page.on('response', response => { if (response.status() >= 400) page.problems.push(response.status() + ' ' + response.url()) })
  await page.goto(base + path)
  return page
}
async function close(page, name) {
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '.png') })
  assert.deepEqual(page.problems, [], name)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' overflows sideways')
  await page.context().close()
}
const opening = page => page.evaluate(() => Number(getComputedStyle(document.querySelector('.envelope')).getPropertyValue('--opening')))
const waitOpening = (page, value) => page.waitForFunction(
  value => Math.abs(getComputedStyle(document.querySelector('.envelope')).getPropertyValue('--opening') - value) < .01, value)

async function envelope(browser, name) {
  let page = await open(browser, 'envelope/')
  const button = page.locator('.open')
  assert.equal(await opening(page), 0)
  assert(await page.evaluate(() => document.querySelector('#convite').inert))
  await button.focus()
  await page.keyboard.press('Enter')
  await waitOpening(page, 1)
  assert.equal(await button.getAttribute('aria-expanded'), 'true')
  assert(await page.evaluate(() => !document.querySelector('#convite').inert))
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '-envelope-open.png') })
  await button.click()
  await waitOpening(page, 0)
  await close(page, name + '-envelope-closed')

  page = await open(browser, 'envelope/?modo=rolagem', { viewport: { width: 390, height: 844 } })
  await waitOpening(page, 0)
  await page.evaluate(() => scrollTo(0, (document.documentElement.scrollHeight - innerHeight) / 2))
  await page.waitForFunction(() => { const value = Number(getComputedStyle(document.querySelector('.envelope')).getPropertyValue('--opening')); return value > .3 && value < .7 })
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, name + '-envelope-scroll-half.png') })
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await waitOpening(page, 1)
  await close(page, name + '-envelope-scroll-end')

  const short = { viewport: { width: 568, height: 320 } }
  for (const [label, options, query = ''] of [
    ['reduced', { reducedMotion: 'reduce' }], ['nojs', { javaScriptEnabled: false }],
    ['short', short], ['short-scroll', short, '?modo=rolagem'], ['short-wide', { viewport: { width: 1100, height: 400 } }],
    ['short-reduced', { ...short, reducedMotion: 'reduce' }], ['short-nojs', { ...short, javaScriptEnabled: false }],
  ]) {
    page = await open(browser, 'envelope/' + query, options)
    assert(await page.locator('h1').isVisible(), label)
    assert(!await page.locator('.flap').isVisible() && !await page.locator('.open').isVisible(), label)
    assert(await page.evaluate(() => !document.querySelector('#convite').inert), label)
    // The whole letter must fit inside the envelope, which clips, and the page must scroll to it.
    const [paper, box] = [await page.locator('.paper').boundingBox(), await page.locator('.envelope').boundingBox()]
    assert(paper.y >= box.y && paper.y + paper.height <= box.y + box.height, label + ' clips the letter')
    await page.locator('.date').scrollIntoViewIfNeeded()
    const date = await page.locator('.date').boundingBox()
    assert(date.y >= 0 && date.y + date.height <= page.viewportSize().height, label + ' cannot reach the date')
    assert(await page.evaluate(() => document.documentElement.scrollHeight <= Math.max(innerHeight, document.querySelector('.desk').offsetHeight)), label + ' leaves empty scroll')
    await close(page, name + '-envelope-' + label)
  }
}

async function glass(browser, name) {
  // A slider moved while the images decode must still place both lenses.
  let page = await open(browser, 'glass-comparison/')
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this)
      const slider = document.querySelector('#position')
      slider.value = 15
      slider.dispatchEvent(new Event('input'))
    }
  })
  await page.reload()
  await page.waitForFunction(() => document.querySelector('#gl-info').textContent.includes('refração'))
  await page.waitForTimeout(200)
  const early = await page.locator('#gl canvas').screenshot()
  await page.locator('#position').fill('0')
  await page.locator('#position').fill('15')
  await page.waitForTimeout(200)
  assert(early.equals(await page.locator('#gl canvas').screenshot()), 'WebGL lens ignored the early slider position')
  await page.context().close()

  page = await open(browser, 'glass-comparison/')
  await page.waitForFunction(() => document.querySelector('#gl-info').textContent !== 'Carregando WebGL…')
  assert.match(await page.locator('#gl-info').textContent(), /refração/, name + ' needs WebGL')
  const svg = await page.evaluate(() => document.querySelector('.lens').classList.contains('svg'))
  assert.equal(svg, name === 'chromium')
  assert(await page.evaluate(() => [...document.images].every(image => image.naturalWidth === 1600)))
  // The painted canvas must differ from the plain scene and follow the slider.
  const canvas = page.locator('#gl canvas')
  const before = await canvas.screenshot()
  await page.evaluate(() => { document.querySelector('#gl canvas').style.visibility = 'hidden' })
  assert(!before.equals(await page.locator('#gl .scene').screenshot()), 'lens is not painted')
  await page.evaluate(() => { document.querySelector('#gl canvas').style.visibility = '' })
  await page.locator('#position').fill('15')
  await page.waitForTimeout(200)
  const moved = await canvas.screenshot()
  assert(!before.equals(moved), 'lens did not move')
  assert.match(await page.locator('.lens').getAttribute('style'), /translateX\(27\.7/)
  await page.locator('#run').click()
  await page.locator('table').waitFor({ state: 'visible', timeout: 60000 })
  assert.equal(await page.locator('tbody tr').count(), 2)
  assert(await page.evaluate(() => [...document.querySelectorAll('tbody tr')].every(row => Number(row.cells[1].textContent) > 0)))
  await page.locator('#run').click()
  await page.locator('#stop').click()
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Medição interrompida'))
  assert(await page.locator('#run').isEnabled() && await page.locator('#gl').isVisible() && await page.locator('#article').isVisible())
  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForTimeout(300)
  assert(moved.equals(await canvas.screenshot()), 'WebGL lens did not return to the slider position')
  await close(page, name + '-glass')

  page = await open(browser, 'glass-comparison/', { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  await page.waitForFunction(() => document.querySelector('#gl-info').textContent.includes('refração'))
  assert(await page.locator('#run').isDisabled() && await page.locator('#position').isDisabled())
  await close(page, name + '-glass-mobile-reduced')
}

try {
  for (const name of (process.env.ENGINES ?? 'chromium,firefox,webkit').split(',')) {
    const browser = await playwright[name].launch()
    try {
      await envelope(browser, name)
      await glass(browser, name)
      console.log(name, browser.version(), 'envelope and Glass comparison passed')
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
