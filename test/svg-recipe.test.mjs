import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountScene, reducedMotion } from '../demo/recipes/svg-scene/scene-lifecycle.mjs'

function env() {
  const original = Object.fromEntries(['document', 'IntersectionObserver', 'ResizeObserver'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  const callbacks = {}, disconnected = [], attrs = new Set(), events = new Map()
  globalThis.document = { hidden: false, addEventListener: (n, f) => events.set(n, f), removeEventListener: n => events.delete(n) }
  for (const [name, kind] of [['IntersectionObserver', 'intersection'], ['ResizeObserver', 'resize']]) {
    globalThis[name] = class { constructor(fn) { callbacks[kind] = fn } observe() {} disconnect() { disconnected.push(kind) } }
  }
  return { callbacks, disconnected, events, attrs,
    section: { setAttribute: key => attrs.add(key), removeAttribute: key => attrs.delete(key) },
    activate() { callbacks.intersection([{ isIntersecting: true }]); callbacks.resize([{ contentRect: { width: 400, height: 300 } }]) },
    restore() { for (const [k, d] of Object.entries(original)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k] } },
  }
}

test('SVG recipe wakes on motion changes and ignores callbacks from a released connection', () => {
  const e = env(), draws = [], callbacks = []
  let reduced = false, motion, releases = 0, unsubscribed = false
  try {
    const destroy = mountScene(e.section, { paint: t => draws.push(t), reduced: () => reduced,
      onMotion: fn => { motion = fn; return () => { unsubscribed = true } },
      connect: fn => { callbacks.push(fn); return () => { releases++ } },
    })
    e.activate(); callbacks[0](.3)
    assert.equal(draws.at(-1), .3)
    reduced = true; motion(); callbacks[0](.8)
    assert.equal(draws.at(-1), .5)
    reduced = false; motion()
    assert.equal(callbacks.length, 2, 'no scroll needed to reconnect')
    callbacks[1](.6); assert.equal(draws.at(-1), .6)
    destroy(); destroy(); callbacks[1](.9)
    assert.equal(draws.at(-1), .6)
    assert.equal(releases, 2); assert.ok(unsubscribed); assert.equal(e.events.size, 0)
  } finally { e.restore() }
})

test('SVG recipe attempts every cleanup when the input release throws', () => {
  const e = env(), error = 0 // A falsy thrown value must still be propagated.
  let restored = false, unsubscribed = false
  const paint = () => {}; paint.restore = () => { restored = true }
  try {
    const destroy = mountScene(e.section, { paint, reduced: () => false,
      onMotion: () => () => { unsubscribed = true }, connect: () => () => { throw error } })
    e.activate()
    assert.throws(destroy, ex => ex === error)
    assert.equal(e.attrs.size, 0); assert.equal(e.events.size, 0)
    assert.deepEqual(e.disconnected.sort(), ['intersection', 'resize'])
    assert.ok(restored && unsubscribed)
    assert.doesNotThrow(destroy)
  } finally { e.restore() }
})

test('SVG recipe releases a connection whose attachment destroyed or paused the scene', () => {
  const e = env()
  let reduced = false, motion, releases = 0, connects = 0, destroy
  try {
    // the attachment's own release callback destroys the scene
    destroy = mountScene(e.section, { paint: () => {}, reduced: () => reduced, onMotion: fn => { motion = fn; return () => {} },
      connect: () => { connects++; destroy(); return () => { releases++ } } })
    e.activate()
    assert.equal(releases, 1, 'stale connection released at once')
    assert.equal(e.attrs.size, 0); assert.equal(e.events.size, 0)
  } finally { e.restore() }
  const f = env()
  releases = 0; connects = 0
  try {
    // a synchronous switch to reduced motion during attachment
    destroy = mountScene(f.section, { paint: () => {}, reduced: () => reduced, onMotion: fn => { motion = fn; return () => {} },
      connect: () => { if (++connects === 1) { reduced = true; motion() } return () => { releases++ } } })
    f.activate()
    assert.equal(releases, 1); assert.equal(f.attrs.size, 0)
    reduced = false; motion()
    assert.equal(connects, 2, 'resumes once motion is allowed again'); assert.ok(f.attrs.has('data-running'))
    destroy()
    assert.equal(releases, 2)
  } finally { f.restore() }
})

test('SVG recipe reads the live preference, not a stale or superseded value', () => {
  const e = env()
  const media = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  let os = false, attr = 'reduce', motion, running = 0
  globalThis.matchMedia = () => ({ matches: os })
  globalThis.document.documentElement = { getAttribute: () => attr }
  try {
    const destroy = mountScene(e.section, { paint: () => {}, reduced: reducedMotion, onMotion: fn => { motion = fn; return () => {} },
      connect: () => { running++; return () => { running-- } } })
    e.activate()
    assert.equal(running, 0, 'static under the page switch')
    // a nested subscriber restores the switch while the outer notification
    // (carrying the stale "auto") is still being delivered
    attr = null; motion(false); attr = 'reduce'; motion(true); motion(false)
    assert.equal(running, 0, 'stays static: the switch still asks for less motion')
    attr = null; motion(false)
    assert.equal(running, 1, 'runs once nothing asks for less motion')
    os = true; motion(false)
    assert.equal(running, 0, 'the OS setting wins over a stale notified value')
    destroy()
  } finally {
    e.restore()
    if (media) Object.defineProperty(globalThis, 'matchMedia', media); else delete globalThis.matchMedia
  }
})
