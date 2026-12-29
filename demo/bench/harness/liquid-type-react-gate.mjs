// Run after building ScrollVars. Mount the public React wrapper in real browsers with WebGL.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { resolve } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'

const script = buildSync({
  stdin: {
    contents: `
      import { createElement as h, Suspense, lazy } from 'react'
      import { createRoot, hydrateRoot } from 'react-dom/client'
      import { renderToString } from 'react-dom/server.browser'
      import { flushSync } from 'react-dom'
      import { LiquidType } from 'scrollvars/react/liquid-type'
      import { mountLiquidType } from 'scrollvars/recipes/liquid-type'
      import { track } from 'scrollvars'
      const title = () => h('h2', null, 'Alpha', h('br'), 'Beta')
      export function render(container, props) {
        const root = createRoot(container)
        const update = next => flushSync(() => root.render(h(LiquidType, next.wrapper, h('h2', { key: next.key }, next.text))))
        update(props)
        return { update, unmount: () => flushSync(() => root.unmount()) }
      }
      // Server markup for a finished boundary; the client hydrates it with a lazy heading
      // that resolves later, so the wrapper commits while the boundary is still dehydrated.
      export function hydrateDelayed(container, errors, delay) {
        container.innerHTML = renderToString(h(LiquidType, null, h(Suspense, { fallback: null }, h(title))))
        const Late = lazy(() => new Promise(resolve => setTimeout(() => resolve({ default: title }), delay)))
        hydrateRoot(container, h(LiquidType, null, h(Suspense, { fallback: null }, h(Late))), {
          onRecoverableError: error => errors.push(String(error && error.message || error)),
        })
      }
      // Supported placement: the boundary wraps <LiquidType>, and a sibling in the same
      // boundary suspends during hydration, so the wrapper only runs once it commits.
      export function hydrateSibling(container, errors, delay) {
        container.innerHTML = renderToString(h(Suspense, { fallback: null }, h(LiquidType, null, h(title)), null))
        const Late = lazy(() => new Promise(resolve => setTimeout(() => resolve({ default: () => null }), delay)))
        hydrateRoot(container, h(Suspense, { fallback: null }, h(LiquidType, null, h(title)), h(Late)), {
          onRecoverableError: error => errors.push(String(error && error.message || error)),
        })
      }
      // Markup React never owns: a client component writes the heading through innerHTML.
      export function injected(container) {
        const Rich = () => h('div', { ref: node => { if (node && !node.firstChild) node.innerHTML = '<h2>Injected</h2>' } })
        const root = createRoot(container)
        flushSync(() => root.render(h(LiquidType, null, h(Rich))))
        return root
      }
      export { createRoot, h, LiquidType, flushSync, mountLiquidType, track }`,
    resolveDir: process.cwd(),
  },
  bundle: true, format: 'iife', globalName: 'Liquid', write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
  // REACT_DIR=node_modules/.cache/react18/node_modules runs the same checks on React 18.
  ...(process.env.REACT_DIR ? { alias: Object.fromEntries(['react', 'react-dom'].map(name => [name, resolve(process.env.REACT_DIR, name)])) } : {}),
}).outputFiles[0].text

