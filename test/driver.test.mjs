import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

// The driver holds module-level state (entries, initialized vh, listeners),
// so this file imports it once and runs as one sequential test, untracking
// between scenarios. vh is stubbed at 1000 for round numbers:
//   enter line = 750 · exit line = 250 (the 75% / 25% live band)

const rafQueue = []
const listeners = {}
const observed = new Set()
let mediaChange

// IntersectionObserver ships BEFORE ResizeObserver in every engine (Chrome
// 51 vs 64, Firefox 55 vs 69, Safari 12.1 vs 13.1), and the driver's own
// floor is the ResizeObserver one: a browser that runs this driver at all
// always has an IntersectionObserver too. Without one here, src/core/driver.ts
// left `culler` null and every entry stayed permanently `near`, a state no
// supported engine is in, so nearly every assertion in this file ran with the
// offscreen culling path switched off (ADU-161). One observer for the file
// puts it back on; the two tests below that drive records by hand still
// install their own and restore this one afterwards.
const cullers = []
global.IntersectionObserver = class {
  constructor(cb, options) {
    this.cb = cb
    this.rootMargin = options?.rootMargin ?? '0px'
    // target -> the last isIntersecting reported for it, null until the
    // initial observation a real observer always delivers.
    this.targets = new Map()
    cullers.push(this)
  }
  observe(el) {
    if (!this.targets.has(el)) this.targets.set(el, null)
  }
  unobserve(el) {
    this.targets.delete(el)
  }
  disconnect() {
    this.targets.clear()
  }
}

// rootMargin against the implicit root, the viewport: `100% 0px 100% 0px`
// (what the driver passes) expands it by one full viewport height on each
// side, so at vh 1000 the culler's band is -1000..2000. The fixture's rects
// carry no horizontal coordinates and the driver's horizontal margin is 0,
// so only the vertical axis can ever decide this.
function cullerBand(rootMargin) {
  const vh = window.innerHeight
  const parts = String(rootMargin).trim().split(/\s+/)
  const px = (v) => (v.endsWith('%') ? (parseFloat(v) / 100) * vh : parseFloat(v))
  const top = px(parts[0] ?? '0px')
  const bottom = px(parts[2] ?? parts[0] ?? '0px')
  return { top: -top, bottom: vh + bottom }
}

// One frame's "update intersection observations" step. A real observer
// delivers an initial record for every newly observed target and then one
// record per crossing, never one per frame, and always AFTER that frame's
// requestAnimationFrame callbacks (HTML runs the animation frame callbacks,
// then the resize observations, then the intersection observations). Edge
// adjacency counts as intersecting, per the spec's "even if the intersection
// has zero area", which is why an element whose top sits exactly on the band
// (makeElement's default rect: top 2000 at vh 1000) is still near.
// Returns true when anything was delivered, so pump() can let the page settle
// over the frames those records schedule.
function intersectionStep() {
  let delivered = false
  for (const io of cullers) {
    const band = cullerBand(io.rootMargin)
    const records = []
    io.targets.forEach((last, el) => {
      // The observer reads LAYOUT, never the element's getBoundingClientRect
      // accessor: a test that counts rect reads must not see this step's own.
      const rect = el.rect ?? el.getBoundingClientRect()
      const now = rect.bottom >= band.top && rect.top <= band.bottom
      if (last === now) return
      io.targets.set(el, now)
      records.push({ target: el, isIntersecting: now })
    })
    if (records.length) {
      delivered = true
      io.cb(records)
    }
  }
  return delivered
}

function makeElement(height = 400) {
  const el = {
    rect: { top: 2000, bottom: 2000 + height, width: 800, height },
    scrollHeight: height,
    vars: {},
    // CSSOM keeps a declaration's priority next to its value, and hands it
    // back only through getPropertyPriority: a stub with the value alone
    // cannot tell `400ms` from `400ms !important` and would be green on a
    // round trip that drops the author's `!important` (ADU-191).
    priorities: {},
    setCalls: 0,
    classes: new Set(),
    attrs: new Map(),
    style: {
      setProperty(name, value, priority = '') {
        // CSSOM: setting the empty string removes the declaration, which is
        // how the entrance replay hands a knob back that was never authored
        if (value === '') {
          delete el.priorities[name]
          return void delete el.vars[name]
        }
        el.vars[name] = value
        // a set REPLACES the declaration, priority included: no third
        // argument means the declaration comes back normal, which is exactly
        // how the `!important` was lost before it was carried explicitly
        el.priorities[name] = priority
        el.setCalls++
      },
      removeProperty(name) {
        delete el.vars[name]
        delete el.priorities[name]
      },
      // the driver reads its own inline `--sv-live` back on track() to tell a
      // settled element from a fresh one: one store behind both halves, or
      // the read would answer for a state the writes never reached
      getPropertyValue: (name) => el.vars[name] ?? '',
      getPropertyPriority: (name) => el.priorities[name] ?? '',
    },
    classList: {
      add: (c) => el.classes.add(c),
      toggle: (c, on) => (on ? el.classes.add(c) : el.classes.delete(c)),
      // the driver reads the class list back every frame (it owns sv-live and
      // re-asserts it), and clears its own classes when it re-tracks
      contains: (c) => el.classes.has(c),
      remove: (...cs) => cs.forEach((c) => el.classes.delete(c)),
    },
    // the release marker is an ATTRIBUTE (data-sv-off), which no className
    // rewrite can drop; setAttribute/removeAttribute, not toggleAttribute,
    // which is outside the supported floor
    setAttribute: (name, value) => el.attrs.set(name, value),
    removeAttribute: (name) => el.attrs.delete(name),
    hasAttribute: (name) => el.attrs.has(name),
    getBoundingClientRect: () => ({ ...el.rect }),
    // `[data-sv-off] X` matches at any depth, so the driver asks whether a
    // released element still holds a tracked one. Both sides walk the real
    // parent chain (a flat boolean would prove nothing): parentElement is
    // set by nest() below.
    parentElement: null,
    contains: (other) => {
      for (let node = other; node; node = node.parentElement) if (node === el) return true
      return false
    },
    // attach()'s ancestor-flow check reads `[data-sv-flow]`; a minimal
    // attribute-selector closest is all the driver ever calls this with.
    closest: (selector) => {
      const attr = /^\[([\w-]+)\]$/.exec(selector)?.[1]
      for (let node = el; node; node = node.parentElement) if (attr && node.hasAttribute(attr)) return node
      return null
    },
    // readPinOffset reads `--sv-pin-offset` on the sticky `.sv-stage` inside
    // the wrapper, the element the CSS consumes it on; a test that needs one
    // sets `el.stage`. No stage: the driver falls back to the wrapper, so the
    // rest of this file keeps reading its own computed style.
    stage: null,
    querySelector: (selector) => (selector === '.sv-stage' ? el.stage : null),
  }
  for (const name of ['height', 'position']) Object.defineProperty(el.style, name, {
    configurable: true, get: () => el.vars[name] ?? '', set: value => el.style.setProperty(name, value),
  })
  return el
}

const nest = (parent, child) => (child.parentElement = parent)

function place(el, top, height = el.rect.height) {
  el.rect = { top, bottom: top + height, width: 800, height }
}

function pump() {
  // a scroll event schedules one rAF; run the queue to completion, then run
  // that frame's intersection step, and keep rendering while its records keep
  // scheduling frames. A culled element that moves back into the band goes
  // near on the step and is measured on the frame the callback schedules,
  // exactly one frame later, the same way a real page settles.
  listeners.scroll?.()
  for (let frame = 0; frame < 10; frame++) {
    while (rafQueue.length) rafQueue.shift()(performance.now())
    if (!intersectionStep()) return
  }
  throw new Error('the intersection step never settled in 10 frames')
}

test('driver: view band, live latch, travel, pin, scenes, dedup, cleanup', async () => {
  global.window = {
    innerHeight: 1000,
    scrollY: 5000,
    addEventListener: (type, fn) => (listeners[type] = fn),
    matchMedia: () => ({
      matches: false,
      addEventListener: (_, fn) => (mediaChange = fn),
    }),
    scrollTo: (opts) => (window.lastScrollTo = opts),
  }
  global.document = {
    documentElement: { classList: { add: () => {} } },
  }
  global.requestAnimationFrame = (fn) => rafQueue.push(fn) && rafQueue.length
  global.cancelAnimationFrame = () => {}
  global.ResizeObserver = class {
    constructor() {}
    observe(el) {
      observed.add(el)
    }
    unobserve(el) {
      observed.delete(el)
    }
  }

  const { track, scrollToScene } = await import('../dist/core/driver.js')

  // ── --sv-view: the ramps around the live band ──
  const el = makeElement(400)
  const liveLog = []
  const untrack = track(el, { travel: true, onLive: (v) => liveLog.push(v) })
  pump()
  assert.equal(el.vars['--sv-view'], '-1.0000') // top at viewport bottom (2000 ≫)

  place(el, 875) // halfway down the enter ramp: -(875-750)/250
  pump()
  assert.equal(el.vars['--sv-view'], '-0.5000')

  place(el, 300) // fully in the band
  pump()
  assert.equal(el.vars['--sv-view'], '0.0000')
  assert.ok(el.classes.has('sv-live'))
  assert.deepEqual(liveLog, [true])

  place(el, -275) // bottom = 125, halfway out the exit ramp: (250-125)/250
  pump()
  assert.equal(el.vars['--sv-view'], '0.5000')
  assert.ok(!el.classes.has('sv-live'))
  assert.deepEqual(liveLog, [true, false])

  // ── --sv-t: (vh - top) / (vh + height), clamped ──
  place(el, 1000)
  pump()
  assert.equal(el.vars['--sv-t'], '0.0000')
  place(el, -400)
  pump()
  assert.equal(el.vars['--sv-t'], '1.0000')
  place(el, 300) // (1000-300)/1400
  pump()
  assert.equal(el.vars['--sv-t'], '0.5000')

  // ── setVar dedup: unchanged value never rewrites ──
  const callsBefore = el.setCalls
  pump()
  assert.equal(el.setCalls, callsBefore)

  // ── reduced motion pins --sv-view to 0 ──
  mediaChange({ matches: true })
  place(el, 875)
  pump()
  assert.equal(el.vars['--sv-view'], '0.0000')
  mediaChange({ matches: false })

  untrack()
  assert.ok(!observed.has(el), 'untrack unobserves')
  const frozen = { ...el.vars }
  place(el, 500)
  pump()
  assert.deepEqual(el.vars, frozen, 'no writes after untrack')

  // ── once latches sv-live ──
  const el1 = makeElement(400)
  const un1 = track(el1, { once: true })
  place(el1, 300)
  pump()
  place(el1, 2000) // way below again
  pump()
  assert.ok(el1.classes.has('sv-live'), 'once keeps the latch')
  un1()

  // ── --sv-pin: -top / (height - vh) on a tall element ──
  const tall = makeElement(3000)
  const scenes = []
  const un2 = track(tall, { pin: true, scenes: 4, onScene: (i) => scenes.push(i) })
  place(tall, 0)
  pump()
  assert.equal(tall.vars['--sv-pin'], '0.0000')
  place(tall, -1000) // -(-1000)/(3000-1000)
  pump()
  assert.equal(tall.vars['--sv-pin'], '0.5000')
  place(tall, -2000)
  pump()
  assert.equal(tall.vars['--sv-pin'], '1.0000')

  // ── a stage shorter than the viewport: the span is height - stage, not
  //    height - vh, so the pin reaches 1 exactly when the stretch ends (round 9) ──
  const short = makeElement(3000)
  short.stage = { offsetHeight: 600 }
  short.querySelector = (selector) => (selector === '.sv-stage' ? short.stage : null)
  const unShort = track(short, { pin: true })
  place(short, -1200) // 1200 / (3000 - 600)
  pump()
  assert.equal(short.vars['--sv-pin'], '0.5000')
  place(short, -2400)
  pump()
  assert.equal(short.vars['--sv-pin'], '1.0000')
  unShort()

  // ── scenes: snap dead-zone → integer; onScene on integer change only ──
  // raw = pin * 3; pin = 1.1/3 → raw 1.1, fraction 0.1 ≤ snap 0.4 → exactly 1
  place(tall, -(1.1 / 3) * 2000)
  pump()
  assert.equal(tall.vars['--sv-scene'], '1.0000')
  assert.deepEqual(scenes, [0, 1, 3, 1]) // start, pin .5 (scene 1.42→1), pin 1, now
  un2()

  // ── snap: false skips the dead-zone (eased fraction survives) ──
  const tall2 = makeElement(3000)
  const un3 = track(tall2, { scenes: 4, snap: false })
  place(tall2, -1000) // raw 1.5 → 1 + easeOutCubic(0.5) = 1.875
  pump()
  assert.equal(tall2.vars['--sv-scene'], '1.8750')
  un3()

  // ── scrollToScene target math ──
  const tall3 = makeElement(3000)
  place(tall3, -500)
  scrollToScene(tall3, 2, 4, false)
  // scrollY 5000 + rect.top -500 + (2/3) * (3000 - 1000)
  assert.equal(Math.round(window.lastScrollTo.top), Math.round(4500 + (2 / 3) * 2000))
  assert.equal(window.lastScrollTo.behavior, 'instant')
})

test('driver: custom live band and custom root geometry', async () => {
  const { track } = await import('../dist/core/driver.js')

  // custom thresholds: enter 0.5 / exit 0.1 — at top 600 (< 500? no) stays
  // out; at 400 (< 500) goes live; default band would already be live at 700
  const el = makeElement(300)
  const untrack = track(el, { enter: 0.5, exit: 0.1 })
  place(el, 700)
  pump()
  assert.ok(!el.classes.has('sv-live'), 'default band would be live here; custom is not')
  place(el, 400)
  pump()
  assert.ok(el.classes.has('sv-live'))
  untrack()

  // custom root: a 500px-tall inner scroller at viewport top 100; the child
  // rect sits at 450 → relative top 350 = 70% of the root, inside its band
  let rootReads = 0
  const rootEl = {
    clientTop: 0,
    clientHeight: 500,
    getBoundingClientRect: () => { rootReads++; return { top: 100, bottom: 600, height: 500 } },
  }
  const child = makeElement(200)
  place(child, 450)
  const untrack2 = track(child, { root: rootEl, travel: true })
  const untrackSibling = track(makeElement(200), { root: rootEl })
  pump()
  assert.equal(rootReads, 1, 'entries sharing a root share one root rect read per frame')
  assert.ok(child.classes.has('sv-live'), 'live relative to the root band')
  // travel: (vp - top) / (vp + height) = (500 - 350) / (500 + 200)
  assert.equal(child.vars['--sv-t'], (150 / 700).toFixed(4))
  // same rect against the WINDOW band (vh 1000): top 450 < 750 → also live,
  // but travel differs — proves the geometry really is root-relative
  pump()
  assert.equal(rootReads, 2, 'the next frame gets fresh root geometry instead of a lasting cache')
  untrackSibling()
  untrack2()
})

test('driver: offscreen culling skips the rect read, IO wakes it back up', async () => {
  let ioCallback
  const observedByIO = new Set()
  const fileObserver = global.IntersectionObserver // restored at the end: the rest of the file needs it
  global.IntersectionObserver = class {
    constructor(cb) { ioCallback = cb }
    observe(el) { observedByIO.add(el) }
    unobserve(el) { observedByIO.delete(el) }
    disconnect() {}
  }
  // fresh module instance so init() runs with the IO stub in place
  const { track } = await import('../dist/core/driver.js?culling')

  const el = makeElement(400)
  let reads = 0
  const origGet = el.getBoundingClientRect
  el.getBoundingClientRect = () => (reads++, origGet())
  const untrack = track(el, {})
  assert.ok(observedByIO.has(el), 'culler observes rootless entries')
  place(el, 400)
  pump()
  assert.ok(reads > 0 && el.classes.has('sv-live'))

  // far offscreen: the culler flags it, subsequent frames skip the read
  ioCallback([{ target: el, isIntersecting: false }])
  const before = reads
  pump()
  pump()
  assert.equal(reads, before, 'culled entry pays no getBoundingClientRect')

  // a jump longer than a viewport gives every entry one pass even while culled
  // (an element carried from far below to far above never intersects the culler)
  window.scrollY += 3000
  const beforeJump = reads
  pump()
  assert.equal(reads, beforeJump + 1, 'jump frame reads culled entries once')
  pump()
  assert.equal(reads, beforeJump + 1, 'and only once')

  // back near: reads resume
  ioCallback([{ target: el, isIntersecting: true }])
  pump()
  assert.ok(reads > beforeJump + 1)
  untrack()
  assert.ok(!observedByIO.has(el))
  global.IntersectionObserver = fileObserver
})

