#!/usr/bin/env node
/**
 * Builds demo/docs/index.html. The human-facing reference (llms.txt stays
 * the machine-facing one). Content lives here; changelog + version are read
 * from the repo so the page can never drift from the release.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { varsHtml, measureSizes, compatPresetsGrouped, BROWSER_FLOOR } from './docs-data.mjs'

/* CHANGELOG.md → minimal HTML (headers, bullets, inline code, bold).
 * Bullets group their indented continuation lines into one <li>, and a run
 * of bullets is wrapped in one <ul>, line by line rather than by regex
 * backtracking, so a multi-line entry (the common case in this file) does
 * not lose everything past its first line. */
export const mdLite = (md) => {
  const escaped = md
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/^## (.+)$/gm, '<h3>$1</h3>')
    .replace(/^### (.+)$/gm, '<h4>$1</h4>')
    .replace(/^# .+$/gm, '')
    .replace(/^([A-Z][^\n<]*:)$/gm, '<p class="grp">$1</p>')

  const out = []
  let bullet = null // accumulated text of the bullet in progress, or null
  let inList = false
  const flushBullet = () => {
    if (bullet === null) return
    if (!inList) { out.push('<ul>'); inList = true }
    out.push(`<li>${bullet}</li>`)
    bullet = null
  }
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false } }
  for (const line of escaped.split('\n')) {
    const start = line.match(/^- (.+)$/)
    if (start) {
      flushBullet()
      bullet = start[1]
    } else if (bullet !== null && /^\s+\S/.test(line)) {
      bullet += ' ' + line.trim() // indented continuation of the open bullet
    } else {
      flushBullet()
      closeList()
      out.push(line)
    }
  }
  flushBullet()
  closeList()

  return out
    .join('\n')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url)
