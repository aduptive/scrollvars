import assert from 'node:assert/strict'
import { test } from 'node:test'
import { smoothScroll } from 'scrollvars/smooth'
import { setMotion } from 'scrollvars'

function page(t, options) {
  const frames = new Map()
  const timers = new Map()
  let now = 0
  let id = 0
  const root = { scrollHeight: 1600, clientHeight: 600 }
  const win = new EventTarget()
  const attrs = new Map()
  root.getAttribute = key => attrs.get(key)
  root.setAttribute = (key, value) => attrs.set(key, value)
  root.removeAttribute = key => attrs.delete(key)
  win.scrollY = 400
  win.scrollTo = ({ top, behavior }) => {
    assert.equal(behavior, 'instant')
    win.scrollY = Math.round(top)
  }
  const globals = {
    window: win, document: { documentElement: root, scrollingElement: root, body: {} },
    getComputedStyle: () => ({ overflowY: 'visible', scrollSnapType: 'none' }),
    requestAnimationFrame: fn => { frames.set(id, fn); return id++ },
    cancelAnimationFrame: key => frames.delete(key),
    Element: class {},
  }
  Object.assign(globalThis, globals)
  t.mock.method(performance, 'now', () => now)
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => {
    timers.set(id, { fn, at: now + delay })
    return id++
  })
  t.mock.method(globalThis, 'clearTimeout', key => timers.delete(key))
  const stop = smoothScroll(typeof options === 'number' ? { lerp: options } : options)
  t.after(() => {
    stop()
    for (const name in globals) delete globalThis[name]
  })
  function wheel(deltaY, options = {}) {
    const event = Object.assign(new Event('wheel', { cancelable: true }), { deltaX: 0, deltaY, deltaZ: 0, deltaMode: 1 }, options)
    return !win.dispatchEvent(event)
  }
  function tick(ms) {
    now += ms
    for (const [key, { fn, at }] of [...timers]) {
      if (at > now) continue
      timers.delete(key)
      fn()
    }
    for (const [key, fn] of [...frames]) {
      frames.delete(key)
      fn(now)
    }
    return win.scrollY
  }
  return { win, wheel, tick, frames, timers, stop }
}

test('smooth is SSR safe and invalid fractions cannot start a runaway glide', () => {
  smoothScroll()()
  for (const lerp of [0, -1, 0.001, 1.5, NaN, Infinity]) assert.throws(() => smoothScroll({ lerp }), RangeError)
})

for (const hz of [60, 120]) {
  test(`smooth at ${hz} Hz accumulates steps, reverses from the visible position and settles`, t => {
    const { wheel, tick, frames } = page(t, 0.5)
    assert.ok(wheel(2))
    assert.ok(wheel(3))
    const advance = () => {
      if (hz === 120) tick(1000 / hz)
      return tick(1000 / hz)
    }
    assert.equal(advance(), 440)
    assert.equal(advance(), 460)
    assert.ok(wheel(-2))
    assert.equal(advance(), 444)
    assert.equal(tick(400), 428)
    assert.equal(frames.size, 0)
  })
}

test('pixel flicks, fractional lines and modified input keep the entire burst native', t => {
  const { wheel, tick, frames } = page(t)
  for (const input of [{ deltaMode: 0 }, { deltaMode: 2 }, { deltaY: 1.5 }, { deltaX: 1 },
    { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { buttons: 1 }]) {
    assert.equal(wheel(120, input), false)
    for (let i = 0; i < 4; i++) {
      tick(100)
      assert.equal(wheel(3), false)
    }
    assert.equal(frames.size, 0)
    assert.equal(tick(250), 400)
  }
  assert.ok(wheel(3))
  assert.equal(wheel(1, { deltaMode: 0 }), false)
  assert.equal(tick(500), 400)
})

test('input, motion preferences and external position changes cancel pending writes', t => {
  const { wheel, win, tick, frames } = page(t)
  for (const name of ['keydown', 'pointerdown', 'touchstart', 'click', 'hashchange', 'popstate', 'pagehide', 'blur']) {
    assert.ok(wheel(4))
    win.dispatchEvent(new Event(name))
    assert.equal(frames.size, 0)
    assert.equal(tick(300), 400)
  }
  assert.ok(wheel(3))
  setMotion('reduce')
  assert.equal(frames.size, 0)
  assert.equal(wheel(3), false)
  setMotion('auto')
  tick(300)
  assert.ok(wheel(3))
  win.scrollY = 750
  assert.equal(tick(100), 750)
  assert.equal(frames.size, 0)
})

test('bounds, remount and cleanup leave no outstanding glide', t => {
  const { wheel, win, tick, stop, frames } = page(t)
  win.scrollY = 995
  assert.ok(wheel(3))
  assert.equal(tick(500), 1000)
  assert.equal(wheel(3), false)
  tick(300)
  assert.ok(wheel(-3))
  const next = smoothScroll({ lerp: 1 })
  stop()
  assert.equal(frames.size, 0)
  assert.ok(wheel(-2))
  assert.equal(tick(17), 968)
  next()
  next()
  assert.equal(wheel(-2), false)
  assert.equal(frames.size, 0)
})

test('cleanup during a native burst cannot reattach a blocking listener', t => {
  const { wheel, tick, timers, stop } = page(t)
  assert.equal(wheel(100, { deltaMode: 0 }), false)
  stop()
  assert.equal(timers.size, 0)
  tick(500)
  assert.equal(wheel(3), false)
})

for (const hz of [60, 120]) {
  test(`always smooths vertical pixels at ${hz} Hz and reverses without residual momentum`, t => {
    const { wheel, tick, frames } = page(t, { mode: 'always', lerp: 0.5, multiplier: 2 })
    const step = () => {
      if (hz === 120) tick(1000 / hz)
      return tick(1000 / hz)
    }
    assert.ok(wheel(40.25, { deltaMode: 0 }))
    assert.equal(step(), 440)
    assert.ok(wheel(-12, { deltaMode: 0 }))
    assert.equal(step(), 428)
    assert.equal(tick(500), 416)
    assert.equal(frames.size, 0)
  })
}

test('distance controls apply once and invalid options leave the active mount intact', t => {
  const { wheel, tick } = page(t, { lineHeight: 20, multiplier: 1.5 })
  for (const options of [{ mode: 'fast' }, { lineHeight: 0 }, { multiplier: -1 }, { multiplier: Infinity }]) {
    assert.throws(() => smoothScroll(options), RangeError)
  }
  assert.ok(wheel(3))
  assert.equal(tick(500), 490)
})

test('always leaves zoom, diagonal and page input alone through the end of a burst', t => {
  const { wheel, tick } = page(t, { mode: 'always' })
  for (const props of [{ deltaX: 1 }, { ctrlKey: true }, { deltaMode: 2 }, { deltaZ: 1 }, { shiftKey: true }]) {
    assert.ok(wheel(80, { deltaMode: 0 }))
    assert.equal(wheel(100, { deltaMode: 0, ...props }), false)
    assert.equal(wheel(80, { deltaMode: 0 }), false)
    assert.equal(tick(250), 400)
  }
})

test('subpixel wheel samples accumulate across frames on a rounding viewport', t => {
  const { wheel, tick, win } = page(t, { mode: 'always', lerp: 1 })
  for (let i = 0; i < 8; i++) {
    assert.ok(wheel(0.25, { deltaMode: 0 }))
    tick(16)
  }
  assert.equal(win.scrollY, 402)
  assert.ok(wheel(-2, { deltaMode: 0 }))
  assert.equal(tick(16), 400)
})