test('driver: --sv-page/--sv-v on <html>, --sv-scenes on scene containers', async () => {
  const pageVars = {}
  const velocityWrites = []
  global.document = {
    documentElement: {
      classList: { add: () => {} },
      style: { setProperty: (k, v) => { pageVars[k] = v; if (k === '--sv-v') velocityWrites.push(v) } },
      scrollHeight: 3000,
    },
  }
  window.scrollY = 1000
  const { track } = await import('../dist/core/driver.js?pagevars')
  const el = makeElement(400)
  el.rect = { top: 100, bottom: 600, width: 800, height: 500 }
  const untrack = track(el, { scenes: 4 })
  assert.equal(el.vars['--sv-scenes'], '4', 'scene count written once at track time')
  pump()
  // 1000 / (3000 - 1000)
  assert.equal(pageVars['--sv-page'], '0.5000')
  assert.equal(pageVars['--sv-v'], '0.000', 'first frame has no velocity')
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(velocityWrites, ['0.000'], 'idle must not schedule another document-wide zero write')
  window.scrollY = 1500
  await new Promise((r) => setTimeout(r, 20))
  pump()
  assert.ok(parseFloat(pageVars['--sv-v']) > 0, 'downward scroll is positive velocity')
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(+pageVars['--sv-v'], 0, 'velocity decays to 0 at rest')
  const atRest = velocityWrites.length
  pump()
  assert.equal(velocityWrites.length, atRest, 'the next idle frame keeps the same zero serialization')
  untrack()
})

test('driver: a disabled stylesheet enabled later publishes once the consumer watch sees the attribute flip (ADU-354 item 6)', async () => {
  rafQueue.length = 0
  const pageVars = {}
  const link = {
    nodeName: 'LINK', rel: 'stylesheet', disabled: true, sheet: null,
    getAttribute: () => null, addEventListener: () => {}, removeEventListener: () => {},
  }
  let watcher
  const realMO = global.MutationObserver
  global.MutationObserver = class {
    constructor(cb) { this.cb = cb; watcher = this }
    observe() {}
    disconnect() {}
  }
  global.document = {
    documentElement: {
      classList: { add: () => {} }, scrollHeight: 3000,
      style: { setProperty: (k, v) => (pageVars[k] = v), removeProperty: (k) => delete pageVars[k] },
      getAttribute: () => null,
    },
    // a disabled link is excluded here, exactly like the real DOM's own
    // pendingSheets() filter
    querySelectorAll: () => [],
    styleSheets: [],
  }
  window.scrollY = 1500
  try {
    const { track } = await import('../dist/core/driver.js?disabledlink')
    const el = makeElement(400)
    const untrack = track(el)
    pump()
    assert.equal(pageVars['--sv-page'], undefined, 'a disabled link with no other consumer publishes nothing')
    assert.ok(watcher, 'the consumer watch installed while nobody reads the outputs')

    // enabled later, its sheet now readable and reading --sv-page: a real
    // MutationObserver delivers this as an attribute record on the <link>
    link.disabled = false
    link.sheet = {}
    document.styleSheets = [{ ownerNode: link, cssRules: [{ type: 1, cssText: 'body{color:var(--sv-page)}' }] }]
    watcher.cb([{ type: 'attributes', target: link, addedNodes: [] }])
    pump()
    assert.equal(pageVars['--sv-page'], (1500 / 2000).toFixed(4), 'the attribute flip queued a rescan that found the now-readable consumer')
    untrack()
  } finally {
    global.MutationObserver = realMO
  }
})

test('driver: a stylesheet that fires error stops counting as a consumer forever, and a corrected href is judged again', async () => {
  rafQueue.length = 0
  const pageVars = {}
  const link = {
    nodeName: 'LINK', rel: 'stylesheet', disabled: false, sheet: null,
    getAttribute: () => null,
    listeners: {},
    addEventListener(type, fn) { link.listeners[type] = fn },
    removeEventListener(type, fn) { if (link.listeners[type] === fn) delete link.listeners[type] },
  }
  // Real engines (Chrome 152 measured) keep a CSSStyleSheet object even
  // after a link's own `error` fires (a 404, a reset connection): reading
  // its cssRules throws, exactly like an opaque cross-origin sheet.
  // `sheet: null` after error is not what any browser does, and it is not
  // the bug: sheetReadsPageOutputs()'s catch cannot tell the two throws
  // apart, so its conservative "assume it reads them" latches `found` true
  // forever for a link we already know failed, and the watch that would
  // notice a later, corrected href is never installed.
  const erroredSheet = { ownerNode: link, get cssRules() { throw new Error('NetworkError') } }
  let watcher
  const realMO = global.MutationObserver
  global.MutationObserver = class {
    constructor(cb) { this.cb = cb; watcher = this }
    observe() {}
    disconnect() {}
  }
  global.document = {
    documentElement: {
      classList: { add: () => {} }, scrollHeight: 3000,
      style: { setProperty: (k, v) => (pageVars[k] = v), removeProperty: (k) => delete pageVars[k] },
      getAttribute: () => null,
    },
    // pendingSheets() asks for `link[rel~="stylesheet"]`; the outputs-reader
    // scan asks for a different selector and must not see the link too.
    querySelectorAll: (sel) => (sel.includes('link') ? [link] : []),
    styleSheets: [],
  }
  window.scrollY = 1500
  try {
    const { track } = await import('../dist/core/driver.js?errorlink')
    const el = makeElement(400)
    const untrack = track(el)
    pump()
    assert.ok('--sv-page' in pageVars, 'a sheet with no answer yet is uncertainty, so it publishes')

    link.sheet = erroredSheet
    document.styleSheets = [erroredSheet]
    link.listeners.error({ type: 'error' })
    pump()
    assert.equal(pageVars['--sv-page'], undefined, 'a link whose sheet throws after error is no longer read as a consumer')
    assert.ok(watcher, 'the consumer watch installed once nothing is pending or found (never latched true forever)')

    // href corrected: the attribute record forgets the remembered error;
    // real engines null the sheet again while the new request is in flight
    link.sheet = null
    document.styleSheets = []
    watcher.cb([{ type: 'attributes', target: link, addedNodes: [] }])
    pump()
    assert.ok('--sv-page' in pageVars, 'a corrected href is uncertainty again while the new sheet loads')

    // the new request lands clean, and reads --sv-page
    const goodSheet = { ownerNode: link, cssRules: [{ type: 1, cssText: 'body{color:var(--sv-page)}' }] }
    link.sheet = goodSheet
    document.styleSheets = [goodSheet]
    link.listeners.load({ type: 'load' })
    pump()
    assert.equal(pageVars['--sv-page'], (1500 / 2000).toFixed(4), 'the corrected href now resolves to a real consumer')
    untrack()
  } finally {
    global.MutationObserver = realMO
  }
})

// A same-origin <link> can throw on cssRules for a reason that is NOT a load
// failure: a 302 redirect to a cross-origin CSS file keeps a same-origin
// link.href/sheet.href, fires `load`, and still throws (CORS opacity on the
// redirected response), common on reverse-proxied or versioned CDN setups.
// "same-origin throw = failure" read that as broken and stopped publishing
// although a loaded sheet reads the outputs. The only link allowed to count
// as failed is one whose own `error` the driver itself observed
// (erroredLinks); a link that fails before the driver ever gets a chance to
// attach that listener (measured in real Chrome: the sheet can already be a
// throwing object by the first ask) is NOT in erroredLinks either, and keeps
// the conservative default too. Wrongly ON only costs a per-frame write;
// wrongly OFF breaks rendering, so uncertainty always wins.
test('driver: a link that fires load and whose sheet still throws (redirect CORS opacity) keeps outputs on, never mistaken for a failure', async () => {
  rafQueue.length = 0
  const pageVars = {}
  const link = {
    nodeName: 'LINK', rel: 'stylesheet', disabled: false,
    href: 'http://localhost/bad.css', // same-origin URL, redirected to a cross-origin file
    getAttribute: () => null,
    listeners: {},
    addEventListener(type, fn) { link.listeners[type] = fn },
    removeEventListener(type, fn) { if (link.listeners[type] === fn) delete link.listeners[type] },
  }
  let watcher
  const realMO = global.MutationObserver
  global.MutationObserver = class {
    constructor(cb) { this.cb = cb; watcher = this }
    observe() {}
    disconnect() {}
  }
  global.document = {
    documentElement: {
      classList: { add: () => {} }, scrollHeight: 3000,
      style: { setProperty: (k, v) => (pageVars[k] = v), removeProperty: (k) => delete pageVars[k] },
      getAttribute: () => null,
    },
    querySelectorAll: (sel) => (sel.includes('link') ? [link] : []),
    styleSheets: [],
  }
  window.scrollY = 1500
  try {
    const { track } = await import('../dist/core/driver.js?loadthrows')
    const el = makeElement(400)
    const untrack = track(el)
    pump()
    assert.ok('--sv-page' in pageVars, 'a sheet with no answer yet is uncertainty, so it publishes')

    // the redirected sheet lands: `load` fires, not `error`, but cssRules
    // still throws (CORS opacity on the cross-origin response it redirected to)
    link.sheet = { ownerNode: link, get cssRules() { throw new Error('SecurityError') } }
    document.styleSheets = [link.sheet]
    link.listeners.load({ type: 'load' })
    pump()
    assert.ok('--sv-page' in pageVars, 'load, not error: never added to erroredLinks, so the conservative default holds and outputs stay on')
    untrack()
  } finally {
    global.MutationObserver = realMO
  }
})

test('driver: a link whose sheet already throws when first asked, with no error the driver ever observed, keeps outputs on (a cost, never a rendering loss)', async () => {
  rafQueue.length = 0
  const pageVars = {}
  const link = {
    nodeName: 'LINK', rel: 'stylesheet', disabled: false,
    href: 'http://localhost/bad.css',
    getAttribute: () => null,
    // never fires: this models the real-browser race where the sheet is
    // already a non-null, throwing object by the time ANYTHING can ask, so
    // pendingSheets() never sees it as pending and the driver's own
    // load/error listener (attached only during that pending window) never
    // gets attached at all. erroredLinks stays empty for this link.
    addEventListener: () => {}, removeEventListener: () => {},
  }
  link.sheet = { ownerNode: link, get cssRules() { throw new Error('NetworkError') } }
  global.document = {
    documentElement: {
      classList: { add: () => {} }, scrollHeight: 3000,
      style: { setProperty: (k, v) => (pageVars[k] = v), removeProperty: (k) => delete pageVars[k] },
      getAttribute: () => null,
    },
    querySelectorAll: (sel) => (sel.includes('link') ? [link] : []),
    styleSheets: [link.sheet],
  }
  window.scrollY = 1500
  const { track } = await import('../dist/core/driver.js?neverobserved')
  const el = makeElement(400)
  const untrack = track(el)
  pump()
  assert.ok('--sv-page' in pageVars, 'no observed error means no erroredLinks entry, so the conservative default holds')
  untrack()
})

// WebKit keeps `link.sheet === null` for a stylesheet that failed at the
// NETWORK level (dead port, DNS, blocked, a CSP violation): no `error`
// event ever fires for such a link, and it never resolves either. A fix
// that special-cased "still null once the document finished loading" as
// failed (T2r, reverted) broke this: it made such a link stop counting
// towards `pending`, so with no other consumer found, `--sv-page`/`--sv-v`
// went off and never came back on, since the same never-resolving link
// still sits in the unfiltered list `resolvePageOutputs()` uses to decide
// whether to install `watchForPageConsumers()`, so a consumer added later
// (code-split CSS, a CSS-in-JS runtime, an HMR update) was never
// discovered either. The correct, conservative behavior: while such a
// link's answer is unknown, keep publishing, for the whole session if it
// never resolves. Wrongly-on costs a per-frame write; wrongly-off breaks
// rendering (PR #96's rule).
test('driver: a stylesheet that never resolves (WebKit network failure, no load or error, ever) keeps outputs on for the whole session', async () => {
  rafQueue.length = 0
  const pageVars = {}
  const link = {
    nodeName: 'LINK', rel: 'stylesheet', disabled: false, sheet: null,
    getAttribute: () => null,
    listeners: {},
    // WebKit's network failure fires neither `load` nor `error`: no event
    // ever reaches this link, for the life of the page.
    addEventListener(type, fn) { link.listeners[type] = fn },
    removeEventListener(type, fn) { if (link.listeners[type] === fn) delete link.listeners[type] },
  }
  const realMO = global.MutationObserver
  global.MutationObserver = class {
    constructor(cb) { this.cb = cb }
    observe() {}
    disconnect() {}
  }
  const newStyle = { nodeName: 'STYLE', textContent: '' }
  global.document = {
    readyState: 'complete',
    documentElement: {
      classList: { add: () => {} }, scrollHeight: 3000,
      style: { setProperty: (k, v) => (pageVars[k] = v), removeProperty: (k) => delete pageVars[k] },
      getAttribute: () => null,
    },
    querySelectorAll: (sel) => (sel.includes('link') ? [link] : []),
    styleSheets: [],
  }
  window.scrollY = 1500
  try {
    const { track } = await import('../dist/core/driver.js?neverresolves')
    const el = makeElement(400)
    const untrack = track(el)
    pump()
    assert.equal(pageVars['--sv-page'], (1500 / 2000).toFixed(4), 'a link that never resolves is uncertainty, so it publishes, exactly like a fresh unparsed sheet')

    // a real consumer arrives later (code-split CSS, a CSS-in-JS runtime, an
    // HMR update inserting a <style>): the never-resolving link is still
    // sitting there, unerrored, unloaded, and outputs must not have dropped
    // in between.
    const consumerSheet = { ownerNode: newStyle, cssRules: [{ type: 1, cssText: 'body{color:var(--sv-page)}' }] }
    newStyle.sheet = consumerSheet
    document.styleSheets = [consumerSheet]
    pump()
    assert.equal(pageVars['--sv-page'], (1500 / 2000).toFixed(4), 'outputs are still on once the real consumer exists too')
    untrack()
  } finally {
    global.MutationObserver = realMO
  }
})

