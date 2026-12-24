/**
 * The fx gallery data: EFFECTS (one entry per gallery page: preview + the three
 * snippets + knobs + requirements) and COMPONENTS (the React file `npx scrollvars
 * add <slug>` installs). Pure data, no side effects, so tests can import it and
 * prove that every component compiles and renders with the presets its preview
 * uses. scripts/fx-build.mjs turns this into pages, llms.txt and registry.json.
 */
import { rippleComponent, rippleEffect } from './fx-lib/liquid-ripple.mjs'
import { glassComponent, glassEffect } from './fx-lib/glass.mjs'
import { compileMask3dCore } from './fx-lib/compile-mask3d.mjs'

// The cube-windows recipe's projection math lives in scripts/fx-lib/mask3d-
// core.ts, the source of truth: typed, unit-tested directly (test/mask3d-
// core.test.mjs, against this exact compiled output). Measured against the
// alternative (projecting every face and unioning them, needed only for a
// concave shape or one with a hole) in demo/bench/harness/mask3d-cost.mjs:
// the hull of the box's 8 corners is consistently cheaper and renders the
// identical outline for a plain box, so that is what ships. Two views of it
// feed the gallery panes: the TS source itself (real types, for the TSX
// pane, own export keywords stripped so it reads as local declarations
// alongside the component) and the plain-JS esbuild derives from it (for the
// vanilla <script> and the live preview, same treatment).
const { source: MASK3D_CORE_SOURCE, jsInline: MASK3D_CORE_JS } = compileMask3dCore()
const MASK3D_CORE_TSX = MASK3D_CORE_SOURCE.replace(/^export /gm, '')

// cube-windows' own recipe code: a box turns in 3D, its outline becomes the
// element's clip-path.
const CUBE_WINDOW_MOUNT = `function cubeWindowNumbers(value, count) {
  const list = String(value ?? '').trim().split(/\\s+/).map(Number)
  return list.length === count && list.every(Number.isFinite) ? list : null
}

function mountCubeWindow(el, boxSize, turn) {
  // Below Safari 13.1 without compat(): fail visible, not fail loud. No
  // clip-path is ever set, so the whole photo stays visible, same contract
  // as the no-JS/old-engine case below.
  if (typeof ResizeObserver !== 'function') return () => {}
  const FOCAL = 2.4, HOVER = { y: .5, x: .35 }, MARGIN = 6, EASE = .12
  const box3 = { w: boxSize[0], h: boxSize[1], d: boxSize[2] }
  const [ry0, ry1, rx0, rx1] = turn
  const poseAt = (t, hx, hy) => ({
    ry: ry0 + (ry1 - ry0) * t + hx * HOVER.y,
    rx: rx0 + (rx1 - rx0) * t - hy * HOVER.x,
  })

  let t = .5, fit = null, last = '', raf = 0
  const hover = { x: 0, y: 0 }, target = { x: 0, y: 0 }

  // Every pose the scroll travel times the pointer tilt can reach, so the
  // element fits the shape without cutting a corner off at either extreme.
  const refit = () => {
    const w = el.clientWidth, h = el.clientHeight
    if (!w || !h || (fit && fit.w === w && fit.h === h)) return false
    const poses = []
    for (let s = 0; s <= 20; s++)
      for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) poses.push(poseAt(s / 20, hx, hy))
    const b = bounds(box3, poses, FOCAL)
    const k = Math.min((w - MARGIN * 2) / (b.x1 - b.x0), (h - MARGIN * 2) / (b.y1 - b.y0))
    fit = { w, h, k, ox: w / 2 - ((b.x0 + b.x1) / 2) * k, oy: h / 2 - ((b.y0 + b.y1) / 2) * k }
    return true
  }

  const draw = () => {
    if (!fit) return
    const still = prefersReducedMotion()
    const pose = poseAt(still ? .5 : t, still ? 0 : hover.x, still ? 0 : hover.y)
    const clip = toClipPath(hull(corners(box3, pose, FOCAL)), fit.ox, fit.oy, fit.k)
    if (clip !== last) { el.style.clipPath = clip; last = clip }
  }

  // Pointer inertia is the only loop of our own, and only while it settles.
  const settle = () => {
    raf = 0
    hover.x += (target.x - hover.x) * EASE
    hover.y += (target.y - hover.y) * EASE
    draw()
    if (Math.abs(target.x - hover.x) + Math.abs(target.y - hover.y) > .002) raf = requestAnimationFrame(settle)
  }
  const onMove = (e) => {
    if (prefersReducedMotion()) return
    const r = el.getBoundingClientRect()
    target.x = ((e.clientX - r.left) / r.width) * 2 - 1
    target.y = ((e.clientY - r.top) / r.height) * 2 - 1
    if (!raf) raf = requestAnimationFrame(settle)
  }
  const onLeave = () => { target.x = target.y = 0; if (!raf) raf = requestAnimationFrame(settle) }

  const ro = new ResizeObserver(() => { if (refit()) { last = ''; draw() } })
  ro.observe(el)
  refit()
  draw()
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerleave', onLeave)
  const stopMotion = onMotionChange(() => { hover.x = hover.y = target.x = target.y = 0; draw() })
  // scrollvars: travel t (0..1) through the viewport, from its shared frame loop
  const stopTrack = track(el, { view: false, onTravel: (v) => { t = v; draw() } })

  return () => {
    stopTrack(); stopMotion(); ro.disconnect()
    el.removeEventListener('pointermove', onMove)
    el.removeEventListener('pointerleave', onLeave)
    if (raf) cancelAnimationFrame(raf)
    el.style.clipPath = '' // no JS / stopped: the whole photo shows again
  }
}`

// Shared by the rendered gallery and the standalone CSS pane. React consumers
// install the Section below, which owns the same status/fit/layout contract.
// Without native inert (Firefox 78-111, Safari 14.1-15.4, inside the README
// floor), the attribute is inert in name only: an inactive shot's links stay
// tabbable while the shot itself is visually hidden. Crossfading never turns
// on there, and every shot stays static and reachable instead (T1, ADU-355).
const STICKY_ATTACH = `function mountSteps(el, SV) {
  let status = 'attaching', flow = true, scene = 0, stopped = false
  let observer, stopMotion, stopTrack
  const shots = Array.from(el.querySelectorAll('.st-shot'))
  const inertSupported = typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype
  const update = () => {
    if (stopped) return
    const empty = !shots.length
    const measuring = !empty && status === 'attaching' && !el.hasAttribute('data-sv-flow') && !SV.prefersReducedMotion()
    let ready = !empty && status === 'active' && !flow && !SV.prefersReducedMotion() && inertSupported
    if (ready || measuring) el.classList.remove('st-static')
    el.classList.toggle('st-measuring', measuring)
    el.classList.toggle('st-ready', ready)
    const stage = el.querySelector('.sv-stage')
    ready = ready && !!stage && getComputedStyle(stage).position === 'sticky' &&
      shots.length > 0 && getComputedStyle(shots[0]).position === 'absolute'
    const fit = el.querySelector('[data-sv-fit]')
    const pendingFit = ready && !!fit && Math.max(fit.offsetHeight, fit.scrollHeight) > stage.clientHeight + 1
    ready = ready && !!fit && Math.max(fit.offsetHeight, fit.scrollHeight) <= stage.clientHeight + 1
    el.classList.toggle('st-measuring', measuring || pendingFit)
    el.classList.toggle('st-ready', ready)
    el.classList.toggle('st-static', !ready && !pendingFit && (empty || status !== 'attaching'))
    shots.forEach((shot, i) => {
      if (ready && i !== scene) { shot.setAttribute('inert', ''); shot.setAttribute('aria-hidden', 'true') }
      else { shot.removeAttribute('inert'); shot.removeAttribute('aria-hidden') }
    })
    // Drain our own class writes; an external class rewrite still triggers a check.
    observer?.takeRecords()
    if (pendingFit) SV.refresh()
  }
  const stop = () => {
    if (stopped) return
    stopped = true
    const attempt = fn => { try { fn() } catch { /* continue settling this controller */ } }
    attempt(() => observer?.disconnect())
    attempt(() => stopMotion?.())
    attempt(() => stopTrack?.())
    attempt(() => el.classList.remove('st-measuring'))
    attempt(() => el.classList.remove('st-ready'))
    attempt(() => el.classList.add('st-static'))
    shots.forEach(shot => {
      attempt(() => shot.removeAttribute('inert'))
      attempt(() => shot.removeAttribute('aria-hidden'))
    })
  }
  const fail = error => {
    if (stopped) return
    stop()
    try { console.error('[scrollvars] StickySteps enhancement failed', error) } catch { /* reporting is best effort */ }
  }
  const refresh = () => {
    if (stopped) return
    try { update() } catch (error) { fail(error) }
  }
  try {
    observer = new MutationObserver(refresh)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    observer.observe(el, { attributes: true, attributeFilter: ['class', 'data-sv-flow'] })
    stopMotion = SV.onMotionChange(refresh)
    if (stopped) { stopMotion(); return stop }
    stopTrack = SV.track(el, { pin: shots.length ? shots.length * 100 + 'vh' : undefined, scenes: shots.length,
      onStatus: value => { status = value; refresh() },
      onFlow: value => { flow = value; refresh() },
      onScene: value => { scene = value; refresh() } })
    // A synchronous attachment notification may fail before track returns.
    if (stopped) { stopTrack(); return stop }
    // Evaluate the candidate on the next frame even when this section is culled.
    if (status === 'attaching') SV.refresh()
  } catch (error) { fail(error) }
  return stop
}`

