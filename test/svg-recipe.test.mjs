import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mountScene } from '../demo/recipes/svg-scene/scene-lifecycle.mjs'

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

test('SVG recipe trusts the notified motion value over a stale read', () => {
  const e = env()
  let motion, connects = 0, releases = 0
  try {
    // reduced() keeps answering false, as an early subscriber saw on 1.24.1
    const destroy = mountScene(e.section, { paint: () => {}, reduced: () => false, onMotion: fn => { motion = fn; return () => {} },
      connect: () => { connects++; return () => { releases++ } } })
    e.activate()
    assert.equal(connects, 1)
    motion(true)
    assert.equal(releases, 1, 'pauses on the notified preference'); assert.equal(e.attrs.size, 0)
    motion(false)
    assert.equal(connects, 2, 'resumes on the notified preference')
    destroy()
  } finally { e.restore() }
})

test('SVG recipe reconciles a superseded notification with the effective preference after delivery', async () => {
  for (const [initial, outer] of [[true, false], [false, true]]) {
    const e = env()
    let motion, effective = initial, running = 0
    try {
      const destroy = mountScene(e.section, { paint: () => {}, reduced: () => effective, onMotion: fn => { motion = fn; return () => {} },
        connect: () => { running++; return () => { running-- } } })
      e.activate()
      // a nested subscriber restores the initial preference while the outer
      // notification is still being delivered: the recipe hears the nested
      // value first, then the stale outer one
      motion(initial); motion(outer)
      assert.equal(running, outer ? 0 : 1, 'follows the notified value during delivery')
      await Promise.resolve()
      assert.equal(running, initial ? 0 : 1, 'settles on the effective preference after delivery')
      destroy()
    } finally { e.restore() }
  }
})