test('driver: two links erroring or correcting in the same mutation batch each forget their own error', async () => {
  rafQueue.length = 0
  const pageVars = {}
  const makeLink = () => {
    const l = {
      nodeName: 'LINK', rel: 'stylesheet', disabled: false, sheet: null,
      getAttribute: () => null,
      listeners: {},
      addEventListener(type, fn) { l.listeners[type] = fn },
      removeEventListener(type, fn) { if (l.listeners[type] === fn) delete l.listeners[type] },
    }
    return l
  }
  const linkA = makeLink()
  const linkB = makeLink()
  let watcher
  const realMO = global.MutationObserver
  global.MutationObserver = class {
    constructor(cb) { this.cb = cb; watcher = this }
    observe() {}
    disconnect() {}
  }
  global.document = {
    documentElement: {
      classList: { add: () => {} }, scrollHeight: 3000,
      style: { setProperty: (k, v) => (pageVars[k] = v), removeProperty: (k) => delete pageVars[k] },
      getAttribute: () => null,
    },
    querySelectorAll: (sel) => (sel.includes('link') ? [linkA, linkB] : []),
    styleSheets: [],
  }
  window.scrollY = 1500
  try {
    const { track } = await import('../dist/core/driver.js?twoerroredlinks')
    const el = makeElement(400)
    const untrack = track(el)
    pump()

    const sheetA = { ownerNode: linkA, get cssRules() { throw new Error('NetworkError') } }
    const sheetB = { ownerNode: linkB, get cssRules() { throw new Error('NetworkError') } }
    linkA.sheet = sheetA
    linkB.sheet = sheetB
    document.styleSheets = [sheetA, sheetB]
    linkA.listeners.error({ type: 'error' })
    linkB.listeners.error({ type: 'error' })
    pump()
    assert.equal(pageVars['--sv-page'], undefined, 'both erroring links are excluded, and neither is found')
    assert.ok(watcher, 'the consumer watch installed')

    // both hrefs corrected in the same script, one MutationObserver batch:
    // pendingSheets() ORs across every link, so a single forgotten link
    // already turns outputs back on and hides a partial fix (the second
    // link's own error surviving the batch). Assert per link instead: a
    // link still excluded by erroredLinks never gets re-added to `pending`,
    // so resolvePageOutputs() never calls addEventListener on it again, and
    // its removed `error` listener (settled() removes itself on firing)
    // stays gone.
    linkA.sheet = null
    linkB.sheet = null
    document.styleSheets = []
    watcher.cb([
      { type: 'attributes', target: linkA, addedNodes: [] },
      { type: 'attributes', target: linkB, addedNodes: [] },
    ])
    pump()
    assert.equal(typeof linkA.listeners.error, 'function', 'linkA is pending again: it forgot its own error')
    assert.equal(typeof linkB.listeners.error, 'function', 'linkB is pending again too: the batch break must not swallow the second link')
    untrack()
  } finally {
    global.MutationObserver = realMO
  }
})

test('driver: global outputs can be disabled, including the pending velocity reset', async () => {
  const vars = {}
  global.document = { documentElement: {
    classList: { add() {} }, scrollHeight: 3000,
    style: { setProperty: (k,v) => vars[k] = v, removeProperty: k => delete vars[k] },
  } }
  const { track, setPageOutputs } = await import('../dist/core/driver.js?optionalpage')
  setPageOutputs(false)
  const el = makeElement(400)
  const stop = track(el, { travel:true })
  pump()
  assert.deepEqual(vars, {})
  assert.ok('--sv-t' in el.vars, 'local outputs are unaffected')
  setPageOutputs(true)
  pump()
  assert.ok('--sv-page' in vars)
  setPageOutputs(false)
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.deepEqual(vars, {}, 'the old velocity timer must not write after disabling')
  stop()
  pump() // drain any frame queued before release
  const writes = el.setCalls
  for (let i = 0; i < 100; i++) {
    listeners.scroll()
    listeners.resize()
  }
  assert.equal(rafQueue.length, 0, 'new scroll/resize events must not wake an empty disabled driver')
  assert.equal(el.setCalls, writes)
  assert.deepEqual(vars, {})
  setPageOutputs(true)
  assert.equal(rafQueue.length, 1, 're-enabling page outputs still wakes the driver without trackers')
  pump()
  assert.ok('--sv-page' in vars)
  setPageOutputs(false)
})

test('driver: repeatedly enabling page outputs from a callback does not sustain idle frames', async () => {
  for (const callback of ['onTravel', 'onPin']) {
    const vars = {}
    global.document = { documentElement: {
      classList: { add() {} }, scrollHeight: 3000,
      style: { setProperty: (k,v) => vars[k] = v, removeProperty: k => delete vars[k] },
    } }
    window.scrollY = 1000
    const { track, setPageOutputs } = await import(`../dist/core/driver.js?pageidle-${callback}`)
    const el = makeElement(400)
    place(el, 100)
    let callbacks = 0
    const stop = track(el, { [callback]: () => { callbacks++; setPageOutputs(true) } })
    try {
      // Never pump an unbounded queue: the regression reschedules itself.
      for (let i = 0; i < 120 && rafQueue.length; i++) rafQueue.shift()(performance.now())
      assert.equal(callbacks, 1, `${callback}: an unchanged setting must not sustain an idle loop`)
      assert.equal(rafQueue.length, 0)
      setPageOutputs(false)
      setPageOutputs(true)
      assert.equal(rafQueue.length, 1, 'a real re-enable still schedules a frame')
      rafQueue.shift()(performance.now())
      assert.equal(callbacks, 2)
      assert.equal(vars['--sv-page'], '0.5000')
      assert.equal(rafQueue.length, 0, 'the callback must not extend the re-enable frame')
      window.scrollY = 1100
      listeners.scroll()
      rafQueue.shift()(performance.now())
      assert.equal(callbacks, 3, 'later scroll input still updates normally')
      assert.equal(vars['--sv-page'], '0.5500')
      assert.equal(rafQueue.length, 0)
    } finally {
      stop()
      setPageOutputs(false)
      while (rafQueue.length) rafQueue.shift()(performance.now())
    }
  }
})

test('driver: callbacks can toggle page outputs without publishing an unread page span', async () => {
  for (const callback of ['onLive', 'onTravel', 'onPin', 'onScene']) {
    const vars = {}, events = []
    global.document = { documentElement: {
      classList: { add() {} },
      get scrollHeight() { events.push('read'); return 3000 },
      style: { setProperty: (k,v) => vars[k] = v, removeProperty: k => delete vars[k] },
    } }
    window.scrollY = 1000
    const { track, setPageOutputs } = await import(`../dist/core/driver.js?pagecallback-${callback}`)
    const el = makeElement(400)
    place(el, 100)
    setPageOutputs(false)
    let toggle = true
    let stop = track(el, { scenes: 2, [callback]: () => {
      events.push('callback')
      if (toggle) { toggle = false; setPageOutputs(true) }
    } })
    rafQueue.shift()(performance.now()) // inspect the frame before the queued refresh
    assert.deepEqual(vars, {}, `${callback}: enabling must wait for a measured frame`)
    assert.deepEqual(events, ['callback'], 'no document geometry read during the write phase')
    assert.equal(rafQueue.length, 1, 'enabling schedules the measuring frame')
    events.length = 0
    rafQueue.shift()(performance.now())
    assert.equal(vars['--sv-page'], '0.5000', `${callback}: first published progress is correct`)
    assert.equal(events[0], 'read', 'geometry is read before callbacks')
    stop()

    stop = track(el, { scenes: 2, [callback]: () => setPageOutputs(false) })
    rafQueue.shift()(performance.now())
    assert.deepEqual(vars, {}, `${callback}: disabling must suppress the measured frame too`)
    stop()
  }
})

test('driver: --sv-pin-offset shifts the pinned stretch below a sticky header', async () => {
  global.getComputedStyle = () => ({ getPropertyValue: (n) => (n === '--sv-pin-offset' ? '64px' : '') })
  const { track } = await import('../dist/core/driver.js?pinoffset')
  const el = makeElement(3000)
  const untrack = track(el, { pin: true })
  // stage sticks at 64px from the top: progress 0 there, 1 when the wrapper's
  // bottom reaches the stage's bottom (vh - height)
  place(el, 64)
  pump()
  assert.equal(el.vars['--sv-pin'], '0.0000')
  place(el, 1000 - 3000)
  pump()
  assert.equal(el.vars['--sv-pin'], '1.0000')
  place(el, 0)
  pump()
  assert.equal(el.vars['--sv-pin'], (64 / (3000 - 1000 + 64)).toFixed(4))
  untrack()
  delete global.getComputedStyle
})

test('driver: a measured stage under a sticky header counts the offset once (round 10)', async () => {
  global.getComputedStyle = () => ({ getPropertyValue: (n) => (n === '--sv-pin-offset' ? '64px' : '') })
  const { track, scrollToScene } = await import('../dist/core/driver.js?pinoffsetstage')
  // pin.css: the stage is `100vh - offset` tall and sticks at `offset`, so
  // the stretch ends when the wrapper's bottom meets the stage's bottom at
  // 64 + 936 = the viewport's bottom. 1.17.1 added the offset to that
  // measured span again and reached 1 one offset late.
  const el = makeElement(3000)
  el.stage = { offsetHeight: 1000 - 64 }
  el.querySelector = (selector) => (selector === '.sv-stage' ? el.stage : null)
  const untrack = track(el, { pin: true })
  place(el, 64)
  pump()
  assert.equal(el.vars['--sv-pin'], '0.0000')
  place(el, 64 - (3000 - 936) / 2)
  pump()
  assert.equal(el.vars['--sv-pin'], '0.5000', 'halfway through the stretch, not through the stretch plus one offset')
  place(el, 1000 - 3000)
  pump()
  assert.equal(el.vars['--sv-pin'], '1.0000', 'exactly 1 where the stage stops sticking')
  // scrollToScene shares the span: the last of 3 scenes is the end of the stretch
  place(el, -500)
  scrollToScene(el, 2, 3, false)
  assert.equal(Math.round(window.lastScrollTo.top), Math.round(window.scrollY - 500 + (3000 - 936) - 64))
  untrack()
  delete global.getComputedStyle
})

test('driver: an inline var(--sv-page) reader on <html> turns publishing on, its own writes there do not (round 10)', async () => {
  const run = async (key, style) => {
    const pageVars = {}
    global.document = {
      documentElement: {
        classList: { add: () => {} },
        style: { setProperty: (k, v) => (pageVars[k] = v), removeProperty: (k) => delete pageVars[k] },
        getAttribute: (n) => (n === 'style' ? style : null),
        scrollHeight: 3000,
      },
      querySelectorAll: () => [],
      styleSheets: [],
    }
    window.scrollY = 1000
    const { track } = await import(`../dist/core/driver.js?${key}`)
    const el = makeElement(400)
    const untrack = track(el)
    pump()
    untrack()
    return pageVars['--sv-page']
  }
  assert.equal(await run('htmlownwrites', '--sv-page: 0.5; --sv-v: 0;'), undefined, 'a page with no reader stays silent, the driver\'s own root declarations are not a reader')
  assert.equal(await run('htmlreader', '--sv-page: 0.5; background: hsl(calc(var(--sv-page) * 360) 50% 50%);'), '0.5000', 'an inline reader on the root is a consumer')
})


test('driver: a once entry settles --sv-view before releasing, and page outputs keep following the scroll', async () => {
  const pageVars = {}
  global.document = {
    documentElement: { classList: { add: () => {} }, style: { setProperty: (k, v) => (pageVars[k] = v) }, scrollHeight: 6000 },
  }
  window.scrollY = 0
  const { track } = await import('../dist/core/driver.js?oncesettle')
  const el = makeElement(200)
  place(el, 1500) // below the viewport: measured at -1
  const untrack = track(el, { once: true })
  pump()
  assert.equal(el.vars['--sv-view'], '-1.0000')
  place(el, 300) // inside the band: goes live and is released
  pump()
  assert.ok(el.classes.has('sv-live'))
  assert.equal(el.vars['--sv-view'], '0.0000', 'released with the settled value, not the stale -1')
  // nothing tracked any more, yet the page keeps its outputs
  window.scrollY = 2500
  pump()
  assert.equal(pageVars['--sv-page'], (2500 / 5000).toFixed(4))
  untrack()
})

test('driver: --sv-pin-offset applies to onPin consumers, and the pin helper restores what it replaced', async () => {
  global.getComputedStyle = () => ({ getPropertyValue: (n) => (n === '--sv-pin-offset' ? '64px' : '') })
  const { track } = await import('../dist/core/driver.js?pinconsumers')
  const el = makeElement(3000)
  const pins = []
  const untrack = track(el, { onPin: (p) => pins.push(p) })
  place(el, 64)
  pump()
  assert.equal(pins[pins.length - 1], 0, 'onPin without pin:true still starts at the header line')
  untrack()

  const wrapper = makeElement(100)
  wrapper.style.height = '10px'
  wrapper.style.position = 'sticky'
  const stop = track(wrapper, { pin: '300vh' })
  assert.equal(wrapper.style.height, '300vh')
  assert.equal(wrapper.style.position, 'sticky', 'an authored position is kept')
  stop()
  assert.equal(wrapper.style.height, '10px', 'untrack restores the authored height')

  // an inline `position: static` is not a position to keep: the helper promises
  // a containing block, so absolute children (curtains) stay inside the stage
  const flat = makeElement(100)
  flat.style.position = 'static'
  const stopFlat = track(flat, { pin: '300vh' })
  assert.equal(flat.style.position, 'relative', 'an inline static wrapper still gets the containing block')
  stopFlat()
  assert.equal(flat.style.position, 'static', 'untrack restores the authored inline static')

  const floated = makeElement(100)
  floated.style.position = 'absolute'
  const stopFloated = track(floated, { pin: '300vh' })
  assert.equal(floated.style.position, 'absolute', 'a non-static inline position is kept')
  stopFloated()
  delete global.getComputedStyle
})

test('driver: untrack is identity-guarded, a stale untrack cannot delete a replacement', async () => {
  const { track } = await import('../dist/core/driver.js?identityguard')
  const el = makeElement(400)
  place(el, 300) // inside the live band from the start
  const untrackFirst = track(el, { travel: true })
  pump()
  assert.ok(el.classes.has('sv-live'))
  assert.ok('--sv-view' in el.vars)

  const untrackSecond = track(el, { travel: true }) // re-track the same element
  untrackFirst() // stale: entries.get(el) is now the second entry, this must be a no-op
  assert.ok(observed.has(el), 'the stale untrack must not unobserve the still-tracked element')
  pump()
  assert.ok(el.classes.has('sv'), 'the second entry is still tracked')
  place(el, 2000) // move it far below: proves the SECOND entry keeps getting measured
  pump()
  assert.equal(el.vars['--sv-view'], '-1.0000', 'the second entry keeps updating after the first, stale untrack')

  untrackSecond() // the real untrack: cleanup runs now
  assert.ok(!el.classes.has('sv-live'), 'sv-live removed')
  assert.ok(!('--sv-view' in el.vars), 'no --sv-view left inline')
  assert.ok(!('--sv-t' in el.vars), 'no --sv-t left inline')
  assert.ok(el.classes.has('sv'), '.sv stays')
  // .sv (and [data-sv]) declare --sv-live: 0 and html.sv-on never comes off:
  // a released element must settle VISIBLE, not at the entrance rules' opacity 0
  assert.equal(el.vars['--sv-live'], '1', 'released elements settle visible')

  const untrackThird = track(el, {})
  assert.ok(!('--sv-live' in el.vars), 're-tracking hands the live flag back to the class')
  untrackThird()
})

test('driver: re-tracking an element releases the previous entry, so a var only it wrote does not stay inline', async () => {
  const { track } = await import('../dist/core/driver.js?releaseonreplace')
  const el = makeElement(400)
  place(el, 300) // inside the live band from the start
  const untrackFirst = track(el, { travel: true })
  pump()
  assert.ok('--sv-t' in el.vars, 'the first entry wrote --sv-t')

  const untrackSecond = track(el, {}) // replaces the entry; {} never writes --sv-t
  assert.ok(!('--sv-t' in el.vars), 'replacing releases the outputs only the first entry ever wrote')
  pump()
  assert.ok(!('--sv-t' in el.vars), 'the second entry never writes it back')

  untrackSecond()
  assert.ok(!('--sv-view' in el.vars), 'the second entry cleaned up its own output')

  untrackFirst() // stale: entries.get(el) is nothing now, this must be a no-op
  assert.ok(el.classes.has('sv'), 'the stale untrack did not touch anything')
})

test('driver: a root that is also tracked standalone keeps its ResizeObserver watch until nothing needs it', async () => {
  const { track } = await import('../dist/core/driver.js?rootrefcount')
  const rootEl = makeElement(500)
  const untrackRoot = track(rootEl, {})
  assert.ok(observed.has(rootEl), 'the standalone entry observes itself')

  const child = makeElement(200)
  const untrackChild = track(child, { root: rootEl, travel: true })
  assert.ok(observed.has(rootEl), 'the child also needs the root observed')

  untrackRoot()
  assert.ok(observed.has(rootEl), 'the root stays observed: the child entry still references it')

  untrackChild()
  assert.ok(!observed.has(rootEl), 'nothing references it as root any more, so it may now be unobserved')
})