const engines = process.env.LIQUID_ENGINES ? process.env.LIQUID_ENGINES.split(',') : ['chromium', 'webkit']
for (const engine of engines.map(name => ({ chromium, firefox, webkit })[name])) {
  const browser = await engine.launch({
    headless: process.env.GL_HEADFUL !== '1',
    ...(engine === webkit && process.env.WEBKIT ? { executablePath: process.env.WEBKIT } : {}),
  })
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 720 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setContent(`
      <div class="panel" style="height:300px;overflow:auto;margin-top:100px;border-top:7px solid">
        <div style="height:600px"></div><section id="app"></section><div style="height:900px"></div>
      </div><div id="hydrate"></div><div id="sibling"></div><div id="injected"></div><div id="broken"></div>`)
    await page.addScriptTag({ content: script })
    const result = await page.evaluate(async () => {
      const app = document.getElementById('app')
      const panel = document.querySelector('.panel')
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const canvases = node => node.querySelectorAll('canvas').length
      const uniform = (canvas, name) => {
        const gl = canvas.getContext('webgl')
        const program = gl.getParameter(gl.CURRENT_PROGRAM)
        return gl.getUniform(program, gl.getUniformLocation(program, name))
      }
      const states = {}

      const wrapper = { blur: true, scrollRoot: 'div' }
      const view = Liquid.render(app, { wrapper, key: 'a', text: 'First title' })
      await frame()
      const first = app.querySelector('h2')
      const canvas = first.querySelector('canvas')
      states.mounted = !!canvas && first.style.position === 'relative'
      panel.scrollTop = 500
      await frame()
      const expectedTop = first.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientTop
      states.panelViewport = uniform(canvas, 'viewport') === panel.clientHeight
      states.panelTop = Math.abs(uniform(canvas, 'top') - expectedTop) < 1.5
      // The driver measures the panel once per frame; the effect must not read it again.
      const clientHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight').get
      let reads = 0
      Object.defineProperty(panel, 'clientHeight', { configurable: true, get() { reads++; return clientHeight.call(this) } })
      await frame()
      reads = 0
      panel.scrollTop = 520
      await new Promise(resolve => requestAnimationFrame(resolve))
      await new Promise(resolve => requestAnimationFrame(resolve))
      states.panelReadOncePerFrame = reads === 1
      delete panel.clientHeight
      panel.style.height = '260px'
      await frame()
      panel.scrollTop = 510
      await frame()
      states.panelResize = uniform(canvas, 'viewport') === panel.clientHeight
      panel.style.height = '300px'
      await frame()
      panel.style.paddingBottom = '200px'
      await frame()
      panel.scrollTop = 515
      await frame()
      const paddedTop = first.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientTop
      states.panelPadding = uniform(canvas, 'viewport') === panel.clientHeight && Math.abs(uniform(canvas, 'top') - paddedTop) < 1.5
      panel.style.paddingBottom = ''
      await frame()
      await frame()
      // A padding change alone redraws; the content box of this panel never changes.
      panel.style.paddingBottom = '120px'
      await frame()
      await frame()
      states.panelPaddingRedraws = uniform(canvas, 'viewport') === panel.clientHeight
      // Padding that replaces the border changes clientHeight but neither observed box.
      panel.style.cssText += ';padding-bottom:127px;border-top-width:0'
      await frame()
      await frame()
      panel.scrollTop = 520
      await frame()
      const swappedTop = first.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientTop
      states.panelBorderSwap = panel.clientHeight === 427 && uniform(canvas, 'viewport') === 427 && Math.abs(uniform(canvas, 'top') - swappedTop) < 1.5
      panel.style.paddingBottom = ''
      panel.style.borderTopWidth = '7px'
      await frame()
      view.update({ wrapper: { scrollRoot: 'div', blur: false, refraction: false }, key: 'a', text: 'First title' })
      await frame()
      states.modesOff = canvas.hidden && canvases(app) === 1 && uniform(canvas, 'blurText') === false
      view.update({ wrapper, key: 'a', text: 'First title' })
      await frame()
      states.modesOn = !canvas.hidden && uniform(canvas, 'blurText') === true && uniform(canvas, 'refractText') === true
      view.update({ wrapper, key: 'b', text: 'Replaced title' })
      await frame()
      const second = app.querySelector('h2')
      states.remounted = second !== first && !!second.querySelector('canvas') && canvases(app) === 1
      states.oldReleased = !first.querySelector('canvas') && !first.style.position
      view.unmount()
      await frame()
      states.cleaned = canvases(app) === 0 && !app.querySelector('h2') && !second.querySelector('canvas')

      const hydrate = document.getElementById('hydrate')
      const recoverable = []
      Liquid.hydrateDelayed(hydrate, recoverable, 400)
      const serverHeading = hydrate.querySelector('h2')
      await wait(150)
      states.waitsForHydration = canvases(hydrate) === 0
      await wait(700)
      states.hydratedClean = recoverable.length === 0 && hydrate.querySelector('h2') === serverHeading
      states.attachedAfterHydration = !!serverHeading.querySelector('canvas')

      const sibling = document.getElementById('sibling')
      const siblingErrors = []
      Liquid.hydrateSibling(sibling, siblingErrors, 400)
      const siblingHeading = sibling.querySelector('h2')
      await wait(150)
      states.siblingWaits = canvases(sibling) === 0
      await wait(700)
      states.siblingClean = siblingErrors.length === 0 && sibling.querySelector('h2') === siblingHeading && canvases(sibling) === 1

      const injectedRoot = Liquid.injected(document.getElementById('injected'))
      await wait(250)
      states.injectedAttaches = canvases(document.getElementById('injected')) === 1
      Liquid.flushSync(() => injectedRoot.unmount())

      const broken = document.getElementById('broken')
      const reported = []
      const report = window.reportError
      window.reportError = error => reported.push(error)
      const root = Liquid.createRoot(broken)
      Liquid.flushSync(() => root.render(Liquid.h(Liquid.LiquidType, { scrollRoot: '[[' }, Liquid.h('h2', null, 'Invalid root'))))
      await frame()
      states.invalidSelectorKeepsTree = !!broken.querySelector('h2') && canvases(broken) === 0 && reported.length === 1
      // The driver contains its own observer failure: the effect must not stay as a frozen canvas.
      const resizeObserve = ResizeObserver.prototype.observe
      ResizeObserver.prototype.observe = function (target, options) {
        if (target === panel && !options) throw new Error('panel observe failed')
        return resizeObserve.call(this, target, options)
      }
      const lost = document.createElement('section')
      panel.prepend(lost)
      try {
        const lostView = Liquid.render(lost, { wrapper: { scrollRoot: '.panel' }, key: 'a', text: 'Driver failure' })
        await frame()
        const lostHeading = lost.querySelector('h2')
        states.driverFailureKeepsHeading = !!lostHeading && canvases(lost) === 0 && !lostHeading.style.position
        lostView.unmount()
      } finally {
        ResizeObserver.prototype.observe = resizeObserve
        lost.remove()
        reported.length = 1
      }
      // Another tracker takes the heading over, after the mount or while the mount releases it.
      for (const during of [false, true]) {
        const taken = document.createElement('h2')
        taken.textContent = 'Taken over'
        panel.prepend(taken)
        let calls = 0, stop
        const takeOver = () => { stop = Liquid.track(taken, { root: panel, onTravel: () => calls++ }) }
        if (during) Liquid.track(taken, { root: panel, onStatus: status => { if (status === 'released') takeOver() } })
        const effect = Liquid.mountLiquidType(taken, { root: panel })
        if (!during) takeOver()
        await frame()
        const before = calls
        panel.scrollTop += 10
        await frame()
        states[during ? 'takenDuringMount' : 'takenAfterMount'] = !effect.available && canvases(taken) === 0 && !taken.style.position && calls > before
        stop()
        taken.remove()
      }
      // The takeover is itself a LiquidType: the superseded mount must not undo its positioning.
      const contested = document.createElement('h2')
      contested.textContent = 'Contested'
      panel.prepend(contested)
      let winner
      Liquid.track(contested, { root: panel, onStatus: status => { if (status === 'released') winner = Liquid.mountLiquidType(contested, { root: panel }) } })
      const superseded = Liquid.mountLiquidType(contested, { root: panel })
      await frame()
      states.reentrantMount = winner.available && !superseded.available && canvases(contested) === 1 && contested.style.position === 'relative' &&
        contested.querySelector('canvas').getBoundingClientRect().height === contested.getBoundingClientRect().height
      // The registry still knows the winner: a new mount replaces it instead of stacking a second canvas.
      const last = Liquid.mountLiquidType(contested, { root: panel })
      states.reentrantOwnership = !winner.available && last.available && canvases(contested) === 1
      last.destroy()
      states.reentrantCleanup = canvases(contested) === 0 && !contested.style.position
      // The inner mount fails before it tracks: the outer attachment must not outlive both handles.
      const getContext = HTMLCanvasElement.prototype.getContext
      Liquid.track(contested, { root: panel, onStatus: status => {
        if (status !== 'released') return
        HTMLCanvasElement.prototype.getContext = () => null
        try { winner = Liquid.mountLiquidType(contested, { root: panel }) } finally { HTMLCanvasElement.prototype.getContext = getContext }
      } })
      const abandoned = Liquid.mountLiquidType(contested, { root: panel })
      await frame()
      let rectReads = 0
      contested.getBoundingClientRect = () => { rectReads++; return Element.prototype.getBoundingClientRect.call(contested) }
      panel.scrollTop += 10
      await frame()
      states.reentrantFailureReleases = !winner.available && !abandoned.available && canvases(contested) === 0 && rectReads === 0
      contested.remove()
      const observe = MutationObserver.prototype.observe
      MutationObserver.prototype.observe = () => { throw new Error('observe failed') }
      try {
        Liquid.flushSync(() => root.render(Liquid.h(Liquid.LiquidType, { scrollRoot: '.other' }, Liquid.h('h2', null, 'No observer'))))
        await frame()
      } finally {
        MutationObserver.prototype.observe = observe
        window.reportError = report
      }
      states.observerFailureKeepsTree = !!broken.querySelector('h2') && canvases(broken) === 0 && reported.length === 2
      Liquid.flushSync(() => root.unmount())
      return states
    })
    assert.deepEqual(errors, [], engine.name() + ' page errors')
    assert(Object.values(result).every(Boolean), engine.name() + ': ' + JSON.stringify(result))
    console.log(engine.name(), 'React', process.env.REACT_DIR ? '18' : 'default', 'mount, panel coordinates, modes, replacement, unmount, one panel read per frame, panel resize, padding and border swap, generic selector, delayed hydration, suspending sibling, injected markup, failure containment passed')
  } finally {
    await browser.close()
  }
}