export const EFFECTS = [
  {
    slug: 'staggered-reveal',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['core'], min: '1.9.0' },
    category: 'Reveals',
    title: 'Staggered reveal',
    tagline: 'Children rise in sequence when the section enters the viewport.',
    when: 'Heroes, editorial sections, any "content arrives" moment.',
    knobs: '--sv-distance (travel), --sv-stagger (delay step), --sv-duration, --sv-ease',
    runway: true,
    preview: `<section data-sv class="fxstage">
  <h3 class="sv-rise fxh">The headline</h3>
  <p class="sv-rise fxp" style="--sv-order: 1">Rises second.</p>
  <p class="sv-rise fxp" style="--sv-order: 2">Rises third.</p>
</section>`,
    css: `<section data-sv>            <!-- tracked; sets --sv-live in the band -->
  <h2 class="sv-rise">Title</h2>
  <p class="sv-rise" style="--sv-order: 1">Copy</p>
</section>

/* needs styles/core.css (or paste the preset): */
.sv, [data-sv] { --sv-live: 0; }
.sv.sv-live { --sv-live: 1; }
.sv-on .sv .sv-rise { opacity: var(--sv-live);
  translate: 0 calc((1 - var(--sv-live)) * var(--sv-distance, 6rem));
  transition: opacity .8s var(--sv-ease, cubic-bezier(0.28, 0.84, 0.42, 1)),
              translate .8s var(--sv-ease, cubic-bezier(0.28, 0.84, 0.42, 1));
  transition-delay: calc(var(--sv-order, 0) * var(--sv-stagger, 90ms)); }

/* the same sheet's reduced-motion override, and it has to sit AFTER the rule
   it beats: equal specificity, later wins */
@media (prefers-reduced-motion: reduce) {
  .sv-on :is(.sv, [data-sv]) :is(.sv-rise, .sv-fade, .sv-slide-l, .sv-slide-r, .sv-drift) {
    transition: none; animation: none; opacity: 1; translate: none; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
.sv-on:where([data-sv-motion="reduce"]) :is(.sv, [data-sv]) :is(.sv-rise, .sv-fade, .sv-slide-l, .sv-slide-r, .sv-drift) { transition: none; animation: none; opacity: 1; translate: none; }

/* a focused entrance child must be visible now, not after its stagger
   delay (WCAG 2.4.7): must sit AFTER the reduce blocks above, same
   source-order rule */
.sv-on .sv .sv-rise:focus-within { transition: none; opacity: 1; translate: none; }`,
    tailwind: `<section data-sv data-sv-once class="py-24">
  <h2 class="sv-rise text-4xl font-bold">Title</h2>
  <p class="sv-rise" data-sv-order="1">Copy</p>
  <p class="sv-rise" data-sv-order="2" data-sv-distance="3rem">More</p>
</section>
<!-- once: import 'scrollvars/styles/core.css' + <ScrollVarsBoot /> in the layout -->
<!-- data-sv-order/-distance/-from/-to become the CSS vars on mount. No
     style attr, works with mapped CMS content, adds zero global CSS.
     Also fine: [--sv-order:1] arbitrary classes for static one-offs;
     sv-stagger on the parent for sequential lists (no attrs at all). -->`,
    react: `<Reveal auto>            {/* every direct child, stagger for free */}
  <h2>Title</h2>
  <p>Copy</p>
</Reveal>

// or per-child knobs as props:
<Reveal stagger={140}>
  <Item order={0}>first</Item>
  <Item order={1} effect="slide-l" distance="4rem">second</Item>
</Reveal>`,
  },
  {
    slug: 'deck-spread',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['core', 'pin'], min: '1.9.0' },
    category: 'Reveals',
    title: 'Deck spread',
    tagline: 'A centered card deck deals itself into the grid. On arrival or scrubbed.',
    when: 'Feature cards, pricing tiers, portfolio grids that deserve an entrance.',
    knobs: '--sv-mid = (N−1)/2, --sv-order per card, --sv-gap; map --sv-spread yourself to scrub',
    runway: true,
    preview: `<section data-sv class="fxstage">
  <div class="sv-spread sv-spread-in" style="--sv-gap: 14px">
    <div class="fxcard" style="--sv-order: 0">01</div>
    <div class="fxcard" style="--sv-order: 1">02</div>
    <div class="fxcard" style="--sv-order: 2">03</div>
  </div>
</section>`,
    css: `<section data-sv>
  <div class="sv-spread sv-spread-in">
    <div style="--sv-order: 0">…</div>
    <div style="--sv-order: 1">…</div>
    <div style="--sv-order: 2">…</div>
  </div>
</section>

/* styles/core.css ships it; the math, if you want it inline: */
.sv-spread { display: flex; gap: var(--sv-gap, 16px); justify-content: center; }
.sv-spread > * { --sv-d: calc(var(--sv-order, 0) - var(--sv-mid, 1));
  translate: calc(var(--sv-d) * (var(--sv-spread, 0) - 1) * (100% + var(--sv-gap, 16px))) 0;
  rotate: calc(var(--sv-d) * (1 - var(--sv-spread, 0)) * -5deg); }

/* scrub instead of play: */
.mine > * { --sv-spread: clamp(0, calc(var(--sv-t) * 2), 1); }

/* the same sheet's reduced-motion override, last so it wins on source order: */
@media (prefers-reduced-motion: reduce) {
  .sv-spread > *,
  .sv-on .sv .sv-spread.sv-spread-in > * {
    translate: none; rotate: none; transition: none; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv-spread > *, .sv-on:where([data-sv-motion="reduce"]) .sv .sv-spread.sv-spread-in > * { translate: none; rotate: none; transition: none; }`,
    tailwind: `<section data-sv class="py-24">
  <div class="sv-spread sv-spread-in [--sv-gap:14px]">
    <div class="[--sv-order:0] rounded-xl border p-8">01</div>
    <div class="[--sv-order:1] rounded-xl border p-8">02</div>
    <div class="[--sv-order:2] rounded-xl border p-8">03</div>
  </div>
</section>`,
    react: `<Track>
  <div className="sv-spread sv-spread-in">
    {cards.map((c, i) => (
      <Item key={c.id} order={i}><Card {...c} /></Item>
    ))}
  </div>
</Track>
{/* Item carries the vars as props. No style attr; sv-spread targets
   direct children, and the Item wrapper IS the direct child. */}`,
  },
  {
    slug: 'curtain',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['pin'], min: '1.14.0', tailwind: true },
    category: 'Pinned scenes',
    title: 'Curtain',
    tagline: 'Two panels slide apart as you scroll through a pinned stretch.',
    when: 'Chapter breaks, big reveals, section transitions.',
    knobs: 'outer height = scroll length; panel content/colors are yours',
    preview: `<div data-sv data-sv-pin="240vh" class="fxouter">
  <div class="sv-stage fxsticky">
    <div class="fxreveal">revealed</div>
    <div class="fxpanel sv-curtain-l">scroll</div>
    <div class="fxpanel sv-curtain-r" style="left:50%">vars</div>
  </div>
</div>`,
    css: `<div data-sv data-sv-pin="250vh">     <!-- the pin helper owns the height -->
  <div class="sv-stage">                <!-- the sticky viewport, from pin.css -->
    <div class="revealed">…</div>
    <div class="panel sv-curtain-l">…</div>
    <div class="panel sv-curtain-r">…</div>
  </div>
</div>

/* the preset (styles/pin.css), plus the two panels, which are yours: */
.sv-stage .panel { position: absolute; inset: 0; width: 50%; background: #14141a; }
.sv-stage .sv-curtain-r { left: 50%; }
.sv .sv-curtain-l { translate: calc(var(--sv-pin, 0) * -101%) 0; }
.sv .sv-curtain-r { translate: calc(var(--sv-pin, 0) * 101%) 0; }

/* the same sheet's reduced-motion override, last so it wins on source order: */
@media (prefers-reduced-motion: reduce) {
  .sv .sv-curtain-l,
  .sv .sv-curtain-r { display: none; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv .sv-curtain-l, :where([data-sv-motion="reduce"]) .sv .sv-curtain-r { display: none; }`,
    tailwind: `<div data-sv data-sv-pin="250vh">
  <div class="sv-stage">
    <div class="grid h-full place-items-center">revealed content</div>
    <div class="sv-curtain-l absolute inset-y-0 left-0 w-1/2 bg-zinc-900"></div>
    <div class="sv-curtain-r absolute inset-y-0 right-0 w-1/2 bg-zinc-900"></div>
  </div>
</div>`,
    react: `<Track pin="250vh">
  <div className="sv-stage">
    <Revealed />
    <div className="sv-curtain-l …" />
    <div className="sv-curtain-r …" />
  </div>
</Track>`,
  },
  {
    slug: 'horizontal-rail',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['pin'], min: '1.14.1', tailwind: true },
    category: 'Pinned scenes',
    title: 'Horizontal rail',
    tagline: 'Vertical scroll travels a horizontal track through a pinned stage.',
    when: 'Process steps, timelines, galleries that read left-to-right.',
    knobs: 'outer height = scroll length; works at any viewport width (min() keeps it moving)',
    preview: `<div data-sv data-sv-pin="240vh" class="fxouter">
  <div class="sv-stage fxsticky" style="display:flex;align-items:center">
    <div class="sv-rail" style="display:flex;gap:14px;padding:0 8vw">
      <div class="fxcard">01</div><div class="fxcard">02</div><div class="fxcard">03</div>
      <div class="fxcard">04</div><div class="fxcard">05</div>
    </div>
  </div>
</div>`,
    css: `<div data-sv data-sv-pin="300vh">        <!-- the pin helper owns the height -->
  <div class="sv-stage rail-stage">      <!-- the sticky viewport, from pin.css -->
    <div class="sv-rail">…cards…</div>
  </div>
</div>

/* the preset (styles/pin.css), plus the stage layout, which is yours: */
.rail-stage { display: flex; align-items: center; }
/* --sv-stage-width is measured by the driver; --sv-rail-start overrides it */
.sv .sv-rail { width: max-content; display: flex; gap: 1rem; padding: 0 10vw;
  translate: calc((1 - var(--sv-pin, 0)) * var(--sv-rail-start, var(--sv-stage-width, 100vw)) +
                  var(--sv-pin, 0) * min(var(--sv-stage-width, 100vw) - 100%, 0px)) 0; }

/* the same sheet's reduced-motion override, last so it wins on source order: */
@media (prefers-reduced-motion: reduce) {
  .sv .sv-rail { translate: none; width: auto; flex-wrap: wrap; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv .sv-rail { translate: none; width: auto; flex-wrap: wrap; }`,
    tailwind: `<div data-sv data-sv-pin="300vh">
  <div class="sv-stage flex items-center">
    <div class="sv-rail flex gap-4 px-[10vw]">
      {cards.map(c => <Card key={c.id} class="w-80 shrink-0" />)}
    </div>
  </div>
</div>`,
    react: `<Track pin="300vh">
  <div className="sv-stage flex items-center">
    <div className="sv-rail flex gap-4 px-[10vw]">{cards}</div>
  </div>
</Track>`,
  },
  {
    slug: 'sequenced-scrub',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['pin'], min: '1.14.0' },
    category: 'Pinned scenes',
    title: 'Sequenced scrub',
    tagline: 'Each child animates over its own slice of the pin. Choreography without a timeline.',
    when: 'Pinned stories where A plays over 0–40%, B over 30–70%, C over 60–100%.',
    knobs: '--sv-from / --sv-to per child (slice of the clock), --sv-distance; override --sv-clock to pick the clock',
    preview: `<div data-sv data-sv-pin="240vh" class="fxouter">
  <div class="sv-stage fxsticky" style="display:grid;place-items:center">
    <div class="sv-range sv-range-rise" style="display:grid;gap:12px;text-align:center">
      <h3 class="fxh" data-sv-from="0" data-sv-to=".4">First this</h3>
      <!-- muted and accent text at the preset's .55 floor read under 4.5:1: the
           copy takes the text color, the accent line lifts this demo's floor to .8 -->
      <p class="fxp" style="color:#e8efe6" data-sv-from=".3" data-sv-to=".7">then this</p>
      <p class="fxp fxaccent" style="--sv-range-floor:.8" data-sv-from=".6" data-sv-to="1">then this</p>
    </div>
  </div>
</div>`,
    css: `<div data-sv data-sv-pin="250vh">     <!-- the pin helper owns the height -->
  <div class="sv-stage">                <!-- the sticky viewport, from pin.css -->
    <div class="sv-range sv-range-rise">
      <h2 style="--sv-from: 0; --sv-to: .4">First</h2>
      <p style="--sv-from: .3; --sv-to: .7">Second</p>
      <p style="--sv-from: .6; --sv-to: 1">Third</p>
    </div>
  </div>
</div>

/* styles/pin.css ships it; the mechanism, if you want it inline: */
/* the clock lives on the container at zero specificity, so your own rule on
   that container (--sv-clock: var(--sv-t)) or an inline style wins */
:where(.sv .sv-range) {
  --sv-clock: var(--sv-pin, var(--sv-t, 0));
}
.sv .sv-range > * {
  --sv-r: clamp(0, calc((var(--sv-clock) - var(--sv-from, 0)) /
                        (var(--sv-to, 1) - var(--sv-from, 0))), 1);
}
/* consume --sv-r however you like, ALWAYS with a fallback of 1, and floor
   an opacity so unread text still meets 4.5:1 (the presets floor at .55): */
.mine > * { opacity: calc(.55 + .45 * var(--sv-r, 1)); scale: calc(.8 + var(--sv-r, 1) * .2); }

/* the same sheet's reduced-motion override, last so it wins on source order: */
@media (prefers-reduced-motion: reduce) {
  .sv .sv-range > * { --sv-r: 1; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv .sv-range > * { --sv-r: 1; }`,
    tailwind: `<div data-sv data-sv-pin="250vh">
  <div class="sv-stage grid place-items-center">
    <div class="sv-range sv-range-rise grid gap-3">
      <h2 data-sv-from="0" data-sv-to=".4" class="text-4xl font-bold">First</h2>
      <p data-sv-from=".3" data-sv-to=".7">Second</p>
      <p data-sv-from=".6" data-sv-to="1">Third</p>
    </div>
  </div>
</div>
<!-- needs calc() division by var: Chrome 112 / Safari 16.4 / FF 112.
     --sv-r is a registered property (initial-value: 1), so an engine
     that can't compute the division settles there instead of turning
     invalid; still consume it as var(--sv-r, 1). -->`,
    react: `<Track pin="250vh">
  <div className="sv-stage grid place-items-center">
    <div className="sv-range sv-range-rise grid gap-3">
      {steps.map((s, i, all) => (
        <Step key={s.id} style={{ '--sv-from': i / all.length, '--sv-to': (i + 1.6) / all.length } as React.CSSProperties} {...s} />
      ))}
    </div>
  </div>
</Track>

// JS twin for canvas/WebGL consumers:
// track(el, { pin: '250vh', onPin: (p) => uniform.set(mapRange(p, 0.3, 0.7)) })`,
  },
  {
    slug: 'wall-floor-fold',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['pin'], min: '1.19.0', tailwind: true },
    category: 'Pinned scenes',
    title: 'Wall to floor fold',
    tagline: 'Copy runs down a wall and, at the fold, keeps going onto the floor toward you. A clone in perspective, --sv-pin driving both.',
    when: 'Manifestos, case-study openers, one long passage that deserves the corner.',
    knobs: 'data-sv-pin (total scroll length) and --sv-fold-travel (pin length minus 100vh, keep them matched); --sv-fold-depth, --sv-fold-eye, --sv-fold-angle, --sv-fold-line (perspective)',
    runway: true,
    preview: `<div data-sv data-sv-pin="calc(100vh + var(--sv-fold-travel, 850px))" class="fxouter fold">
  <div class="sv-stage fold-scene">
    <div class="fold-wall">
      <article class="fold-copy">
        <p class="fold-kicker">Field notes on brand building</p>
        <h3 class="fold-title">Every page <span class="fxaccent">is a place.</span></h3>
        <p class="fold-lead">We build brands the way architects build rooms: with a wall to read, a floor to walk on, and a corner where one becomes the other.</p>
        <p class="fold-kicker">01 / Listening</p>
        <p class="fxp">Strategy starts with listening. Before a single mark is drawn we spend weeks with the people who make the product, the people who sell it and the people who choose it over something else.</p>
        <p class="fxp">Research is not a phase at the start. It is a habit that keeps the work honest: every assumption gets a date, a source and a way to be proven wrong.</p>
        <figure class="fold-figure" aria-hidden="true"></figure>
        <p class="fold-kicker">02 / Identity</p>
        <p class="fxp">Identity is the grammar that follows. Type, colour, motion and voice are designed as one system, so a banner and a building speak the same language.</p>
        <p class="fxp">Names are harder than logos. A good one survives being shouted across a room, typed on a phone with one thumb and translated into a language nobody on the team speaks.</p>
        <p class="fxp">Colour is a promise about behaviour. If the accent means action on the website, it cannot mean decoration on the packaging and warning in the app.</p>
        <blockquote class="fold-quote">The best systems are boring to use and exciting to look at.</blockquote>
        <p class="fold-kicker">03 / Experience</p>
        <p class="fxp">Experience is where it has to work: on a phone at night, on a billboard at noon, in a store with bad light.</p>
        <p class="fxp">Motion is the part people feel before they read. It should explain where things came from and where they are going, then get out of the way.</p>
        <p class="fxp">Accessibility is not a checklist at the end. It is the difference between a brand that speaks to everyone and one that only speaks to the people who built it.</p>
        <figure class="fold-figure" aria-hidden="true"></figure>
        <p class="fold-kicker">04 / Growth</p>
        <p class="fxp">Launch is not the end of the work. It is the first day of measuring it, and of the second version that measurement asks for.</p>
        <p class="fxp">Growth is the long part: the campaigns, the new markets, the product lines nobody had imagined when the first logo was approved.</p>
        <p class="fxp">A studio earns trust one project at a time. The work has to survive contact with a real audience, a real budget, a real deadline, not just a deck.</p>
        <p class="fxp">Every review is a chance to sharpen the idea, not soften it. The best feedback names the problem, not the fix, and leaves room to find a better one.</p>
        <p class="fold-kicker">05 / Craft</p>
        <p class="fxp">Craft shows in what you cannot see as much as what you can: the grid nobody notices, the fallback that quietly holds when the network drops.</p>
        <p class="fxp">A system outlives any single campaign. Build the parts so the next person, on the next brief, does not have to start from nothing.</p>
        <h3 class="fold-title">Follow <span class="fxaccent">the floor.</span></h3>
        <p class="fold-lead">And when you reach the corner, the story does not stop. It comes toward you.</p>
      </article>
    </div>
    <div class="fold-line" aria-hidden="true"></div>
    <div class="fold-floor" aria-hidden="true" inert>
      <div class="fold-shift"><article class="fold-copy">
        <p class="fold-kicker">Field notes on brand building</p>
        <h3 class="fold-title">Every page <span class="fxaccent">is a place.</span></h3>
        <p class="fold-lead">We build brands the way architects build rooms: with a wall to read, a floor to walk on, and a corner where one becomes the other.</p>
        <p class="fold-kicker">01 / Listening</p>
        <p class="fxp">Strategy starts with listening. Before a single mark is drawn we spend weeks with the people who make the product, the people who sell it and the people who choose it over something else.</p>
        <p class="fxp">Research is not a phase at the start. It is a habit that keeps the work honest: every assumption gets a date, a source and a way to be proven wrong.</p>
        <figure class="fold-figure" aria-hidden="true"></figure>
        <p class="fold-kicker">02 / Identity</p>
        <p class="fxp">Identity is the grammar that follows. Type, colour, motion and voice are designed as one system, so a banner and a building speak the same language.</p>
        <p class="fxp">Names are harder than logos. A good one survives being shouted across a room, typed on a phone with one thumb and translated into a language nobody on the team speaks.</p>
        <p class="fxp">Colour is a promise about behaviour. If the accent means action on the website, it cannot mean decoration on the packaging and warning in the app.</p>
        <blockquote class="fold-quote">The best systems are boring to use and exciting to look at.</blockquote>
        <p class="fold-kicker">03 / Experience</p>
        <p class="fxp">Experience is where it has to work: on a phone at night, on a billboard at noon, in a store with bad light.</p>
        <p class="fxp">Motion is the part people feel before they read. It should explain where things came from and where they are going, then get out of the way.</p>
        <p class="fxp">Accessibility is not a checklist at the end. It is the difference between a brand that speaks to everyone and one that only speaks to the people who built it.</p>
        <figure class="fold-figure" aria-hidden="true"></figure>
        <p class="fold-kicker">04 / Growth</p>
        <p class="fxp">Launch is not the end of the work. It is the first day of measuring it, and of the second version that measurement asks for.</p>
        <p class="fxp">Growth is the long part: the campaigns, the new markets, the product lines nobody had imagined when the first logo was approved.</p>
        <p class="fxp">A studio earns trust one project at a time. The work has to survive contact with a real audience, a real budget, a real deadline, not just a deck.</p>
        <p class="fxp">Every review is a chance to sharpen the idea, not soften it. The best feedback names the problem, not the fix, and leaves room to find a better one.</p>
        <p class="fold-kicker">05 / Craft</p>
        <p class="fxp">Craft shows in what you cannot see as much as what you can: the grid nobody notices, the fallback that quietly holds when the network drops.</p>
        <p class="fxp">A system outlives any single campaign. Build the parts so the next person, on the next brief, does not have to start from nothing.</p>
        <h3 class="fold-title">Follow <span class="fxaccent">the floor.</span></h3>
        <p class="fold-lead">And when you reach the corner, the story does not stop. It comes toward you.</p>
      </article></div>
    </div>
    <form class="fold-tune" hidden aria-label="Tune the fold">
      <details open><summary>tune</summary>
      <label>depth <input type="range" name="depth" min="200" max="2000" step="10" value="650"> <output>650px</output></label>
      <label>eye <input type="range" name="eye" min="-60" max="60" step="1" value="11"> <output>11%</output></label>
      <label>floor angle <input type="range" name="angle" min="45" max="110" step="1" value="90"> <output>90deg</output></label>
      <label>fold <input type="range" name="fold" min="30" max="90" step="1" value="70"> <output>70vh</output></label>
      </details>
    </form>
  </div>
</div>
<style>
  /* the same passage wraps into far fewer, wider lines on a wide column, so
     its rendered height (what --sv-fold-travel should roughly match) is
     much shorter there than on a narrow one: data-sv-pin above reads the
     same variable, so the pin span and the travel distance stay matched
     automatically across this breakpoint, never by hand. */
  .fold { position: relative; --sv-fold-travel: 3000px; }
  @media (min-width: 700px) { .fold { --sv-fold-travel: 2250px; } }
  /* demo-only editorial type */
  .fold-copy { font: 17px/1.65 ui-serif, Georgia, "Times New Roman", serif; }
  .fold-copy .fxp { margin: 0 0 1em; color: #cfd8d3; }
  .fold-kicker { margin: 2.6em 0 .8em; font: 600 11px/1 ui-sans-serif, system-ui, sans-serif; letter-spacing: .18em; text-transform: uppercase; color: #f2c14e; }
  .fold-title { margin: .2em 0 .5em; font: 800 clamp(40px, 6vw, 76px)/.95 ui-sans-serif, system-ui, sans-serif; letter-spacing: -.035em; color: #f4f1ea; }
  .fold-lead { margin: 0 0 1.4em; font: 400 clamp(20px, 2.4vw, 26px)/1.4 ui-sans-serif, system-ui, sans-serif; letter-spacing: -.01em; color: #e8ede9; }
  .fold-quote { margin: 1.8em 0; padding: 0 0 0 .9em; border-left: 3px solid #f2c14e; font: italic 500 clamp(24px, 3vw, 34px)/1.25 ui-serif, Georgia, serif; color: #f4f1ea; }
  .fold-figure { margin: 20px 0; height: 200px; border-radius: 16px;
    background: linear-gradient(120deg, #1b4332, #2d6a4f 45%, #f2c14e); }
  .fold-scene { perspective: var(--sv-fold-depth, 650px); perspective-origin: 50% var(--sv-fold-eye, 11%); }
  .fold-wall { position: absolute; inset: 0 0 auto 0; height: var(--sv-fold-line, 70vh); overflow: hidden; }
  .fold-line { position: absolute; left: 0; right: 0; top: var(--sv-fold-line, 70vh); height: 1px; background: currentColor; opacity: .2; }
  .fold-floor { position: absolute; left: 0; width: 100%; top: var(--sv-fold-line, 70vh); height: 100%; overflow: hidden;
    transform-origin: 50% 0; rotate: x var(--sv-fold-angle, 90deg); mask-image: linear-gradient(#000 55%, transparent); }
  /* centered with left: 50% + a -50% translate (relative to the copy's own,
     possibly overflowing, width) rather than margin: auto, which clamps to 0 and
     goes flush-left the moment the floor copy is wider than the
     floor itself (narrow viewports): a symmetric overflow reads as "close
     to the camera", a one-sided one reads as a clipped bug. */
  .fold-copy { width: min(720px, 100% - 40px); position: relative; left: 50%;
    translate: -50% calc(var(--sv-pin, 0) * -1 * var(--sv-fold-travel, 280vh)); }
  .fold-floor .fold-copy { translate: -50% 0; }
/* the floor copy scrolls on its own wrapper, in the same units as the wall: no
   zoom or scale here, engines disagree on how zoom treats vh (the floor drifted). */
.fold-floor .fold-shift { translate: 0 calc(-1 * (var(--sv-pin, 0) * var(--sv-fold-travel, 280vh) + var(--sv-fold-line, 70vh))); }
  /* demo-only tuning panel: live knobs for the four geometry variables */
  .fold-tune { position: absolute; right: 16px; bottom: 16px; z-index: 2; display: grid; gap: 6px;
    padding: 10px 14px; border: 1px solid #3a5a48; border-radius: 12px; background: #0f1a15e6; font: 13px/1.3 ui-monospace, monospace; }
  .fold-tune details { display: grid; gap: 6px; }
  .fold-tune summary { cursor: pointer; color: #f2c14e; min-height: 24px; }
  .fold-tune details[open] { display: grid; }
  .fold-tune label { display: grid; grid-template-columns: 6.5em minmax(90px, 160px) 4.5em; align-items: center; gap: 10px; }
  .fold-tune output { color: #f2c14e; text-align: right; }
  .fold-tune input { accent-color: #f2c14e; min-height: 24px; margin: 0; }
  .fold-tune[hidden], html:not(.sv-on) .fold-tune { display: none; }
  html:not(.sv-on) .fold-wall { position: static; height: auto; overflow: visible; }
  html:not(.sv-on) .fold-floor, html:not(.sv-on) .fold-line { display: none; }
  html:not(.sv-on) .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }
  @media (prefers-reduced-motion: reduce) {
    .fold-scene { perspective: none; }
    .fold-wall { position: static; height: auto; overflow: visible; }
    .fold-floor, .fold-line, .fold-tune { display: none; }
    .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }
  }
  :where([data-sv-motion="reduce"]) .fold-scene { perspective: none; }
  :where([data-sv-motion="reduce"]) .fold-wall { position: static; height: auto; overflow: visible; }
  :where([data-sv-motion="reduce"]) .fold-floor, :where([data-sv-motion="reduce"]) .fold-line, :where([data-sv-motion="reduce"]) .fold-tune { display: none; }
  :where([data-sv-motion="reduce"]) .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }
</style>
<script>
  // demo-only: the knobs write the same custom properties a page would set
  ;(() => {
    // written on the stage itself: Safari does not repaint perspective-origin when an
    // inherited custom property changes on an ancestor, only on the owning element
    const form = document.querySelector('.fold-tune'), root = form && form.closest('.fold-scene')
    if (!root) return
    const unit = { depth: 'px', eye: '%', angle: 'deg', fold: 'vh' }
    const prop = { depth: '--sv-fold-depth', eye: '--sv-fold-eye', angle: '--sv-fold-angle', fold: '--sv-fold-line' }
    form.hidden = false
    if (matchMedia('(max-width: 699px)').matches) form.querySelector('details').open = false
    form.addEventListener('input', (e) => {
      const input = e.target, value = input.value + unit[input.name]
      root.style.setProperty(prop[input.name], value)
      if (input.name === 'eye') root.style.perspectiveOrigin = '50% ' + value
      if (input.name === 'depth') root.style.perspective = value
      input.nextElementSibling.value = value
    })
  })()
</script>`,
    css: `<div data-sv data-sv-pin="380vh">     <!-- the pin helper owns the height: match your copy's length -->
  <div class="sv-stage fold-scene">                    <!-- the sticky viewport (pin.css) plus the perspective -->
    <div class="fold-wall">
      <article class="fold-copy">…your copy…</article>
    </div>
    <div class="fold-line" aria-hidden="true"></div>
    <!-- the same copy again, laid flat toward the viewer: aria-hidden AND
         inert together keep it out of the accessibility tree and the tab
         order, never focusable, never announced -->
    <div class="fold-floor" aria-hidden="true" inert>
      <div class="fold-shift"><article class="fold-copy">…your copy again…</article></div>
    </div>
  </div>
</div>

<script type="module">
import { track } from 'scrollvars'
track(document.querySelector('[data-sv-pin]'))
</script>

/* geometry as custom properties, so a page can tune them without touching
   the rules: depth (perspective), eye (perspective-origin y), fold (where
   the wall ends and the floor starts), travel (total scroll distance the
   copy moves, matched to data-sv-pin minus 100vh). */
.fold-scene { perspective: var(--sv-fold-depth, 650px); perspective-origin: 50% var(--sv-fold-eye, 11%); }
.fold-wall { position: absolute; inset: 0 0 auto 0; height: var(--sv-fold-line, 70vh); overflow: hidden; }
.fold-line { position: absolute; left: 0; right: 0; top: var(--sv-fold-line, 70vh); height: 1px; background: currentColor; opacity: .2; }
/* drawn at twice the size and scaled back down: the text nearest the camera stays sharp */
.fold-floor {
  position: absolute; left: 0; width: 100%; top: var(--sv-fold-line, 70vh); height: 100%; overflow: hidden;
  transform-origin: 50% 0; rotate: x var(--sv-fold-angle, 90deg);
  mask-image: linear-gradient(#000 55%, transparent);   /* fades out before it reaches the camera */
}
/* centered with left: 50% + a -50% translate (relative to the copy's own,
   possibly overflowing, width) rather than margin: auto, which clamps to 0 and
   goes flush-left the moment the floor copy is wider than the floor
   itself (narrow viewports): a symmetric overflow reads as "close to the
   camera", a one-sided one reads as a clipped bug. */
.fold-copy { width: min(720px, 100% - 40px); position: relative; left: 50%;
  translate: -50% calc(var(--sv-pin, 0) * -1 * var(--sv-fold-travel, 280vh)); }
.fold-floor .fold-copy { translate: -50% 0; }
/* the floor copy scrolls on its own wrapper, in the same units as the wall: no
   zoom or scale here, engines disagree on how zoom treats vh (the floor drifted). */
.fold-floor .fold-shift { translate: 0 calc(-1 * (var(--sv-pin, 0) * var(--sv-fold-travel, 280vh) + var(--sv-fold-line, 70vh))); }

/* no JS: the wall reads as a normal column; the floor clone never renders */
html:not(.sv-on) .fold-wall { position: static; height: auto; overflow: visible; }
html:not(.sv-on) .fold-floor,
html:not(.sv-on) .fold-line { display: none; }
html:not(.sv-on) .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }

/* released later (data-sv-off): the same reset, for a tracker that stops */
[data-sv-off] .fold-wall { position: static; height: auto; overflow: visible; }
[data-sv-off] .fold-floor,
[data-sv-off] .fold-line { display: none; }
[data-sv-off] .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }

/* the same sheet's reduced-motion override, last so it wins on source order:
   .sv-stage already returns to flow (pin.css); this drops the perspective,
   unclips the wall and hides the floor clone. Flat, no clone, no 3D. */
@media (prefers-reduced-motion: reduce) {
  .fold-scene { perspective: none; }
  .fold-wall { position: static; height: auto; overflow: visible; }
  .fold-floor, .fold-line { display: none; }
  .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .fold-scene { perspective: none; }
:where([data-sv-motion="reduce"]) .fold-wall { position: static; height: auto; overflow: visible; }
:where([data-sv-motion="reduce"]) .fold-floor,
:where([data-sv-motion="reduce"]) .fold-line { display: none; }
:where([data-sv-motion="reduce"]) .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }`,
    tailwind: `<div data-sv data-sv-pin="380vh">
  <div class="sv-stage fold-scene relative">
    <div class="fold-wall">
      <article class="fold-copy mx-auto w-[min(720px,100%-40px)]">…your copy…</article>
    </div>
    <div class="fold-line" aria-hidden="true"></div>
    <div class="fold-floor" aria-hidden="true" inert>
      <div class="fold-shift"><article class="fold-copy mx-auto w-[min(720px,100%-40px)]">…your copy again…</article></div>
    </div>
  </div>
</div>
<!-- Use the CSS tab's fold-scene/fold-wall/fold-floor/fold-line/fold-copy
     rules: the geometry (perspective, rotate, the floor's
     wrapper offset) is not expressible as utility classes. Tailwind only styles the
     copy itself. -->`,
    react: `// npx scrollvars add wall-floor-fold
import { WallFloorFold } from './components/fx/WallFloorFold'

function Manifesto() {
  return (
    <WallFloorFold>
      <h2>Every page is a place.</h2>
      <p>We build brands the way architects build rooms…</p>
    </WallFloorFold>
  )
}
// pin defaults to '380vh': pass a longer one to match more copy, and keep
// travel (default '280vh') at pin minus 100vh. depth/eye/angle/fold are
// props too, written as --sv-fold-* vars.
// The floor is the same children, rendered a second time and marked
// aria-hidden + inert: it never reaches assistive tech or the tab order.`,
  },
  {
    slug: 'gsap-scrub',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['pin'], deps: { gsap: '^3' }, min: '1.18.0' },
    category: 'Interop',
    title: 'GSAP timeline under scrub',
    tagline: 'Author the choreography in GSAP, let ScrollVars drive it. One listener, one writer.',
    when: 'The page that genuinely needs timeline authoring. You keep the driver; GSAP renders.',
    knobs: 'the timeline is yours; ScrollVars owns scroll (pin/onPin). Never let GSAP add its own scroll listener',
    preview: `<div class="fxouter" id="fxgsap-outer">
  <div class="sv-stage fxsticky" style="display:grid;place-items:center">
    <div id="fxgsap" style="display:flex;gap:14px">
      <div class="fxcard">sv</div><div class="fxcard">drives</div><div class="fxcard">gsap</div>
    </div>
  </div>
</div>
<p class="meta" style="margin-top:8px"><b>Honesty:</b> this page pays GSAP's ~46 KB. Adopt it per page
that needs timeline authoring, never globally, or the bundle argument dies for that page.</p>
<script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>
<script>addEventListener('load', () => {
  const tl = gsap.timeline({ paused: true })
    .from('#fxgsap > *', { y: 140, opacity: 0, rotate: 10, stagger: 0.2, ease: 'power2.out' })
    .to('#fxgsap > *', { scale: 1.12, stagger: 0.12, ease: 'none' })
  // reduced motion: GSAP owns these styles, so settle the timeline instead of scrubbing it
  let progress = 0, tracking = true
  const settle = () => tl.progress(SV.prefersReducedMotion() || !tracking ? 1 : progress)
  settle()
  SV.onMotionChange(settle)
  SV.track(document.getElementById('fxgsap-outer'), {
    pin: '240vh',
    onPin: (p) => { progress = p; settle() },
    // a failed or released tracker never fires onPin again: settle to the
    // end state instead of leaving the .from() content at opacity 0
    onStatus: (status) => { tracking = status !== 'failed' && status !== 'released'; settle() },
  })
})</script>`,
    css: `<div class="scene">                     <!-- no data-sv: tracked in JS below -->
  <div class="sv-stage">…stage…</div>   <!-- the sticky viewport, from pin.css -->
</div>

<script>
  // author in time-space, consume as a scrub. This stays input-driven:
  const tl = gsap.timeline({ paused: true })
    .from('.sv-stage > *', { y: 140, opacity: 0, stagger: 0.2 })

  // reduced motion settles the timeline instead of scrubbing it; a failed
  // or released tracker never fires onPin again, so it settles too, or the
  // .from() content stays at opacity 0 forever
  let progress = 0, tracking = true
  const settle = () => tl.progress(prefersReducedMotion() || !tracking ? 1 : progress)
  settle()
  onMotionChange(settle)

  track(document.querySelector('.scene'), {
    pin: '250vh',                                        // the helper owns the wrapper height
    onPin: (p) => { progress = p; settle() },             // ScrollVars steers, GSAP renders
    onStatus: (status) => { tracking = status !== 'failed' && status !== 'released'; settle() },
  })
  // Do NOT also create a ScrollTrigger. One scroll listener, one writer.
</script>`,
    tailwind: `<div data-x>   <!-- no data-sv: tracked in JS with pin: '250vh' (the helper sets the height) -->
  <div class="sv-stage grid place-items-center">…</div>
</div>
<!-- zero-wrapper pages: use the css pane's guarded track()/onPin callback,
     never gsap.ticker: it has no reduced-motion guard and reads an empty
     var as 0 the instant the tracker releases -->`,
    react: `const stage = useRef<HTMLDivElement>(null)
const tl = useRef<gsap.core.Timeline | null>(null)
const progress = useRef(0)
const tracking = useRef(true)
// reads only refs, so identity does not matter to the effect below
const settle = () => tl.current?.progress(prefersReducedMotion() || !tracking.current ? 1 : progress.current)
useEffect(() => {
  // scoped to this instance's own stage, never a bare class selector: two
  // of these on one page must not animate each other's children
  tl.current = gsap.timeline({ paused: true })
    .from(stage.current!.children, { y: 140, opacity: 0, stagger: 0.2 })
  settle()
  const off = onMotionChange(settle)
  return () => { off(); tl.current?.kill() }
}, [])

<Track
  pin="250vh"
  onPin={(p) => { progress.current = p; settle() }}
  onStatus={(status) => { tracking.current = status !== 'failed' && status !== 'released'; settle() }}
>
  <div ref={stage} className="sv-stage">…</div>
</Track>`,
  },
  glassEffect,
  rippleEffect,
  {
    slug: 'three-scene',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['pin'], deps: { three: '>=0.147' }, min: '1.14.0' },
    category: 'Interop',
    title: 'Three.js scene on the pin',
    tagline: 'A WebGL scene scrubbed by scroll. The canvas harness runs the lifecycle, Three renders.',
    when: 'Hero 3D moments, product tours, camera paths, WebGL driven by the same variables.',
    knobs: "mountEffect({ context: null }) hands you the raw canvas; feed progress via onPin/onTravel closures",
    preview: `<div class="fxouter" id="fxthree-outer">
  <div class="sv-stage fxsticky" style="display:grid;place-items:center">
    <canvas id="fxthree" style="width:min(90%,560px);height:60vh"></canvas>
  </div>
</div>
<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js"></script>
<script src="sv-canvas.js"></script>
<script>addEventListener('load', () => {
  let progress = 0
  let renderer, scene, camera, mesh
  const canvas = document.getElementById('fxthree')
  const options = { alpha: true, antialias: true }
  const context = canvas.getContext('webgl2', options) || canvas.getContext('webgl', options)
  if (!context) {
    const message = document.createElement('p')
    message.textContent = 'This preview needs WebGL.'
    document.getElementById('fxthree-outer').replaceChildren(message)
    return
  }
  SVC.mountEffect(canvas, {
    context: null, // WebGL owns the canvas; the harness owns the lifecycle
    setup(fx) {
      renderer = new THREE.WebGLRenderer({ canvas: fx.canvas, context, ...options })
      scene = new THREE.Scene()
      camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
      mesh = new THREE.Mesh(
        new THREE.TorusKnotGeometry(1.1, 0.34, 160, 24),
        new THREE.MeshNormalMaterial({ wireframe: true })
      )
      scene.add(mesh)
    },
    resize(fx) {
      renderer.setPixelRatio(fx.dpr)
      renderer.setSize(fx.width, fx.height, false)
      camera.aspect = fx.width / fx.height
      camera.updateProjectionMatrix()
    },
    frame(fx, dt) {
      const p = fx.reducedMotion ? 1 : progress // reduced motion: the finished pose, no scrub
      mesh.rotation.y += fx.reducedMotion ? 0 : dt * 0.15 // idle drift
      mesh.rotation.x = p * Math.PI
      camera.position.z = 6 - p * 2.2
      renderer.render(scene, camera)
    },
  })
  SV.track(document.getElementById('fxthree-outer'), { pin: '240vh', onPin: (p) => (progress = p) })
})</script>`,
    css: `<div id="outer">                       <!-- no data-sv: tracked in JS below -->
  <div class="sv-stage"><canvas id="scene"></canvas></div>   <!-- from pin.css -->
</div>

<script type="module">
  import { track } from 'scrollvars'
  import { mountEffect } from 'scrollvars/canvas'
  import * as THREE from 'three'

  let progress = 0
  mountEffect(document.getElementById('scene'), {
    context: null,                       // you own the WebGL context
    setup(fx)  { /* renderer/scene/camera on fx.canvas */ },
    resize(fx) { /* setSize(fx.width, fx.height); setPixelRatio(fx.dpr) */ },
    frame(fx, dt) { /* advance + render; respect fx.reducedMotion */ },
  })
  track(document.getElementById('outer'), { pin: '250vh', onPin: (p) => (progress = p) })
  // The harness gives you: DPR cap, resize, pause offscreen/hidden tab,
  // delta-time loop, reduced-motion flag, cleanup, Three stays userland.
</script>`,
    tailwind: `<div>   <!-- tracked in JS with pin: '250vh' -->
  <div class="sv-stage grid place-items-center">
    <canvas id="scene" class="h-[60vh] w-full max-w-xl"></canvas>
  </div>
</div>
<!-- same JS as the CSS tab, Tailwind only does the skeleton here -->`,
    react: `'use client'
const progress = useRef(0)
const canvasRef = useCanvasEffect({
  context: null,
  setup(fx)  { /* THREE renderer on fx.canvas */ },
  resize(fx) { /* size + DPR */ },
  frame(fx, dt) { /* render with progress.current */ },
})

<Track pin="250vh" onPin={(p) => (progress.current = p)}>
  <div className="sv-stage grid place-items-center">
    <canvas ref={canvasRef} className="h-[60vh] w-full max-w-xl" />
  </div>
</Track>`,
  },
  {
    slug: 'split-reveal',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['core'], min: '1.14.0' },
    category: 'Text',
    title: 'Split reveal',
    tagline: 'A headline broken into words, each rising on its own beat, SplitText without the engine.',
    when: 'Hero headlines, section titles, any text that deserves an entrance.',
    knobs: 'data-sv-split (word|char) does the splitting; --sv-stagger (beat), --sv-duration; pair with sv-reading to scrub instead',
    runway: true,
    preview: `<section data-sv data-sv-once class="fxstage">
  <h3 class="fxh sv-split-rise" data-sv-split>Words arrive one by one</h3>
  <p class="fxp sv-rise" style="--sv-order: 5">and the copy follows.</p>
</section>`,
    css: `<section data-sv data-sv-once>
  <h2 class="sv-split-rise" data-sv-split>Words arrive one by one</h2>
</section>
<!-- data-sv-split wraps each word in a span with --sv-order; the full text
     stays in a visually-hidden span for AT and the animated spans are
     aria-hidden. char mode: data-sv-split="char". -->

/* the preset (styles/core.css): */
.sv, [data-sv] { --sv-live: 0; }
.sv.sv-live { --sv-live: 1; }
/* non-replaced inline boxes ignore translate: the animated spans need it */
.sv-split > span[aria-hidden] { display: inline-block; }
.sv-on .sv .sv-split-rise > span {
  opacity: var(--sv-live); translate: 0 calc((1 - var(--sv-live)) * 0.6em);
  transition: opacity var(--sv-duration, 800ms) var(--sv-ease, cubic-bezier(0.28, 0.84, 0.42, 1)),
              translate var(--sv-duration, 800ms) var(--sv-ease, cubic-bezier(0.28, 0.84, 0.42, 1));
  transition-delay: calc(var(--sv-order, 0) * var(--sv-stagger, 90ms));
}
/* the same sheet's reduced-motion override, and it has to sit AFTER the rule
   it beats: equal specificity, later wins */
@media (prefers-reduced-motion: reduce) {
  .sv-on :is(.sv, [data-sv]) .sv-split-rise > span {
    transition: none; animation: none; opacity: 1; translate: none; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
.sv-on:where([data-sv-motion="reduce"]) :is(.sv, [data-sv]) .sv-split-rise > span { transition: none; animation: none; opacity: 1; translate: none; }

/* a focused split heading must reveal every word at once, not after its
   stagger delay (WCAG 2.4.7): must sit AFTER the reduce blocks above, same
   source-order rule */
.sv-on .sv .sv-split-rise:focus-within > span { transition: none; opacity: 1; translate: none; }

/* scrub instead of play: the same spans feed sv-reading directly */
<h2 class="sv-reading" data-sv-split>…</h2>   <!-- inside a data-sv-pin -->`,
    tailwind: `<section data-sv data-sv-once class="py-24">
  <h2 class="sv-split-rise text-5xl font-extrabold" data-sv-split>
    Words arrive one by one
  </h2>
</section>
<!-- knobs per element: [--sv-stagger:60ms] [--sv-duration:600ms] -->`,
    react: `import { Split } from 'scrollvars/react'

<Reveal>
  <Split as="h2" className="sv-split-rise" stagger={60}>
    Words arrive one by one
  </Split>
</Reveal>

{/* <Split> renders the spans ON THE SERVER. The split markup is in the
   HTML, so no client-side splitting, no layout shift, no hydration
   flash. by="char" for letters. */}`,
  },
  {
    slug: 'rotating-words',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['state'], min: '1.17.0' },
    category: 'Text',
    title: 'Rotating words',
    tagline: 'One word exits up, the next rises from below. A clipped column on one variable.',
    when: 'Hero headlines: "We build ______".',
    knobs: '--sv-word (index), --sv-duration; drive it from state, scenes or an interval',
    preview: `<section data-sv class="fxstage">
  <h3 class="fxh">we build <b class="sv-words fxaccent" id="fxwords" aria-hidden="true"><span>brands</span><span>websites</span><span>products</span></b><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap">brands, websites and products</span></h3>
  <button type="button" class="sv-words-pause" id="fxwordspause" aria-pressed="false">Pause rotation</button>
</section>
<script>let fxi=0,fxt=0,fxpaused=false;const fxmq=matchMedia('(prefers-reduced-motion: reduce)');const fxrun=()=>{clearInterval(fxt);fxt=fxpaused||fxmq.matches||document.documentElement.getAttribute('data-sv-motion')==='reduce'?0:setInterval(()=>document.getElementById('fxwords').style.setProperty('--sv-word',(fxi=(fxi+1)%3)),1800)};fxrun();fxmq.addEventListener('change',fxrun);new MutationObserver(fxrun).observe(document.documentElement,{attributes:true,attributeFilter:['data-sv-motion']});document.getElementById('fxwordspause').addEventListener('click',()=>{fxpaused=!fxpaused;document.getElementById('fxwordspause').setAttribute('aria-pressed',String(fxpaused));fxrun()})</script>`,
    css: `<h1>we build
  <span class="sv-words" aria-hidden="true">
    <span>brands</span><span>websites</span><span>products</span>
  </span>
  <!-- the column reads as three words in a row to a screen reader: hide it and say the phrase once -->
  <span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap">brands, websites and products</span>
</h1>
<!-- WCAG 2.2.2: text that auto-rotates past 5s needs a pause control -->
<button type="button" id="words-pause" aria-pressed="false">Pause rotation</button>

/* the preset (styles/state.css): */
.sv-words { display: inline-flex; flex-direction: column;
  vertical-align: baseline; height: 1.15em; overflow: hidden; }
.sv-words > * { display: block; height: 1.15em; line-height: 1.15;
  translate: 0 calc(var(--sv-word, 0) * -1.15em);
  transition: translate .65s var(--sv-ease, cubic-bezier(.28,.84,.42,1)); }
/* the same sheet's reduced-motion override, last so it wins on source order: */
@media (prefers-reduced-motion: reduce) {
  .sv-words > * { transition-duration: .01ms; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv-words > * { transition-duration: .01ms; }

// drive it (state, scenes, or a timer), and stop on request:
let paused = false
document.getElementById('words-pause').addEventListener('click', () => {
  paused = !paused
  document.getElementById('words-pause').setAttribute('aria-pressed', String(paused))
})
if (!paused) el.style.setProperty('--sv-word', nextIndex)`,
    tailwind: `<h1 class="text-5xl font-extrabold">
  we build
  <span class="sv-words text-violet-400" aria-hidden="true">
    <span>brands</span><span>websites</span><span>products</span>
  </span>
  <span class="sr-only">brands, websites and products</span>
</h1>
<button type="button" id="words-pause" aria-pressed="false">Pause rotation</button>
<!-- set --sv-word from your state; scenes drive it for free in pinned stories -->
<script>
  let paused = false
  document.getElementById('words-pause').addEventListener('click', () => {
    paused = !paused
    document.getElementById('words-pause').setAttribute('aria-pressed', String(paused))
  })
  // guard your own --sv-word write the same way: if (!paused) el.style.setProperty(...)
</script>`,
    react: `const [word, setWord] = useState(0)
<h1>we build{' '}
  <span className="sv-words" style={{ '--sv-word': word } as React.CSSProperties} aria-hidden="true">
    {words.map(w => <span key={w}>{w}</span>)}
  </span>
  {/* the column reads as three words in a row to a screen reader: say the phrase once */}
  <span className="sr-only">{words.join(', ')}</span>
</h1>`,
  },
  {
    slug: 'pointer-tilt',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['tilt'], min: '1.9.0', tailwind: true },
    category: 'Pointer',
    title: 'Pointer tilt',
    tagline: 'Cards tilt toward the cursor with a moving glare. One delegated listener.',
    when: 'Product cards, team grids, anything that should feel physical.',
    knobs: 'tilt degrees and glare live in the preset. Override .sv-tilt to taste',
    preview: `<section class="fxstage" id="fxtiltrow" style="display:flex;gap:16px;justify-content:center">
  <div class="sv-tilt fxcard">hover</div>
  <div class="sv-tilt fxcard">me</div>
</section>
<script>addEventListener('load',()=>SV.trackPointer(document.getElementById('fxtiltrow')))</script>`,
    css: `<div class="grid">          <!-- any container -->
  <div class="sv-tilt">…</div>
  <div class="sv-tilt">…</div>
</div>

<script type="module">
  import { trackPointer } from 'scrollvars'
  trackPointer(document.querySelector('.grid'))
</script>
/* preset in styles/tilt.css. Tilt + glare from --mx/--my */`,
    tailwind: `<div ref={rowRef} class="grid grid-cols-3 gap-6">
  <div class="sv-tilt rounded-2xl border p-10">…</div>
</div>
<!-- tilt/glare read --mx/--my; restyle .sv-tilt::after for the glare -->`,
    react: `const ref = usePointer()
<div ref={ref} className="grid grid-cols-3 gap-6">
  {cards.map(c => <div key={c.id} className="sv-tilt">…</div>)}
</div>`,
  },
  {
    slug: 'coverflow-slider',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['slider'], min: '1.12.3' },
    category: 'Sliders',
    title: 'Coverflow slider',
    tagline: 'Native-scroll carousel; slides scale, fade and turn by their distance from center.',
    when: 'Anywhere you were about to install Swiper.',
    knobs: '--sd per slide (written by slider()); --sv-per-view breakpoints; chrome vars --sv-arrow-*/--sv-dot-*',
    preview: `<div class="fxstage">
  <div class="sv-slider" id="fxslider" role="region" aria-label="Coverflow cards" style="padding:20px calc(50% - 110px)">
    <div class="fxcard fxslide">01</div><div class="fxcard fxslide">02</div>
    <div class="fxcard fxslide">03</div><div class="fxcard fxslide">04</div>
  </div>
</div>
<style>#fxslider{scrollbar-width:none}.fxslide{scale:calc(1 - min(max(var(--sd,0),-1*var(--sd,0))*.12,.3));opacity:calc(1 - min(max(var(--sd,0),-1*var(--sd,0))*.35,.7));transform:perspective(900px) rotateY(clamp(-24deg,calc(var(--sd,0)*-16deg),24deg))}@media(prefers-reduced-motion:reduce){.fxslide{scale:none;opacity:1;transform:none}}:where([data-sv-motion="reduce"]) .fxslide{scale:none;opacity:1;transform:none}</style>
<script>addEventListener('load',()=>SV.slider(document.getElementById('fxslider'),{duration:900}))</script>`,
    css: `<div class="sv-slider" id="cards" role="region" aria-label="Cards">
  <div class="slide">…</div> ×N
</div>

<script type="module">
  import { slider } from 'scrollvars'
  slider(document.getElementById('cards'))
</script>

/* the coverflow is pure CSS on --sd: */
.slide { scale: calc(1 - min(max(var(--sd, 0), -1 * var(--sd, 0)) * 0.12, 0.3));
  opacity: calc(1 - min(max(var(--sd, 0), -1 * var(--sd, 0)) * 0.35, 0.7));
  transform: perspective(900px) rotateY(calc(var(--sd, 0) * -16deg)); }
@media (prefers-reduced-motion: reduce) { .slide { scale: none; opacity: 1; transform: none; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .slide { scale: none; opacity: 1; transform: none; }   /* scroll-linked transforms return to flow */`,
    tailwind: `<Slider perView={{ base: 1.2, md: 2.5, xl: 4 }} gap={16} arrows dots
  className="[--sv-arrow-bg:theme(colors.zinc.900/60)]">
  {cards.map(c => (
    <Slide key={c.id}
      className="[scale:calc(1-min(max(var(--sd,0),-1*var(--sd,0))*0.12,0.3))] motion-reduce:[scale:none] sv-reduce:[scale:none]">
      <Card {...c} />
    </Slide>
  ))}
</Slider>`,
    react: `<Slider perView={{ base: 1.2, md: 2.5, xl: 4 }} gap={16} arrows dots autoplay={5000}>
  {cards.map(c => <Slide key={c.id}><Card {...c} /></Slide>)}
</Slider>
// chrome: --sv-arrow-* / --sv-dot-* vars, prevIcon/nextIcon, renderDot, or your own UI via ref`,
  },
  {
    slug: 'marquee',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['ui'], min: '1.14.0' },
    category: 'Sliders',
    title: 'Marquee',
    tagline: 'An infinite strip (logos, taglines) that pauses on hover.',
    when: 'Logo walls, ticker bands. The honest replacement for Swiper loop.',
    knobs: '--sv-marquee-duration (one loop), --sv-gap; --sv-marquee-hover: running disables the pause',
    preview: `<div class="sv-marquee sv-marquee-controlled fxstage" id="fxmarq-outer" style="padding:28px 0">
  <div class="sv-marquee-track fxmarq">
    <span>ScrollVars</span><span>·</span><span>one rAF in</span><span>·</span>
    <span>CSS variables out</span><span>·</span>
    <span class="sv-marquee-dup" aria-hidden="true"><span>ScrollVars</span><span>·</span><span>one rAF in</span><span>·</span><span>CSS variables out</span><span>·</span></span>
  </div>
  <button type="button" class="sv-marquee-pause" aria-pressed="false"
    data-sv-toggle="sv-paused" data-sv-target=".sv-marquee-track">Pause animation</button>
</div>
<script>addEventListener('load', () => SV.toggles(document.getElementById('fxmarq-outer')))</script>`,
    css: `<div class="sv-marquee sv-marquee-controlled">
  <div class="sv-marquee-track">
    …content… …content again (aria-hidden)…
  </div>
  <!-- WCAG 2.2.2: auto-moving content past 5s needs a pause/stop control -->
  <button type="button" class="sv-marquee-pause" aria-pressed="false"
    data-sv-toggle="sv-paused" data-sv-target=".sv-marquee-track">Pause animation</button>
</div>
<script>toggles()</script> <!-- wires the button: aria-pressed, sv-paused on the track -->

/* the preset (styles/ui.css): */
.sv-marquee { overflow: hidden; display: flex; }
.sv-marquee-track { display: flex; gap: var(--sv-gap, 48px); width: max-content;
  padding-right: var(--sv-gap, 48px);
  animation: sv-marquee var(--sv-marquee-duration, 30s) linear infinite; }
.sv-marquee:hover .sv-marquee-track,
.sv-marquee:focus-within .sv-marquee-track { animation-play-state: paused; }
.sv-marquee-controlled > .sv-marquee-track.sv-paused { animation-play-state: paused; }
/* while the track holds focus, present it statically and wrapped (WCAG
   2.4.7): pausing alone can leave a focused item translated off the strip */
.sv-marquee-track:focus-within { animation: none; width: auto; flex-wrap: wrap; }
.sv-marquee-track:focus-within > .sv-marquee-dup { display: none; }
@keyframes sv-marquee { to { translate: -50% 0; } }

/* the same sheet's reduced-motion override, last so it wins on source order:
   without width/flex-wrap the strip keeps overflowing past the viewport
   with nothing left to scroll it into view */
@media (prefers-reduced-motion: reduce) {
  .sv-marquee-track { animation: none; width: auto; flex-wrap: wrap; }
  .sv-marquee-track > .sv-marquee-dup { display: none; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv-marquee-track { animation: none; width: auto; flex-wrap: wrap; }
:where([data-sv-motion="reduce"]) .sv-marquee-track > .sv-marquee-dup { display: none; }`,
    tailwind: `<div id="logo-strip" class="sv-marquee sv-marquee-controlled [--sv-marquee-duration:24s] [--sv-gap:64px] py-8">
  <div class="sv-marquee-track">
    {logos}{/* duplicate once, aria-hidden */}
  </div>
  <button type="button" class="sv-marquee-pause" aria-pressed="false"
    data-sv-toggle="sv-paused" data-sv-target=".sv-marquee-track">Pause animation</button>
</div>
<!-- <ScrollVarsBoot /> already wires this; a plain HTML page calls
     toggles() itself: SV.toggles(document.getElementById('logo-strip')) -->`,
    react: `<Marquee speed={24}>
  {logos.map(l => <img key={l.id} src={l.src} alt={l.name} className="h-8" />)}
</Marquee>`,
  },
  // ── Sections: whole premium blocks, not single effects. Same rules: presets +
  //    a few CSS lines, no JS in the hot path, complete without JS, reduced-motion safe.
  {
    slug: 'hero-cinematic',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['core', 'ui'], min: '1.14.0' },
    category: 'Sections',
    title: 'Cinematic hero',
    tagline: 'Split headline rising on a beat, pointer-parallax glow, a marquee strip, and the whole block fades out as you scroll past (--sv-t).',
    when: 'Landing pages, studio reels, product launches. The first fold that has to land.',
    knobs: '--sv-stagger (word beat), --hero-parallax (px of pointer drift), --sv-marquee-duration; swap the orbs for images or video',
    // The preview is the installed component itself, rendered (see
    // scripts/fx-render.mjs): no second, hand-typed preview string to drift
    // from HeroCinematic below. usePointer/<Track> attach imperatively (no
    // scannable data-sv attribute lands in server markup), so the gallery
    // page keeps this tiny attach script, deferred to `load` so `window.SV`
    // (sv.js, loaded later in the page) exists by the time it runs.
    previewProps: {
      eyebrow: 'Studio · 2026 reel',
      title: 'Sites that move with intent',
      copy: 'One scroll listener, one frame, and CSS does the rest. This hero is 40 lines of CSS on top of the presets.',
      cta: 'See the work',
      className: 'fxstage',
    },
    previewScript: `addEventListener('load', () => {
  SV.track(document.querySelector('.sv-hero > .sv'), { travel: true })
  SV.trackPointer(document.querySelector('.sv-hero'), { selector: '.sv-hero' })
  SV.toggles(document.querySelector('.sv-hero'))
})`,
    css: `<section data-sv data-sv-travel class="sv-hero" id="hero">   <!-- travel: --sv-t 0..1 through the viewport -->
  <div class="hero-orb a"></div><div class="hero-orb b"></div>
  <div class="hero-inner">
    <p class="sv-rise">Eyebrow</p>
    <h1 class="sv-split-rise" data-sv-split>Sites that move with intent</h1>
    <p class="sv-rise" data-sv-order="6">Sub copy.</p>
    <p class="sv-rise" data-sv-order="7"><a class="cta" href="#">See the work</a></p>
  </div>
  <div class="sv-marquee sv-marquee-controlled hero-strip"><div class="sv-marquee-track">
    <span>Brand</span><span>·</span><span>Motion</span><span>·</span>
    <span class="sv-marquee-dup" aria-hidden="true"><span>Brand</span><span>·</span><span>Motion</span><span>·</span></span>
  </div>
  <button type="button" class="sv-marquee-pause" aria-pressed="false"
    data-sv-toggle="sv-paused" data-sv-target=".sv-marquee-track">Pause animation</button>
  </div>
</section>
<script>SV.trackPointer(document.getElementById('hero'), { selector: '.sv-hero' }); SV.toggles(document.getElementById('hero'))</script>   <!-- --mx/--my (-1..1) on the section itself; toggles() wires the pause button -->

/* presets do the entrance (core.css) and the strip (ui.css); this is the whole section: */
.sv-hero { position: relative; min-height: 100svh; display: grid; place-items: center; overflow: hidden; isolation: isolate; }
.hero-orb { position: absolute; width: 52vmin; height: 52vmin; border-radius: 50%; filter: blur(70px); opacity: .5; z-index: -1;
  translate: calc(var(--mx, 0) * var(--hero-parallax, 40px)) calc(var(--my, 0) * var(--hero-parallax, 40px));
  transition: translate .5s ease-out; }
.hero-orb.b { --hero-parallax: -60px; }                       /* opposite drift = depth */
.hero-inner { --hero-out: clamp(0, (var(--sv-t, .5) - .5) * 2, 1);   /* --sv-t is .5 with the hero at rest, 1 when it has left */
  opacity: calc(1 - var(--hero-out)); scale: calc(1 - var(--hero-out) * .12); }
@media (prefers-reduced-motion: reduce) { .hero-orb { translate: none; transition: none; } .hero-inner { opacity: 1; scale: none; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .hero-orb { translate: none; transition: none; }
:where([data-sv-motion="reduce"]) .hero-inner { opacity: 1; scale: none; }   /* no drift, no exit scale */
.hero-strip { position: absolute; left: 0; right: 0; bottom: 0; background: rgba(20, 33, 26, .9); } /* the strip's own ground: its text read 2.6:1 over an orb (axe) */
/* no JS: --sv-t and --mx/--my are unset → the fallbacks render the finished hero. */`,
    tailwind: `<section data-sv data-sv-travel id="hero" class="sv-hero relative grid min-h-svh place-items-center overflow-hidden isolate
  [&_.inner]:[--hero-out:clamp(0,(var(--sv-t,.5)-.5)*2,1)] [&_.inner]:[opacity:calc(1-var(--hero-out))] [&_.inner]:[scale:calc(1-var(--hero-out)*.12)]
  motion-reduce:[&_.inner]:[opacity:1] motion-reduce:[&_.inner]:[scale:none]">
  <!-- the motion-reduce override is written on the section, same [&_.inner] shape as the base rule: two
       classes vs. one on the .inner div itself never wins on specificity, only on selector shape + source order -->
  <div class="absolute -top-[14%] -left-[8%] size-[52vmin] rounded-full bg-violet-400/50 blur-3xl -z-10
    [translate:calc(var(--mx,0)*40px)_calc(var(--my,0)*40px)] transition-[translate] duration-500
    motion-reduce:[translate:none] motion-reduce:transition-none"></div>
  <div class="inner text-center">
    <p class="sv-rise text-xs tracking-[.18em] uppercase text-violet-400">Eyebrow</p>
    <h1 class="sv-split-rise text-6xl font-extrabold tracking-tight" data-sv-split>Sites that move with intent</h1>
    <p class="sv-rise text-neutral-400" data-sv-order="6">Sub copy.</p>
  </div>
  <div class="sv-marquee sv-marquee-controlled absolute inset-x-0 bottom-0 border-t py-3 bg-[#14211a]/90">
    <div class="sv-marquee-track">…</div>
    <button type="button" class="sv-marquee-pause" aria-pressed="false"
      data-sv-toggle="sv-paused" data-sv-target=".sv-marquee-track">Pause animation</button>
  </div>
</section>
<script>SV.trackPointer(document.getElementById('hero'), { selector: '.sv-hero' }); SV.toggles(document.getElementById('hero'))</script>`,
    react: `import { Track, Split, Marquee, usePointer } from 'scrollvars/react'

function Hero() {
  const ref = usePointer<HTMLElement>({ selector: '.sv-hero' })   // --mx/--my (-1..1) on the section
  return (
    <section ref={ref} className="sv-hero">
      <div className="hero-orb a" /><div className="hero-orb b" />
      <Track travel>                              {/* .sv-live for the entrance, --sv-t for the exit */}
        <div className="hero-inner">
          <p className="sv-rise">Eyebrow</p>
          <Split as="h1" className="sv-split-rise">Sites that move with intent</Split>
          <p className="sv-rise" style={{ '--sv-order': 6 } as React.CSSProperties}>Sub copy.</p>
        </div>
      </Track>
      <Marquee className="hero-strip"><span>Brand</span><span>·</span><span>Motion</span><span>·</span></Marquee>
    </section>
  )
}
// npx scrollvars add hero-cinematic → components/fx/HeroCinematic.tsx (CSS included)`,
  },
  {
    slug: 'timeline-scrub',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['pin'], min: '1.14.0' },
    category: 'Sections',
    title: 'Pinned timeline',
    tagline: 'Pin the section; the scroll draws the line, counts the year and lights each milestone over its own slice of the pin.',
    when: 'Company history, case-study process, roadmap, "how we got here". Any ordered story.',
    knobs: '--tl-from/--tl-span (year counter), data-sv-from/to per milestone (its slice of the pin), --sv-distance (milestone travel), wrapper height (scroll length)',
    // Rendered from TimelineScrub itself (see scripts/fx-render.mjs). <Track
    // pin> attaches imperatively, so the gallery page keeps the same tiny
    // attach script the hand-written preview used, deferred to `load` so
    // `window.SV` (sv.js, loaded later in the page) exists by the time it runs.
    previewProps: {
      steps: [
        { year: 2019, text: 'First client site on a hand-rolled scroll engine.' },
        { year: 2021, text: 'The engine becomes a package; five sites share one codebase.' },
        { year: 2024, text: 'Benchmarks published, CSS-variable API frozen.' },
        { year: 2026, text: 'ScrollVars ships on npm. This timeline is one pinned block and four ranges.' },
      ],
      className: 'fxouter',
    },
    previewScript: `addEventListener('load', () => SV.track(document.querySelector('.sv-timeline'), { pin: '320vh' }))`,
    css: `<div data-sv data-sv-pin="320vh" class="tl" style="--tl-from: 2019; --tl-span: 7">   <!-- pin helper: the value is the scroll length -->
  <div class="sv-stage tl-sticky">                                                     <!-- preset: sticky viewport; flow again without JS -->
    <span class="tl-year"><span class="tl-count"></span></span>
    <div class="tl-track"><i class="tl-line"></i>
      <ol class="sv-range sv-range-rise tl-items">                              <!-- preset: --sv-r per child -->
        <li data-sv-from="0"   data-sv-to=".28"><b>2019</b><p>…</p></li>
        <li data-sv-from=".22" data-sv-to=".52"><b>2021</b><p>…</p></li>
        <li data-sv-from=".7"  data-sv-to="1"><b>2026</b><p>…</p></li>
      </ol>
    </div>
  </div>
</div>

.tl-sticky { display: grid; grid-template-columns: 1fr 1.2fr; align-items: center; }   /* sv-stage does the pinning */
/* the year is a CSS counter driven by the pin. No JS, no innerText */
.tl-year { counter-reset: tl-year calc(var(--tl-from) + var(--sv-pin, 1) * var(--tl-span)); font-variant-numeric: tabular-nums; }
.tl-year .tl-count::after { content: counter(tl-year); }   /* on the inner span, never on .tl-year itself: the React tab puts the readable year there */
/* the line fills with the pin */
.tl-line { position: absolute; left: 8px; top: 0; bottom: 0; width: 2px; background: var(--line); }
.tl-line::after { content: ""; position: absolute; inset: 0; background: var(--accent); transform-origin: top; scale: 1 var(--sv-pin, 1); }
/* each milestone rises over its own slice (sv-range-rise) and its dot lights with --sv-r */
.tl-items > li::before { content: ""; width: 12px; height: 12px; border-radius: 50%; position: absolute; left: -32px;
  background: color-mix(in oklab, var(--accent) calc(var(--sv-r, 1) * 100%), var(--line)); }
/* no JS / old engines: --sv-pin and --sv-r fall back to 1 → the finished timeline renders. */
/* reduced motion: the stage is in flow and the driver keeps writing --sv-pin, so settle the year and the line */
@media (prefers-reduced-motion: reduce) { .tl-sticky { --sv-pin: 1; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .tl-sticky { --sv-pin: 1; }`,
    tailwind: `<div data-sv data-sv-pin="320vh" class="[--tl-from:2019] [--tl-span:7]">
  <div class="sv-stage grid grid-cols-[1fr_1.2fr] items-center gap-10 px-12">
    <span class="tl-year font-mono text-[9rem] font-bold tabular-nums text-violet-400
      [counter-reset:tl-year_calc(var(--tl-from)+var(--sv-pin,1)*var(--tl-span))] after:content-[counter(tl-year)]"></span>
    <ol class="sv-range sv-range-rise relative grid gap-8 border-l-2 border-white/10 pl-8">
      <li data-sv-from="0"   data-sv-to=".28"><b class="font-mono text-xs text-violet-400">2019</b><p>…</p></li>
      <li data-sv-from=".22" data-sv-to=".52"><b class="font-mono text-xs text-violet-400">2021</b><p>…</p></li>
      <li data-sv-from=".7"  data-sv-to="1"><b class="font-mono text-xs text-violet-400">2026</b><p>…</p></li>
    </ol>
  </div>
</div>
<!-- the filling line: a pseudo-element with [scale:1_var(--sv-pin,1)] origin-top (see CSS tab) -->`,
    react: `import { Track } from 'scrollvars/react'

const steps = [
  { year: 2019, range: [0, .28], text: '…' },
  { year: 2021, range: [.22, .52], text: '…' },
  { year: 2026, range: [.7, 1], text: '…' },
]
function Timeline() {
  return (
    <Track pin="320vh" className="tl" style={{ '--tl-from': 2019, '--tl-span': 7 } as React.CSSProperties}>
      <div className="sv-stage tl-sticky">
        <span className="tl-year">
          {/* real text for AT: no aria-label on a span (Axe aria-prohibited-attr) */}
          <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}>{2026}</span>
          <span className="tl-count" aria-hidden="true" />   {/* the CSS-counter digits */}
        </span>
        <div className="tl-track"><i className="tl-line" />
          <ol className="sv-range sv-range-rise tl-items">
            {steps.map((s) => (
              <li key={s.year} style={{ '--sv-from': s.range[0], '--sv-to': s.range[1] } as React.CSSProperties}>
                <b>{s.year}</b><p>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </Track>
  )
}
// npx scrollvars add timeline-scrub → components/fx/TimelineScrub.tsx (CSS included)`,
  },
  {
    slug: 'sticky-steps',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars
    requires: { styles: ['pin'], min: '1.18.0' },
    category: 'Sections',
    title: 'Sticky steps',
    tagline: 'Media stays put while the copy scrolls; each step swaps the shot. The product-page pattern, with --sv-scene doing the swapping.',
    when: 'Product features, "how it works", case-study walkthroughs, onboarding explainers.',
    knobs: 'data-sv-scenes (step count), wrapper height (scroll per step), --i on each shot/step, the crossfade math (see CSS)',
    // SSR from the installed Section; the shared controller attaches the
    // non-hydrated gallery after SV loads, using the supported lease status.
    previewProps: {
      steps: [
        { title: 'Track the section', text: 'One data-sv-pin wrapper, one sticky child. The driver writes --sv-scene as you scroll.', media: '01' },
        { title: 'Give each piece an index', text: 'Shots and steps carry --i. Distance to the scene is one max(). That is the crossfade.', media: '02' },
        { title: 'Ship it', text: 'No observers per step, no timeline library. Three scenes here; make it thirty.', media: '03' },
      ],
      className: 'fxouter',
    },
    previewScript: `addEventListener('load', () => { (${STICKY_ATTACH})(document.querySelector('.sv-steps'), SV) })`,
    css: `<div class="st">   <!-- --sv-scene: 0..2; mountSteps below owns tracking -->
  <div class="sv-stage"><div data-sv-fit class="st-sticky">
    <div class="st-media">
      <img class="st-shot" style="--i: 0" src="shot-1.jpg" alt="">
      <img class="st-shot" style="--i: 1" src="shot-2.jpg" alt="">
      <img class="st-shot" style="--i: 2" src="shot-3.jpg" alt="">
    </div>
    <ol class="st-steps">
      <li style="--i: 0"><h3>Track the section</h3><p>…</p></li>
      <li style="--i: 1"><h3>Give each piece an index</h3><p>…</p></li>
      <li style="--i: 2"><h3>Ship it</h3><p>…</p></li>
    </ol>
  </div></div>
</div>

.st.st-static > div { position: static; height: auto; overflow: visible; }
.st.st-static { height: auto !important; }
.st.st-static .st-media { aspect-ratio: auto; gap: 8px; overflow: visible; }
.st-sticky { display: grid; grid-template-columns: 1.1fr 1fr; align-items: center; }   /* sv-stage pins it */
.st-media { position: relative; aspect-ratio: 4 / 3; display: grid; }
/* distance from the active scene, clamped 0..1. Abs() spelled as max(x, -x) for older engines */
.st-shot, .st-steps > li { --st-d: min(1, max(calc(var(--sv-scene, 0) - var(--i)), calc(var(--i) - var(--sv-scene, 0)))); }
.sv-on :where(.st.st-ready, .st.st-measuring) .st-shot { position: absolute; inset: 0; }
.sv-on :where(.st.st-ready) .st-shot { opacity: calc(1 - var(--st-d)); scale: calc(1.06 - var(--st-d) * .06); }
@media (prefers-reduced-motion: reduce) { .sv-on .st-shot { position: static; opacity: 1; scale: none; } .st-media { gap: 8px; aspect-ratio: auto; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
.sv-on:where([data-sv-motion="reduce"]) .st-shot { position: static; opacity: 1; scale: none; }
:where([data-sv-motion="reduce"]) .st-media { gap: 8px; aspect-ratio: auto; }   /* no crossfade: the shots stack */
.st-steps > li { opacity: calc(.65 + .35 * (1 - var(--st-d))); } /* the floor, with the labels at .8, keeps an inactive step's text at 4.5:1 on this background (axe) */
html:not(.sv-on) .st-steps > li { opacity: 1; }                 /* no JS: shots stack, every step readable */
.st.st-static .st-steps > li { opacity: 1; }
/* Placed after the rule above (same specificity, later wins, so a media block
   up there would lose): the stage unpins under reduce but --sv-scene keeps
   being written, and every non-active step would sit at 30% forever (ADU-155) */
@media (prefers-reduced-motion: reduce) { .st-steps > li { opacity: 1; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .st-steps > li { opacity: 1; }

<script type="module">
import * as SV from 'scrollvars'
${STICKY_ATTACH}
const stop = mountSteps(document.querySelector('.st'), SV)
// Call stop() when removing the section.
</script>`,
    tailwind: `<div class="st">
  <div class="sv-stage"><div data-sv-fit class="grid grid-cols-[1.1fr_1fr] items-center gap-12 px-12">
    <div class="st-media rounded-2xl">
      <img class="st-shot [--i:0]" src="shot-1.jpg" alt="">
      <img class="st-shot [--i:1]" src="shot-2.jpg" alt="">
      <img class="st-shot [--i:2]" src="shot-3.jpg" alt="">
    </div>
    <ol class="st-steps grid gap-10">
      <li class="[--i:0]"><h3>Track the section</h3></li>
      <li class="[--i:1]"><h3>Give each piece an index</h3></li>
      <li class="[--i:2]"><h3>Ship it</h3></li>
    </ol>
  </div></div>
</div>
<!-- Use the CSS tab's styles and mountSteps controller: st-measuring stacks the
     candidate before the first fit check; only st-ready hides inactive shots. -->`,
    react: `// npx scrollvars add sticky-steps
import { StickySteps } from './components/fx/StickySteps'

const steps = [
  { title: 'Track the section', text: '…', src: 'shot-1.jpg' },
  { title: 'Give each piece an index', text: '…', src: 'shot-2.jpg' },
  { title: 'Ship it', text: '…', src: 'shot-3.jpg' },
]
function ProductSteps() {
  return (
    <StickySteps steps={steps.map(s => ({
      title: s.title, text: s.text, media: <img src={s.src} alt="" />,
    }))} />
  )
}
// The installed Section uses useScenes({ onStatus, onFlow }) and checks its
// rendered CSS before enabling crossfade and making inactive shots inert.`,
  },
  {
    slug: 'stats-countup',
    // what the installed component needs: stylesheets (scrollvars/styles/<x>.css), peer deps, minimum scrollvars.
    // core.css is not decoration here: the acts clock is
    // `calc(var(--sv-live) * var(--sv-acts-count))` and --sv-live is declared
    // in core.css alone, so on state.css by itself every number renders 0.
    requires: { styles: ['core', 'state'], min: '1.14.0' },
    category: 'Sections',
    title: 'Stats count-up',
    tagline: 'Numbers count from zero when the block enters. CSS counters + a registered property. The transition IS the animation.',
    when: 'Proof strips ("248 sites shipped"), pricing pages, investor-style KPI rows.',
    knobs: '--sv-max per number, --sv-acts-duration (count time), data-suffix ("%", "+", "k"), --sv-acts-count stays 1',
    runway: true,
    // Rendered from StatsCountup itself (see scripts/fx-render.mjs). <Track
    // once> attaches imperatively, so the gallery page keeps the same tiny
    // attach script the hand-written preview used, deferred to `load` so
    // `window.SV` (sv.js, loaded later in the page) exists by the time it runs.
    previewProps: {
      stats: [
        { label: 'client sites shipped', value: 248, suffix: '+' },
        { label: 'median Lighthouse performance', value: 99 },
        { label: 'KB of engine, gzipped', value: 4 },
      ],
      className: 'fxstage',
    },
    previewScript: `addEventListener('load', () => SV.track(document.querySelector('.sv-acts'), { once: true }))`,
    css: `<section data-sv data-sv-once class="sv-acts" style="--sv-acts-count: 1; --sv-acts-duration: 1.8s">
  <dl class="stats">
    <div><dt>client sites shipped</dt><dd class="stat" style="--sv-max: 248"><span class="count" data-suffix="+"></span></dd></div>
    <div><dt>median Lighthouse performance</dt><dd class="stat" style="--sv-max: 99"><span class="count"></span></dd></div>
  </dl>
</section>

/* sv-acts (styles/state.css, plus core.css: --sv-live is declared there) transitions
   the registered --sv-act 0 → 1 when the block goes live; the counter re-renders
   every frame of that transition. */
.stats .stat { counter-reset: n calc(var(--sv-act, 1) * var(--sv-max)); font-variant-numeric: tabular-nums; }
.stats .stat .count::after { content: counter(n) attr(data-suffix); }   /* on the span, never on the dd: two rules would announce the number twice */
html:not(.sv-on) .stats .stat { counter-reset: n var(--sv-max); }   /* no JS: final numbers */
@media (prefers-reduced-motion: reduce) { .stats .stat { counter-reset: n var(--sv-max); } }
:where([data-sv-motion="reduce"]) .stats .stat { counter-reset: n var(--sv-max); }
/* Reduced motion shows final numbers even before activation. Needs @property (Chrome 85 / FF 128 / Safari 16.4);
   older engines show the final numbers immediately. */`,
    tailwind: `<section data-sv data-sv-once class="sv-acts py-24 [--sv-acts-count:1] [--sv-acts-duration:1.8s]">
  <dl class="stats grid grid-cols-3 gap-6 text-center">
    <div><dt class="text-neutral-400">client sites shipped</dt><dd class="stat font-mono text-6xl font-extrabold tabular-nums text-violet-400 [--sv-max:248]"><span class="count" data-suffix="+"></span></dd></div>
    <div><dt class="text-neutral-400">median Lighthouse</dt><dd class="stat font-mono text-6xl font-extrabold tabular-nums text-violet-400 [--sv-max:99]"><span class="count"></span></dd></div>
  </dl>
</section>

/* Global CSS, including both reduced-motion controls. */
.stats .stat { counter-reset: n calc(var(--sv-act, 1) * var(--sv-max)); }
.stats .stat .count::after { content: counter(n) attr(data-suffix); }
html:not(.sv-on) .stats .stat { counter-reset: n var(--sv-max); }
@media (prefers-reduced-motion: reduce) { .stats .stat { counter-reset: n var(--sv-max); } }
:where([data-sv-motion="reduce"]) .stats .stat { counter-reset: n var(--sv-max); }`,
    react: `import { Track } from 'scrollvars/react'

const stats = [
  { label: 'client sites shipped', max: 248, suffix: '+' },
  { label: 'median Lighthouse performance', max: 99 },
  { label: 'KB of engine, gzipped', max: 4 },
]
function Stats() {
  return (
    <Track once className="sv-acts" style={{ '--sv-acts-count': 1, '--sv-acts-duration': '1.8s' } as React.CSSProperties}>
      <dl className="stats">
        {stats.map((s) => (
          <div key={s.label}>
            <dt>{s.label}</dt>
            {/* both halves live INSIDE the dd: a dl group takes dt/dd only, and a
                term whose only dd is aria-hidden is a term with no definition */}
            <dd className="stat" style={{ '--sv-max': s.max } as React.CSSProperties}>
              {/* real text for AT: no aria-label on a span (Axe aria-prohibited-attr) */}
              <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }}>{s.max}{s.suffix ?? ''}</span>
              <span className="count" data-suffix={s.suffix ?? ''} aria-hidden="true" />
            </dd>
          </div>
        ))}
      </dl>
    </Track>
  )
}
// npx scrollvars add stats-countup → components/fx/StatsCountup.tsx (CSS included)`,
  },
  {
    "slug": "case-study-rail",
    "requires": {
      "styles": [
        "pin"
      ],
      "min": "1.14.0"
    },
    "category": "Sections",
    "title": "Case-study rail",
    "tagline": "Oversized project cards traverse a pinned stage with --sv-pin; long content returns to a readable list.",
    "when": "Studio portfolios and selected-work sections. Container units enable the animation; older engines get a native horizontal rail.",
    "knobs": "title, projects, href, --work-accent; cards are non-interactive, the optional CTA stays after the rail",
    "previewProps": {
      "projects": [
        {
          "title": "Reframe the ordinary",
          "category": "Brand / Digital",
          "summary": "A clear identity with room for unexpected details."
        },
        {
          "title": "Built for the next chapter",
          "category": "Product / Strategy",
          "summary": "A product story that makes complex work feel effortless."
        },
        {
          "title": "Make every detail count",
          "category": "Culture / Commerce",
          "summary": "An editorial presence with the confidence to stay simple."
        }
      ]
    },
    "previewScript": "addEventListener('load', () => SV.track(document.querySelector('.sv-casework .sv'), { pin: '300vh' }))",
    "css": "",
    "tailwind": "",
    "react": ""
  },
  {
    "slug": "editorial-manifesto",
    "requires": {
      "styles": [],
      "min": "1.14.0"
    },
    "category": "Sections",
    "title": "Editorial manifesto",
    "tagline": "Big statements gain contrast in sequence as --sv-t advances. Natural document flow, no pin and no split spans.",
    "when": "Studio manifestos, brand positioning and editorial introductions.",
    "knobs": "label, paragraphs, closing; --sv-t drives a clamped slice per paragraph",
    "previewProps": {
      "paragraphs": [
        "Less noise. More meaning.",
        "We build things people want to spend time with.",
        "Every detail should earn its place."
      ],
      "closing": "From the first idea to the final interaction. A small team, accountable for the whole experience."
    },
    "previewScript": "addEventListener('load', () => SV.track(document.querySelector('.sv-manifesto'), { travel: true }))",
    "css": "",
    "tailwind": "",
    "react": ""
  },
  {
    slug: 'cube-windows',
    // installed source imports onMotionChange, shipped in 1.17.0
    requires: { styles: [], min: '1.17.0' },
    // a three-format recipe (Tailwind/CSS/React tabs), not a Section
    // (SECTION_PREVIEW_SLUGS, fx-render.mjs): joins pointer-tilt, the other
    // recipe whose motion is pointer-driven
    category: 'Pointer',
    title: 'Cube windows',
    tagline: 'A box turns in 3D as the section scrolls by and tilts to the pointer; its outline becomes the clip-path of the photo inside. The photo itself never moves.',
    when: 'Portfolio thumbnails, about-page portraits, product shots. Anywhere a plain crop feels flat.',
    knobs: 'box (width, height, depth, a share of the element), turn (ry0 ry1 rx0 rx1 radians across the scroll travel); pointer tilt is built in',
    preview: `<div class="fxstage" style="padding:36px 0">
  <div class="cube-window" id="fxcube" data-box=".9 .5 .5" data-turn="-1.4 .35 .8 -.1" style="width:min(320px,80%);margin:0 auto">
    <div class="cube-photo" aria-hidden="true"></div>
  </div>
</div>
<style>.cube-window{position:relative;aspect-ratio:4/3;overflow:hidden;border-radius:12px}.cube-photo{position:absolute;inset:0;background:radial-gradient(circle at 30% 30%,#a78bfa,#312244 70%)}</style>
<script>
// destructured inside the load handler below, not here: this script runs
// BEFORE sv.js (the engine bundle that defines SV) loads, so reading SV at
// the top level threw ReferenceError and the load listener below it was
// never even registered.
let track, prefersReducedMotion, onMotionChange
${MASK3D_CORE_JS}
${CUBE_WINDOW_MOUNT}
addEventListener('load', () => {
  ;({ track, prefersReducedMotion, onMotionChange } = SV)
  const el = document.getElementById('fxcube')
  const boxSize = cubeWindowNumbers(el.dataset.box, 3)
  const turn = cubeWindowNumbers(el.dataset.turn, 4)
  if (boxSize && turn) mountCubeWindow(el, boxSize, turn)
})
</script>`,
    css: `<div class="cube-window">
  <img src="photo.jpg" alt="A photo of the studio">
</div>

<script type="module">
import { track, prefersReducedMotion, onMotionChange } from 'scrollvars'

// mask3d-core: the projection math. Kept commented in its own TypeScript
// source (scripts/fx-lib/mask3d-core.ts in the scrollvars repo, unit-tested
// there); this is the plain-JS build of it, so read the source for why the
// union of faces works if you are going to edit this.
${MASK3D_CORE_JS}

${CUBE_WINDOW_MOUNT}

mountCubeWindow(
  document.querySelector('.cube-window'),
  [.9, .5, .5],      // width, height, depth: a share of the element
  [-1.4, .35, .8, -.1]   // ry0 ry1 rx0 rx1 (radians), across the scroll travel
)
</script>

.cube-window { position: relative; aspect-ratio: 4 / 3; overflow: hidden; border-radius: 12px; }
.cube-window img { display: block; width: 100%; height: 100%; object-fit: cover; }
/* no JS / old engines: no clip-path is ever set, so the whole photo stays visible */`,
    tailwind: `<div class="cube-window relative aspect-[4/3] overflow-hidden rounded-xl">
  <img src="photo.jpg" alt="A photo of the studio" class="block h-full w-full object-cover">
</div>
<!-- same mount script as the CSS tab; Tailwind only styles the box and the image -->`,
    react: `// From the frontend package root (for example, apps/frontend):
// npm i scrollvars
// npx scrollvars add cube-windows --dir src/components/fx
// Creates src/components/fx/CubeWindows.tsx. Then, in src/app/page.tsx:
import { CubeWindows } from '../components/fx/CubeWindows'

function Portrait() {
  return (
    <CubeWindows box={[.9, .5, .5]} turn={[-1.4, .35, .8, -.1]}>
      <img src="photo.jpg" alt="A photo of the studio" />
    </CubeWindows>
  )
}
// CSS is included in the copied component. Install once; reuse it anywhere.`,
  },
]