test('driver: a once entry that is also another entry\'s root keeps that root observed after it self-releases', async () => {
  const { track } = await import('../dist/core/driver.js?onceasroot')
  const rootEl = makeElement(500)
  place(rootEl, 300) // inside the live band on the first frame, so once fires immediately
  const untrackRoot = track(rootEl, { once: true })

  const child = makeElement(200)
  const untrackChild = track(child, { root: rootEl, travel: true })

  pump()
  assert.ok(rootEl.classes.has('sv-live'), 'the once entry latches live and self-releases')
  assert.ok(observed.has(rootEl), 'still observed: the child entry still uses it as root')

  untrackChild()
  assert.ok(!observed.has(rootEl), 'nothing references it any more, so it may now be released')
  untrackRoot() // no-op: the once entry already deleted itself from entries on the frame above
})

test('driver: a once entry that declares its own root releases that root once nothing else needs it', async () => {
  const { track } = await import('../dist/core/driver.js?oncedeclaresroot')
  const rootRect = { top: 100, bottom: 620, height: 520 }
  const rootEl = {
    clientTop: 10, // bordered root, same shape as the offsetParent-chain test above
    clientHeight: 500,
    scrollTop: 0,
    getBoundingClientRect: () => ({ ...rootRect }),
    scrollTo(opts) {
      rootEl.lastScrollTo = opts
    },
  }

  const child = makeElement(200)
  place(child, 300) // geo.top = 300-110 = 190, geo.bottom = 500-110 = 390: live from the first frame
  const untrackOnce = track(child, { once: true, root: rootEl })
  pump()
  assert.ok(child.classes.has('sv-live'), 'the once entry latches live on the first frame')
  assert.ok(
    !observed.has(rootEl),
    'nothing else uses the root: it is released the same frame the once entry self-releases'
  )

  // same leak, but this time another entry still needs the root observed
  const other = makeElement(200)
  const untrackOther = track(other, { root: rootEl, travel: true })
  const child2 = makeElement(200)
  place(child2, 300)
  const untrackOnce2 = track(child2, { once: true, root: rootEl })
  pump()
  assert.ok(child2.classes.has('sv-live'), 'the second once entry also latches live on the first frame')
  assert.ok(observed.has(rootEl), 'another entry still declares the same root: it stays observed after the once entry self-releases')

  untrackOther()
  assert.ok(!observed.has(rootEl), 'nothing references the root any more, so it may now be released')
  untrackOnce() // no-op: already self-released on the frame above
  untrackOnce2() // no-op: already self-released on the frame above
})

test('driver: init() is transactional, a throwing ResizeObserver leaves track() a no-op until it succeeds', async () => {
  document.documentElement.classList.remove = () => {}
  global.ResizeObserver = class {
    constructor() {
      throw new Error('no ResizeObserver in this browser')
    }
  }
  const { track } = await import('../dist/core/driver.js?initfail')
  const el = makeElement(400)
  const untrack = track(el, { travel: true })
  pump()
  assert.equal(el.classes.size, 0, 'no .sv class: the page stays static')
  assert.deepEqual(el.vars, { '--sv-live': '1' }, 'settled visible: failed init must not hide content')
  untrack() // the no-op must be safely callable

  // scrollvars/compat shims a real ResizeObserver in; a later track() retries init()
  global.ResizeObserver = class {
    constructor() {}
    observe(el) {
      observed.add(el)
    }
    unobserve(el) {
      observed.delete(el)
    }
  }
  const untrack2 = track(el, { travel: true })
  pump()
  assert.ok(el.classes.has('sv'), 'track() succeeds once the ResizeObserver is available')
  untrack2()
})

test('driver: refresh() forces one geometry pass through culled entries', async () => {
  let ioCallback
  const fileObserver = global.IntersectionObserver // restored at the end: the rest of the file needs it
  global.IntersectionObserver = class {
    constructor(cb) {
      ioCallback = cb
    }
    observe(el) {
      observed.add(el)
    }
    unobserve(el) {
      observed.delete(el)
    }
    disconnect() {}
  }
  const { track, refresh } = await import('../dist/core/driver.js?refreshforce')
  const el = makeElement(400)
  const untrack = track(el, {})
  pump()
  ioCallback([{ target: el, isIntersecting: false }]) // cull it
  place(el, 300) // move into the live band while culled
  pump()
  assert.ok(!el.classes.has('sv-live'), 'a culled entry is not measured on a plain scroll frame')
  refresh()
  pump()
  assert.ok(el.classes.has('sv-live'), 'refresh() forces one geometry pass through the culled entry')
  untrack()
  global.IntersectionObserver = fileObserver
})

test('driver: a bordered root shares one origin between update() pin progress and scrollToScene()', async () => {
  const { track, scrollToScene } = await import('../dist/core/driver.js?rootorigin')
  const rootRect = { top: 100, bottom: 620, height: 520 }
  const rootEl = {
    clientTop: 10, // e.g. a 10px top border
    clientHeight: 500, // border-box minus the top+bottom border, unlike the 520px bounding rect
    scrollTop: 0,
    getBoundingClientRect: () => ({ ...rootRect }),
    scrollTo(opts) {
      rootEl.lastScrollTo = opts
    },
  }
  const child = makeElement(2000)
  place(child, -200)
  const untrack = track(child, { pin: true, root: rootEl })
  assert.ok(observed.has(rootEl), 'the root is observed by the ResizeObserver too')
  pump()
  assert.equal(child.vars['--sv-pin'], '0.2067', 'origin uses root.clientTop, vp uses root.clientHeight')

  scrollToScene(child, 1, 3, false, rootEl)
  const delta = rootEl.lastScrollTo.top - rootEl.scrollTop
  rootEl.scrollTop = rootEl.lastScrollTo.top
  place(child, child.rect.top - delta) // simulate the root having scrolled by that delta
  pump()
  assert.equal(
    child.vars['--sv-pin'],
    '0.5000',
    'the offset scrollToScene computed lands where update() reports the same progress'
  )
  untrack()
})

test('driver: a tracker under a hidden custom scroll root writes a finite --sv-t, never NaN (ADU-354 item 7)', async () => {
  const { track } = await import('../dist/core/driver.js?hiddenroot')
  const rootEl = {
    clientTop: 0,
    clientHeight: 0, // display: none
    scrollTop: 0,
    getBoundingClientRect: () => ({ top: 0, bottom: 0, height: 0 }),
  }
  const child = makeElement(400)
  place(child, 0, 0) // its rect is all zeros too while the root is hidden
  const travels = []
  const untrack = track(child, { travel: true, root: rootEl, onTravel: (v) => travels.push(v) })
  pump()
  assert.equal(child.vars['--sv-t'], '0.0000', 'the written var is finite, not NaN')
  assert.ok(travels.every((v) => Number.isFinite(v)), 'onTravel never receives NaN')
  untrack()
})

test('driver: measuredViewport serves onTravel the frame height without another layout read or argument', async () => {
  const { track, measuredViewport } = await import('../dist/core/driver.js?travelviewport')
  let reads = 0
  const rootEl = {
    clientTop: 0,
    get clientHeight() { reads++; return 300 },
    scrollTop: 0,
    getBoundingClientRect: () => ({ top: 0, bottom: 300, height: 300 }),
  }
  const child = makeElement(100), page = makeElement(100)
  place(child, 100)
  place(page, 100)
  const calls = []
  const stopChild = track(child, { view: false, root: rootEl, onTravel: (...args) => calls.push([...args, measuredViewport(child)]) })
  pump()
  assert.deepEqual(calls, [[0.5, 300]], 'the callback still gets t alone; a custom root measures its clientHeight')
  assert.equal(reads, 1, 'one read for the frame, shared with the callback')
  stopChild()
  const stopPage = track(page, { view: false, onTravel: (...args) => calls.push([...args, measuredViewport(page)]) })
  pump()
  assert.deepEqual(calls.at(-1).slice(1), [window.innerHeight], 'the page measures the window height')
  stopPage()
  assert.equal(measuredViewport(page), 0, 'a released element has no measurement')
})

test('driver: readPinOffset resolves rem, em, vh/svh/lvh/dvh, vw and bare numbers to px', async () => {
  window.innerWidth = 400
  const { track } = await import('../dist/core/driver.js?pinunits')

  const cases = [
    { raw: '4rem', elFont: '20px', px: 64 }, // 4 * the root's 16px font-size
    { raw: '2em', elFont: '32px', px: 64 }, // 2 * the element's own 32px font-size
    { raw: '10vh', elFont: '16px', px: 100 }, // 10% of innerHeight 1000
    { raw: '10svh', elFont: '16px', px: 100 },
    { raw: '10lvh', elFont: '16px', px: 100 },
    { raw: '10dvh', elFont: '16px', px: 100 },
    { raw: '25vw', elFont: '16px', px: 100 }, // 25% of innerWidth 400
    { raw: '64', elFont: '16px', px: 64 }, // a bare number reads as px
  ]

  for (const { raw, elFont, px } of cases) {
    global.getComputedStyle = (target) => ({
      getPropertyValue: (n) => (n === '--sv-pin-offset' ? raw : ''),
      fontSize: target === document.documentElement ? '16px' : elFont,
    })
    const el = makeElement(3000)
    const untrack = track(el, { pin: true })
    place(el, px) // the stage sticks at `px` from the top: progress 0 there
    pump()
    assert.equal(el.vars['--sv-pin'], '0.0000', `${raw} resolves to ${px}px`)
    untrack()
  }
  delete global.getComputedStyle
  delete window.innerWidth
})

test('driver: em in --sv-pin-offset resolves against the stage, the element the CSS applies it to', async () => {
  const { track } = await import('../dist/core/driver.js?pinstage')
  // The CSS puts the value in `top:` and `height:` on `.sv-stage`, so `em`
  // resolves against the STAGE's font size. Measured in Chrome: a wrapper at
  // font-size 10px around a stage at 20px, `--sv-pin-offset: 4em` declared on
  // the wrapper, renders the stage at top: 80px. Reading the wrapper's own
  // font size gave the math 40px and the two disagreed (ADU-191).
  const el = makeElement(1720) // span = 1720 - 1000 + 80 = 800
  el.stage = makeElement(600)
  global.getComputedStyle = (target) => ({
    getPropertyValue: (n) => (n === '--sv-pin-offset' ? '4em' : ''),
    fontSize: target === el.stage ? '20px' : '10px',
  })
  const untrack = track(el, { pin: true })
  place(el, 0) // progress = offset / span: 80/800 with the stage, 40/760 without
  pump()
  assert.equal(el.vars['--sv-pin'], '0.1000', '4em is 4 * the stage font size')
  untrack()
  delete global.getComputedStyle
})

test('driver: a once entry releases by identity, so an onLive that re-tracks keeps its replacement', async () => {
  const { track } = await import('../dist/core/driver.js?onceretrack')
  const el = makeElement(400)
  place(el, 300) // inside the live band on the first frame, so once fires immediately
  let untrackReplacement = () => {}
  const untrackOnce = track(el, {
    once: true,
    onLive: (live) => {
      if (live) untrackReplacement = track(el, { travel: true })
    },
  })
  pump()
  assert.ok(observed.has(el), 'the replacement entry installed by onLive is observed')

  place(el, 1000)
  pump()
  assert.equal(el.vars['--sv-t'], '0.0000', 'the replacement keeps being measured after the once entry self-released')
  place(el, 300)
  pump()
  assert.equal(el.vars['--sv-t'], '0.5000', 'and keeps updating on later frames')

  untrackOnce() // stale: the once entry deleted itself before calling onLive
  assert.ok(observed.has(el), 'the stale untrack must not unobserve the replacement')
  untrackReplacement()
})

test('driver: an untrack from one callback cancels the same frame\'s write to the entry it released', async () => {
  const { track } = await import('../dist/core/driver.js?sameframeuntrack')
  const first = makeElement(400)
  const second = makeElement(400)
  place(first, 300) // both inside the live band on the first frame
  place(second, 300)

  const secondLog = []
  let untrackSecond = () => {}
  const untrackFirst = track(first, { onLive: () => untrackSecond() })
  untrackSecond = track(second, { travel: true, onLive: (v) => secondLog.push(v) })
  pump()

  assert.ok(first.classes.has('sv-live'), 'the first entry went live and released the second one')
  assert.ok(!('--sv-t' in second.vars), 'the released entry gets no further write in the same frame')
  assert.ok(!second.classes.has('sv-live'), 'and no sv-live it would never take off again')
  assert.deepEqual(secondLog, [], 'and no onLive after its untrack returned')
  assert.equal(second.vars['--sv-live'], '1', 'the released entry settled visible')
  untrackFirst()
})

test('driver: an onLive that untracks itself gets no write after the callback returns', async () => {
  const { track } = await import('../dist/core/driver.js?selfuntrack')
  const el = makeElement(400)
  place(el, 2000) // outside the live band
  let untrackSelf = () => {}
  untrackSelf = track(el, { travel: true, onLive: (live) => { if (live) untrackSelf() } })
  pump() // an off-band frame, so --sv-view/--sv-t get their first write

  place(el, 300) // into the band: isLive flips, onLive fires and self-untracks
  pump()
  assert.ok(!('--sv-view' in el.vars), 'no --sv-view write survives the self-untrack')
  assert.ok(!('--sv-t' in el.vars), 'no --sv-t write survives the self-untrack')
  assert.equal(el.vars['--sv-live'], '1', 'the release still settled the element visible')
})

test('driver: an onLive that re-tracks itself without travel leaves no --sv-t from the old entry', async () => {
  const { track } = await import('../dist/core/driver.js?selfreplace')
  const el = makeElement(400)
  place(el, 2000) // outside the live band
  let untrackCurrent = () => {}
  untrackCurrent = track(el, {
    travel: true,
    onLive: (live) => {
      if (live) untrackCurrent = track(el, {}) // the replacement declares no travel
    },
  })
  pump() // an off-band frame, so the old entry's --sv-t gets its first write

  place(el, 300) // into the band: isLive flips, onLive replaces this entry mid-apply
  pump()
  assert.ok(!('--sv-t' in el.vars), 'the old, released entry must not write --sv-t for its replacement')
  untrackCurrent()
})

test('driver: the driver owns the live state, a className rewrite that drops sv-live is re-asserted', async () => {
  const { track } = await import('../dist/core/driver.js?liveowner')
  const el = makeElement(400)
  place(el, 300) // inside the live band
  const untrack = track(el, {})
  pump()
  assert.ok(el.classes.has('sv-live'))
  assert.equal(el.vars['--sv-live'], '1', 'the flag is written inline too, where a className rewrite cannot reach it')

  // React's <Track> renders className={'sv ' + className}: a prop change
  // rewrites the whole attribute and takes the driver's classes with it
  el.classes.clear()
  delete el.vars['--sv-live']
  pump()
  assert.ok(el.classes.has('sv-live'), 'the next frame resolves the element live again')
  assert.ok(el.classes.has('sv'), 'and puts .sv back with it')
  assert.equal(el.vars['--sv-live'], '1', 'and re-asserts the inline flag')
  untrack()

  // a settled `once` entry has no tracker left to re-assert anything: the
  // inline flag is the whole reason such a section survives the same rewrite
  const once = makeElement(400)
  place(once, 300)
  const stop = track(once, { once: true })
  pump()
  assert.equal(once.vars['--sv-live'], '1', 'the settled once entry carries the flag inline')
  once.classes.clear()
  pump()
  assert.equal(once.vars['--sv-live'], '1', 'and keeps it with no tracker left to help')
  stop()
})

