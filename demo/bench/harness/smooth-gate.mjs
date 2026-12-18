import { checkPlayground } from './smooth-playground.mjs'
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { chromium, firefox, webkit } from 'playwright'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const script = buildSync({
  stdin: {
    contents: "export { smoothScroll } from 'scrollvars/smooth'; export { setMotion, track, prefersReducedMotion } from 'scrollvars'",
    resolveDir: root,
  },
  bundle: true, format: 'iife', globalName: 'sv', write: false,
}).outputFiles[0].text

async function setup(page) {
  await page.setContent(`<!doctype html>
    <style>
      html { line-height: 16px; scroll-behavior: smooth }
      body { height: 5000px; margin: 0 }
      #panel { height: 100px; width: 200px; overflow: auto; position: fixed; top: 0 }
      #panel div { height: 1200px }
      a { position: fixed; right: 0; top: 0 }
      #end { margin-top: 2400px }
    </style>
    <div id="panel"><div></div></div><a href="#end">Jump</a>
    <div id="item">Tracked</div><div id="end">Destination</div>`)
  await page.addScriptTag({ content: script })
  await page.evaluate(() => {
    window.mount = () => sv.smoothScroll()
    window.line = (target = document.body, props = {}) => !target.dispatchEvent(new WheelEvent('wheel', {
      deltaMode: 1, deltaY: 6, bubbles: true, cancelable: true, composed: true, ...props,
    }))
    window.frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(scrollY)))
    sv.track(document.querySelector('#item'), { travel: true })
    mount()
  })
}

async function checkTravel(page) {
  const path = await page.evaluate(async () => {
    const item = document.querySelector('#item')
    await frame()
    const travel = () => item.style.getPropertyValue('--sv-t')
    const before = travel()
    const taken = line()
    const samples = []
    for (let i = 0; i < 40 && scrollY < 96; i++) samples.push(await frame())
    await frame()
    return { taken, samples, tracked: before !== travel() }
  })
  assert.ok(path.taken && path.tracked, JSON.stringify(path))
  assert.ok(path.samples.some(y => y > 0 && y < 96))
  assert.equal(path.samples.at(-1), 96)
}

async function checkOwnership(page) {
  const rejected = await page.evaluate(() => {
    const check = (...args) => { mount(); return line(...args) }
    const widget = document.createElement('div')
    widget.dataset.svNative = ''
    document.body.append(widget)
    const child = widget.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'))
    const panel = document.querySelector('#panel')
    const cases = [check(panel.firstChild), check(child), check(document.body, { cancelable: false }),
      check(document.body, { ctrlKey: true }), check(document.body, { deltaMode: 0, deltaY: 120 }), line()]
    panel.scrollTop = 1100
    cases.push(check(panel))
    panel.scrollTop = 0
    document.body.style.overflow = 'hidden'
    cases.push(check())
    document.body.style.overflow = ''
    sv.setMotion('reduce')
    cases.push(check())
    sv.setMotion('auto')
    mount()
    return cases
  })
  assert.ok(rejected.every(value => !value), JSON.stringify(rejected))
  const claimed = await page.evaluate(async () => {
    const y = scrollY
    const widget = document.querySelector('#panel')
    const taken = line()
    widget.addEventListener('wheel', e => e.stopPropagation(), { once: true })
    line(widget)
    await frame()
    const resumed = line()
    const firstMoved = y !== scrollY
    mount()
    document.body.addEventListener('wheel', e => e.preventDefault(), { once: true, passive: false })
    line()
    await frame()
    return { taken, resumed, moved: firstMoved || y !== scrollY }
  })
  assert.deepEqual(claimed, { taken: true, resumed: false, moved: false })
}