export const COMPONENTS = {
  glass: glassComponent,
  'liquid-ripple': rippleComponent,
  'hero-cinematic': {
    file: 'HeroCinematic.tsx',
    content: `// ScrollVars fx · hero-cinematic
// Requires: npm i scrollvars · import 'scrollvars/styles/core.css' and 'scrollvars/styles/ui.css'
// Split headline rising on a beat, pointer-parallax glow, marquee strip; the block
// fades and scales out as it leaves (--sv-t). The CSS below is the whole section,
// one constant string injected as raw HTML: React 18's server renderer escapes a
// <style> child (\`>\` becomes \`&gt;\`) and <style> is raw text, so the entity never
// decodes and every child-combinator rule is dropped. CSP is unchanged from any
// inline <style>: a style-src nonce or hash, or lift the string into your own CSS.
'use client'
import * as React from 'react'
import { Track, Split, Marquee, usePointer } from 'scrollvars/react'

const css = \`
.sv-hero { position: relative; min-height: 100svh; display: grid; place-items: center; overflow: hidden; isolation: isolate; text-align: center; }
.sv-hero .hero-orb { position: absolute; width: 52vmin; height: 52vmin; border-radius: 50%; filter: blur(70px); opacity: .5; z-index: -1;
  translate: calc(var(--mx, 0) * var(--hero-parallax, 40px)) calc(var(--my, 0) * var(--hero-parallax, 40px)); transition: translate .5s ease-out; }
.sv-hero .hero-orb.a { background: var(--hero-glow, #f2c14e); top: -14%; left: -8%; }
.sv-hero .hero-orb.b { background: var(--hero-glow-2, #ffb454); bottom: -16%; right: -10%; --hero-parallax: -60px; }
.sv-hero .hero-inner { padding: 60px 24px 90px; --hero-out: clamp(0, (var(--sv-t, .5) - .5) * 2, 1); opacity: calc(1 - var(--hero-out)); scale: calc(1 - var(--hero-out) * .12); }
@media (prefers-reduced-motion: reduce) { .sv-hero .hero-orb { translate: none; transition: none; } .sv-hero .hero-inner { opacity: 1; scale: none; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv-hero .hero-orb { translate: none; transition: none; }
:where([data-sv-motion="reduce"]) .sv-hero .hero-inner { opacity: 1; scale: none; }
.sv-hero .hero-eyebrow { font-size: 12px; letter-spacing: .18em; text-transform: uppercase; opacity: .8; }
.sv-hero .hero-title { font-size: clamp(36px, 6.4vw, 78px); line-height: 1.02; letter-spacing: -.03em; max-width: 14ch; margin: 14px auto 18px; font-weight: 800; }
.sv-hero .hero-sub { max-width: 42ch; margin: 0 auto 26px; font-size: 17px; opacity: .75; }
.sv-hero .hero-strip { position: absolute; left: 0; right: 0; bottom: 0; background: rgba(20, 33, 26, .9); padding: 14px 0; border-top: 1px solid rgba(128,128,128,.25); font-size: 13px; letter-spacing: .12em; text-transform: uppercase; opacity: .7; }
.sv-hero .hero-strip span { margin: 0 18px; }
\`

export function HeroCinematic({
  eyebrow,
  title,
  copy,
  cta,
  strip = ['Brand', '·', 'Motion', '·', 'Web', '·', 'Type', '·'],
  className,
  nonce,
}: {
  eyebrow?: string
  /** Plain text: it is split into words on the server, each rising on its own beat. */
  title: string
  copy?: React.ReactNode
  cta?: React.ReactNode
  strip?: string[]
  className?: string
  nonce?: string
}) {
  const ref = usePointer<HTMLElement>({ selector: '.sv-hero' }) // --mx/--my (-1..1) on the section itself
  return (
    <section ref={ref} className={className ? 'sv-hero ' + className : 'sv-hero'}>
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
      <div className="hero-orb a" />
      <div className="hero-orb b" />
      <Track travel>
        <div className="hero-inner">
          {eyebrow && <p className="hero-eyebrow sv-rise">{eyebrow}</p>}
          <Split as="h1" className="hero-title sv-split-rise">
            {title}
          </Split>
          {copy && (
            <p className="hero-sub sv-rise" style={{ '--sv-order': 6 } as React.CSSProperties}>
              {copy}
            </p>
          )}
          {cta && (
            <p className="sv-rise" style={{ '--sv-order': 7 } as React.CSSProperties}>
              {cta}
            </p>
          )}
        </div>
      </Track>
      <Marquee className="hero-strip">
        {strip.map((s, i) => (
          <span key={i}>{s}</span>
        ))}
      </Marquee>
    </section>
  )
}
`,
  },
  'timeline-scrub': {
    file: 'TimelineScrub.tsx',
    content: `// ScrollVars fx · timeline-scrub
// Requires: npm i scrollvars · import 'scrollvars/styles/pin.css' (sv-stage, sv-range)
// Pinned: the scroll draws the line, counts the year (a CSS counter) and lights each
// milestone over its own slice of the pin. No JS beyond the driver.
// The CSS below is one constant string injected as raw HTML: React 18's server
// renderer escapes a <style> child (\`>\` becomes \`&gt;\`) and <style> is raw text, so
// the entity never decodes and every child-combinator rule is dropped. CSP is
// unchanged from any inline <style>: a style-src nonce or hash, or lift the string
// into your own stylesheet.
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

const css = \`
.sv-timeline .tl-sticky { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); align-items: center; gap: 40px; padding: 32px clamp(20px, 5vw, 64px); box-sizing: border-box; min-height: 100%; }
.sv-timeline .tl-year { font-size: clamp(64px, 12vw, 150px); line-height: 1; font-weight: 700; letter-spacing: -.04em; font-variant-numeric: tabular-nums;
  counter-reset: tl-year calc(var(--tl-from) + var(--sv-pin, 1) * var(--tl-span)); }
.sv-timeline .tl-year .tl-count::after { content: counter(tl-year); }
.sv-timeline .tl-cap { display: block; margin-top: 10px; font-size: 12px; letter-spacing: .16em; text-transform: uppercase; opacity: .7; }
.sv-timeline .tl-track { position: relative; padding-left: 34px; }
.sv-timeline .tl-line { position: absolute; left: 8px; top: 8px; bottom: 8px; width: 2px; background: rgba(128,128,128,.25); }
.sv-timeline .tl-line::after { content: ""; position: absolute; inset: 0; background: currentColor; transform-origin: top; scale: 1 var(--sv-pin, 1); }
.sv-timeline .tl-items { list-style: none; margin: 0; padding: 0; display: grid; gap: clamp(18px, 4vh, 40px); }
.sv-timeline .tl-items > li { position: relative; --sv-distance: 1.6rem; }
.sv-timeline .tl-items > li::before { content: ""; position: absolute; left: -32px; top: 6px; width: 12px; height: 12px; border-radius: 50%;
  background: color-mix(in oklab, currentColor calc(var(--sv-r, 1) * 100%), rgba(128,128,128,.35)); }
.sv-timeline .tl-items b { display: block; font-size: 12px; letter-spacing: .12em; margin-bottom: 4px; }
.sv-timeline .tl-items p { margin: 0; max-width: 34ch; }
[data-sv-flow].sv-timeline .tl-sticky { min-height: 0; --sv-pin: 1; }
/* under reduced motion the stage is in flow and the driver keeps writing --sv-pin:
   settle the year and the line at their finished value, like the shipped presets */
@media (prefers-reduced-motion: reduce) { .sv-timeline .tl-sticky { --sv-pin: 1; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv-timeline .tl-sticky { --sv-pin: 1; }
@media (max-width: 640px) { .sv-timeline .tl-sticky { grid-template-columns: 1fr; align-content: center; gap: 22px; } }
\`

// aria-label is prohibited on generic roles (p/span/div). Axe
// \`aria-prohibited-attr\`: so the readable text is a visually-hidden child.
const SR_ONLY: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
}

export interface TimelineStep {
  year: number
  text: React.ReactNode
  /** Slice of the pin (0..1) this milestone animates over; defaults to evenly staggered, overlapping. */
  range?: [number, number]
}

export function TimelineScrub({
  steps,
  caption = 'years of shipping',
  height = '320vh',
  className,
  nonce,
}: {
  steps: TimelineStep[]
  caption?: string
  /** Scroll length of the pinned stretch. */
  height?: string
  className?: string
  nonce?: string
}) {
  const from = steps[0]?.year ?? 0
  const span = (steps[steps.length - 1]?.year ?? from) - from
  const n = steps.length
  return (
    <Track
      pin={height}
      className={className ? 'sv-timeline ' + className : 'sv-timeline'}
      style={{ '--tl-from': from, '--tl-span': span } as React.CSSProperties}
    >
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
      <div className="sv-stage"><div data-sv-fit="" className="tl-sticky">
        <div>
          <span className="tl-year">
            <span style={SR_ONLY}>{from + span}</span>
            <span className="tl-count" aria-hidden="true" />
          </span>
          <span className="tl-cap">{caption}</span>
        </div>
        <div className="tl-track">
          <i className="tl-line" />
          <ol className="sv-range sv-range-rise tl-items">
            {steps.map((s, i) => {
              const [a, b] = s.range ?? [i / n, Math.min((i + 1.4) / n, 1)]
              return (
                <li key={s.year} style={{ '--sv-from': a, '--sv-to': b } as React.CSSProperties}>
                  <b>{s.year}</b>
                  <p>{s.text}</p>
                </li>
              )
            })}
          </ol>
        </div>
      </div></div>
    </Track>
  )
}
`,
  },
  'sticky-steps': {
    file: 'StickySteps.tsx',
    content: `// ScrollVars fx · sticky-steps
// Requires: npm i scrollvars · import 'scrollvars/styles/pin.css' (sv-stage)
// Media stays put while the copy scrolls; each step swaps the shot. --sv-scene does the
// swapping, the crossfade is one max() per element. Without JS the shots stack in flow.
// The CSS below is one constant string injected as raw HTML: React 18's server
// renderer escapes a <style> child (\`>\` becomes \`&gt;\`) and <style> is raw text, so
// the entity never decodes. Here that dropped the whole --st-d rule (its selector
// list carries a child combinator) and every shot stayed at full opacity. CSP is
// unchanged from any inline <style>: a style-src nonce or hash, or lift the string
// into your own stylesheet.
'use client'
import * as React from 'react'
import { onMotionChange, prefersReducedMotion, refresh as refreshFit } from 'scrollvars'
import { useScenes } from 'scrollvars/react'

const useLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect

const css = \`
.sv-steps .st-grid { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); align-items: center; gap: clamp(24px, 5vw, 64px); padding: 32px clamp(20px, 5vw, 64px); box-sizing: border-box; min-height: 100%; }
.sv-steps .st-media { position: relative; aspect-ratio: 4 / 3; border-radius: 18px; overflow: hidden; display: grid; }
.sv-steps .st-shot { margin: 0; display: grid; place-items: center; }
.sv-steps .st-shot > * { width: 100%; height: 100%; object-fit: cover; }
.sv-steps .st-shot, .sv-steps .st-steps > li, .sv-steps .st-dots i {
  --st-d: min(1, max(calc(var(--sv-scene, 0) - var(--i)), calc(var(--i) - var(--sv-scene, 0)))); }
.sv-on .sv-steps:where(.st-ready, .st-measuring) .st-shot { position: absolute; inset: 0; }
.sv-on .sv-steps:where(.st-ready) .st-shot { opacity: calc(1 - var(--st-d)); scale: calc(1.06 - var(--st-d) * .06); }
.sv-steps:not(.st-ready):not(.st-measuring) .st-media { overflow: visible; }
.sv-steps:not(.sv) .sv-stage, .sv-steps.st-static .sv-stage { position: static; height: auto; overflow: visible; }
.sv-steps.st-static { height: auto !important; }
.sv-steps.st-static .st-grid { min-height: 0; }
.sv-steps.st-static .st-media { aspect-ratio: auto; gap: 8px; }
@media (prefers-reduced-motion: reduce) { .sv-on .sv-steps .st-shot { position: static; opacity: 1; scale: none; } .sv-steps .st-media { gap: 8px; aspect-ratio: auto; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
.sv-on:where([data-sv-motion="reduce"]) .sv-steps .st-shot { position: static; opacity: 1; scale: none; }
:where([data-sv-motion="reduce"]) .sv-steps .st-media { gap: 8px; aspect-ratio: auto; }
.sv-steps .st-steps { list-style: none; margin: 0; padding: 0; display: grid; gap: clamp(20px, 5vh, 44px); }
.sv-steps .st-steps > li { opacity: calc(.65 + .35 * (1 - var(--st-d))); translate: calc(var(--st-d) * -8px) 0; } /* the floor, with the labels at .8, keeps an inactive step's text at 4.5:1 (axe) */
html:not(.sv-on) .sv-steps .st-steps > li { opacity: 1; translate: none; }
.sv-steps .st-steps b { display: block; font-size: 12px; letter-spacing: .12em; text-transform: uppercase; opacity: .8; margin-bottom: 6px; }
.sv-steps .st-steps h3 { margin: 0 0 6px; font-size: clamp(20px, 2.6vw, 28px); }
.sv-steps .st-steps p { margin: 0; max-width: 36ch; opacity: .8; }
.sv-steps .st-dots { position: absolute; left: 50%; bottom: 18px; translate: -50% 0; display: flex; gap: 8px; }
.sv-steps .st-dots i { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: calc(1 - var(--st-d) * .7); scale: calc(1.6 - var(--st-d) * .6); }
.sv-steps.st-static .st-steps > li { opacity: 1; translate: none; }
/* Placed after the rules above (same specificity, later wins): the stage is
   unpinned under reduced motion, so --sv-scene keeps writing but every
   non-active step would otherwise sit at 30% opacity forever and the copy
   would slide with the raw scroll. Reset both the steps and the dots. */
@media (prefers-reduced-motion: reduce) { .sv-steps .st-steps > li { opacity: 1; translate: none; } .sv-steps .st-dots i { opacity: 1; scale: none; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .sv-steps .st-steps > li { opacity: 1; translate: none; }
:where([data-sv-motion="reduce"]) .sv-steps .st-dots i { opacity: 1; scale: none; }
@supports not (translate: 0) {
  .sv-on .sv-steps .st-shot { position: static; opacity: 1; scale: none; }
  .sv-steps .st-media { aspect-ratio: auto; gap: 8px; }
}
.sv-on [data-sv-off].sv-steps .st-shot { position: static; opacity: 1; scale: none; }
[data-sv-off].sv-steps .st-media { aspect-ratio: auto; gap: 8px; }
[data-sv-flow].sv-steps .st-grid { min-height: 0; }
.sv-on [data-sv-flow].sv-steps .st-shot { position: static; opacity: 1; scale: none; }
[data-sv-flow].sv-steps .st-media { aspect-ratio: auto; gap: 8px; }
[data-sv-flow].sv-steps .st-steps > li { opacity: 1; translate: none; }
[data-sv-flow].sv-steps .st-dots { display: none; }
.sv-steps.st-static .st-dots { display: none; }
@media (max-width: 640px) { .sv-steps .st-grid { grid-template-columns: 1fr; align-content: center; gap: 18px; } }
\`

export interface StickyStep {
  title: React.ReactNode
  text?: React.ReactNode
  /** The shot for this step: an <img>, <video>, or any node. */
  media: React.ReactNode
  label?: string
}

// React 19 knows inert as a boolean attribute (a string would be dropped as falsy); React 18
// does not know it and drops booleans, so it gets the empty string instead. Both render inert="".
const INERT = (React.version.startsWith('18') ? { inert: '' } : { inert: true }) as unknown as Record<string, never>

// Without native inert (Firefox 78-111, Safari 14.1-15.4, inside the README floor)
// the attribute is inert in name only: an inactive shot's links stay tabbable while
// the shot itself is visually hidden. Crossfading never turns on there; every shot
// stays static and reachable instead.
const inertSupported = typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype

export function StickySteps({ steps, className, nonce }: { steps: StickyStep[]; className?: string; nonce?: string }) {
  // the active index (integer changes only) makes the inactive shots inert, so a
  // crossfaded shot cannot keep focusable links; applied after mount so the
  // server markup stays fully usable without JS
  const status = React.useRef<import('scrollvars').AttachmentStatus>('attaching')
  const flow = React.useRef(true)
  const sync = React.useRef<(() => void) | undefined>(undefined)
  const { ref, scene } = useScenes<HTMLDivElement>(steps.length, {
    // an empty list (a CMS editor removed every step) pins nothing: the stage
    // stays in flow at its natural height instead of a 0vh wrapper
    pin: steps.length ? steps.length * 100 + 'vh' : undefined,
    onStatus: value => { status.current = value; sync.current?.() },
    onFlow: value => { flow.current = value; sync.current?.() },
  })
  const currentScene = React.useRef(scene)
  currentScene.current = scene
  // after mount only (server markup stays fully usable), and never under reduced
  // motion, where the shots stack in flow and must all stay reachable. Live:
  // a switch mid-session drops or restores inert/aria-hidden immediately.
  const [interactive, setInteractive] = React.useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // Read the actual layout: failed boot, the watchdog and missing CSS all
    // leave static shots reachable. Only the crossfade hides inactive shots.
    const update = () => {
      const shot = el.querySelector('.st-shot')
      const stage = el.querySelector('.sv-stage')
      // Stack before the driver's first fit read, without hiding shots from AT.
      const empty = !shot
      const measuring = !empty && status.current === 'attaching' && !el.hasAttribute('data-sv-flow') && !prefersReducedMotion()
      let ready = !empty && status.current === 'active' && !flow.current && !prefersReducedMotion() && inertSupported
      if (ready || measuring) el.classList.remove('st-static')
      el.classList.toggle('st-measuring', measuring)
      el.classList.toggle('st-ready', ready)
      ready = ready && !!stage && getComputedStyle(stage).position === 'sticky' &&
        !!shot && getComputedStyle(shot).position === 'absolute'
      const fit = el.querySelector<HTMLElement>('[data-sv-fit]')
      // Keep the candidate's stage constrained until the driver reads overflow.
      // Expanding it here would swallow the fit latch on content replacement.
      const pendingFit = ready && !!fit && Math.max(fit.offsetHeight, fit.scrollHeight) > stage!.clientHeight + 1
      ready = ready && !!fit && Math.max(fit.offsetHeight, fit.scrollHeight) <= stage!.clientHeight + 1
      el.classList.toggle('st-measuring', measuring || pendingFit)
      el.classList.toggle('st-ready', ready)
      el.classList.toggle('st-static', !ready && !pendingFit && (empty || status.current !== 'attaching'))
      el.querySelectorAll('.st-shot').forEach((shot, i) => {
        // Set both directions even when React batches reduce then auto into
        // one render whose interactive state has not changed.
        if (ready && i !== currentScene.current) {
          shot.setAttribute('inert', '')
          shot.setAttribute('aria-hidden', 'true')
        } else {
          shot.removeAttribute('inert')
          shot.removeAttribute('aria-hidden')
        }
      })
      setInteractive(ready)
      // Candidate probing writes classes too. Do not observe our own writes
      // again, especially when missing CSS rejects that candidate.
      observer?.takeRecords()
      if (pendingFit) refreshFit()
    }
    let observer: MutationObserver | undefined
    let stopMotion: (() => void) | undefined
    let stopped = false
    const stop = () => {
      if (stopped) return
      stopped = true
      sync.current = undefined
      const attempt = (fn: () => void) => { try { fn() } catch { /* continue settling this controller */ } }
      attempt(() => observer?.disconnect())
      attempt(() => stopMotion?.())
      attempt(() => el.classList.remove('st-measuring'))
      attempt(() => el.classList.remove('st-ready'))
      attempt(() => el.classList.add('st-static'))
      el.querySelectorAll('.st-shot').forEach(shot => {
        attempt(() => shot.removeAttribute('inert'))
        attempt(() => shot.removeAttribute('aria-hidden'))
      })
      setInteractive(false)
    }
    const fail = (error: unknown) => {
      if (stopped) return
      stop()
      try { console.error('[scrollvars] StickySteps enhancement failed', error) } catch { /* reporting is best effort */ }
    }
    const refresh = () => {
      if (stopped) return
      try { update() } catch (error) { fail(error) }
    }
    sync.current = refresh
    try {
      observer = new MutationObserver(refresh)
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
      observer.observe(el, { attributes: true, attributeFilter: ['class', 'data-sv-flow'] })
      stopMotion = onMotionChange(refresh)
      if (stopped) { stopMotion(); return stop }
      refresh()
      // The first fit must run next frame, including for an offscreen section.
      if (!stopped && status.current === 'attaching') refreshFit()
    } catch (error) { fail(error) }
    return stop
  }, [ref])
  useLayoutEffect(() => { sync.current?.() }, [scene, steps])
  return (
    <div ref={ref} className={className ? 'sv-steps ' + className : 'sv-steps'}>
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
      <div className="sv-stage"><div data-sv-fit="" className="st-grid">
        <div className="st-media">
          {steps.map((s, i) => (
            <figure
              key={i}
              className="st-shot"
              style={{ '--i': i } as React.CSSProperties}
              {...(interactive && i !== scene ? INERT : {})}
              aria-hidden={interactive && i !== scene ? true : undefined}
            >
              {s.media}
            </figure>
          ))}
        </div>
        <ol className="st-steps">
          {steps.map((s, i) => (
            <li key={i} style={{ '--i': i } as React.CSSProperties}>
              <b>{s.label ?? 'Step ' + (i + 1)}</b>
              <h3>{s.title}</h3>
              {s.text && <p>{s.text}</p>}
            </li>
          ))}
        </ol>
        <div className="st-dots" aria-hidden="true">
          {steps.map((_, i) => (
            <i key={i} style={{ '--i': i } as React.CSSProperties} />
          ))}
        </div>
      </div></div>
    </div>
  )
}
`,
  },
  'stats-countup': {
    file: 'StatsCountup.tsx',
    content: `// ScrollVars fx · stats-countup
// Requires: npm i scrollvars · import 'scrollvars/styles/core.css' and 'scrollvars/styles/state.css'
// state.css owns sv-acts; core.css declares --sv-live, and the acts clock is
// calc(var(--sv-live) * var(--sv-acts-count)): without core.css every number
// renders 0 the moment the driver boots.
// Numbers count from zero when the block enters: a CSS counter driven by the
// registered --sv-act transition. No JS, no innerText. Without JS or under
// reduced motion the final numbers render immediately.
// The CSS below is one constant string, injected as raw HTML: a <style> child
// is escaped by React 18's server renderer (\`>\` becomes \`&gt;\`, dropping every
// child-combinator rule), and <style> is raw text, so the entity never decodes.
// CSP is unchanged from any inline <style>: allow it with a style-src nonce or
// hash, or lift this string into your own stylesheet.
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

const css = \`
.sv-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 18px; margin: 0; }
.sv-stats > div { display: flex; flex-direction: column; padding: 22px 12px; border-radius: 14px; border: 1px solid rgba(128,128,128,.25); text-align: center; }
.sv-stats dt { order: 2; font-size: 13px; margin-top: 8px; opacity: .7; }
.sv-stats dd { margin: 0; font-size: clamp(34px, 6vw, 64px); line-height: 1; font-weight: 800; letter-spacing: -.03em; font-variant-numeric: tabular-nums; }
.sv-stats .stat { counter-reset: n calc(var(--sv-act, 1) * var(--sv-max)); }
.sv-stats .stat .count::after { content: counter(n) attr(data-suffix); }
html:not(.sv-on) .sv-stats .stat { counter-reset: n var(--sv-max); }
@media (prefers-reduced-motion: reduce) { .sv-stats .stat { counter-reset: n var(--sv-max); } }
:where([data-sv-motion="reduce"]) .sv-stats .stat { counter-reset: n var(--sv-max); }
\`

// aria-label is prohibited on generic roles (p/span/div). Axe
// \`aria-prohibited-attr\`: so the readable text is a visually-hidden child.
const SR_ONLY: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
}

export interface Stat {
  label: React.ReactNode
  value: number
  suffix?: string
}

export function StatsCountup({
  stats,
  duration = 1.8,
  className,
  nonce,
}: {
  stats: Stat[]
  /** Seconds the count takes. */
  duration?: number
  className?: string
  nonce?: string
}) {
  return (
    <Track
      once
      className={className ? 'sv-acts ' + className : 'sv-acts'}
      style={{ '--sv-acts-count': 1, '--sv-acts-duration': duration + 's' } as React.CSSProperties}
    >
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
      <dl className="sv-stats">
        {stats.map((s, i) => (
          <div key={i}>
            <dt>{s.label}</dt>
            {/* both halves sit INSIDE the dd: a dl group takes dt/dd only (a loose
                span there is not in the content model), and a term whose only dd
                is aria-hidden reaches assistive tech with no definition at all */}
            <dd className="stat" style={{ '--sv-max': s.value } as React.CSSProperties}>
              <span style={SR_ONLY}>{s.value}{s.suffix ?? ''}</span>
              <span className="count" data-suffix={s.suffix ?? ''} aria-hidden="true" />
            </dd>
          </div>
        ))}
      </dl>
    </Track>
  )
}
`,
  },
  'sequenced-scrub': {
    file: 'SequencedScrub.tsx',
    content: `// ScrollVars fx · sequenced-scrub
// Requires: npm i scrollvars · import 'scrollvars/styles/pin.css' (layout)
// Each child animates over its own slice of the pin: pass ranges as
// [from, to] pairs (0..1); overlapping ranges are fine: that's the point.
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

// toArray keys each level from ".0", so a fragment's children collide with
// their uncles without the parent's key in front (React.Children.toArray
// does NOT flatten a fragment: it comes back as ONE element). Recurse into
// one, keyed like the coverflow rail's own normalization. Anything that is
// not an element (a portal renders elsewhere) passes through untouched: it
// owns no slice of the pin.
function scrubSlots(children: React.ReactNode, prefix = ''): React.ReactNode[] {
  const list: React.ReactNode[] = []
  React.Children.toArray(children).forEach((child) => {
    if (!React.isValidElement(child)) { list.push(child); return }
    const key = prefix ? \`\${prefix}:\${child.key ?? ''}\` : (child.key ?? '')
    if (child.type === React.Fragment) {
      list.push(...scrubSlots((child.props as { children?: React.ReactNode }).children, key))
    } else {
      list.push(React.cloneElement(child, { key }))
    }
  })
  return list
}

export function SequencedScrub({
  children,
  ranges,
  height = '250vh',
  className,
}: {
  children: React.ReactNode
  /** One [from, to] per child; defaults to evenly staggered overlapping slices. */
  ranges?: [number, number][]
  height?: string
  className?: string
}) {
  // a conditional step ({show && <Card/>}) is false, and Children.map still
  // calls back for it, so the stack got an empty slice and every step after
  // it scrubbed on the wrong window.
  const items = scrubSlots(children)
  const count = items.filter(React.isValidElement).length
  let step = -1
  return (
    <Track pin={height} className={className}>
      <div className="sv-stage" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="sv-range sv-range-rise" style={{ display: 'grid', gap: 12 }}>
          {items.map((child) => {
            if (!React.isValidElement(child)) return child
            const i = ++step
            const [from, to] = ranges?.[i] ?? [i / count, Math.min((i + 1.6) / count, 1)]
            return (
              <div key={child.key} style={{ '--sv-from': from, '--sv-to': to } as React.CSSProperties}>
                {child}
              </div>
            )
          })}
        </div>
      </div>
    </Track>
  )
}
`,
  },
  'gsap-scrub': {
    file: 'GsapScrub.tsx',
    content: `// ScrollVars fx · gsap-scrub
// Requires: npm i scrollvars gsap · import 'scrollvars/styles/pin.css'
// Author choreography in GSAP, let ScrollVars drive it: one scroll
// listener, one writer. Never ALSO create a ScrollTrigger for it.
// Honesty: this page pays GSAP's bundle. Adopt per page, not globally.
'use client'
import * as React from 'react'
import gsap from 'gsap'
import { prefersReducedMotion, onMotionChange } from 'scrollvars'
import { Track } from 'scrollvars/react'

export function GsapScrub({
  children,
  buildTimeline,
  height = '250vh',
  className,
}: {
  children: React.ReactNode
  /** Build and return a PAUSED timeline over the given stage element. */
  buildTimeline: (stage: HTMLDivElement) => gsap.core.Timeline
  height?: string
  className?: string
}) {
  const stage = React.useRef<HTMLDivElement>(null)
  const tl = React.useRef<gsap.core.Timeline | null>(null)
  const progress = React.useRef(0)
  // A failed or released tracker never fires onPin again: without this the
  // timeline stays wherever it last was, opacity 0 forever on a from()
  // recipe. Fail visible, never fail hidden.
  const tracking = React.useRef(true)
  // Reads only refs, so identity does not matter to the effect below: the
  // same behavior every render, no reason to memoize it.
  const settle = () => {
    tl.current?.progress(prefersReducedMotion() || !tracking.current ? 1 : progress.current)
  }
  React.useEffect(() => {
    if (stage.current) {
      tl.current = buildTimeline(stage.current)
      settle()
    }
    const off = onMotionChange(settle)
    return () => { off(); tl.current?.kill() }
  }, [buildTimeline])
  return (
    <Track
      pin={height}
      onPin={(p) => { progress.current = p; settle() }}
      onStatus={(status) => { tracking.current = status !== 'failed' && status !== 'released'; settle() }}
      className={className}
    >
      <div ref={stage} className="sv-stage" style={{ display: 'grid', placeItems: 'center' }}>
        {children}
      </div>
    </Track>
  )
}
`,
  },
  'three-scene': {
    file: 'ThreeScene.tsx',
    content: `// ScrollVars fx · three-scene
// Requires: npm i scrollvars three · import 'scrollvars/styles/pin.css'
// The canvas harness owns the lifecycle (DPR, resize, pause offscreen,
// reduced motion, cleanup); Three owns the rendering; scroll feeds progress.
'use client'
import * as React from 'react'
import * as THREE from 'three'
import { Track, useCanvasEffect } from 'scrollvars/react'

export function ThreeScene({ height = '250vh', className }: { height?: string; className?: string }) {
  const progress = React.useRef(0)
  const three = React.useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; mesh: THREE.Mesh } | null>(null)

  const canvasRef = useCanvasEffect({
    context: null, // WebGL owns the canvas
    setup(fx) {
      const renderer = new THREE.WebGLRenderer({ canvas: fx.canvas, alpha: true, antialias: true })
      const scene = new THREE.Scene()
      const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
      const mesh = new THREE.Mesh(
        new THREE.TorusKnotGeometry(1.1, 0.34, 160, 24),
        new THREE.MeshNormalMaterial({ wireframe: true })
      )
      scene.add(mesh)
      three.current = { renderer, scene, camera, mesh }
      return () => {
        mesh.geometry.dispose()
        ;(mesh.material as THREE.Material).dispose()
        renderer.dispose()
        three.current = null
      }
    },
    resize(fx) {
      const t = three.current
      if (!t) return
      t.renderer.setPixelRatio(fx.dpr)
      t.renderer.setSize(fx.width, fx.height, false)
      t.camera.aspect = fx.width / fx.height
      t.camera.updateProjectionMatrix()
    },
    frame(fx, dt) {
      const t = three.current
      if (!t) return
      // reduced motion: no idle spin, and the scroll-driven camera and tilt hold
      // their finished pose instead of following the pin (round 10)
      const p = fx.reducedMotion ? 1 : progress.current
      t.mesh.rotation.y += fx.reducedMotion ? 0 : dt * 0.15
      t.mesh.rotation.x = p * Math.PI
      t.camera.position.z = 6 - p * 2.2
      t.renderer.render(t.scene, t.camera)
    },
  })

  return (
    <Track pin={height} onPin={(p) => (progress.current = p)} className={className}>
      <div className="sv-stage" style={{ display: 'grid', placeItems: 'center' }}>
        <canvas ref={canvasRef} style={{ width: 'min(90%, 560px)', height: '60vh' }} />
      </div>
    </Track>
  )
}
`,
  },
  'split-reveal': {
    file: 'SplitReveal.tsx',
    content: `// ScrollVars fx · split-reveal
// Requires: npm i scrollvars · import 'scrollvars/styles/core.css' (layout)
// <Split> renders word/char spans on the server: no client splitting,
// no CLS, no hydration flash. The full text stays in a visually-hidden span for AT.
'use client'
import * as React from 'react'
import { Reveal, Split } from 'scrollvars/react'

export function SplitReveal({
  children,
  by = 'word',
  stagger = 60,
  className,
}: {
  children: string
  by?: 'word' | 'char'
  stagger?: number
  className?: string
}) {
  return (
    <Reveal once>
      <Split as="h2" by={by} stagger={stagger} className={className ? \`sv-split-rise \${className}\` : 'sv-split-rise'}>
        {children}
      </Split>
    </Reveal>
  )
}
`,
  },
  'staggered-reveal': {
    file: 'StaggeredReveal.tsx',
    content: `// ScrollVars fx · staggered-reveal
// Requires: npm i scrollvars · import 'scrollvars/styles/core.css' (layout)
'use client'
import * as React from 'react'
import { Reveal } from 'scrollvars/react'

export function StaggeredReveal({ children, ...rest }: React.ComponentProps<typeof Reveal>) {
  return (
    <Reveal auto {...rest}>
      {children}
    </Reveal>
  )
}
`,
  },
  'deck-spread': {
    file: 'DeckSpread.tsx',
    content: `// ScrollVars fx · deck-spread
// Requires: npm i scrollvars · import 'scrollvars/styles/core.css' (layout)
// Knobs: gap, --sv-mid = (children-1)/2 is set for you.
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

// toArray keys each level from ".0", so a fragment's children collide with
// their uncles without the parent's key in front (React.Children.toArray
// does NOT flatten a fragment: it comes back as ONE element). Recurse into
// one, keyed like the coverflow rail's own normalization. Anything that is
// not an element (a portal renders elsewhere) passes through untouched: it
// holds no place in the fan.
function deckSlots(children: React.ReactNode, prefix = ''): React.ReactNode[] {
  const list: React.ReactNode[] = []
  React.Children.toArray(children).forEach((child) => {
    if (!React.isValidElement(child)) { list.push(child); return }
    const key = prefix ? \`\${prefix}:\${child.key ?? ''}\` : (child.key ?? '')
    if (child.type === React.Fragment) {
      list.push(...deckSlots((child.props as { children?: React.ReactNode }).children, key))
    } else {
      list.push(React.cloneElement(child, { key }))
    }
  })
  return list
}

export function DeckSpread({
  children,
  gap = 16,
  className,
}: {
  children: React.ReactNode
  gap?: number
  className?: string
}) {
  // a conditional card ({show && <Card/>}) is false, and Children.map still
  // calls back for it, so the deck got an empty cell and --sv-mid centred
  // the fan on a card that is not there.
  const items = deckSlots(children)
  const count = items.filter(React.isValidElement).length
  let order = -1
  return (
    <Track className={className}>
      <div
        className="sv-spread sv-spread-in"
        style={{ '--sv-gap': gap + 'px', '--sv-mid': (count - 1) / 2 } as React.CSSProperties}
      >
        {items.map((child) =>
          React.isValidElement(child) ? (
            <div key={child.key} style={{ '--sv-order': ++order } as React.CSSProperties}>
              {child}
            </div>
          ) : (
            child
          )
        )}
      </div>
    </Track>
  )
}
`,
  },
  curtain: {
    file: 'Curtain.tsx',
    content: `// ScrollVars fx · curtain
// Requires: npm i scrollvars · import 'scrollvars/styles/pin.css' (layout)
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

export function Curtain({
  children,
  panelClassName = 'bg-zinc-900',
  height = '250vh',
}: {
  children: React.ReactNode // the revealed content
  panelClassName?: string
  height?: string
}) {
  return (
    <Track pin={height}>
      <div className="sv-stage">
        <div className="grid h-full place-items-center">{children}</div>
        <div className={\`sv-curtain-l absolute inset-y-0 left-0 w-1/2 \${panelClassName}\`} />
        <div className={\`sv-curtain-r absolute inset-y-0 right-0 w-1/2 \${panelClassName}\`} />
      </div>
    </Track>
  )
}
`,
  },
  'horizontal-rail': {
    file: 'HorizontalRail.tsx',
    content: `// ScrollVars fx · horizontal-rail
// Requires: npm i scrollvars · import 'scrollvars/styles/pin.css' (layout)
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

export function HorizontalRail({
  children,
  height = '300vh',
}: {
  children: React.ReactNode // the cards (give each a fixed width + shrink-0)
  height?: string
}) {
  return (
    <Track pin={height}>
      <div className="sv-stage flex items-center">
        <div className="sv-rail flex gap-4 px-[10vw]">{children}</div>
      </div>
    </Track>
  )
}
`,
  },
  'rotating-words': {
    file: 'RotatingWords.tsx',
    content: `// ScrollVars fx · rotating-words
// Requires: npm i scrollvars · import 'scrollvars/styles/state.css' (layout)
'use client'
import * as React from 'react'
import { onMotionChange, prefersReducedMotion } from 'scrollvars'

// the rotating column reads as every word in a row to a screen reader, so it
// is aria-hidden and a visually hidden span says the phrase once
const SR: React.CSSProperties = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap' }

export function RotatingWords({
  words,
  interval = 2000,
  pauseLabel,
  className,
}: {
  words: string[]
  interval?: number
  /** Text of the pause toggle; pass your translation. Blank keeps the default. */
  pauseLabel?: string
  className?: string
}) {
  const [index, setIndex] = React.useState(0)
  // no rotation under reduced motion (the OS setting or the page's switch)
  const [reduced, setReduced] = React.useState(false)
  React.useEffect(() => {
    setReduced(prefersReducedMotion())
    return onMotionChange(setReduced)
  }, [])
  // WCAG 2.2.2: content that auto-rotates past 5s needs a keyboard pause,
  // persistent across hover/focus (not just the OS reduced-motion setting).
  const [paused, setPaused] = React.useState(false)
  // A shrinking list strands the last index, same shape as useScenes: clamp
  // here, on the render that sees the new length, instead of waiting for the
  // next tick. An empty list schedules no interval at all: (i + 1) % 0 is
  // NaN, and NaN never recovers ((NaN + 1) % n is NaN for any n), so a list
  // that arrives late, after a tick already fired on an empty one, would
  // stay NaN forever.
  const last = Math.max(words.length - 1, 0)
  if (index > last) setIndex(last)
  const current = Math.min(index, last)
  React.useEffect(() => {
    if (words.length === 0 || reduced || paused) return
    const t = setInterval(() => setIndex((i) => (i + 1) % words.length), interval)
    return () => clearInterval(t)
  }, [words.length, interval, reduced, paused])
  return (
    <>
      <span className={className ? \`sv-words \${className}\` : 'sv-words'}
        style={{ '--sv-word': current } as React.CSSProperties} aria-hidden="true">
        {words.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </span>
      <span style={SR}>{words.join(', ')}</span>
      <button type="button" className="sv-words-pause" aria-pressed={paused}
        onClick={() => setPaused((p) => !p)}>
        {pauseLabel?.trim() || 'Pause rotation'}
      </button>
    </>
  )
}
`,
  },
  'pointer-tilt': {
    file: 'PointerTiltGrid.tsx',
    content: `// ScrollVars fx · pointer-tilt
// Requires: npm i scrollvars · import 'scrollvars/styles/tilt.css' (layout)
// Give each card the sv-tilt class; one delegated listener covers the grid.
'use client'
import * as React from 'react'
import { usePointer } from 'scrollvars/react'

export function PointerTiltGrid({
  children,
  className = 'grid grid-cols-3 gap-6',
}: {
  children: React.ReactNode
  className?: string
}) {
  const ref = usePointer<HTMLDivElement>()
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}
`,
  },
  'coverflow-slider': {
    file: 'CoverflowSlider.tsx',
    content: `// ScrollVars fx · coverflow-slider
// Requires: npm i scrollvars · import 'scrollvars/styles/slider.css' (layout)
// Chrome knobs: --sv-arrow-* / --sv-dot-* on this element or :root.
// The CSS below is one constant string injected as raw HTML: React 18's server
// renderer escapes a <style> child (\`>\` becomes \`&gt;\`) and <style> is raw text, so
// the entity never decodes and every child-combinator rule is dropped. CSP is
// unchanged from any inline <style>: a style-src nonce or hash, or lift the string
// into your own stylesheet.
'use client'
import * as React from 'react'
import { Slide, Slider } from 'scrollvars/react'

const css = \`
.cf-slide { scale: calc(1 - min(max(var(--sd, 0), -1 * var(--sd, 0)) * 0.12, 0.3));
  opacity: calc(1 - min(max(var(--sd, 0), -1 * var(--sd, 0)) * 0.35, 0.7));
  transform: perspective(900px) rotateY(clamp(-24deg, calc(var(--sd, 0) * -16deg), 24deg)); }
@media (prefers-reduced-motion: reduce) { .cf-slide { scale: none; opacity: 1; transform: none; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
:where([data-sv-motion="reduce"]) .cf-slide { scale: none; opacity: 1; transform: none; }
\`

/* Fragments opened, keyed like the kit's own rail (src/react/index.tsx's
   private slideList): toArray keys each level from ".0", so a fragment's
   children would collide with their uncles without the parent's key in
   front. A child that is already a <Slide> (its own span, its own class)
   gets cf-slide added to it instead of being wrapped a second time, or
   --sv-span would sit on the inner div while the column rule sizes direct
   children. Anything that is not an element (a portal renders elsewhere)
   passes through untouched: it is not a card, and dropping it would delete
   content the caller wrote. */
function coverflowSlides(children: React.ReactNode, prefix = ''): React.ReactNode[] {
  const list: React.ReactNode[] = []
  React.Children.toArray(children).forEach((child) => {
    if (!React.isValidElement<Record<string, unknown>>(child)) {
      list.push(child)
      return
    }
    const key = prefix ? \`\${prefix}:\${child.key ?? ''}\` : (child.key ?? '')
    if (child.type === React.Fragment) {
      list.push(...coverflowSlides((child.props as { children?: React.ReactNode }).children, key))
    } else if (child.type === Slide) {
      const props = child.props as { className?: string }
      list.push(React.cloneElement(child, { key, className: ['cf-slide', props.className].filter(Boolean).join(' ') }))
    } else {
      list.push(
        <Slide key={key} className="cf-slide">
          {child}
        </Slide>
      )
    }
  })
  return list
}

export function CoverflowSlider({
  children,
  perView = { base: 1.2, md: 2.5, xl: 4 },
  ...rest
}: React.ComponentProps<typeof Slider>) {
  return (
    <>
      {/* the same nonce the Slider gets: under a strict CSP this sheet needs it too */}
      <style nonce={rest.nonce} dangerouslySetInnerHTML={{ __html: css }} />
      <Slider perView={perView} gap={16} arrows dots {...rest}>
        {coverflowSlides(children)}
      </Slider>
    </>
  )
}
`,
  },
  marquee: {
    file: 'LogoMarquee.tsx',
    content: `// ScrollVars fx · marquee
// Requires: npm i scrollvars · import 'scrollvars/styles/ui.css' (layout)
'use client'
import * as React from 'react'
import { Marquee } from 'scrollvars/react'

export function LogoMarquee({
  children,
  speed = 24,
  className,
}: {
  children: React.ReactNode
  speed?: number
  className?: string
}) {
  return (
    <Marquee speed={speed} className={className}>
      {children}
    </Marquee>
  )
}
`,
  },
  'case-study-rail': {
    file: 'CaseStudyRail.tsx',
    content: `// ScrollVars fx · case-study-rail
// Requires: npm i scrollvars · import 'scrollvars/styles/pin.css'
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

const css = \`
.sv-casework { --work-accent: #c5f36b; color: #f3f0e8; background: #171a16; }
.sv-casework .work-head { padding: 48px clamp(24px, 5vw, 72px) 24px; }
.sv-casework h2 { font-size: clamp(36px, 7vw, 88px); letter-spacing: -.055em; line-height: 1; margin: 12px 0; }
.sv-casework .work-stage { display: flex; align-items: center; }
.sv-casework .work-fit { width: 100%; }
.sv-casework .work-rail { display: flex; gap: 24px; width: max-content; padding: 24px; box-sizing: border-box; }
.sv-casework .work-card { flex: none; width: min(70vw, 800px); padding: clamp(20px, 4vw, 48px); box-sizing: border-box; border: 1px solid #ffffff30; border-radius: 12px; }
.sv-casework .work-art { height: clamp(100px, 30vh, 280px); border-radius: 8px; overflow: hidden; background: radial-gradient(circle at 65% 40%, var(--work-accent) 0 18%, transparent 18.5%), repeating-linear-gradient(135deg, #303d28 0 40px, #263020 40px 80px); }
.sv-casework .work-art img { display: block; width: 100%; height: 100%; object-fit: cover; }
.sv-casework .work-meta { display: flex; justify-content: space-between; margin: 22px 0 12px; color: var(--work-accent); font: 12px monospace; text-transform: uppercase; }
.sv-casework h3 { font-size: clamp(28px, 5vw, 54px); line-height: 1.05; margin: 0 0 12px; letter-spacing: -.04em; }
.sv-casework .work-card:nth-child(2n) { --work-accent: #9ee4ee; }
.sv-casework .work-card:nth-child(3n) { --work-accent: #ff9d73; }
.sv-casework .work-card p { max-width: 44ch; margin: 0; line-height: 1.5; }
.sv-casework .work-footer { padding: 28px; text-align: right; }
.sv-casework .work-footer a { color: inherit; }
/* This rail starts at its first card. cqw measures the real stage, not the page. */
@supports (width: 1cqw) {
  .sv-casework .work-stage { container-type: inline-size; }
  .sv-casework .work-card { width: min(80cqw, 800px); }
  .sv-on .sv-casework .work-rail { transform: translateX(calc(var(--sv-pin, 0) * min(100cqw - 100%, 0px))); will-change: transform; }
}
html:not(.sv-on) .sv-casework .work-rail,
.sv-casework [data-sv-flow] .work-rail,
.sv-casework [data-sv-off] .work-rail { width: auto; flex-wrap: wrap; transform: none; will-change: auto; }
html:not(.sv-on) .sv-casework .work-card,
.sv-casework [data-sv-flow] .work-card,
.sv-casework [data-sv-off] .work-card { width: 100%; }
/* below the cqw floor: wrap like no-JS instead of a keyboard-unreachable
   horizontal scroller (WCAG 2.1.1, no tabindex on the scroller). */
@supports not (width: 1cqw) {
  .sv-casework > .sv { height: auto !important; }
  .sv-casework .work-stage { height: auto; position: static; }
  .sv-casework .work-rail { width: auto; flex-wrap: wrap; transform: none; will-change: auto; }
  .sv-casework .work-card { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .sv-on .sv-casework .work-rail { width: auto; flex-wrap: wrap; transform: none; will-change: auto; }
  .sv-casework .work-card { width: 100%; }
}
/* the same under html[data-sv-motion="reduce"], the site's own switch */
.sv-on:where([data-sv-motion="reduce"]) .sv-casework .work-rail { width: auto; flex-wrap: wrap; transform: none; will-change: auto; }
:where([data-sv-motion="reduce"]) .sv-casework .work-card { width: 100%; }
\`

export interface CaseStudy {
  title: string
  summary: string
  category: string
  image?: { src: string; alt: string }
}

export function CaseStudyRail({ title = 'Selected work', projects, href, className, nonce }: {
  title?: string
  projects: CaseStudy[]
  /** One link after the rail; the moving cards are deliberately non-interactive. */
  href?: string
  className?: string
  nonce?: string
}) {
  return (
    <section className={className ? 'sv-casework ' + className : 'sv-casework'}>
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
      <header className="work-head"><small>Independent thinking · tangible results</small><h2>{title}</h2></header>
      <Track pin={Math.max(projects.length, 1) * 100 + 'vh'}>
        <div className="sv-stage work-stage"><div className="work-fit" data-sv-fit="">
          <div className="work-rail">
            {projects.map((project, i) => <article className="work-card" key={i}>
              <div className="work-art">{project.image && <img src={project.image.src} alt={project.image.alt} />}</div>
              <div className="work-meta"><span>{String(i + 1).padStart(2, '0')}</span><span>{project.category}</span></div>
              <h3>{project.title}</h3><p>{project.summary}</p>
            </article>)}
          </div>
        </div></div>
      </Track>
      {href && <footer className="work-footer"><a href={href}>Explore all projects →</a></footer>}
    </section>
  )
}
`,
  },
  'editorial-manifesto': {
    file: 'EditorialManifesto.tsx',
    content: `// ScrollVars fx · editorial-manifesto
// Requires: npm i scrollvars · no preset stylesheet required
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

const css = \`
.sv-manifesto { background: #e9e4db; color: #232722; padding: clamp(40px, 9vw, 128px) clamp(24px, 6vw, 88px); }
.sv-manifesto .manifesto-label { display: flex; justify-content: space-between; padding-bottom: 22px; border-bottom: 1px solid currentColor; font: 12px monospace; text-transform: uppercase; }
.sv-manifesto .manifesto-copy { padding-block: 32px; }
.sv-manifesto .manifesto-copy p { font-size: clamp(30px, 5.8vw, 82px); font-weight: 600; line-height: 1.08; letter-spacing: -.045em; margin: 0 0 .55em; }
.sv-on .sv-manifesto .manifesto-copy p { --read: clamp(0, calc(var(--sv-t, 1) * (var(--count) + 1) - var(--i)), 1); opacity: calc(.55 + .45 * var(--read)); } /* the floor keeps unread copy at 3:1 on this paper (axe, large text) */
.sv-manifesto .manifesto-end { max-width: 36ch; margin-left: auto; font-size: 16px; line-height: 1.6; }
[data-sv-off].sv-manifesto .manifesto-copy p { opacity: 1; }
@media (prefers-reduced-motion: reduce) { .sv-on .sv-manifesto .manifesto-copy p { opacity: 1; } }
/* the same under html[data-sv-motion="reduce"], the site's own switch */
.sv-on:where([data-sv-motion="reduce"]) .sv-manifesto .manifesto-copy p { opacity: 1; }
\`

export function EditorialManifesto({ label = 'What we believe', paragraphs, closing, className, nonce }: {
  label?: string
  paragraphs: string[]
  closing?: string
  className?: string
  nonce?: string
}) {
  return <Track as="section" travel className={className ? 'sv-manifesto ' + className : 'sv-manifesto'} style={{ '--count': paragraphs.length } as React.CSSProperties}>
    <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
    <header className="manifesto-label"><span>{label}</span><span>Scroll to read ↓</span></header>
    <div className="manifesto-copy">{paragraphs.map((text, i) => <p key={i} style={{ '--i': i } as React.CSSProperties}>{text}</p>)}</div>
    {closing && <p className="manifesto-end">{closing}</p>}
  </Track>
}
`,
  },
  'cube-windows': {
    file: 'CubeWindows.tsx',
    content: `// ScrollVars fx · cube-windows
// Requires: npm i scrollvars · no preset stylesheet required
// A box turns in 3D as the section scrolls by and tilts to the pointer; its
// outline becomes the clip-path of whatever this renders inside it. The
// content itself never moves, it is only seen through the window.
//
// The projection math below (mask3d-core) is a self-contained, dependency-free
// block: copy it once per project even if you use it in more than one place,
// or lift it into its own module. It is unit-tested on its own upstream
// (test/mask3d-core.test.mjs in the scrollvars repo) before it lands here.
'use client'
import * as React from 'react'
import { onMotionChange, prefersReducedMotion, track } from 'scrollvars'

${MASK3D_CORE_TSX}

const css = \`
.cube-window { position: relative; aspect-ratio: 4 / 3; overflow: hidden; border-radius: 12px; }
.cube-window img, .cube-window video { display: block; width: 100%; height: 100%; object-fit: cover; }
/* no JS / old engines: no clip-path is ever set, so the content stays fully visible */
\`

// Same recipe as the CSS tab's mountCubeWindow, in React idiom: an effect
// owns the whole lifecycle (fit, pointer inertia, scroll travel, reduced
// motion, cleanup), the component only renders the box and its content.
function useCubeWindow(ref: React.RefObject<HTMLDivElement | null>, boxSize: [number, number, number], turn: [number, number, number, number]) {
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    // Below Safari 13.1 without compat(): fail visible, not fail loud. An
    // unguarded ResizeObserver here throws and unmounts the React root,
    // the opposite of the content-stays-whole contract this recipe
    // documents everywhere else.
    if (typeof ResizeObserver !== 'function') return
    const FOCAL = 2.4, HOVER = { y: .5, x: .35 }, MARGIN = 6, EASE = .12
    const box3: Box = { w: boxSize[0], h: boxSize[1], d: boxSize[2] }
    const [ry0, ry1, rx0, rx1] = turn
    const poseAt = (t: number, hx: number, hy: number): Pose => ({
      ry: ry0 + (ry1 - ry0) * t + hx * HOVER.y,
      rx: rx0 + (rx1 - rx0) * t - hy * HOVER.x,
    })

    let t = .5, fit: { w: number; h: number; k: number; ox: number; oy: number } | null = null, last = '', raf = 0
    const hover = { x: 0, y: 0 }, target = { x: 0, y: 0 }

    const refit = () => {
      const w = el.clientWidth, h = el.clientHeight
      if (!w || !h || (fit && fit.w === w && fit.h === h)) return false
      const poses: Pose[] = []
      for (let s = 0; s <= 20; s++)
        for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) poses.push(poseAt(s / 20, hx, hy))
      const b = bounds(box3, poses, FOCAL)
      const k = Math.min((w - MARGIN * 2) / (b.x1 - b.x0), (h - MARGIN * 2) / (b.y1 - b.y0))
      fit = { w, h, k, ox: w / 2 - ((b.x0 + b.x1) / 2) * k, oy: h / 2 - ((b.y0 + b.y1) / 2) * k }
      return true
    }

    const draw = () => {
      if (!fit) return
      const still = prefersReducedMotion()
      const pose = poseAt(still ? .5 : t, still ? 0 : hover.x, still ? 0 : hover.y)
      const clip = toClipPath(hull(corners(box3, pose, FOCAL)), fit.ox, fit.oy, fit.k)
      if (clip !== last) { el.style.clipPath = clip; last = clip }
    }

    const settle = () => {
      raf = 0
      hover.x += (target.x - hover.x) * EASE
      hover.y += (target.y - hover.y) * EASE
      draw()
      if (Math.abs(target.x - hover.x) + Math.abs(target.y - hover.y) > .002) raf = requestAnimationFrame(settle)
    }
    const onMove = (e: PointerEvent) => {
      if (prefersReducedMotion()) return
      const r = el.getBoundingClientRect()
      target.x = ((e.clientX - r.left) / r.width) * 2 - 1
      target.y = ((e.clientY - r.top) / r.height) * 2 - 1
      if (!raf) raf = requestAnimationFrame(settle)
    }
    const onLeave = () => { target.x = target.y = 0; if (!raf) raf = requestAnimationFrame(settle) }

    const ro = new ResizeObserver(() => { if (refit()) { last = ''; draw() } })
    ro.observe(el)
    refit()
    draw()
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerleave', onLeave)
    const stopMotion = onMotionChange(() => { hover.x = hover.y = target.x = target.y = 0; draw() })
    const stopTrack = track(el, { view: false, onTravel: (v) => { t = v; draw() } })

    return () => {
      stopTrack(); stopMotion(); ro.disconnect()
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerleave', onLeave)
      if (raf) cancelAnimationFrame(raf)
      el.style.clipPath = ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxSize[0], boxSize[1], boxSize[2], turn[0], turn[1], turn[2], turn[3]])
}

export function CubeWindows({
  box: boxSize = [.9, .5, .5],
  turn = [-1.4, .35, .8, -.1],
  className,
  children,
  nonce,
}: {
  /** Width, height, depth of the box, as a share of the element's width. */
  box?: [number, number, number]
  /** ry from, ry to, rx from, rx to (radians), across the element's scroll travel. */
  turn?: [number, number, number, number]
  className?: string
  children?: React.ReactNode
  nonce?: string
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  useCubeWindow(ref, boxSize, turn)
  return (
    <div ref={ref} className={className ? 'cube-window ' + className : 'cube-window'}>
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
      {children}
    </div>
  )
}
`,
  },
  'wall-floor-fold': {
    file: 'WallFloorFold.tsx',
    content: `// ScrollVars fx · wall-floor-fold
// Requires: npm i scrollvars · import 'scrollvars/styles/pin.css' (for .sv-stage)
// The CSS below is one constant string, injected as raw HTML: a <style>
// child is raw text, so React 18's server renderer escaping \`>\` to \`&gt;\`
// never decodes and a child-combinator rule would be dropped either way
// (there is none here). CSP is unchanged from any inline <style>: a
// style-src nonce or hash, or lift the string into your own CSS.
'use client'
import * as React from 'react'
import { Track } from 'scrollvars/react'

// React 19 knows inert as a boolean attribute (a string would be dropped as falsy); React 18
// does not know it and drops booleans, so it gets the empty string instead. Both render inert="".
const INERT = (React.version.startsWith('18') ? { inert: '' } : { inert: true }) as unknown as Record<string, never>

const css = \`
.fold-scene { perspective: var(--sv-fold-depth, 650px); perspective-origin: 50% var(--sv-fold-eye, 11%); }
.fold-wall { position: absolute; inset: 0 0 auto 0; height: var(--sv-fold-line, 70vh); overflow: hidden; }
.fold-line { position: absolute; left: 0; right: 0; top: var(--sv-fold-line, 70vh); height: 1px; background: currentColor; opacity: .2; }
.fold-floor { position: absolute; left: 0; width: 100%; top: var(--sv-fold-line, 70vh); height: 100%; overflow: hidden;
  transform-origin: 50% 0; rotate: x var(--sv-fold-angle, 90deg); mask-image: linear-gradient(#000 55%, transparent); }
.fold-copy { width: min(720px, 100% - 40px); position: relative; left: 50%;
  translate: -50% calc(var(--sv-pin, 0) * -1 * var(--sv-fold-travel, 280vh)); }
.fold-floor .fold-copy { translate: -50% 0; }
/* the floor copy scrolls on its own wrapper, in the same units as the wall: no
   zoom or scale here, engines disagree on how zoom treats vh (the floor drifted). */
.fold-floor .fold-shift { translate: 0 calc(-1 * (var(--sv-pin, 0) * var(--sv-fold-travel, 280vh) + var(--sv-fold-line, 70vh))); }
html:not(.sv-on) .fold-wall { position: static; height: auto; overflow: visible; }
html:not(.sv-on) .fold-floor, html:not(.sv-on) .fold-line { display: none; }
html:not(.sv-on) .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }
@media (prefers-reduced-motion: reduce) {
  .fold-scene { perspective: none; }
  .fold-wall { position: static; height: auto; overflow: visible; }
  .fold-floor, .fold-line { display: none; }
  .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }
}
:where([data-sv-motion="reduce"]) .fold-scene { perspective: none; }
:where([data-sv-motion="reduce"]) .fold-wall { position: static; height: auto; overflow: visible; }
:where([data-sv-motion="reduce"]) .fold-floor, :where([data-sv-motion="reduce"]) .fold-line { display: none; }
:where([data-sv-motion="reduce"]) .fold-copy { position: static; left: auto; margin: 0 auto; translate: none; }
\`

export function WallFloorFold({
  children,
  pin = '380vh',
  depth = 650,
  eye = '11%',
  angle = '90deg',
  fold = '70vh',
  travel = '280vh',
  className,
  nonce,
}: {
  children: React.ReactNode
  /** Total scroll length: match the copy's height plus one viewport. */
  pin?: string
  depth?: number | string
  eye?: string
  angle?: string
  fold?: string
  /** How far the copy travels, in vh: keep this at pin minus 100vh. */
  travel?: string
  className?: string
  nonce?: string
}) {
  const vars = {
    '--sv-fold-depth': typeof depth === 'number' ? \`\${depth}px\` : depth,
    '--sv-fold-eye': eye,
    '--sv-fold-angle': angle,
    '--sv-fold-line': fold,
    '--sv-fold-travel': travel,
  } as React.CSSProperties
  return (
    <Track pin={pin} className={className} style={vars}>
      <style nonce={nonce} dangerouslySetInnerHTML={{ __html: css }} />
      <div className="sv-stage fold-scene">
        <div className="fold-wall">
          <article className="fold-copy">{children}</article>
        </div>
        <div className="fold-line" aria-hidden="true" />
        {/* the same words again, laid flat toward the viewer: aria-hidden +
            inert together keep this copy out of the accessibility tree and
            the tab order, so the wall stays the only readable copy */}
        <div className="fold-floor" aria-hidden="true" {...INERT}>
          <div className="fold-shift"><article className="fold-copy">{children}</article></div>
        </div>
      </div>
    </Track>
  )
}
`,
  },
}