// styles/pin.css, comments stripped (a doc comment naming a selector is not a
// rule), as selector-list + body pairs. Nested at-rules never match as a whole
// (their body holds braces), so their inner rules are what land here.
const readCss = (name) =>
  readFileSync(new URL(`../styles/${name}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rulesOf = (css) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    // split on top-level commas only: the one inside `:is(.sv, [data-sv])`
    // separates no selectors, and splitting it hid every guard from this file
    selectors: m[1].split(/,(?![^()]*\))/).map((s) => s.replace(/\s+/g, ' ').trim()),
    body: m[2].replace(/\s+/g, ' ').trim(),
  }))
const pinCss = readCss('pin.css')
// every sheet, not the two that happen to carry guards today: a no-JS guard
// added to a third file needs its released twin just as much
const guardRules = readdirSync(new URL('../styles/', import.meta.url))
  .filter((name) => name.endsWith('.css'))
  .flatMap((name) => rulesOf(readCss(name)))
const ruleFor = (selector) => guardRules.find((rule) => rule.selectors.includes(selector))

test('driver: releasing an element settles it to its no-JS rendering, and pin.css guards every preset on that', async () => {
  const { track } = await import('../dist/core/driver.js?releasestatic')
  const el = makeElement(3000)
  const untrack = track(el, { pin: true })
  place(el, -1000)
  pump()
  assert.equal(el.vars['--sv-pin'], '0.5000', 'the pin clock runs while tracked')

  untrack()
  assert.ok(!('--sv-pin' in el.vars), 'the clock the presets read is gone')
  assert.ok(el.attrs.has('data-sv-off'), 'and the element is marked released, for the static guards in the presets')
  assert.ok(el.classes.has('sv'), '.sv still stays: server markup keeps its authored [data-sv] either way')

  // the marker is an attribute on purpose: React's <Track> renders
  // `className={'sv ' + className}`, so a prop change rewrites the whole class
  // attribute. A released element has no tracker left to put a dropped class
  // back, and the stage would snap to sticky + overflow hidden with the
  // curtains over the content, permanently.
  el.classes.clear()
  assert.ok(el.attrs.has('data-sv-off'), 'a className rewrite that drops every driver class leaves the marker in place')
  assert.equal(el.vars['--sv-live'], '1', 'and the settled entrance flag with it')

  const retrack = track(el, {})
  assert.ok(!el.attrs.has('data-sv-off'), 'tracking it again takes the marker back off')
  retrack()

  // the marker is only half the contract: without these guards a released
  // element keeps closed curtains over its content, a stacked deck, an
  // unfinished sv-range, an overlapping spread and a sticky, clipping stage,
  // none of which the no-JS rendering has. The e2e invariant proves the
  // computed values.
  const settled = {
    '[data-sv-off] .sv-curtain-l': 'display: none',
    '[data-sv-off] .sv-curtain-r': 'display: none',
    '[data-sv-off] .sv-deck': 'display: block',
    '[data-sv-off] .sv-deck > *': 'translate: none',
    '[data-sv-off] .sv-range > *': '--sv-r: 1',
    '[data-sv-off] .sv-reading > *': 'opacity: 1',
    '[data-sv-off] .sv-rail': 'translate: none',
    '[data-sv-off] .sv-counter': '--sv-int: var(--sv-max, 100)',
    '[data-sv-off] .sv-stage': 'position: static',
    '[data-sv-off] .sv-spread > *': 'translate: none', // core.css, the scrub idiom settles overlapping without it
    // and the same idiom with the tracker ON the spread container, where the
    // marker lands on the .sv-spread itself and no ancestor carries it
    '.sv-spread[data-sv-off] > *': 'translate: none',
  }
  for (const [selector, declaration] of Object.entries(settled)) {
    const rule = ruleFor(selector)
    assert.ok(rule, `the presets settle the released state with a \`${selector}\` rule`)
    assert.ok(rule.body.includes(declaration), `\`${selector}\` declares \`${declaration}\`, got \`${rule.body}\``)
  }

  // Every no-JS guard needs the released twin, or the CHANGELOG claim ("a
  // released element settles to its no-JS rendering") holds for some presets
  // and lies about the rest. The twin must put `[data-sv-off]` where the guard
  // puts its TRACKER, so the two match the same elements: on an ancestor when
  // the guard demands one, and on the target's own head compound when it does
  // not, since a guard with no ancestor requirement also fires when the tracked
  // element IS the target (`<div class="sv sv-spread" data-sv data-sv-travel>`,
  // the documented scrub idiom). Deriving the twin from the selector STRING
  // gave those guards a descendant-only twin that can never fire for them.
  // The pin.css no-JS plain twins (loop8-7 C3) express the same "tracked
  // ancestor" shape as one bare `.sv` or `[data-sv]` selector instead of the
  // `:is()` group, so the same tracker ancestor requirement applies to them.
  const trackerAncestor = /^(?::is\(\.sv, \[data-sv\]\)|\.sv|\[data-sv\])\s+/
  // The one guard that needs no twin, with its reason, so the exemption is a
  // decision and not an accident: this one only re-derives --sv-act from
  // --sv-live, and releaseEntry() writes an inline `--sv-live: 1` on the
  // released element, which lands the same finished value the guard would
  // (`--sv-act: calc(var(--sv-live) * var(--sv-acts-count, 3))`). The e2e
  // release block reads the computed --sv-act against the no-JS page.
  const noTwin = {
    'html:not(.sv-on) .sv-acts:not(.sv-ui)':
      'the inline --sv-live: 1 the release writes already lands the finished --sv-act',
  }
  for (const selector of Object.keys(noTwin)) {
    assert.ok(ruleFor(selector), `the twin exemption names \`${selector}\`, which is not a guard in styles/ any more`)
  }
  for (const rule of guardRules) {
    for (const selector of rule.selectors) {
      if (!selector.startsWith('html:not(.sv-on)') || noTwin[selector]) continue
      const rest = selector.slice('html:not(.sv-on)'.length).trim()
      const target = rest.replace(trackerAncestor, '')
      assert.ok(ruleFor(`[data-sv-off] ${target}`), `\`${selector}\` has its released twin \`[data-sv-off] ${target}\``)
      if (trackerAncestor.test(rest)) continue
      const self = target.replace(/^\S+/, (head) => `${head}[data-sv-off]`)
      assert.ok(
        ruleFor(self),
        `\`${selector}\` needs no tracker ancestor, so it fires when the tracked element IS the target: that case needs the \`${self}\` twin too`
      )
    }
  }

  // a selector list is all-or-nothing in a parser that predates :is()
  // (Firefox below 78 is the only engine inside the floor the @supports block
  // does not already cover): a released guard sharing a rule with an :is()
  // selector is dropped whole, exactly where it must survive
  for (const rule of guardRules) {
    const released = rule.selectors.filter((s) => s.includes('[data-sv-off]'))
    if (!released.length) continue
    const withIs = rule.selectors.filter((s) => s.includes(':is('))
    assert.equal(withIs.length, 0, `\`${released[0]}\` shares a rule with \`${withIs[0]}\`, which drops both pre-:is()`)
  }
})

test('driver: a released ancestor never settles a still-tracked descendant', async () => {
  const { track } = await import('../dist/core/driver.js?nestedrelease')
  // nested trackers are a first-class pattern (styles/core.css: the NEAREST
  // tracker owns spread), and the released marker is read as `[data-sv-off] X`,
  // which matches through any depth: marking the outer one would settle every
  // preset under the inner one while its clock is still running.
  const outer = makeElement(3000)
  const inner = makeElement(3000)
  nest(outer, inner)
  place(outer, -1000)
  place(inner, -1000)
  const stopOuter = track(outer, {})
  const stopInner = track(inner, { pin: true })
  pump()
  assert.equal(inner.vars['--sv-pin'], '0.5000', 'the inner clock runs while both are tracked')

  stopOuter()
  assert.equal(outer.vars['--sv-live'], '1', 'the released ancestor lifts its OWN entrance immediately: its opacity does not wait on a nested tracker')
  assert.ok(!outer.attrs.has('data-sv-off'), 'a released ancestor stays unmarked while a descendant is still tracked')
  assert.ok(!inner.attrs.has('data-sv-off'), 'and the descendant is never marked by another entry release')
  place(inner, -500)
  pump()
  assert.equal(inner.vars['--sv-pin'], '0.2500', 'the inner clock keeps running after the outer release')

  stopInner()
  assert.ok(inner.attrs.has('data-sv-off'), 'releasing the inner tracker marks it')
  assert.ok(outer.attrs.has('data-sv-off'), 'and the ancestor waiting on it takes its marker then, or its own presets freeze for good')

  // the other order: a marked ancestor must not settle a tracker that starts
  // under it later (stopScan() then a re-mount of one section)
  const restart = track(inner, { pin: true })
  assert.ok(!inner.attrs.has('data-sv-off'), 'tracking takes the marker off the element')
  assert.ok(!outer.attrs.has('data-sv-off'), 'and off its whole ancestor chain, whose marker reaches it just as well')
  restart()
})

test('driver: retracking a container settled through settleUntracked() drops the deferred --sv-live lift, not just the marker', async () => {
  // settleUntracked() (a failed scan's own container, still holding a
  // nested tracker) queues the element in BOTH the marker set and the
  // --sv-live lift set while containsTracked() is true. clearReleased()
  // must clear it from both when the container is tracked again, or the
  // OLD deferred lift outlives this retrack entirely and fires a second,
  // spurious --sv-live write whenever the nested tracker eventually
  // releases, long after this container moved on to its own lifecycle.
  const { track, settleUntracked } = await import('../dist/core/driver.js?deferredliveretrack')
  const outer = makeElement(3000)
  const inner = makeElement(3000)
  nest(outer, inner)
  place(outer, -1000)
  place(inner, -1000)
  const liveCalls = []
  const setProperty = outer.style.setProperty
  outer.style.setProperty = (name, value, priority) => {
    if (name === '--sv-live' && value === '1') liveCalls.push('live')
    return setProperty(name, value, priority)
  }

  const stopInner = track(inner, { pin: true })
  settleUntracked(outer) // deferred: inner is still tracked, outer.contains(inner)
  assert.equal(liveCalls.length, 0, 'deferred: nothing tracked settleUntracked() while a descendant is still live')
  assert.ok(!outer.attrs.has('data-sv-off'))

  const stopOuter = track(outer, {}) // retrack before inner ever releases
  assert.equal(liveCalls.length, 0, 'retracking clears the pending state, not settling it')

  stopOuter() // an ordinary release now: releaseEntry() writes --sv-live immediately
  assert.equal(liveCalls.length, 1, 'the immediate write from THIS release')
  assert.ok(!outer.attrs.has('data-sv-off'), 'still deferred: inner is still tracked')

  stopInner() // the nested tracker finally releases: settleDeferred() resolves outer
  assert.equal(liveCalls.length, 1, 'no second write from the stale settleUntracked() lift the retrack should have cleared')
  assert.ok(outer.attrs.has('data-sv-off'))
})

test('driver: a `once` descendant settling hands the waiting ancestor its marker', async () => {
  // a query string this file uses nowhere else: the same one twice hands the
  // second test the FIRST test's module instance, whose scroll listener was
  // overwritten by every later import, so nothing it tracks ever updates
  const { track } = await import('../dist/core/driver.js?oncedescendant')
  // a fire-and-forget `once` entry leaves `entries` inside apply(), not through
  // releaseEntry(): the second exit from the map. An ancestor released while it
  // was still tracked waits on it, and without the sweep on that path it waits
  // forever, its stage sticky and clipping with the curtains over the content.
  const outer = makeElement(3000)
  const inner = makeElement(400)
  nest(outer, inner)
  place(outer, -1000)
  place(inner, 2000) // below the live band: not latched yet
  const stopOuter = track(outer, { pin: true })
  const stopInner = track(inner, { once: true })
  pump()

  stopOuter()
  assert.ok(!outer.attrs.has('data-sv-off'), 'the ancestor waits while the once descendant is still tracked')

  place(inner, 300) // into the band: `once` latches and the entry settles itself out
  pump()
  assert.ok(inner.classes.has('sv-live'), 'the once entry latched live')
  assert.ok(outer.attrs.has('data-sv-off'), 'and its settle hands the waiting ancestor the marker')
  assert.ok(!inner.attrs.has('data-sv-off'), 'while the settled element itself stays live, never released')

  stopInner() // the handle is stale (the settle already left the map), and changes nothing
  assert.ok(outer.attrs.has('data-sv-off'), 'the stale untrack handle leaves the ancestor marked')
})

test('driver: an ancestor that gives up its marker for a new tracker takes it back', async () => {
  const { track } = await import('../dist/core/driver.js?clearrelease')
  // a released shell (stopScan(), a Boot unmount) with one section re-mounting
  // inside it: track() strips the marker off the whole chain so the new clock
  // is not settled static, and the shell is still released, so it must take the
  // marker back as soon as that section goes again.
  const outer = makeElement(3000)
  place(outer, -1000)
  const stopOuter = track(outer, { pin: true })
  pump()
  stopOuter()
  assert.ok(outer.attrs.has('data-sv-off'), 'released with nothing inside, the shell is marked')

  const inner = makeElement(3000)
  nest(outer, inner)
  place(inner, -1000)
  const stopInner = track(inner, { pin: true })
  assert.ok(!outer.attrs.has('data-sv-off'), 'a tracker starting under it takes the marker off the chain')
  pump()
  assert.equal(inner.vars['--sv-pin'], '0.5000', 'so the re-mounted section animates')

  stopInner()
  assert.ok(inner.attrs.has('data-sv-off'), 'the section is marked when it goes')
  assert.ok(outer.attrs.has('data-sv-off'), 'and the shell takes its marker back, or its own presets freeze for good')

  // the same one level deeper: the chain walk clears an untracked middle node
  // too, and that node was never released, so only the shell comes back
  const shell = makeElement(3000)
  const middle = makeElement(3000)
  const leaf = makeElement(3000)
  nest(shell, middle)
  nest(middle, leaf)
  place(shell, -1000)
  place(leaf, -1000)
  const stopShell = track(shell, { pin: true })
  pump()
  stopShell()
  const stopLeaf = track(leaf, { pin: true })
  assert.ok(!shell.attrs.has('data-sv-off'), 'a grandchild tracker unmarks the shell too')
  pump()
  stopLeaf()
  assert.ok(shell.attrs.has('data-sv-off'), 'and the shell takes its marker back when the grandchild goes')
  assert.ok(!middle.attrs.has('data-sv-off'), 'the untracked node in between was never released and stays bare')
})

test('styles/pin.css: below the individual-transform floor the deck unstacks, the curtains hide and the stage releases, with JS on', () => {
  // Chrome 88-103, Firefox 60-71, Safari 13-14.0 run the driver, so html.sv-on
  // is on and the no-JS guards cannot fire, while translate/rotate/scale are
  // dropped and the deck's grid stacking (plain layout) survives on its own.
  const block = pinCss.match(/@supports\s+not\s*\(\s*translate:\s*0\s*\)\s*\{([\s\S]*?)\n\}/)
  assert.ok(block, 'pin.css carries an `@supports not (translate: 0)` block')
  const rules = rulesOf(block[1])
  const deck = rules.find((rule) => rule.selectors.includes('.sv .sv-deck'))
  assert.ok(deck && deck.body.includes('display: block'), `the deck unstacks: ${deck?.body}`)
  for (const side of ['l', 'r']) {
    const curtain = rules.find((rule) => rule.selectors.includes(`html:not([data-sv-compat]) .sv .sv-curtain-${side}`))
    assert.ok(curtain && /display:\s*none/.test(curtain.body), `curtain-${side} hides: ${curtain?.body}`)
  }
  // ADU-149: unstacking the deck is not enough on its own. `.sv-stage` keeps
  // `position: sticky; height: 100vh; overflow: hidden` (its base rule),
  // whose only escapes used to be the no-JS, released and reduced-motion
  // guards, never this block: an unstacked deck taller than one viewport
  // still clipped past the first card. The block must release the stage
  // the same way its reduced-motion twin already does.
  // ADU-168: scoped to a page WITHOUT compat() since round 7. compat's fallback
  // sheet animates the curtains and the rail from --sv-pin, which is computed
  // from the very skeleton this rule releases, so a release that ignored the
  // marker disarmed the module it shares the floor with.
  const stage = rules.find((rule) => rule.selectors.includes('html:not([data-sv-compat]) .sv-stage'))
  assert.ok(stage, 'the block resets `.sv-stage`, or an unstacked deck taller than one viewport still clips')
  for (const declaration of ['position: static', 'height: auto', 'overflow: visible']) {
    assert.ok(stage.body.includes(declaration), `\`.sv-stage\` declares \`${declaration}\`, got \`${stage.body}\``)
  }
})

