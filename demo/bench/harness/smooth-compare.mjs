// Run after npm run build. Supply a local Lenis 1.3.30 ESM entry as argv[2].
// Optional argv[3] points to a previously built dist for the unchanged-core check.
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { resolve } from 'node:path'
import { buildSync } from 'esbuild'
import { chromium } from 'playwright'

const lenis = JSON.stringify(resolve(process.argv[2]))
const smooth = "export { smoothScroll } from 'scrollvars/smooth'"
const core = "export { track } from 'scrollvars'"
const other = `export { default as Lenis } from ${lenis}`
function build(contents, format = 'esm') {
  return buildSync({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true, write: false, minify: true, target: 'es2020', format,
    globalName: format === 'iife' ? 'lib' : undefined,
  }).outputFiles[0].contents
}

function sizes() {
  const entries = { core, smooth, lenis: other, withSmooth: core + ';' + smooth, withLenis: core + ';' + other }
  if (process.argv[3]) {
    const path = JSON.stringify(resolve(process.argv[3], 'index.js'))
    assert.deepEqual(build(core), build(`export { track } from ${path}`))
  }
  return Object.fromEntries(Object.entries(entries).map(([key, src]) => {
    const bytes = build(src)
    return [key, [bytes.length, gzipSync(bytes, { level: 9 }).length]]
  }))
}

function mount({ mode, lerp }) {
  lib.track(document.querySelector('main'), { travel: true })
  if (mode === 'always') return void lib.smoothScroll({ mode, lerp })
  if (mode === 'smooth') return void lib.smoothScroll({ lerp })
  if (mode !== 'lenis') return
  const engine = new lib.Lenis({
    lerp, autoRaf: true, allowNestedScroll: true, stopInertiaOnNavigate: true,
    virtualScroll({ event, deltaX, deltaY }) {
      if (event.type !== 'wheel' || !event.cancelable || event.defaultPrevented) return false
      if (event.ctrlKey || event.shiftKey || Math.abs(deltaX) >= Math.abs(deltaY)) return false
      if (engine.isScrolling === 'smooth' && engine.velocity * deltaY < 0) engine.reset()
      return engine.isScrolling === 'smooth' || Math.abs(deltaY) >= 40
    },
  })
}

async function fixture(browser, mode, simulated) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  await page.setContent('<!doctype html><body style="height:6000px;line-height:16px"><main style="height:5500px"><div style="position:sticky;top:0;transform:translateY(calc(var(--sv-t,0)*80px))">Wheel test</div></main></body>')
  await page.addScriptTag({ content: new TextDecoder().decode(build(core + ';' + smooth + ';' + other, 'iife')) })
  await page.evaluate(sim => {
    scrollTo(0, 1000)
    if (!sim) return
    let id = 0
    const queue = new Map()
    window.now = 1000
    performance.now = () => now
    window.requestAnimationFrame = fn => { queue.set(++id, fn); return id }
    window.cancelAnimationFrame = key => queue.delete(key)
    window.tick = ms => {
      now += ms
      for (const [key, fn] of [...queue]) { queue.delete(key); fn(now) }
      return scrollY
    }
  }, simulated)
  await page.evaluate(mount, { mode, lerp: simulated ? 0.35 : 0.1 })
  if (!simulated) await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  return page
}

async function lines(browser, mode, hz) {
  const page = await fixture(browser, mode, true)
  try {
    return await page.evaluate(rate => {
      const send = deltaY => !document.body.dispatchEvent(new WheelEvent('wheel', {
        deltaY, deltaMode: 1, bubbles: true, cancelable: true,
      }))
      tick(1000 / rate)
      const down = send(6)
      const y = () => tick(1000 / rate)
      const first = y()
      for (let i = 1; i < rate / 20; i++) y()
      const before = scrollY
      const up = send(-6)
      const reverse = y()
      for (let i = 1; i < rate / 2; i++) y()
      return { rate, down, up, first, before, reverse, end: scrollY }
    }, hz)
  } finally { await page.close() }
}

// Only browser-generated input has a native default action. These wheels report pixels.
async function pixels(browser, mode) {
  const page = await fixture(browser, mode, false)
  try {
    const session = await page.context().newCDPSession(page)
    await session.send('Performance.enable')
    const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
    const start = await metrics()
    await page.evaluate(() => {
      window.events = []
      window.frames = []
      window.addEventListener('wheel', event => {
        events.push({ at: performance.now(), unit: event.deltaMode, taken: event.defaultPrevented, y: scrollY })
      }, { passive: true })
      function sample() { frames.push([performance.now(), scrollY]); requestAnimationFrame(sample) }
      sample()
    })
    // A sustained burst in both directions. Include the whole response to the reversal.
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 120)
    await page.waitForFunction(() => frames.some(f => f[1] > 1000) && events.length === 12)
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -120)
    await page.waitForFunction(() => events.length >= 24 && performance.now() > events[23].at + 120)
    const end = await metrics()
    const timing = await page.evaluate(() => {
      const gaps = frames.slice(1).map(([t], i) => t - frames[i][0]).sort((a, b) => a - b)
      const down = events[0], up = events[12]
      const peak = Math.max(...frames.filter(f => f[0] <= up.at).map(f => f[1]), up.y)
      const active = frames.filter(([t]) => t >= down.at && t <= events[23].at)
      const duration = active.at(-1)[0] - active[0][0]
      return { unit: down.unit, taken: events.filter(e => e.taken).length,
        fps: 1000 * (active.length - 1) / duration, slow: gaps.filter(g => g > 25).length,
        latency: frames.find(f => f[1] > 1000)[0] - down.at,
        reversal: frames.find(f => f[0] >= up.at && f[1] < peak)[0] - up.at,
        peak, end: scrollY, p95: gaps[Math.ceil(gaps.length * 0.95) - 1] }
    })
    for (const name of ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration']) {
      timing[name] = 1000 * (end[name] - start[name])
    }
    assert.equal(timing.unit, 0)
    const eased = mode === 'always' || mode === 'lenis'
    assert.equal(timing.taken, eased ? 24 : 0)
    if (!eased) assert.deepEqual([timing.peak, timing.end], [2440, 1000])
    else assert.ok(timing.peak > 1000 && timing.peak < 2440 && timing.end < timing.peak)
    return timing
  } finally { await page.close() }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const report = { version: browser.version(), sizes: sizes(), lines: {}, pixels: {} }
  for (const name of ['smooth', 'lenis']) {
    report.lines[name] = [await lines(browser, name, 60), await lines(browser, name, 120)]
    for (const result of report.lines[name]) assert.ok(result.down && result.up && result.reverse < result.before)
  }
  const modes = ['native', 'smooth', 'always', 'lenis']
  for (let i = 0; i < 6; i++) {
    for (const name of modes) (report.pixels[name] ??= []).push(await pixels(browser, name))
    modes.reverse()
  }
  console.log(JSON.stringify(report, null, 2))
} finally { await browser.close() }