async function checkMotion(page) {
  const interrupted = await page.evaluate(async () => {
    mount()
    if (!line()) return false
    await frame()
    sv.setMotion('reduce')
    const y = scrollY
    await frame()
    sv.setMotion('auto')
    return scrollY === y
  })
  assert.ok(interrupted)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForFunction(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  await page.evaluate(() => frame())
  assert.equal(await page.evaluate(() => line()), false)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.waitForFunction(() => !sv.prefersReducedMotion())
  await page.evaluate(() => { mount(); document.documentElement.style.scrollBehavior = 'auto' })
}

async function checkPixels(page) {
  const result = await page.evaluate(async () => {
    sv.smoothScroll({ mode: 'always', lerp: 0.15, multiplier: 1.5 })
    const send = (deltaY, target) => line(target, { deltaMode: 0, deltaY })
    const start = scrollY
    const taken = send(120)
    for (let i = 0; i < 10 && scrollY === start; i++) await frame()
    const peak = scrollY
    const reversed = send(-60)
    for (let i = 0; i < 10 && scrollY === peak; i++) await frame()
    const end = scrollY
    const panel = send(100, document.querySelector('#panel'))
    await frame()
    return { taken, reversed, start, peak, end, panel, settled: scrollY }
  })
  assert.ok(result.taken && result.reversed && !result.panel, JSON.stringify(result))
  assert.ok(result.start < result.peak && result.peak < result.start + 180 && result.end < result.peak)
  assert.equal(result.end, result.settled)
  await page.evaluate(() => mount())
}

async function checkNative(page) {
  await page.mouse.move(50, 50)
  const y = await page.evaluate(() => scrollY)
  await page.mouse.wheel(0, 100)
  await page.waitForFunction(() => document.querySelector('#panel').scrollTop > 0)
  assert.equal(await page.evaluate(() => scrollY), y)
  await page.mouse.move(450, 300)
  await page.mouse.wheel(0, 100)
  await page.waitForFunction(start => scrollY > start, y)
  await page.evaluate(() => {
    const start = scrollY
    window.keyboardDone = false
    // The native compositor can pause for several frames before its last delta.
    document.addEventListener('scrollend', function settled() {
      if (scrollY < start + 200) return
      document.removeEventListener('scrollend', settled)
      window.keyboardDone = true
    })
  })
  await page.keyboard.press('PageDown')
  await page.waitForFunction(() => keyboardDone)
  assert.equal(await page.evaluate(() => { mount(); return line() }), true)
  await page.locator('a').click()
  await checkDestination(page)
}

async function checkDestination(page) {
  await page.waitForFunction(() => location.hash === '#end' && document.querySelector('#end').getBoundingClientRect().top === 0)
  const positions = await page.evaluate(async () => {
    const samples = []
    for (let i = 0; i < 5; i++) {
      await frame()
      samples.push(document.querySelector('#end').getBoundingClientRect().top)
    }
    return samples
  })
  assert.deepEqual(positions, [0, 0, 0, 0, 0])
}

async function checkAnchorDuringGlide(page) {
  // Trigger the link at a known intermediate position. A remote click may
  // otherwise land before the first write or after the glide has finished.
  await page.evaluate(() => {
    history.replaceState(null, '', 'about:blank')
    scrollTo({ top: 0, behavior: 'instant' })
    sv.smoothScroll({ lerp: 0.05 })
  })
  const result = await page.evaluate(async () => {
    const taken = line(document.body, { deltaY: 40 })
    for (let i = 0; i < 10 && scrollY === 0 && taken; i++) await frame()
    const atClick = scrollY
    const original = window.scrollTo
    window.lateWrites = 0
    window.scrollTo = (...args) => { window.lateWrites++; original(...args) }
    document.querySelector('a').click()
    return { taken, atClick }
  })
  assert.ok(result.taken && result.atClick > 0 && result.atClick < 640, JSON.stringify(result))
  await checkDestination(page)
  assert.equal(await page.evaluate(() => lateWrites), 0)
}

const engines = { chromium, firefox, webkit }
for (const name of process.env.BROWSERS?.split(',') ?? Object.keys(engines)) {
  const browser = await engines[name].launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await setup(page)
    await checkTravel(page)
    await checkOwnership(page)
    await checkMotion(page)
    await checkPixels(page)
    await checkNative(page)
    await checkAnchorDuringGlide(page)
    assert.deepEqual(errors, [])
    await checkPlayground(browser)
    console.log(name, browser.version(), 'smooth passed')
  } finally { await browser.close() }
}