test('driver: an onTravel or an onPin that untracks its own element gets no write and no later callback', async () => {
  const { track } = await import('../dist/core/driver.js?callbackguard')

  // onTravel runs before the pin and scene writes: an untrack there must stop
  // the frame right where it is, or --sv-pin/--sv-scene land inline on an
  // element releaseEntry has already cleaned up, and stay there forever
  const travelEl = makeElement(3000)
  place(travelEl, -1000)
  const travelScenes = []
  let stopTravel = () => {}
  stopTravel = track(travelEl, {
    travel: true,
    pin: true,
    scenes: 4,
    onTravel: () => stopTravel(),
    onScene: (i) => travelScenes.push(i),
  })
  pump()
  assert.ok(!('--sv-t' in travelEl.vars), 'the release cleaned up the var written before the callback')
  assert.ok(!('--sv-pin' in travelEl.vars), 'no --sv-pin written after the untrack returned')
  assert.ok(!('--sv-scene' in travelEl.vars), 'no --sv-scene either')
  assert.deepEqual(travelScenes, [], 'and no onScene for a callback that already released this entry')

  // same one step later: onPin runs before the scene block
  const pinEl = makeElement(3000)
  place(pinEl, -1000)
  const pinScenes = []
  let stopPin = () => {}
  stopPin = track(pinEl, {
    pin: true,
    scenes: 4,
    onPin: () => stopPin(),
    onScene: (i) => pinScenes.push(i),
  })
  pump()
  assert.ok(!('--sv-pin' in pinEl.vars), 'the release cleaned up the pin clock it had just written')
  assert.ok(!('--sv-scene' in pinEl.vars), 'no --sv-scene written after the untrack returned')
  assert.deepEqual(pinScenes, [], 'and no onScene')
})

test('driver: re-tracking a settled once element clears the stale sv-live, so the entrance replays', async () => {
  const { track } = await import('../dist/core/driver.js?onceretrackflag')
  const el = makeElement(400)
  place(el, 300) // inside the band on the first frame: once latches and settles
  const stop = track(el, { once: true })
  pump()
  assert.ok(el.classes.has('sv-live'), 'the once entry latched live and released itself')
  stop() // stale: the once branch already left the map, so this is a no-op
  assert.ok(el.classes.has('sv-live'), 'the settled class survives that stale untrack')

  place(el, 2000) // far below the band again, the way a route change re-mounts it
  const stop2 = track(el, { once: true })
  assert.ok(!el.classes.has('sv-live'), 're-tracking clears the class the settled entry left behind')
  assert.ok(!('--sv-live' in el.vars), 'and the inline flag with it')
  pump()
  assert.ok(!el.classes.has('sv-live'), 'the DOM and the driver agree: outside the band, not live')
  place(el, 300)
  pump()
  assert.ok(el.classes.has('sv-live'), 'so the entrance replays when it enters the band again')
  assert.equal(el.vars['--sv-live'], '1')
  stop2()
})

test('driver: the entrance replay hands an authored knob back with its !important (ADU-191)', async () => {
  // The knob round trip reads with getPropertyValue, which answers with the
  // VALUE only. Handing it back through a bare setProperty rewrites the
  // author's declaration as a normal one, so any `!important` rule in a sheet
  // takes the knob over from that point on: measured in Chrome, an inline
  // `--sv-duration: 400ms !important` against a sheet rule at 3000ms
  // important computed 0.4s before the re-track and 3s after, permanently.
  // The priority travels with the value now, on both knobs.
  const { track } = await import('../dist/core/driver.js?replaypriority')
  const el = makeElement(400)
  // what the flush sees, captured inside the forced read the replay makes
  const duringFlush = []
  global.getComputedStyle = () => {
    duringFlush.push({
      duration: el.vars['--sv-duration'],
      durationPriority: el.priorities['--sv-duration'],
      stagger: el.vars['--sv-stagger'],
      staggerPriority: el.priorities['--sv-stagger'],
    })
    return { opacity: '1', getPropertyValue: () => '' }
  }
  // the author's own knobs, one important, one not: both shapes round-trip
  el.style.setProperty('--sv-duration', '400ms', 'important')
  el.style.setProperty('--sv-stagger', '60ms')

  place(el, 300) // inside the band on the first frame: once latches and settles
  track(el, { once: true })
  pump()
  assert.equal(el.vars['--sv-live'], '1', 'the once entry settled visible, so a re-track has an entrance to replay')

  const stop = track(el, { once: true }) // the replay runs here
  assert.equal(duringFlush.length, 1, 'exactly one forced style update, and it happened')
  assert.equal(duringFlush[0].duration, '0s', 'the knob really was zeroed for the flush')
  assert.equal(
    duringFlush[0].durationPriority,
    'important',
    'and zeroed as !important, or an important sheet rule outranks the zero mid-replay'
  )
  assert.equal(duringFlush[0].stagger, '0s', 'the stagger too')
  assert.equal(duringFlush[0].staggerPriority, 'important', 'and it too as !important')

  assert.equal(el.vars['--sv-duration'], '400ms', 'the authored duration is back')
  assert.equal(el.priorities['--sv-duration'], 'important', 'with the !important the author declared it at')
  assert.equal(el.vars['--sv-stagger'], '60ms', 'and the authored stagger')
  assert.equal(el.priorities['--sv-stagger'], '', 'which was normal, and stays normal')
  stop()
  delete global.getComputedStyle
})

test('driver: an entrance replay leaves no knob behind on an element that authored none (ADU-191)', async () => {
  const { track } = await import('../dist/core/driver.js?replaynoknob')
  const el = makeElement(400)
  global.getComputedStyle = () => ({ opacity: '1', getPropertyValue: () => '' })
  place(el, 300)
  track(el, { once: true })
  pump()
  const stop = track(el, { once: true })
  assert.ok(!('--sv-duration' in el.vars), 'the empty value removed the declaration instead of pinning 0s')
  assert.ok(!('--sv-stagger' in el.vars), 'the stagger too')
  assert.ok(!('--sv-duration' in el.priorities), 'and no orphan priority left in the declaration block')
  stop()
  delete global.getComputedStyle
})

test('driver: the reduced-motion listener falls back to addListener (MediaQueryList below Safari 14)', async () => {
  let legacyListener
  const realMatchMedia = window.matchMedia
  window.matchMedia = () => ({ matches: false, addListener: (fn) => (legacyListener = fn) })
  const { track } = await import('../dist/core/driver.js?addlistener')
  const el = makeElement(400)
  const untrack = track(el, {}) // init() reads matchMedia here
  assert.equal(typeof legacyListener, 'function', 'the listener landed through the legacy addListener')

  place(el, 875) // halfway down the enter ramp
  pump()
  assert.equal(el.vars['--sv-view'], '-0.5000')
  legacyListener({ matches: true })
  pump()
  assert.equal(el.vars['--sv-view'], '0.0000', 'the preference reaches the driver through that listener')
  legacyListener({ matches: false })
  untrack()
  window.matchMedia = realMatchMedia
})

test('driver: scrollToScene jumps instead of gliding under reduced motion', async () => {
  const realMatchMedia = window.matchMedia
  window.matchMedia = () => ({ matches: true, addEventListener: () => {} })
  const { track, scrollToScene } = await import('../dist/core/driver.js?reducedscene')
  const el = makeElement(3000)
  const untrack = track(el, {}) // init() reads matchMedia here
  pump()

  scrollToScene(el, 2, 4) // smooth defaults to true
  assert.equal(window.lastScrollTo.behavior, 'instant', 'reduced motion outranks the caller\'s smooth')

  untrack()
  window.matchMedia = realMatchMedia
})

test('driver: prefersReducedMotion() reads the media query before the first track() (ADU-157)', async () => {
  const realMatchMedia = window.matchMedia
  window.matchMedia = () => ({ matches: true, addEventListener: () => {} })
  const { prefersReducedMotion } = await import('../dist/core/driver.js?prefersbeforetrack')
  assert.equal(prefersReducedMotion(), true, 'correct before anything is ever tracked, not the stale default')
  window.matchMedia = realMatchMedia
})

test('driver: scrollToScene() jumps under reduced motion even before the first track() (ADU-157)', async () => {
  const realMatchMedia = window.matchMedia
  window.matchMedia = () => ({ matches: true, addEventListener: () => {} })
  const { scrollToScene } = await import('../dist/core/driver.js?scrollscenebeforetrack')
  const el = makeElement(3000)
  scrollToScene(el, 2, 4) // smooth defaults to true, and nothing was ever tracked
  assert.equal(window.lastScrollTo.behavior, 'instant', 'reduced motion outranks smooth before any track() too')
  window.matchMedia = realMatchMedia
})

test('driver: below the individual-transform floor the pin helper writes no tall wrapper height (ADU-158)', async () => {
  // styles/pin.css releases `.sv-stage` there (`@supports not (translate: 0)`:
  // position static, height auto, overflow visible), so the section renders at
  // its natural height. A tall inline wrapper height on top of that is two
  // blank viewports under the content, with JS on, exactly what the README's
  // "below the floor nothing breaks" promises does not happen. Same branch as
  // reduced motion: leave the authored height alone.
  window.CSS = { supports: (prop) => prop !== 'translate' }
  const { track } = await import('../dist/core/driver.js?transformfloor')
  const el = makeElement(400)
  el.style.height = '' // no authored height: the pin helper is the only writer
  const untrack = track(el, { pin: '320vh' })
  assert.equal(el.style.height, '', 'no 320vh wrapper below the floor')
  untrack()

  // and the same helper still writes it where the presets actually animate
  window.CSS = { supports: () => true }
  const above = makeElement(400)
  above.style.height = ''
  const stopAbove = track(above, { pin: '320vh' })
  assert.equal(above.style.height, '320vh', 'above the floor the tall wrapper is still the whole skeleton')
  stopAbove()

  // an engine with no CSS.supports at all is below the @supports floor too:
  // the stage is never released there, so the skeleton stays whole
  delete window.CSS
  const ancient = makeElement(400)
  ancient.style.height = ''
  const stopAncient = track(ancient, { pin: '320vh' })
  assert.equal(ancient.style.height, '320vh', 'no answer is not a false: the tall wrapper stays')
  stopAncient()
})

test('driver: every released guard also fires when the tracked element IS the target (ADU-168)', async () => {
  // `data-sv-off` lands on the element whose tracker stopped. A guard written
  // only as `[data-sv-off] X` asks for the marker on an ANCESTOR, so a tracked
  // element carrying the preset class itself (a nested tracker on a `.sv-deck`,
  // the documented scrub idiom on a `.sv-spread`) never settles: its cards stay
  // stacked over each other with the clock gone. `.sv-stage[data-sv-off]`
  // already carried the shape, alone, for the one guard whose animated rule
  // needs no tracker ancestor either.
  let audited = 0
  for (const rule of guardRules) {
    for (const selector of rule.selectors) {
      if (!selector.startsWith('[data-sv-off] ')) continue
      const target = selector.slice('[data-sv-off] '.length).trim()
      const self = target.replace(/^\S+/, (head) => `${head}[data-sv-off]`)
      const twin = ruleFor(self)
      assert.ok(twin, `\`${selector}\` needs its self twin \`${self}\`, or a tracker released ON the target never settles`)
      assert.equal(twin.body, rule.body, `\`${self}\` settles exactly what \`${selector}\` settles`)
      audited++
    }
  }
  assert.ok(audited >= 9, `the audit found ${audited} released guards, so it is reading the sheets`)
})

test('driver: a motion flip reads every pinned position before it writes any of them (ADU-168)', async () => {
  // README: "inside the driver, layout thrashing is impossible by construction".
  // A computed-style read after an inline write in the same tick flushes a style
  // recalc. Reading before writing on the SAME element is free (the height
  // cannot change the computed position), but the pin helper runs once per
  // entry in a loop when the motion preference changes, and there the write on
  // entry N invalidates the style the read on entry N+1 asks for: ordering
  // inside the helper takes N flushes to N-1, not to zero. Three entries, so
  // the difference is visible; one entry cannot tell the two apart.
  window.CSS = { supports: () => true }
  const log = []
  global.getComputedStyle = () => {
    log.push('read')
    return { getPropertyValue: () => '', position: 'static' }
  }
  let motionListener
  const realMatchMedia = window.matchMedia
  // both listener pairs, like every real MediaQueryList
  window.matchMedia = () => ({
    matches: false,
    addEventListener: (_type, fn) => (motionListener = fn),
    removeEventListener: () => {},
    addListener: (fn) => (motionListener = fn),
    removeListener: () => {},
  })
  const { track } = await import('../dist/core/driver.js?pinreadorder')
  const instrument = (el, name) => {
    const setProperty = el.style.setProperty
    el.style.setProperty = (property, value, priority) => {
      if (property === 'height' || property === 'position') log.push(`write ${name} ${property}`)
      setProperty(property, value, priority)
    }
    return el
  }
  const els = [instrument(makeElement(400), 'p1'), instrument(makeElement(400), 'p2'), instrument(makeElement(400), 'p3')]
  const untracks = els.map((el) => track(el, { pin: '320vh' }))
  assert.equal(typeof motionListener, 'function', 'init() registered the motion listener this test flips')
  for (const el of els) {
    assert.equal(el.style.height, '320vh', 'the helper still writes the skeleton it is being timed on')
    assert.equal(el.style.position, 'relative', 'and still gives a static wrapper its containing block')
  }
  assert.ok(log.includes('read'), 'the helper really did ask for the computed position')

  log.length = 0
  motionListener({ matches: true }) // reduce: restore the authored skeleton, no read is owed
  assert.equal(log.filter((step) => step === 'read').length, 0, `reduce needs no computed position, got ${log.join(' → ')}`)

  log.length = 0
  motionListener({ matches: false }) // back to motion: the loop that used to interleave
  assert.equal(log.filter((step) => step === 'read').length, 3, `one read per pinned entry, got ${log.join(' → ')}`)
  assert.ok(
    log.lastIndexOf('read') < log.findIndex((step) => step.startsWith('write')),
    `every read happens before the first write of the whole pass, got ${log.join(' → ')}`
  )
  for (const el of els) assert.equal(el.style.height, '320vh', 'and the pass still rebuilt every skeleton')

  untracks.forEach((untrack) => untrack())
  window.matchMedia = realMatchMedia
  delete global.getComputedStyle
  delete window.CSS
})

test('driver: the file-wide culler culls for real, past the band the rect read stops and one frame after it re-enters it resumes (ADU-161)', async () => {
  // The file's own IntersectionObserver, not a hand-driven one: this is what
  // proves the stub every other test in this file now runs under is a working
  // culler and not an always-intersecting no-op. Weaken it back and this test
  // is the one that goes red.
  const { track } = await import('../dist/core/driver.js?filecull')
  const el = makeElement(400)
  let reads = 0
  const origGet = el.getBoundingClientRect
  el.getBoundingClientRect = () => (reads++, origGet())

  place(el, 300)
  const untrack = track(el, {})
  pump()
  assert.ok(el.classes.has('sv-live'), 'in the band and measured')

  // rootMargin 100% 0px 100% 0px at vh 1000 is a -1000..2000 band: one pixel
  // past its bottom edge is out (edge-adjacent still counts as intersecting,
  // which is why 2000 exactly would not be).
  place(el, 2001)
  pump()
  assert.ok(!el.classes.has('sv-live'), 'the frame before the cull still measured it')
  const culled = reads
  pump()
  pump()
  assert.equal(reads, culled, 'culled by the file observer: no rect read on later frames')

  // exactly on the bottom edge (band.bottom is 2000 at vh 1000): the spec's
  // "even if the intersection has zero area" makes this count as intersecting,
  // so it must come back into measurement here, not only once it clears the
  // edge. A stub written with strict inequality (`>`/`<` instead of `>=`/`<=`
  // in intersectionStep above) leaves it culled and this goes red.
  place(el, 2000)
  pump()
  assert.ok(reads > culled, 'the band edge is inclusive, the rect read resumes exactly at 2000')

  place(el, 300)
  pump()
  assert.ok(reads > culled, 'back inside the band, the rect read resumes')
  assert.ok(el.classes.has('sv-live'), 'and the frame the record schedules measures it live again')
  untrack()
})