if (isMain) {

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'demo', 'docs')
mkdirSync(out, { recursive: true })
const VERSION = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const sizes = measureSizes(root)
const changelogHtml = mdLite(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'))

const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23121118'/%3E%3Cpath d='M12 32h16M36 32h16' stroke='%23a78bfa' stroke-width='10' stroke-linecap='round'/%3E%3C/svg%3E">
<title>ScrollVars docs: the human reference</title>
<meta property="og:image" content="https://scrollvars.dev/media/og.png">
<meta name="description" content="Quickstart, the variables, every export, coming-from-GSAP mapping, accessibility contract, troubleshooting, changelog.">
<style>
  * { box-sizing: border-box; margin: 0; }
  :root { --ink:#0d1611; --line:rgba(232, 239, 230,.09); --text:#e8efe6; --muted:#8fa898;
    --accent:#f2c14e; --mono:ui-monospace,"SF Mono",Menlo,monospace;
    --sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  body { background:var(--ink); color:var(--text); font:16px/1.65 var(--sans); }
  a { color: var(--accent); }
  header { position:sticky; top:0; z-index:9; display:flex; justify-content:space-between;
    align-items:center; padding:0 24px; height:56px; background:rgba(13, 22, 17,.9);
    backdrop-filter:blur(10px); border-bottom:1px solid var(--line); font-size:14px; }
  header .v { color:var(--muted); font:600 12px var(--mono); }
  main { max-width: 880px; margin: 0 auto; padding: 40px 24px 100px; }
  h1 { font-size: 30px; margin: 10px 0 6px; }
  h2 { font-size: 21px; margin: 44px 0 10px; padding-top: 18px; border-top: 1px solid var(--line); }
  h3 { font-size: 16px; margin: 22px 0 8px; }
  h4 { font-size: 12px; margin: 16px 0 4px; color: var(--muted); text-transform: uppercase; letter-spacing: .08em; }
  p, li { color: #d6dfd6; } p.lead { color: var(--muted); }
  p.grp { font: 600 12px var(--mono); text-transform: uppercase; letter-spacing: .12em;
    color: var(--muted); margin-top: 14px; }
  code { font: 13px var(--mono); background:#14211a; padding: 1px 5px; border-radius: 5px; }
  pre { background:#14211a; border:1px solid var(--line); border-radius:12px; padding:16px;
    overflow-x:auto; font:13px/1.6 var(--mono); margin: 12px 0; }
  pre code { background: none; padding: 0; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; margin: 12px 0; }
  th, td { text-align: left; padding: 7px 12px 7px 0; border-bottom: 1px solid var(--line);
    vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; text-transform: uppercase;
    letter-spacing: .08em; }
  ul { padding-left: 20px; margin: 8px 0; }
  .toc { display:flex; flex-wrap:wrap; gap:8px 16px; margin:16px 0 0; font-size:14px; }
</style>
</head><body>
<header><div><a href="../" style="text-decoration:none"><b style="color:var(--text)">ScrollVars</b></a> <span style="color:var(--muted)">/ docs</span></div>
<div><span class="v">v${VERSION}</span> &nbsp;·&nbsp; <a href="../">demo</a> · <a href="../fx/">fx</a> · <a href="../bench/">bench</a> · <a href="../llms.txt">llms.txt</a> · <a href="https://github.com/aduptive/scrollvars">GitHub</a></div></header>
<main>
<h1>The human reference</h1>
<p class="lead">One rAF in, CSS variables out. This page is for people; AIs get
<a href="../llms.txt">llms.txt</a>. Live patterns: <a href="../">the demo</a> (view-source is
the spec) and <a href="../fx/">the fx gallery</a> (copy-paste, three formats each).</p>
<nav class="toc">
<a href="#quickstart">Quickstart</a> <a href="#vars">The variables</a>
<a href="#exports">Every export</a> <a href="#presets">Preset vocabulary</a>
<a href="#knobs">One knob, four ways</a>
<a href="#gsap">Coming from GSAP</a> <a href="#not">When NOT to use it</a>
<a href="#browsers">Browser support</a>
<a href="#interop">Interop</a> <a href="#a11y">Accessibility contract</a>
<a href="#trouble">Troubleshooting</a> <a href="#changelog">Changelog</a>
</nav>

<h2 id="quickstart">Quickstart</h2>
<pre tabindex="0"><code>npm i scrollvars            # or pin: npm i github:aduptive/scrollvars</code></pre>
<p><b>Next.js (zero-wrapper, recommended):</b> one boot in the root layout, then plain
server components with data attributes.</p>
<pre tabindex="0"><code>// app/layout.tsx
import 'scrollvars/styles/core.css'          // or styles.css for everything
import { ScrollVarsBoot } from 'scrollvars/react'
// &lt;ScrollVarsBoot /&gt; once inside &lt;body&gt;

// any page: no client components needed:
&lt;section data-sv data-sv-once&gt;
  &lt;h2 className="sv-rise"&gt;Title&lt;/h2&gt;
  &lt;p className="sv-rise" data-sv-order="1"&gt;Copy&lt;/p&gt;
&lt;/section&gt;</code></pre>
<p>Per-element knobs are attributes too: <code>data-sv-order</code>,
<code>data-sv-distance</code>, <code>data-sv-from</code>/<code>data-sv-to</code> become the
matching CSS variables on mount. No style attribute, safe for mapped CMS content, zero
global CSS. (React props on <code>&lt;Item&gt;</code>/<code>&lt;Reveal&gt;</code> compile the
same way; <code>sv-stagger</code> on a parent needs no per-child anything.)</p>
<p><b>Vanilla:</b> <code>import { scan } from 'scrollvars'; scan()</code>: same attributes.
<b>React components:</b> <code>&lt;Reveal auto&gt;</code>, <code>&lt;Track pin&gt;</code>,
<code>&lt;Scenes count={4}&gt;</code> when you want props instead of attributes.</p>

<h2 id="vars">The variables (what the driver writes)</h2>
${varsHtml()}
<p>Plus the class <code>.sv-live</code> (inside the band; enter/exit lines default 75%/25%,
tunable per element via <code>enter</code>/<code>exit</code> or
<code>data-sv-enter</code>/<code>data-sv-exit</code>) and the no-JS guard: hiding styles apply
only under <code>html.sv-on</code>, so without JavaScript the page renders complete.</p>

<h2 id="knobs">One knob, four ways (de/para)</h2>
<p>Same result (a child rising second, 3rem of travel) pick the authoring style
that fits the context. You never need the style attribute unless the value is
computed in JS at runtime:</p>
<table>
<tr><th>context</th><th>before (works, but…)</th><th>after (preferred)</th></tr>
<tr><td>HTML / CMS / RSC</td>
<td><code>&lt;p class="sv-rise" style="--sv-order: 1; --sv-distance: 3rem"&gt;</code></td>
<td><code>&lt;p class="sv-rise" data-sv-order="1" data-sv-distance="3rem"&gt;</code></td></tr>
<tr><td>React</td>
<td><code>&lt;p className="sv-rise" style={{ '--sv-order': 1 }}&gt;</code></td>
<td><code>&lt;Item order={1} distance="3rem"&gt;…&lt;/Item&gt;</code></td></tr>
<tr><td>Tailwind, static value</td>
<td><code>&lt;p class="sv-rise" style="--sv-order: 1"&gt;</code></td>
<td><code>&lt;p class="sv-rise [--sv-order:1]"&gt;</code></td></tr>
<tr><td>Sequential list</td>
<td>an order per child, by hand</td>
<td><code>&lt;div class="sv-stagger"&gt;</code> on the parent, nth-child does it, zero per-child anything</td></tr>
<tr><td>Mapped data (CMS loop)</td>
<td><code>style={{ '--sv-order': i }}</code></td>
<td><code>data-sv-order={i}</code>. Attributes interpolate; Tailwind classes don't (the JIT scans statically)</td></tr>
<tr><td>sv-range slices</td>
<td><code>style="--sv-from: .3; --sv-to: .7"</code></td>
<td><code>data-sv-from=".3" data-sv-to=".7"</code></td></tr>
</table>
<p>The attributes (<code>data-sv-order</code>, <code>data-sv-distance</code>,
<code>data-sv-from</code>, <code>data-sv-to</code>) are written once as the matching CSS
variable on mount by <code>scan()</code>/<code>&lt;ScrollVarsBoot /&gt;</code>. Never in the
frame loop, zero global CSS. When typed CSS <code>attr()</code> settles cross-browser this
mapping becomes pure CSS.</p>

<h2 id="exports">Every export</h2>
<p class="grp">scrollvars (vanilla core)</p>
<table>
<tr><td><code>track(el, opts?)</code></td><td>drive one element; opts: <code>view/travel/pin/scenes/snap/once/root/enter/exit</code> + <code>onLive/onScene/onTravel/onPin/onFlow/onStatus</code>. Returns untrack.</td></tr>
<tr><td><code>scan(root?)</code></td><td>zero-wrapper mode: tracks every <code>[data-sv]</code>, MutationObserver keeps route changes covered.</td></tr>
<tr><td><code>slider(el, opts?)</code></td><td>Native scroll and snap. Choose <code>align</code> (start, center or end). <code>loop</code> recycles offscreen slides and falls back to <code>rewind</code> on short rails. Read <code>canPrev</code> and <code>canNext</code> from state for custom controls. Returns <code>next/prev/goTo/seek/active/state/destroy</code>.</td></tr>
<tr><td><code>toggles(root?)</code></td><td>click states: <code>data-sv-toggle</code>/<code>data-sv-target</code> → class + <code>--sv-state</code> + aria-expanded.</td></tr>
<tr><td><code>trackPointer(el, opts?)</code></td><td>pointer module: writes <code>--mx/--my</code> on <code>.sv-tilt</code> matches.</td></tr>
<tr><td><code>scrollToScene(el, i, n, smooth?, root?)</code></td><td>scroll the window, or the given inner scroller, to scene i of a pinned section.</td></tr>
<tr><td><code>setPageOutputs(on)</code></td><td>force the document-wide <code>--sv-page</code> and <code>--sv-v</code> on or off instead of the automatic consumer detection.</td></tr>
<tr><td><code>split(el, { by })</code> / <code>splitParts</code></td><td>SplitText-lite: word/char spans with <code>--sv-order</code> + <code>--sv-count</code>, aria-safe, restorable. Also zero-wrapper via <code>data-sv-split</code>.</td></tr>
<tr><td><code>mapRange(t, from, to, ease?)</code></td><td>JS twin of sv-range for <code>onTravel/onPin</code> consumers.</td></tr>
<tr><td><code>clamp / snapProgress / easeOutCubic / refresh / prefersReducedMotion / setMotion / onMotionChange</code></td><td>utilities; the last three read, set and watch the effective motion preference (the OS setting or <code>data-sv-motion="reduce"</code> on <code>&lt;html&gt;</code>).</td></tr>
</table>
<p class="grp">scrollvars/react ('use client' wrappers. Children stay RSC)</p>
<table>
<tr><td><code>&lt;ScrollVarsBoot /&gt;</code></td><td>mounts <code>scan()</code> + <code>toggles()</code> once.</td></tr>
<tr><td><code>&lt;Track&gt; &lt;Reveal&gt; &lt;Parallax&gt; &lt;Item&gt; &lt;Scenes&gt; &lt;Split&gt;</code></td><td>attribute API, <code>order/distance/stagger/duration/ease</code> props compile to the vars.</td></tr>
<tr><td><code>&lt;Slider&gt; &lt;Slide&gt; &lt;Marquee&gt; &lt;Accordion&gt; &lt;Modal&gt;</code></td><td>the component kit (see the accessibility contract below).</td></tr>
<tr><td><code>&lt;ScrollVarsLabels&gt;</code></td><td>translated texts for every kit component below it (<code>labels</code> prop: <code>slider</code>, <code>marquee</code>; also a <code>labels</code> prop on one Slider or Marquee). English defaults.</td></tr>
<tr><td><code>useTrack / useScenes / useSlider / usePointer / useCanvasEffect</code></td><td>hooks under the components.</td></tr>
</table>
<p class="grp" id="smooth">scrollvars/smooth</p>
<p><code>const stop = smoothScroll({ lerp: 0.35 })</code> eases vertical whole-line wheel steps on the real page.
The fraction per 60 Hz frame accepts 0.01 to 1. By default (<code>mode: 'discrete'</code>) pixel input stays native.
For a longer glide including vertical trackpad pixels and fractional lines, try
<code>smoothScroll({ mode: 'always', lerp: 0.1 })</code>. Positive <code>multiplier</code>
(default 1) scales distance. Positive <code>lineHeight</code> (default 16) sets pixels per line.
Diagonal gestures, nested scrollers,
zoom and reduced motion stay native. Mark custom widgets with <code>data-sv-native</code>.
Mount once and call <code>stop()</code> on unmount. <a href="../smooth/">Compare Native, Smooth and Lenis</a>.</p>
<p class="grp">scrollvars/glass · scrollvars/react/glass</p>
<p><code>mountGlass(canvas, options)</code> and the React <code>&lt;Glass&gt;</code> overlay refract a supplied scene texture.
Import <code>scrollvars/styles/glass.css</code>. Supply <code>points</code> for a custom convex polygon.
See the <a href="../fx/glass.html">interactive example</a> and <a href="https://github.com/aduptive/scrollvars/blob/v${VERSION}/docs/glass.md">Glass API guide</a>.</p>
<h3 id="liquid-type">Liquid type</h3>
<p>In a Next.js Server Component, import <code>LiquidType</code> from <code>scrollvars/react/liquid-type</code> and wrap one heading with <code>&lt;LiquidType blur&gt;</code>. Pass <code>scrollRoot</code> for a nested scroll panel. Put a Suspense boundary around it, not inside it.</p>
<p>Import <code>mountLiquidType</code> from <code>scrollvars/recipes/liquid-type</code> and call
<code>mountLiquidType(heading, { blur: true, refraction: true })</code> on a uniformly styled heading over a solid background.
Toggle either option with <code>set()</code> and call <code>destroy()</code> on unmount.
The <a href="https://github.com/aduptive/scrollvars/tree/v${VERSION}/examples/liquid-type">example and device test record</a> cover both modes.</p>
<p>For a cursor wake or a click/tap wave, use the <a href="../fx/liquid-ripple.html">Liquid Type pointer recipe</a>. Download the React, TypeScript or browser JavaScript example from the gallery, or copy it from <code>node_modules/scrollvars/examples/liquid-type/ondas/</code>.</p>
<h3 id="gooey-merge">Gooey merge recipes</h3>
<p>Join SVG circles with Bézier bridges for an indicator bar, overlay an SVG bridge on draggable HTML discs, or blur and threshold the alpha of an SVG particle group for a liquid orbit. The <a href="https://github.com/aduptive/scrollvars/tree/v${VERSION}/examples/gooey-merge">three runnable examples</a> share the same study page.</p>

<p class="grp">scrollvars/canvas · scrollvars/compat · scrollvars/debug</p>
<p><code>mountEffect(canvas, effect)</code>. Lifecycle harness for ambient canvas scenes
(DPR cap, delta-time loop, auto-pause offscreen/hidden, reduced-motion flag).
<code>compat()</code> from <code>scrollvars/compat</code>: opt-in legacy floor (~Chrome 61/FF 60/Safari 11): RO/IO stubs +
transform-fallback CSS.<br>
<code>scrollvars/debug</code>. Dev overlay: <code>debug()</code> lists every tracked element with its live
variables, outlines it, click scrolls to it, plus a perf HUD (FPS, dropped/late frames, worst frame,
long-animation-frame blocking where Chrome supports it), <code>{ markers: true }</code> for ScrollTrigger-style
start/end lines, and a perf lint (default on) flagging a <code>--sv-*</code> read landing in a non-compositable
property. <code>?sv-debug</code> on a page with <code>&lt;ScrollVarsBoot /&gt;</code> mounts it.</p>

<h2 id="presets">Preset vocabulary</h2>
<p>Each name is a class; live previews with copy-paste code in
<a href="../fx/">the fx gallery</a>. Import only the parts a page uses
(gzipped: <code>styles/core.css</code> ${sizes.css.core}&nbsp;KB · pin ${sizes.css.pin} · slider ${sizes.css.slider} · tilt ${sizes.css.tilt} · state ${sizes.css.state} · ui ${sizes.css.ui}).</p>
<table>
<tr><th>part</th><th>classes</th></tr>
<tr><td>core (entrances)</td><td><code>sv-rise sv-fade sv-slide-l sv-slide-r sv-auto sv-stagger sv-skip sv-split sv-split-rise sv-drift sv-spread sv-spread-in sv-view-fade sv-view-rise</code></td></tr>
<tr><td>pin (scrub)</td><td><code>sv-stage sv-curtain-l sv-curtain-r sv-rail sv-deck sv-reading sv-counter sv-range sv-range-rise</code></td></tr>
<tr><td>slider</td><td><code>sv-slider sv-cols sv-active sv-arrow sv-dots sv-dot sv-pause</code> + <code>--sd</code> per slide</td></tr>
<tr><td>state</td><td><code>sv-open sv-pop sv-words sv-acts</code> (a scroll-driven acts clock needs core.css too)</td></tr>
<tr><td>ui</td><td><code>sv-marquee sv-accordion</code></td></tr>
<tr><td>tilt</td><td><code>sv-tilt</code> + <code>--sv-tilt</code> (angle)</td></tr>
</table>

<h2 id="gsap">Coming from GSAP + ScrollTrigger</h2>
<table>
<tr><th>you write in GSAP</th><th>here</th><th>notes</th></tr>
<tr><td><code>scrollTrigger: { trigger, scrub }</code></td><td><code>data-sv-travel</code> → style with <code>--sv-t</code></td><td>CSS consumes the var; no tween object</td></tr>
<tr><td><code>pin: true</code></td><td>tall wrapper + <code>position: sticky</code> + <code>data-sv-pin</code></td><td>the sticky skeleton is yours (explicit, SSR-safe)</td></tr>
<tr><td><code>start/end: 'top 80%'</code></td><td><code>enter</code>/<code>exit</code> options (fractions)</td><td>band lines, not arbitrary expressions</td></tr>
<tr><td><code>tl.to(a).to(b, '-=.2')</code> scrubbed</td><td><code>sv-range</code>: <code>--sv-from/--sv-to</code> per child</td><td>overlapping slices = the choreography</td></tr>
<tr><td><code>ScrollTrigger.batch()</code> reveals</td><td><code>sv-auto</code> / <code>sv-stagger</code></td><td>nth-child order for free</td></tr>
<tr><td><code>scroller: el</code></td><td><code>root: el</code></td><td>nested scroll panels</td></tr>
<tr><td><code>onUpdate(self.progress)</code></td><td><code>onTravel</code>/<code>onPin</code> callbacks</td><td>canvas, WebGL, video scrub</td></tr>
<tr><td>timelines with springs/exits/SVG morph</td><td><b>keep GSAP</b></td><td>time-driven work is out of scope here. Honestly</td></tr>
</table>

<h2 id="not">When NOT to use ScrollVars</h2>
<ul>
<li><b>Time-driven orchestration</b>. Interruptible springs, layout/exit transitions, SVG
morphing, choreographed intros on a clock: GSAP or Motion are the right tools.</li>
<li><b>One load-in animation</b>. Plain CSS keyframes; no library at all.</li>
<li><b>App-like gesture physics</b> (drag with momentum between arbitrary states), Motion.</li>
<li>Chromium-only projects that can require the native tier. Pure CSS scroll-driven
animations, no JS; ScrollVars' <code>sv-view-*</code> tier is exactly that where supported.</li>
</ul>

<h2 id="interop">Interop: ScrollVars alongside GSAP on one page</h2>
<p>They don't conflict. Different writers on different properties. Keep each element owned by
exactly one engine. GSAP can also <i>consume</i> the vars for the rare mixed case, through a
guarded <code>onTravel</code> callback, motion aware and cleaned up on <code>stop()</code>, never
a bare per-frame style read with no stop and no reduced-motion branch. The page pays GSAP's
bundle then. Do it for the page that needs it, not globally.
Both patterns exist as official fx recipes with live previews:
<a href="../fx/gsap-scrub.html">GSAP timeline under scrub</a> (author in time-space, consume as
a scrub. Still input-driven) and <a href="../fx/three-scene.html">Three.js scene on the pin</a>
(the canvas harness with <code>context: null</code> owns the lifecycle, Three owns the WebGL,
scroll feeds progress). Hitting the scope ceiling never means rewriting: the driver stays, you
plug in what's missing.</p>

<h2 id="a11y">Accessibility contract</h2>
<table>
<tr><th>surface</th><th>guarantees</th></tr>
<tr><td>every entrance and scrub preset</td><td>hiding gated on <code>html.sv-on</code> (no-JS = fully visible; disclosures, <code>sv-pop</code>, Accordion and Modal keep their closed state without JS like the platform's own <code>details</code> and <code>dialog</code>); complete <code>prefers-reduced-motion</code> blocks: entrances render final state, scrub presets settle at end state, deck lays out in flow; every block has a twin under <code>html[data-sv-motion="reduce"]</code>, the page's own switch (<code>setMotion()</code>), kept in step by a test and checked rendered in CI</td></tr>
<tr><td>motion preference</td><td>one effective value, the OS setting or the page switch, read live by the driver, the slider's glide (a running glide settles when it flips), canvas effects (<code>fx.reducedMotion</code>) and the React Slider autoplay (starts paused under reduce; the visible control resumes it)</td></tr>
<tr><td>Slider</td><td>APG carousel: <code>role=region</code> + <code>aria-roledescription=carousel</code> + <code>label</code> prop; slides annotated "i of n"; arrows/dots labeled; keyboard: arrows/Home/End on the focusable track, arrow keys inside form fields stay theirs; autoplay pauses on hover, keyboard focus, offscreen and hidden tab, renders a visible pause/resume control, a visually hidden <code>role=status</code> outside the track reads "Slide N of M"; every text is translatable through <code>ScrollVarsLabels</code> or <code>labels</code>, <code>aria-live=off</code> while rotating; drag never steals plain clicks or focus</td></tr>
<tr><td>Marquee</td><td>duplicate copy <code>aria-hidden</code> + <code>inert</code>; pauses on hover and keyboard focus-within; reduced motion stops it</td></tr>
<tr><td>Slider dots</td><td>the kit's dots are 24 by 24 CSS pixel buttons (WCAG 2.5.8, <code>--sv-dot-target</code>) that never shrink, a crowded row wraps, with the visual dot drawn inside (<code>--sv-dot-size</code>); no transition under reduced motion. Measured in CI. A <code>renderDot</code> of your own is yours to size</td></tr>
<tr><td>Modal / Accordion</td><td>native <code>&lt;dialog&gt;</code> / <code>&lt;details&gt;</code>. Focus management, Escape, exclusivity from the platform</td></tr>
<tr><td>pinned scenes</td><td>native scroll is never hijacked. The driver only reads; snap is optional and never <code>mandatory</code> on pins</td></tr>
<tr><td>keyboard reach</td><td>a gate tabs through every gallery page and the home page, forward and back, and requires each focused element to be seen: in the viewport, effective opacity at least 0.5, <code>visibility: visible</code>, not covered at the center of its visible part, still so 250ms later on the way forward. Proved able to fail on a fixture; the pages set <code>scroll-padding-top</code> under their fixed header</td></tr>
<tr><td>reflow and zoom</td><td>at 320 and 640 CSS pixels of width every gallery page and the home scroll in one direction only, every <code>[data-sv-fit]</code> box fits its stage or has released the pin, and the pinned pages pass the keyboard gate at 320. Proved able to fail on a fixture</td></tr>
<tr><td>axe</td><td>every gallery page and the home page pass axe-core (WCAG 2.x A and AA) with zero violations in CI, after boot and again after a walk down the page a viewport at a time, at the bottom, the middle and the top; the gate proves it can fail. A floor, not proof</td></tr>
</table>

<h2 id="browsers">Browser support: and the answer for older ones</h2>
<table>
<tr><th>browser</th><th>fully animated</th><th>notes</th></tr>
<tr><td>Chrome / Edge</td><td><b>${BROWSER_FLOOR.chrome.version}</b> (${BROWSER_FLOOR.chrome.date})</td><td>native zero-JS <code>sv-view-*</code> tier: 115+ · <code>sv-range</code> needs 112+ · Accordion height animation 129+</td></tr>
<tr><td>Firefox</td><td><b>${BROWSER_FLOOR.firefox.version}</b> (${BROWSER_FLOOR.firefox.date}, ${BROWSER_FLOOR.firefox.reason.map((s) => `<code>${s}</code>`).join('/')})</td><td><code>sv-counter</code> 128+ · <code>sv-range</code> 112+</td></tr>
<tr><td>Safari / iOS</td><td><b>${BROWSER_FLOOR.safari.version}</b> (${BROWSER_FLOOR.safari.date})</td><td><code>sv-counter</code> and <code>sv-range</code> 16.4+</td></tr>
<tr><td>anything older, or no JS</td><td>content 100% visible, static</td><td>the <code>html.sv-on</code> guard for no JS. With JS running below the transform floor and without <code>compat()</code>, <code>pin.css</code>'s own net keeps the stage, curtains, deck and rail in flow and readable (see below); with <code>compat()</code> installed, curtains and rail keep their fallback animation instead, but a stage holding a static deck still returns to flow, wrapper height included, so every card stays reachable either way; <code>compat()</code>'s rail fallback ignores <code>--sv-rail-start</code> and starts at <code>translateX(0)</code> instead of offscreen, so it is stationary whenever the track's own width equals the viewport</td></tr>
</table>
<p><b>The design rule that makes this table safe to sign off:</b> below the floor nothing
breaks. Skip <code>compat()</code> and the page renders complete and static, nothing
overlapping or clipped (curtains parted, deck unstacked, <code>.sv-stage</code> back in flow;
<code>sv-rail</code>'s own exception is below); call it and the page animates instead, on
roughly Chrome 61+ / Firefox 60+ / Safari 11+. Animation is progressive enhancement, never a
dependency. Presets that lean on newer CSS (<code>sv-range</code>, <code>sv-counter</code>)
degrade to their end state individually.</p>
<p>Below the transform floor, with JS still running, <code>styles/pin.css</code> carries its
own <code>@supports not (translate: 0)</code> net, for four of its rules: the stage, both
curtains, the deck and the rail, all scoped to <code>html:not([data-sv-compat])</code> except
the deck. The curtains sit parted and static rather than animated, the deck unstacks to a
static, non-overlapping layout, the rail's track wraps instead of running off the right edge,
and the stage resets to flow so nothing is clipped by the stage itself (<code>sv-reading</code>,
<code>sv-range</code> and <code>sv-counter</code> need no net of their own, they settle for
unrelated reasons). With <code>compat()</code> installed (its own <code>data-sv-compat</code>
marker on <code>&lt;html&gt;</code> is the switch) the stage stays pinned instead, and the
module's fallback sheet animates the curtains and rail from <code>--sv-pin</code>, measured
off that stage; <code>compat()</code>'s own <code>sv-rail</code> fallback still ignores
<code>--sv-rail-start</code> and starts at <code>translateX(0)</code> instead of entering from
offscreen, so it is stationary whenever the track's own width equals the viewport. A stage
holding a static <code>sv-deck</code> returns to flow either way, compat installed or not
(the driver marks it <code>data-sv-flow</code> below the floor regardless), so every card
stays reachable and nothing sits past a clip. One more caveat until ADU-150
lands: a released stage can also leave a parked curtain panel sitting outside it, extending
the document so a reader can scroll sideways to an empty panel.</p>
<p><b>Older targets:</b> <code>scrollvars/compat</code>, opt-in. On modern browsers it runs
three feature checks and exits (free); on old ones it installs ResizeObserver/
IntersectionObserver stubs and a <code>transform:</code>-based fallback stylesheet for
${compatPresetsGrouped((n) => `<code>${n}</code>`)}, written
without <code>:is()</code>/<code>clamp()</code>/<code>min()</code> (the one
<code>max()</code> left, drift's fade, sits behind a plain <code>opacity</code>
declaration that old parsers keep). <code>sv-deck</code> unstacks to a static,
non-overlapping layout instead of animating (its fly-away slice needs
<code>clamp()</code>); <code>sv-spread</code> stays static below the floor too, no fallback
rule, its rule parses fine but has no <code>translate</code>/<code>rotate</code> to apply
down there. <code>sv-split-rise</code> has no fallback rule either, but its floor is not one
line: below <code>:is()</code> support its animating rule, written with <code>:is()</code>, is
dropped whole by a parser that predates it, fully static; between <code>:is()</code> support
and the individual-transform floor the rule still matches and its <code>opacity</code>
declaration still transitions, so the text fades in without rising. With your bundler
downleveling the ES2020 dist (Next.js already does), the reveal and pin presets above animate on roughly
<b>Chrome 61+ / Firefox 60+ / Safari 11+</b>:</p>
<pre tabindex="0"><code>import { compat } from 'scrollvars/compat'
compat()   // once, before anything else</code></pre>

<h2 id="trouble">Troubleshooting</h2>
<table>
<tr><th>symptom</th><th>cause → fix</th></tr>
<tr><td>content hidden until first scroll</td><td>entrance CSS not gated on <code>.sv-on</code>. Use the shipped presets or copy their guard pattern</td></tr>
<tr><td>Tailwind arbitrary class does nothing for mapped data</td><td>the JIT never generates interpolated class names. Use <code>data-sv-order={i}</code> (or a style var) for dynamic values; static one-offs like <code>[--sv-order:1]</code> are fine</td></tr>
<tr><td>animation inside a modal/panel doesn't run</td><td>tracked element lives in a nested scroller. Pass <code>root: scrollerEl</code> so geometry matches (the listener already hears it)</td></tr>
<tr><td>rotate/translate combo lands wrong</td><td>individual transform properties apply in fixed order (translate→rotate→scale). Radial math needs the <code>transform:</code> shorthand</td></tr>
<tr><td>parallax rubber-bands</td><td>never put a <code>transition</code> on a property driven by a continuous var. Transitions are for state flips (<code>sv-live</code>), continuous motion is direct</td></tr>
<tr><td><code>--sv-r</code> stuck at end state</td><td>engine lacks calc() division by var (needs Chrome 112/Safari 16.4/FF 112). Expected degradation; keep consuming as <code>var(--sv-r, 1)</code></td></tr>
<tr><td>style-recalc heavy on giant sections</td><td>an inherited var pays per-descendant. Keep tracked elements thin: big static content lives next to, not inside, the animated elements (measured curve on <a href="../bench/">/bench/</a>)</td></tr>
</table>

<h2 id="changelog">Changelog</h2>
${changelogHtml}
</main>
</body></html>`

writeFileSync(join(out, 'index.html'), page)
console.log(`docs built (v${VERSION})`)

}