test('driver: oversized fitted content releases pin geometry once, observes inner resize, and resets on retrack', async () => {
  const { track } = await import('../dist/core/driver.js?fitflow')
  const el = makeElement(3000)
  const fit = { offsetHeight: 900 }
  fit.hasAttribute = name => name === 'data-sv-fit'
  el.stage = { children: [fit] }
  el.style.height = 'auto'
  el.style.position = ''
  el.querySelector = sel => sel === '.sv-stage' ? el.stage : sel === '.sv-stage > [data-sv-fit]' ? fit : null
  // Native CSS resolves a calc() offset to 64px; the raw parser would give 0.
  global.getComputedStyle = node => ({ top: node === el.stage ? '64px' : 'auto', position: 'static', getPropertyValue: () => 'calc(4rem)' })
  place(el, 64)
  const states = []
  let stop = track(el, { pin: '300vh', onFlow: flow => states.push(flow) })
  pump()
  assert.equal(Number(el.vars['--sv-pin']), 0, 'pin starts at the actual computed sticky top')
  assert.ok(observed.has(fit), 'inner content resizing also wakes the driver')
  assert.equal(el.style.height, '300vh')
  place(el, 0)
  pump()
  assert.ok(Math.abs(Number(el.vars['--sv-pin']) - 64 / 2064) < .0001, 'calc() offset advances pin progress before the wrapper passes viewport top')
  // a fixed-height fit box whose content is taller: the content's height
  // counts, or overflowing copy clips inside a box that "fits" (round 9)
  fit.offsetHeight = 500
  fit.scrollHeight = 1000
  listeners.scroll()
  pump()
  assert.ok(el.hasAttribute('data-sv-flow'), 'overflowing content releases the pin')
  fit.scrollHeight = undefined
  assert.equal(el.style.height, 'auto', 'no empty authored pin stretch remains')
  assert.equal(el.style.position, '')
  fit.offsetHeight = 200
  listeners.scroll()
  pump()
  assert.deepEqual(states, [false, true], 'flow stays latched while the reader is in the section')
  stop()
  assert.ok(!observed.has(fit), 'releases the inner observation')
  assert.ok(!el.hasAttribute('data-sv-flow'))
  stop = track(el, { pin: '300vh', onFlow: flow => states.push(flow) })
  pump()
  assert.deepEqual(states, [false, true, false])
  assert.equal(el.style.height, '300vh')
  stop()
  delete global.getComputedStyle
})

test('driver: the fit check counts the fit node\'s own offset inside the stage (N2)', async () => {
  // A padded stage or a heading before the fit box moves the box's own
  // start away from the stage's top: the box can fit its own height and
  // still clip against overflow: hidden if its offsetTop is never counted
  // (CLAUDE.md pin geometry notes, offset chains not bounding rects).
  const { track } = await import('../dist/core/driver.js?fitoffset')
  const el = makeElement(3000)
  const stage = { clientHeight: 400 }
  const fit = { offsetHeight: 350, scrollHeight: 350, offsetTop: 100, parentElement: stage, offsetParent: stage }
  fit.hasAttribute = name => name === 'data-sv-fit'
  stage.children = [fit]
  el.stage = stage
  el.style.height = 'auto'
  el.style.position = ''
  el.querySelector = sel => sel === '.sv-stage' ? el.stage : sel === '.sv-stage > [data-sv-fit]' ? fit : null
  place(el, 0)
  const states = []
  let stop = track(el, { pin: '300vh', onFlow: flow => states.push(flow) })
  pump()
  assert.deepEqual(states, [true], 'a fit box offset 100 into a 400px stage clips at 450: releases the pin')
  assert.ok(el.hasAttribute('data-sv-flow'))
  stop()

  fit.offsetTop = 0
  const states2 = []
  stop = track(el, { pin: '300vh', onFlow: flow => states2.push(flow) })
  pump()
  assert.deepEqual(states2, [false], 'the same box starting at the stage top (350 < 401) stays pinned')
  assert.ok(!el.hasAttribute('data-sv-flow'))
  stop()
})

test('driver: an outer flow latches every nested tracked entry too, not only its own', async () => {
  // [data-sv-flow] .sv-stage (styles/pin.css) releases EVERY descendant
  // stage, not only the outer one's: a nested tracker's own pin geometry
  // and onFlow callback must follow it there, or its tall wrapper sits
  // under a now-static stage with nothing to release it (round 15 item 3).
  const { track } = await import('../dist/core/driver.js?nestedflow')
  const outer = makeElement(3000)
  const fit = { offsetHeight: 900 }
  fit.hasAttribute = name => name === 'data-sv-fit'
  outer.stage = { children: [fit] }
  outer.style.height = 'auto'
  outer.style.position = ''
  outer.querySelector = sel => sel === '.sv-stage' ? outer.stage : sel === '.sv-stage > [data-sv-fit]' ? fit : null
  const inner = makeElement(400)
  nest(outer, inner)
  place(outer, 0)
  place(inner, 100)
  const outerFlows = []
  const innerFlows = []
  const stopOuter = track(outer, { pin: '300vh', onFlow: flow => outerFlows.push(flow) })
  const stopInner = track(inner, { pin: '150vh', onFlow: flow => innerFlows.push(flow) })
  pump()
  assert.equal(inner.style.height, '150vh', 'the nested entry pinned normally before the outer overflowed')
  assert.ok(!outer.hasAttribute('data-sv-flow'))
  assert.ok(!inner.hasAttribute('data-sv-flow'))
  // no getComputedStyle stub here (pinOffset resolves to 0), so the fit box
  // must clear the FULL viewport height to overflow: comfortably past 1000.
  fit.offsetHeight = 500
  fit.scrollHeight = 1200
  listeners.scroll()
  pump()
  assert.ok(outer.hasAttribute('data-sv-flow'), 'the outer entry flows on its own overflow')
  assert.ok(inner.hasAttribute('data-sv-flow'), 'the nested entry flows too: its stage is released by the same CSS rule')
  assert.equal(inner.style.height, '', 'the nested entry drops its own tall wrapper (no height ever authored on it)')
  assert.deepEqual(outerFlows, [false, true])
  // the nested entry has no fit box of its own, so it never resolves an
  // initial false the way a fit-bearing entry does: its first onFlow call
  // is the latch this fix adds, exactly once.
  assert.deepEqual(innerFlows, [true], 'the nested entry gets its own onFlow(true), one call')
  stopOuter(); stopInner()
})

test('driver: attach() latches a tracker mounted under an ancestor already in flow', async () => {
  // a React <Track> retrack (releaseEntry drops data-sv-flow, the new entry
  // starts with flow undefined), a CMS block mounted later, or a manual
  // retrack: the entry was never live when its ancestor overflowed, so the
  // round-15 propagation above never reaches it, its own stage is already
  // static (`[data-sv-flow] .sv-stage`, pin.css), and it can never overflow
  // on its own to latch itself. attach() must latch it immediately
  // (round 16 item 2).
  const { track } = await import('../dist/core/driver.js?attachflow')
  const outer = makeElement(3000)
  const fit = { offsetHeight: 900 }
  fit.hasAttribute = name => name === 'data-sv-fit'
  outer.stage = { children: [fit] }
  outer.style.height = 'auto'
  outer.style.position = ''
  outer.querySelector = sel => sel === '.sv-stage' ? outer.stage : sel === '.sv-stage > [data-sv-fit]' ? fit : null
  place(outer, 0)
  const stopOuter = track(outer, { pin: '300vh' })
  pump()
  assert.ok(!outer.hasAttribute('data-sv-flow'))
  fit.offsetHeight = 500
  fit.scrollHeight = 1200
  listeners.scroll()
  pump()
  assert.ok(outer.hasAttribute('data-sv-flow'), 'the outer entry has already switched to flow')

  // attach a nested tracker now: it was not live when the outer overflowed
  const inner = makeElement(400)
  nest(outer, inner)
  place(inner, 100)
  const innerFlows = []
  const stopInner = track(inner, { pin: '150vh', onFlow: flow => innerFlows.push(flow) })
  assert.ok(inner.hasAttribute('data-sv-flow'), 'latched at attach() time, before the first frame')
  assert.equal(inner.style.height, '', 'no pin height is ever authored on it')
  assert.deepEqual(innerFlows, [true], 'onFlow(true) once, synchronously')

  // untrack and retrack (the React <Track> retrack shape): the ancestor is
  // still in flow, so the fresh entry latches again
  stopInner()
  assert.ok(!inner.hasAttribute('data-sv-flow'))
  const innerFlows2 = []
  const stopInner2 = track(inner, { pin: '150vh', onFlow: flow => innerFlows2.push(flow) })
  assert.ok(inner.hasAttribute('data-sv-flow'))
  assert.deepEqual(innerFlows2, [true])
  stopOuter(); stopInner2()
})

test('refresh replaces stage and fit geometry and transfers resize subscriptions', async () => {
  const { track, refresh } = await import('../dist/core/driver.js?round12replace')
  const el = makeElement(3000), old = makeElement(600), next = makeElement(800)
  const oldFit = makeElement(200), nextFit = makeElement(200)
  for (const [stage, fit, width] of [[old, oldFit, 700], [next, nextFit, 400]]) {
    nest(el, stage); nest(stage, fit)
    stage.children = [fit]; stage.clientWidth = width; stage.clientHeight = stage.offsetHeight = stage.rect.height
    fit.attrs.set('data-sv-fit', ''); fit.offsetHeight = fit.scrollHeight = 200
  }
  el.stage = old
  place(el, -1100)
  let progress
  const states = []
  const stop = track(el, { pin: true, onPin: p => progress = p, onFlow: v => states.push(v) })
  try {
    pump()
    el.stage = next
    refresh(); pump()
    assert.equal(el.vars['--sv-stage-width'], '400.0000px')
    assert.equal(progress, .5)
    assert.ok(observed.has(next) && observed.has(nextFit))
    assert.ok(!observed.has(old) && !observed.has(oldFit))
    nextFit.scrollHeight = 900
    pump()
    assert.deepEqual(states, [false, true], 'replacement fit content controls flow fallback')
  } finally { stop() }
  assert.ok(!observed.has(next) && !observed.has(nextFit))
})

test('driver: refresh() batches the pin-origin read across every pinned entry into one flush, not N', async () => {
  // readStageOrigin toggles position:static then reads offsetTop up the
  // chain: run per entry in a loop, and the next entry's read forces a
  // style recalc for the still-pending restore write of the entry before
  // it (round 16 item 7). A shared "dirty since the last read" flag models
  // that recalc: any position write sets it, the first offsetTop read
  // after a write consumes it (one flush), and a batched refresh must
  // consume it exactly once for three pinned entries, not three times.
  const { track, refresh } = await import('../dist/core/driver.js?refreshbatch')
  let dirty = false
  let flushes = 0
  const instrument = (el) => {
    const setProperty = el.style.setProperty
    el.style.setProperty = (name, value, priority) => {
      if (name === 'position') dirty = true
      setProperty(name, value, priority)
    }
    Object.defineProperty(el, 'offsetTop', {
      configurable: true,
      get() {
        if (dirty) { flushes++; dirty = false }
        return 0
      },
    })
  }
  const stops = []
  for (let i = 0; i < 3; i++) {
    const el = makeElement(3000), stage = makeElement(600)
    nest(el, stage)
    el.stage = stage
    instrument(stage)
    instrument(el)
    place(el, 100 * i)
    stops.push(track(el, { pin: true }))
  }
  // clear whatever attach() itself left dirty: only refresh()'s own writes count
  flushes = 0
  dirty = false
  refresh()
  assert.equal(flushes, 1, 'one flush for three pinned entries, not three')
  stops.forEach((stop) => stop())
})

test('pin progress and scene navigation use the stage normal-flow origin', async () => {
  const { track, refresh, scrollToScene } = await import('../dist/core/driver.js?round12origin')
  const previousStyle = global.getComputedStyle, previousScroll = window.scrollTo
  global.getComputedStyle = node => ({ top: node.stage ? 'auto' : '50px', position: 'relative', getPropertyValue: () => '50px' })
  for (const custom of [false, true]) {
    const el = makeElement(3000), stage = makeElement(600)
    el.stage = stage; nest(el, stage)
    el.offsetTop = 1000; el.offsetParent = null; el.clientTop = 0
    stage.offsetParent = el; stage.offsetHeight = 600
    let origin = 200
    // A stuck stage's offsetTop includes its sticky displacement. Reading
    // with sticky disabled must recover the flow origin, even on late boot.
    stage.style.setProperty('position', 'sticky', 'important')
    Object.defineProperty(stage, 'offsetTop', { get: () => stage.style.position === 'sticky' ? 1300 : origin + (stage.style.position === 'relative' ? 50 : 0) })
    const root = custom ? { clientHeight: 1000, clientTop: 10, scrollTop: 2000,
      getBoundingClientRect: () => ({ top: 90 }), scrollTo: opts => root.destination = opts.top } : undefined
    const viewportOrigin = custom ? 100 : 0
    place(el, viewportOrigin - 1250)
    let progress, destination
    window.scrollTo = opts => destination = opts.top
    const stop = track(el, { pin: true, root, onPin: p => progress = p })
    try {
      pump()
      assert.equal(progress, .5, 'heading and padding shorten the sticky stretch')
      assert.equal(stage.style.position, 'sticky')
      assert.equal(stage.priorities.position, 'important')
      scrollToScene(el, 1, 3, true, root)
      assert.equal(custom ? root.destination : destination, custom ? root.scrollTop : window.scrollY)
      origin = 400
      refresh(); pump()
      assert.equal(progress, .45, 'refresh recomputes the normal-flow origin')
      place(el, viewportOrigin + 50 - origin)
      pump()
      assert.equal(progress, 0, 'progress starts when the stage starts sticking')
      place(el, viewportOrigin + 50 - 2400)
      pump()
      assert.equal(progress, 1, 'the wrapper bottom ends the stretch')
    } finally { stop() }
  }
  global.getComputedStyle = previousStyle
  window.scrollTo = previousScroll
})

test('compat rail travel is clamped to overflow inside its measured stage', async () => {
  const previous = document.documentElement.hasAttribute
  document.documentElement.hasAttribute = name => name === 'data-sv-compat'
  const { track, refresh } = await import('../dist/core/driver.js?round12rail')
  const el = makeElement(3000), stage = makeElement(600), rail = makeElement(200)
  nest(el, stage); nest(stage, rail)
  el.stage = stage; stage.clientWidth = 500; stage.offsetHeight = 600
  stage.querySelectorAll = selector => selector === '.sv-rail' ? [rail] : []
  rail.closest = () => stage
  rail.offsetWidth = 800
  place(el, -1200)
  const stop = track(el, { pin: true })
  try {
    pump()
    assert.equal(rail.vars['--_sv-rail-end'], '-300px')
    assert.ok(observed.has(rail), 'rail content growth wakes measurement')
    stage.clientWidth = 900
    refresh(); pump()
    assert.equal(rail.vars['--_sv-rail-end'], '0px', 'fitting rail never moves rightward')
    const css = readFileSync(new URL('../src/compat/index.ts', import.meta.url), 'utf8')
    assert.match(css, /\.sv \.sv-rail \{ transform: translateX\(calc\(var\(--sv-pin, 0\) \* var\(--_sv-rail-end, 0px\)\)\); \}/)
  } finally { stop(); document.documentElement.hasAttribute = previous }
  assert.equal(rail.vars['--_sv-rail-end'], undefined)
  assert.ok(!observed.has(rail))
})

test('pin stages belong to their tracker for measurement and navigation', async () => {
  const { track, scrollToScene } = await import('../dist/core/driver.js?round11stage')
  const outer = makeElement(3000), inner = makeElement(2000), nested = makeElement(200), own = makeElement(600)
  inner.attrs.set('data-sv', '')
  nest(outer, inner); nest(inner, nested); nest(outer, own)
  outer.stage = nested
  outer.querySelectorAll = () => [nested, own]
  own.offsetHeight = 600; own.clientWidth = 700
  nested.offsetHeight = 200; nested.clientWidth = 100
  place(outer, -1200)
  let progress
  const stop = track(outer, { pin: true, onPin: p => { progress = p } })
  pump()
  assert.equal(progress, .5)
  assert.equal(outer.vars['--sv-stage-width'], '700.0000px')
  const previous = window.scrollTo
  let target
  window.scrollTo = options => { target = options.top }
  scrollToScene(outer, 1, 3)
  assert.equal(target, window.scrollY + outer.rect.top + 1200)
  window.scrollTo = previous
  stop()
})

test('pin helper restores authored CSS priorities on motion fallback and cleanup', async () => {
  const { track } = await import('../dist/core/driver.js?round11priority')
  const el = makeElement()
  for (const name of ['height', 'position']) Object.defineProperty(el.style, name, {
    get: () => el.vars[name] ?? '', set: value => el.style.setProperty(name, value),
  })
  el.style.setProperty('height', '42px', 'important')
  el.style.setProperty('position', 'static', 'important')
  const stop = track(el, { pin: '300vh' })
  mediaChange({ matches: true })
  assert.equal(el.style.height, '42px')
  assert.equal(el.priorities.height, 'important')
  assert.equal(el.priorities.position, 'important')
  mediaChange({ matches: false })
  stop()
  assert.equal(el.style.height, '42px')
  assert.equal(el.priorities.height, 'important')
  assert.equal(el.priorities.position, 'important')
})

test('legacy compat releases a deck stage and its empty pin stretch', async () => {
  window.CSS = { supports: () => false }
  document.documentElement.hasAttribute = name => name === 'data-sv-compat'
  const { track } = await import('../dist/core/driver.js?round11legacy')
  const el = makeElement(3000), stage = makeElement(600), deck = makeElement(1500)
  deck.classes.add('sv-deck')
  stage.children = [deck]; nest(stage, deck); nest(el, stage)
  stage.querySelector = selector => selector === '.sv-deck' ? deck : null
  el.stage = stage
  const flows = []
  const stop = track(el, { pin: '300vh', onFlow: value => flows.push(value) })
  pump()
  assert.ok(el.hasAttribute('data-sv-flow'))
  assert.equal(el.style.height, '')
  assert.deepEqual(flows, [true])
  stop()
  delete window.CSS
  delete document.documentElement.hasAttribute
})

test('driver: below the transform floor with no compat(), ANY stage flows, not only a deck (R1)', async () => {
  // Pre-fix, only a stage carrying `.sv-deck` was widened to flow. Every
  // other stage stayed pinned while pin.css's `@supports not (translate: 0)`
  // net released it anyway (static, height auto), so the wrapper collapsed
  // to `max(..., 1)` and a Scenes/Sections consumer, reading `active` off
  // `onFlow`, rendered only its current scene: scenes 1..N-2 unreachable.
  window.CSS = { supports: () => false }
  const { track } = await import('../dist/core/driver.js?round17belowfloor')
  const el = makeElement(3000), stage = makeElement(600)
  stage.querySelector = () => null // no .sv-deck: a plain pinned stage
  nest(el, stage)
  el.stage = stage
  const flows = []
  const stop = track(el, { pin: '400vh', onFlow: value => flows.push(value) })
  pump()
  assert.ok(el.hasAttribute('data-sv-flow'), 'a deckless stage below the floor flows too')
  assert.equal(el.style.height, '', 'the pin stretch stays empty once the entry flows')
  assert.deepEqual(flows, [true])
  stop()
  delete window.CSS
})

test('driver: below the transform floor, compat() with no deck keeps the stage pinned', async () => {
  // Compat's fallback sheet animates a deckless stage from --sv-pin, so it
  // must stay the whole skeleton: only ITS deck (static under compat) needs
  // the flow release, unchanged from before R1.
  window.CSS = { supports: () => false }
  document.documentElement.hasAttribute = name => name === 'data-sv-compat'
  const { track } = await import('../dist/core/driver.js?round17compatnodeck')
  const el = makeElement(3000), stage = makeElement(600)
  stage.querySelector = () => null
  nest(el, stage)
  el.stage = stage
  const flows = []
  const stop = track(el, { pin: '400vh', onFlow: value => flows.push(value) })
  pump()
  assert.ok(!el.hasAttribute('data-sv-flow'), 'compat() animates this stage from --sv-pin: it stays pinned')
  assert.deepEqual(flows, [])
  stop()
  delete window.CSS
  delete document.documentElement.hasAttribute
})

function failureEnvironment() {
  const frames = [], errors = [], watched = new Set()
  global.window = { innerHeight: 1000, scrollY: 0, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }
  global.document = { documentElement: makeElement(), querySelectorAll: () => [], styleSheets: [] }
  global.requestAnimationFrame = fn => frames.push(fn)
  global.MutationObserver = class { observe() {} disconnect() {} }
  global.ResizeObserver = class { observe(el) { watched.add(el) } unobserve(el) { watched.delete(el) } disconnect() { watched.clear() } }
  global.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} }
  global.getComputedStyle = () => ({ getPropertyValue: () => '', position: 'static' })
  global.reportError = error => errors.push(error)
  return { frames, errors, watched, flush() { for (let n = 0; frames.length && n < 20; n++) frames.shift()() } }
}

test('driver: failed second attachment restores geometry and permits explicit retry', async () => {
  const env = failureEnvironment(), RO = global.ResizeObserver
  const good = makeElement(), bad = makeElement()
  bad.style.setProperty('height', '123px', 'important')
  global.ResizeObserver = class extends RO { observe(el) { super.observe(el); if (el === bad) throw Error('attach') } }
  const { track } = await import('../dist/core/driver.js?lifecycle-attach')
  const stopGood = track(good)
  const stopBad = track(bad, { pin: '300vh' })
  assert.equal(typeof stopBad, 'function')
  assert.ok(env.watched.has(good))
  assert.ok(!env.watched.has(bad))
  assert.equal(bad.style.height, '123px')
  assert.equal(bad.priorities.height, 'important')
  assert.ok(bad.hasAttribute('data-sv-off'))
  assert.equal(env.errors.length, 1)
  global.ResizeObserver.prototype.observe = RO.prototype.observe
  const retry = track(bad)
  assert.ok(env.watched.has(bad))
  stopBad(); assert.ok(env.watched.has(bad))
  retry(); stopGood()
})

test('driver: optional observe failure disables culling for existing and future entries', async () => {
  const env = failureEnvironment()
  global.IntersectionObserver = class { observe() { throw Error('optional observe') } disconnect() {} }
  const { track } = await import('../dist/core/driver.js?lifecycle-cull-observe')
  const el = makeElement(); place(el, 300)
  const stop = track(el, { travel: true })
  env.flush()
  assert.ok(el.vars['--sv-t'])
  assert.equal(env.errors.length, 0)
  stop()
})

for (const callback of ['onLive', 'onTravel', 'onPin', 'onScene', 'onFlow']) test(`driver: ${callback} failure settles only its entry and reports once`, async () => {
  const env = failureEnvironment(), error = Error(callback)
  const { track, refresh } = await import(`../dist/core/driver.js?lifecycle-${callback}`)
  const bad = makeElement(), good = makeElement()
  place(bad, 300); place(good, 300)
  if (callback === 'onFlow') {
    const stage = makeElement(), fit = makeElement()
    stage.children = [fit]; stage.clientHeight = stage.offsetHeight = 500
    fit.offsetHeight = fit.scrollHeight = 100; fit.parentElement = stage
    fit.setAttribute('data-sv-fit', ''); stage.parentElement = bad; bad.stage = stage
  }
  let calls = 0, healthy = 0
  const stopBad = track(bad, { pin: '300vh', scenes: 3, [callback]: () => { calls++; throw error } })
  const stopGood = track(good, { onTravel: () => healthy++ })
  env.flush(); refresh(); env.flush()
  assert.equal(calls, 1)
  assert.ok(healthy >= 2)
  assert.deepEqual(env.errors, [error])
  assert.ok(bad.hasAttribute('data-sv-off'))
  assert.equal(bad.style.height, '')
  assert.ok(!env.watched.has(bad))
  stopBad(); stopGood()
})

test('driver: throwing measurement cannot abort a healthy sibling frame', async () => {
  const env = failureEnvironment(), error = Error('measurement')
  const { track } = await import('../dist/core/driver.js?lifecycle-measure')
  const bad = makeElement(), good = makeElement()
  bad.getBoundingClientRect = () => { throw error }
  let frames = 0
  const a = track(bad), b = track(good, { onTravel: () => frames++ })
  env.flush()
  assert.ok(frames > 0)
  assert.ok(bad.hasAttribute('data-sv-off'))
  assert.deepEqual(env.errors, [error])
  a(); b()
})

test('driver: cleanup continues after observer teardown throws', async () => {
  const env = failureEnvironment()
  global.IntersectionObserver = class { observe() {} unobserve() { throw Error('teardown') } disconnect() {} }
  const { track } = await import('../dist/core/driver.js?lifecycle-cleanup')
  const el = makeElement()
  el.style.setProperty('position', 'absolute', 'important')
  const stop = track(el, { pin: '300vh' })
  stop(); stop()
  assert.ok(!env.watched.has(el))
  assert.equal(el.style.height, '')
  assert.equal(el.style.position, 'absolute')
  assert.equal(el.priorities.position, 'important')
  assert.ok(el.hasAttribute('data-sv-off'))
})

test('driver: replacement made by a throwing callback owns the DOM and survives the old cleanup', async () => {
  const env = failureEnvironment(), error = Error('reentrant')
  const { track, refresh } = await import('../dist/core/driver.js?lifecycle-generation')
  const el = makeElement(); place(el, 300)
  let replacement, frames = 0
  const stop = track(el, { onTravel() {
    replacement = track(el, { onTravel: () => frames++ })
    throw error
  } })
  env.flush(); stop(); refresh(); env.flush()
  assert.ok(frames > 0)
  assert.ok(!el.hasAttribute('data-sv-off'))
  assert.ok(env.watched.has(el))
  assert.deepEqual(env.errors, [error])
  replacement()
})

test('driver: optional document consumer observation cannot abort entry updates', async () => {
  const env = failureEnvironment()
  document.documentElement.getAttribute = () => null
  global.MutationObserver = class { observe(_, options) { if (options.childList) throw Error('consumer watch') } disconnect() {} }
  const { track } = await import('../dist/core/driver.js?lifecycle-consumer-watch')
  const el = makeElement()
  let frames = 0
  const stop = track(el, { onTravel: () => frames++ })
  env.flush()
  assert.ok(frames > 0)
  assert.ok(!el.hasAttribute('data-sv-off'))
  stop()
})

function pageEnvironment() {
  const env = failureEnvironment(), on = {}
  window.addEventListener = (type, fn) => (on[type] = fn)
  return { on, pump() { on.scroll(); env.flush() } }
}

// The live band only lights between 75% and 25% of the viewport. Content the
// window already shows outside it, with no scroll left to bring it in, used
// to stay hidden for good (a page title above the 25% line).
test('driver: content on screen at load, outside the band and unreachable by scroll, still lights', async () => {
  const { pump } = pageEnvironment()
  const { track, refresh } = await import('../dist/core/driver.js?live-at-load')
  window.scrollY = 0
  document.documentElement.scrollHeight = 3000
  const title = makeElement(100)
  place(title, 100) // bottom 200, above the 250 exit line
  const below = makeElement(100)
  place(below, 800) // under the 750 enter line, but the page can scroll
  const log = []
  const stops = [track(title, { onLive: (v) => log.push(v) }), track(below)]
  pump()
  assert.ok(title.classes.has('sv-live'), 'lit by the first frame')
  assert.equal(title.vars['--sv-view'], '0.0000', 'the variable agrees with the class')
  assert.ok(!below.classes.has('sv-live'), 'a peeking section still waits for the scroll')

  window.scrollY = 150
  place(title, -50)
  pump()
  assert.ok(title.classes.has('sv-live'), 'stays on while any of it shows')
  window.scrollY = 300
  place(title, -200)
  pump()
  assert.ok(!title.classes.has('sv-live'), 'off once it left the window')
  window.scrollY = 0
  place(title, 100)
  pump()
  assert.ok(title.classes.has('sv-live'), 'and back on at the top of the page')
  assert.deepEqual(log, [true, false, true])
  stops.forEach((stop) => stop())

  // a page with no scroll left: nothing can ever lift it into the band
  document.documentElement.scrollHeight = 1000
  const footer = makeElement(100)
  place(footer, 850)
  const unFooter = track(footer, { once: true })
  pump()
  assert.ok(footer.classes.has('sv-live'))
  unFooter()

  // scroll-driven behavior is untouched: entering and leaving the band while
  // scrolling keeps the 75% / 25% lines
  document.documentElement.scrollHeight = 3000
  const section = makeElement(100)
  place(section, 1200)
  const unSection = track(section)
  pump()
  window.scrollY = 400
  place(section, 800)
  pump()
  assert.ok(!section.classes.has('sv-live'))
  place(section, 500)
  pump()
  assert.ok(section.classes.has('sv-live'))
  place(section, 100)
  pump()
  assert.ok(!section.classes.has('sv-live'))
  refresh() // a mobile URL bar collapsing mid-scroll is a resize too
  pump()
  assert.ok(!section.classes.has('sv-live'), 'a resize mid-scroll does not relight it')
  unSection()
})

test('driver: content a resize leaves on screen outside the band lights too', async () => {
  const { pump, on } = pageEnvironment()
  const { track } = await import('../dist/core/driver.js?live-at-resize')
  window.scrollY = 0
  document.documentElement.scrollHeight = 1000
  window.innerHeight = 500
  const title = makeElement(100)
  place(title, 50) // bottom 150, under the 125 exit line: in the band
  const footer = makeElement(100)
  place(footer, 900) // below the window
  const stops = [track(title), track(footer)]
  pump()
  assert.ok(title.classes.has('sv-live'))
  assert.ok(!footer.classes.has('sv-live'))

  window.innerHeight = 1000 // exit line 250, and the whole page now shows
  on.resize()
  pump()
  assert.ok(title.classes.has('sv-live'), 'growing the window never blanks the top of the page')
  assert.ok(footer.classes.has('sv-live'), 'content the resize revealed lights')
  stops.forEach((stop) => stop())
})

test('driver: an app shell whose inner scroller is not the root keeps the band while it scrolls', async () => {
  const { pump } = pageEnvironment()
  const { track, refresh } = await import('../dist/core/driver.js?live-in-shell')
  document.documentElement.scrollHeight = 1000 // the page itself never scrolls
  global.getComputedStyle = () => ({ getPropertyValue: () => '', position: 'static', overflowY: 'auto' })
  const panel = makeElement(1000)
  Object.assign(panel, { scrollTop: 0, clientHeight: 1000, scrollHeight: 3000 })
  const item = makeElement(100), first = makeElement(100)
  nest(panel, item)
  nest(panel, first)
  place(item, 800)
  place(first, 400)
  const stops = [track(item), track(first)]
  pump()
  assert.ok(!item.classes.has('sv-live'), 'the panel can still scroll it into the band')
  panel.scrollTop = 300
  place(item, 500)
  place(first, 100) // scrolled past the exit line
  pump()
  assert.ok(item.classes.has('sv-live'))
  assert.ok(!first.classes.has('sv-live'))
  refresh()
  pump()
  assert.ok(!first.classes.has('sv-live'), 'a resize mid-scroll does not relight it')
  stops.forEach((stop) => stop())
})
