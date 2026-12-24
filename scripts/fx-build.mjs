#!/usr/bin/env node
/**
 * Builds the /fx/ gallery: one page per effect + hub + llms.txt, all
 * generated from the EFFECTS array below. Adding an effect = add an entry,
 * run `npm run fx:build` (demo:deploy chains it). Shared assets:
 *   fx/sv.js: the engine, IIFE bundle from dist (esbuild)
 *   fx/sv.css. The full preset stylesheet (copy of styles.css)
 */
import { execFileSync } from 'node:child_process'
import { gzipSync } from 'node:zlib'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rippleSource, rippleComponent } from './fx-lib/liquid-ripple.mjs'
import { EFFECTS, COMPONENTS } from './fx-data.mjs'
import { measureSizes } from './docs-data.mjs'
import { SECTION_PREVIEW_SLUGS, renderSectionPreview } from './fx-render.mjs'

// Resyncs the bench page's inlined engine block. Pure (no I/O), so it is
// unit-tested directly; everything else in this file only runs when the
// script is executed, not when this function is imported for a test.
// The bundle is a single minified line with no embedded newlines, followed
// by a blank-line gap before the page's own hand-written bench script
// resumes: the marker greedily consumes that whole gap, however many
// blank lines already accumulated, instead of a fixed 3, which is what let
// every run add one more. trimEnd() drops the iife's own trailing newline
// before the fixed "\n\n\n" gap is appended: keeping both is what caused
// the drift in the first place.
export function resyncBenchEngine(page, iife) {
  const re = /(<script>\n)"use strict";var SV=.*\n+/
  if (!re.test(page)) throw new Error('bench inline engine marker not found')
  // function replacer: the dist contains `$&`-like sequences that a string
  // replacement would corrupt (found the hard way. The page died with a
  // SyntaxError and every bench run silently hung)
  return page.replace(re, (_, open) => `${open}${iife.trimEnd()}\n\n\n`)
}

export function bundleGallery(root, out, canvas = false) {
  execFileSync(
    join(root, 'node_modules/.bin/esbuild'),
    [join(root, canvas ? 'dist/canvas/index.js' : 'dist/index.js'), '--bundle', '--minify', '--format=iife',
      `--global-name=${canvas ? 'SVC' : 'SV'}`, `--outfile=${join(out, canvas ? 'sv-canvas.js' : 'sv.js')}`],
    { stdio: 'pipe' }
  )
}

// Everything below only runs when this script is executed directly, not
// when a test imports resyncBenchEngine above.
const isMain = process.argv[1] === fileURLToPath(import.meta.url)
if (isMain) {

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'demo', 'fx')
mkdirSync(out, { recursive: true })

/* ─────────────────────────── effects data ─────────────────────────── */


/* ─────────────────────────── shared assets ─────────────────────────── */

bundleGallery(root, out)
// boot: track every [data-sv] on fx pages
writeFileSync(join(out, 'sv.js'), readFileSync(join(out, 'sv.js'), 'utf8') + '\nSV.scan();\n')
const ENGINE_KB = (gzipSync(readFileSync(join(out, 'sv.js'))).length / 1024).toFixed(1)

// sitemap: the hub, docs, bench and every fx page (robots.txt points here)
{
  const site = 'https://scrollvars.dev'
  const urls = ['/', '/docs/', '/bench/', '/smooth/', '/fx/', ...EFFECTS.map((e) => `/fx/${e.slug}.html`)]
  writeFileSync(
    join(root, 'demo', 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      urls.map((u) => `  <url><loc>${site}${u}</loc></url>`).join('\n') +
      `\n</urlset>\n`
  )
}
// what a bundler ships: the ESM core, tree-shaken from dist/index.js
const CORE_KB = measureSizes(root).everything
bundleGallery(root, out, true)
execFileSync(join(root, 'node_modules/.bin/esbuild'), [
  join(root, 'dist/glass/index.js'), '--bundle', '--minify', '--format=iife',
  '--global-name=SVGlass', '--outfile=' + join(out, 'sv-glass.js'),
])
copyFileSync(join(root, 'scripts/fx-lib/water-controls.js'), join(out, 'water-controls.js'))
writeFileSync(join(out, 'liquid-ripple.ts'), rippleSource)
writeFileSync(join(out, rippleComponent.file), rippleComponent.content)
execFileSync(join(root, 'node_modules/.bin/esbuild'), [
  join(out, 'liquid-ripple.ts'), '--bundle', '--minify', '--format=esm',
  '--outfile=' + join(out, 'liquid-ripple.js'),
])
for (const file of ['liquid-ripple.js', 'liquid-ripple.ts', rippleComponent.file]) {
  copyFileSync(join(out, file), join(root, 'examples/liquid-type/ondas', file))
}
copyFileSync(join(root, 'styles/glass.css'), join(out, 'glass.css'))
copyFileSync(join(root, 'styles.css'), join(out, 'sv.css'))

// bench: the ScrollVars workload page inlines the engine. Resync it from
// the same fresh IIFE so the bench never runs a stale driver
{
  const benchPage = join(root, 'demo', 'bench', 'scrollvars.html')
  const iife = readFileSync(join(out, 'sv.js'), 'utf8').replace(/\nSV\.scan\(\);\n$/, '')
  writeFileSync(benchPage, resyncBenchEngine(readFileSync(benchPage, 'utf8'), iife))
  console.log('bench engine resynced from dist')
}

/* ─────────────────────────── templates ─────────────────────────── */

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const SHELL_CSS = `
  * { box-sizing: border-box; margin: 0; }
  :root { --ink:#0d1611; --surface:#14211a; --line:rgba(232, 239, 230,.09);
    --text:#e8efe6; --muted:#8fa898; --accent:#f2c14e;
    --mono:ui-monospace,"SF Mono",Menlo,monospace;
    --sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; }
  body { background:var(--ink); color:var(--text); font:16px/1.6 var(--sans); }
  /* the fixed header below covers whatever the browser scrolls to the top
     edge, a focused element on the way back included (WCAG 2.4.11): the
     scrollport starts under it instead */
  html { scroll-padding-top: 64px; }
  a { color: var(--accent); }
  /* the bar is translucent, so over a light section (the manifesto's paper)
     its muted text read 4.37:1: a brighter muted inside the bar only */
  header.fx { --muted:#b8c6bb; position:fixed; top:0; left:0; right:0; z-index:20; height:56px;
    display:flex; justify-content:space-between; align-items:center; gap:16px;
    padding:0 24px; font-size:14px; background:rgba(13, 22, 17,.88);
    backdrop-filter:blur(10px); border-bottom:1px solid var(--line); }
  header.fx .motion { font:inherit; color:var(--muted); background:transparent; border:1px solid var(--line);
    border-radius:999px; padding:5px 12px; margin-right:10px; cursor:pointer; min-height:24px; }
  header.fx .motion[aria-pressed="true"] { color:var(--accent); border-color:var(--accent); }
  footer.fx { border-top:1px solid var(--line); padding:26px 24px; color:var(--muted);
    font-size:13px; display:flex; justify-content:space-between; gap:16px; flex-wrap:wrap; }
  footer.fx b { color: var(--text); }
  h1 { font-size: 30px; margin: 6px 0 4px; }
  p.tag { color: var(--muted); margin-bottom: 6px; }
  p.meta { color: var(--muted); font-size: 13px; margin-bottom: 22px; }
  p.meta b { color: var(--text); font-weight: 600; }
  .fxstage { background:#14211a; border:1px solid var(--line); border-radius:16px;
    padding:40px 24px; text-align:center; margin: 18px 0; overflow:hidden; }
  /* on-arrival effects need the stage to start BELOW the live band, or the driver
     flags it live on the first frame and the entrance is over before it is seen */
  .fxrunway { padding: 62vh 0 46vh; position: relative; }
  .fxrunway::before { content:"scroll ↓"; position:absolute; top:28vh; left:0; right:0;
    text-align:center; font:600 12px var(--mono); letter-spacing:.14em;
    text-transform:uppercase; color:var(--muted); }
  /* pinned previews: the pin helper (data-sv-pin="240vh") and .sv-stage own the geometry; these only paint */
  .fxouter { border-radius:16px; margin:18px 0; }
  .fxsticky { background:#14211a; border:1px solid var(--line); border-radius:16px; }
  .fxpanel { position:absolute; inset:0 auto 0 0; width:50%; background:#221f31;
    display:grid; place-items:center; font:600 22px var(--mono); color:var(--accent); }
  .fxreveal { position:absolute; inset:0; display:grid; place-items:center;
    font:700 34px var(--sans); }
  .fxh { font-size: 30px; font-weight: 800; }
  .fxp { color: var(--muted); }
  .fxaccent { color: var(--accent); }
  .fxcard { width:150px; height:110px; flex:0 0 auto; border-radius:12px;
    border:1px solid var(--line); background:linear-gradient(150deg,#221f31,var(--surface) 70%);
    display:grid; place-items:center; font:600 15px var(--mono); }
  .fxmarq span { font: 600 22px var(--mono); color: var(--muted); padding: 0 10px; }
  .tabs { display:flex; flex-wrap:wrap; gap:8px; margin: 26px 0 0; } /* three tabs overflowed a 320px viewport by 10px (WCAG 1.4.10) */
  .tabs button { font:600 13px var(--mono); padding:8px 16px; border-radius:8px 8px 0 0;
    border:1px solid var(--line); border-bottom:0; background:transparent;
    color:var(--muted); cursor:pointer; }
  .tabs button.on { background:#14211a; color:var(--accent); }
  .code { position: relative; }
  .code pre { background:#14211a; border:1px solid var(--line); border-radius:0 12px 12px 12px;
    padding:20px; overflow-x:auto; font:13px/1.6 var(--mono); color:#d6dfd6; display:none; }
  .code pre.on { display:block; }
  .copy { position:absolute; top:10px; right:10px; font:600 12px var(--mono);
    padding:6px 12px; border-radius:8px; border:1px solid var(--line);
    background:rgba(0,0,0,.4); color:var(--muted); cursor:pointer; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(250px,1fr)); gap:14px; }
  .fxlink { display:block; padding:20px; border:1px solid var(--line); border-radius:14px;
    text-decoration:none; color:var(--text); background:#14211a; }
  .fxlink:hover { border-color: var(--accent); }
  .fxthumb { display:block; height:180px; overflow:hidden; margin:-20px -20px 18px; border-radius:14px 14px 0 0; background:#14211a; }
  .fxthumb iframe { width:1000px; height:650px; transform:scale(.28); transform-origin:top left; border:0; pointer-events:none; }
  .fxlink b { display:block; margin-bottom:6px; }
  .fxlink span { color:var(--muted); font-size:13px; }
  .fxcat { font:600 12px var(--mono); text-transform:uppercase; letter-spacing:.14em;
    color:var(--muted); margin:30px 0 12px; }
  .fxwrap { display:grid; grid-template-columns:240px minmax(0,1fr); padding-top:56px;
    min-height:100vh; }
  .fxwrap > main { max-width:1000px; padding:44px clamp(24px,4vw,64px) 96px; }
  .fxside { border-right:1px solid var(--line); }
  .fxsidein { position:sticky; top:56px; max-height:calc(100vh - 56px); overflow-y:auto;
    padding:24px 20px 40px; font-size:14px; }
  .fxnav[open] > summary { display:none; }
  .fxnav > summary { cursor:pointer; font:600 12px var(--mono); color:var(--muted); }
  .fxnav nav details { padding:8px 0; border-top:1px solid var(--line); }
  .fxnav nav details:first-child { border-top:0; padding-top:0; }
  .fxnav nav summary { cursor:pointer; user-select:none; font:600 11px/2.2 var(--mono);
    text-transform:uppercase; letter-spacing:.14em; color:var(--muted); }
  .fxnav nav summary:hover { color:var(--text); }
  .fxnav nav a { display:block; padding:4px 0 4px 14px; margin-left:5px; color:var(--text);
    opacity:.85; text-decoration:none; border-left:1px solid var(--line); }
  .fxnav nav a:hover { opacity:1; color:var(--accent); }
  .fxnav nav a[aria-current] { opacity:1; color:var(--accent); font-weight:600;
    border-left-color:var(--accent); }
  @media (max-width: 919px) {
    .fxwrap { display:block; }
    .fxside { border-right:0; }
    .fxsidein { position:static; max-height:none; padding:20px 20px 0; }
    .fxnav > summary, .fxnav[open] > summary { display:list-item; cursor:pointer;
      font:600 14px var(--sans);
      padding:12px 16px; border:1px solid var(--line); border-radius:12px; background:#14211a; }
    .fxnav[open] > summary { border-radius:12px 12px 0 0; }
    .fxnav nav { border:1px solid var(--line); border-top:0; border-radius:0 0 12px 12px;
      padding:10px 16px 14px; background:#14211a; }
  }
`

const header = (sub) => `<header class="fx">
  <div><a href="${sub ? '.' : '../'}" style="text-decoration:none"><b>ScrollVars</b>${sub ? ' <span style="color:var(--muted)">/ fx</span>' : ''}</a></div>
  <div><button type="button" id="sv-motion-switch" class="motion" aria-pressed="false" title="Less motion on this site, whatever the OS says">Motion: auto</button> <a href="${sub ? '../docs/' : 'docs/'}">docs</a> · <a href="${sub ? '../' : './'}">demo</a> · <a href="${sub ? '../bench/' : 'bench/'}">bench</a> · <a href="${sub ? 'llms.txt' : 'fx/llms.txt'}">llms.txt</a> · <a href="https://github.com/aduptive/scrollvars">GitHub</a></div>
</header>
<script>
(function () {
  // the site's own motion switch: sets data-sv-motion through the engine when
  // it is there (the effect pages load it at the end of the body), on the
  // attribute alone otherwise, and remembers the choice for the head script
  var root = document.documentElement, btn = document.getElementById('sv-motion-switch')
  if (!btn) return
  var paint = function () {
    var on = root.getAttribute('data-sv-motion') === 'reduce'
    btn.setAttribute('aria-pressed', String(on))
    btn.textContent = on ? 'Motion: reduced' : 'Motion: auto'
  }
  btn.addEventListener('click', function () {
    var on = root.getAttribute('data-sv-motion') === 'reduce'
    if (window.SV && SV.setMotion) SV.setMotion(on ? 'auto' : 'reduce')
    else if (on) root.removeAttribute('data-sv-motion')
    else root.setAttribute('data-sv-motion', 'reduce')
    try { localStorage.setItem('sv-motion', on ? 'auto' : 'reduce') } catch (e) {}
    paint()
  })
  paint()
})()
</script>`

/* categorized accordion sidebar: same markup on every fx page; native <details>.
   Mobile starts collapsed (script below); desktop hides the outer summary only
   while [open], so a closed nav is always reopenable at any width */
const CATEGORIES = [...new Set(EFFECTS.map((e) => e.category))]
const sidebar = (current) => `<aside class="fxside"><div class="fxsidein">
  <details class="fxnav" open>
    <summary>All effects</summary>
    <nav aria-label="Effects">
      ${CATEGORIES.map(
        (cat) => `<details open><summary>${cat}</summary>
        ${EFFECTS.filter((e) => e.category === cat)
          .map((e) => `<a href="${e.slug}.html"${e.slug === current ? ' aria-current="page"' : ''}>${e.title}</a>`)
          .join('\n        ')}
      </details>`
      ).join('\n      ')}
    </nav>
  </details>
</div></aside>`
const NAV_COLLAPSE = `<script>(()=>{const q=matchMedia('(max-width:919px)'),n=document.querySelector('.fxnav'),f=()=>n.toggleAttribute('open',!q.matches);f();q.addEventListener('change',f)})()</script>`
const VERSION = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version

const footer = `<footer class="fx">
  <div><b>ScrollVars</b> v${VERSION}. One scroll listener in, CSS variables out. MIT.</div>
  <div><a href="../">demo</a> · <a href="../bench/">bench</a> · <a href="llms.txt">llms.txt</a> · <a href="registry.json">registry</a></div>
</footer>`

// Section previews (whole premium blocks) are not hand-typed: they are the
// installed component itself, compiled and rendered (scripts/fx-render.mjs),
// so preview and component cannot drift.
for (const fx of EFFECTS) {
  if (SECTION_PREVIEW_SLUGS.has(fx.slug)) {
    fx.preview = await renderSectionPreview(fx, COMPONENTS[fx.slug])
    // The source shown and copied is exactly what the CLI installs.
    fx.react = COMPONENTS[fx.slug].content
    const staticPreview = fx.preview.replace(/<script>[\s\S]*?<\/script>/g, '')
    writeFileSync(join(out, `${fx.slug}-preview.html`), `<!doctype html><html lang="en"><meta charset="utf-8"><link rel="stylesheet" href="sv.css"><style>body{margin:0;background:#14211a;color:#eee;font:18px/1.5 system-ui}*{box-sizing:border-box}</style><body>${staticPreview}</body></html>`)
  }
}

for (const fx of EFFECTS) {
  const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<script>try{if(localStorage.getItem('sv-motion')==='reduce')document.documentElement.setAttribute('data-sv-motion','reduce')}catch(e){}</script>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23121118'/%3E%3Cpath d='M12 32h16M36 32h16' stroke='%23a78bfa' stroke-width='10' stroke-linecap='round'/%3E%3C/svg%3E">
<title>${fx.title} · ScrollVars fx</title>
<meta name="description" content="${fx.tagline} Copy-paste in Tailwind, CSS or React.">
<meta property="og:image" content="https://scrollvars.dev/media/og.png">
<link rel="stylesheet" href="sv.css">
<style>${SHELL_CSS}${fx.slug === 'cube-windows' ? `
  .source { margin-top:18px; }
  .source summary { cursor:pointer; color:var(--accent); }
  .source pre { background:#14211a; border:1px solid var(--line); border-radius:12px;
    padding:18px; overflow:auto; font:13px/1.55 var(--mono); white-space:pre; }` : ''}</style>
</head><body>
${header(true)}
<div class="fxwrap">
${sidebar(fx.slug)}
<main>
  <h1>${fx.title}</h1>
  <p class="tag">${fx.tagline}</p>
  <p class="meta"><b>Use it for:</b> ${fx.when}<br><b>Knobs:</b> ${fx.knobs}</p>
  ${fx.runway ? `<div class="fxrunway">${fx.preview}</div>` : fx.preview}
  <p class="meta"><b>Install:</b> <code>npx scrollvars add ${fx.slug}</code><br><b>Styles:</b> ${fx.requires.styles.length ? fx.requires.styles.map(name => `<code>import 'scrollvars/styles/${name}.css'</code>`).join(' · ') : 'Included in the component'}</p>${fx.slug === 'cube-windows' ? `
  <p class="meta">The React example imports a local file copied by the CLI, not an export from <code>scrollvars/react</code>. Run the command from your frontend package root; <code>--dir</code> is relative to that directory. For a Next app using <code>src/</code>, run <code>npx scrollvars add cube-windows --dir src/components/fx</code> before using the example below. Install it once, then reuse <code>CubeWindows</code> with different <code>box</code>, <code>turn</code>, <code>className</code> and children. The copied file does not update when the registry changes.</p>` : ''}
  <div class="tabs">
    ${SECTION_PREVIEW_SLUGS.has(fx.slug) ? '<button type="button" class="on" aria-pressed="true" data-tab="react">Complete component · CLI source</button>' : `<button type="button" class="on" aria-pressed="true" data-tab="tailwind">Tailwind</button>
    <button type="button" aria-pressed="false" data-tab="css">Vanilla · HTML/CSS/JS</button>
    <button type="button" aria-pressed="false" data-tab="react">React</button>`}
  </div>
  <div class="code">
    <button class="copy">copy</button>
    ${SECTION_PREVIEW_SLUGS.has(fx.slug) ? '' : `<pre class="on" tabindex="0" data-pane="tailwind"><code>${esc(fx.tailwind)}</code></pre>
    <pre tabindex="0" data-pane="css"><code>${esc(fx.css)}</code></pre>`}
    <pre${SECTION_PREVIEW_SLUGS.has(fx.slug) ? ' class="on"' : ''} tabindex="0" data-pane="react"><code>${esc(fx.react)}</code></pre>
  </div>${fx.slug === 'cube-windows' ? `
  <details class="source"><summary>Full CubeWindows.tsx source (copy without CLI)</summary><p>Save this as <code>src/components/fx/CubeWindows.tsx</code> in the frontend package.</p><pre tabindex="0"><code>${esc(COMPONENTS['cube-windows'].content)}</code></pre></details>` : ''}
  <p class="meta" style="margin-top:20px">Engine: <code>npm i scrollvars</code>, ${CORE_KB} KB gzip as ESM (this page's fx/sv.js IIFE: ${ENGINE_KB} KB).
  All effects respect <code>prefers-reduced-motion</code> and render complete without JS.</p>
</main>
</div>
${footer}
${NAV_COLLAPSE}
<script src="sv.js"></script>
<script>
  SV.setPageOutputs(false); // gallery effects only consume local clocks
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
    document.querySelectorAll('.code pre').forEach(p =>
      p.classList.toggle('on', p.dataset.pane === b.dataset.tab));
  }));
  document.querySelector('.copy').addEventListener('click', function () {
    navigator.clipboard.writeText(document.querySelector('.code pre.on code').innerText);
    this.textContent = 'copied!';
    setTimeout(() => (this.textContent = 'copy'), 1200);
  });
</script>
</body></html>`
  writeFileSync(join(out, `${fx.slug}.html`), page.replace(/ +$/gm, ''))
}

/* hub */
const hub = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<script>try{if(localStorage.getItem('sv-motion')==='reduce')document.documentElement.setAttribute('data-sv-motion','reduce')}catch(e){}</script>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23121118'/%3E%3Cpath d='M12 32h16M36 32h16' stroke='%23a78bfa' stroke-width='10' stroke-linecap='round'/%3E%3C/svg%3E">
<title>ScrollVars fx: copy-paste scroll effects</title>
<meta name="description" content="A growing library of scroll, pointer and state effects in Tailwind and CSS. Powered by a ${ENGINE_KB} KB engine. Copy-paste for humans and AIs.">
<style>${SHELL_CSS}</style>
</head><body>
${header(true)}
<div class="fxwrap">
${sidebar()}
<main>
  <h1>fx, copy-paste effects</h1>
  <p class="tag">Award-site patterns as Tailwind + CSS you can actually paste. No 47 KB tax.
  Effects ship three formats; Sections show the complete CLI source, CSS included. Machine-readable: <a href="llms.txt">llms.txt</a>.</p>
  ${CATEGORIES.map(
    (cat) => `<h2 class="fxcat">${cat}</h2>
  <div class="grid">
    ${EFFECTS.filter((e) => e.category === cat)
      .map((fx) => `<a class="fxlink" href="${fx.slug}.html">${SECTION_PREVIEW_SLUGS.has(fx.slug) ? `<span class="fxthumb"><iframe title="${fx.title} preview" src="${fx.slug}-preview.html" loading="lazy" sandbox tabindex="-1" aria-hidden="true"></iframe></span>` : ''}<b>${fx.title}</b><span>${fx.tagline}</span></a>`)
      .join('\n    ')}
  </div>`
  ).join('\n  ')}
  <p class="meta" style="margin-top:28px">Growing over time. Engine + 28-pattern showcase:
  <a href="../">scrollvars.dev</a> · benchmarks: <a href="../bench/">/bench/</a></p>
</main>
</div>
${footer}
${NAV_COLLAPSE}
</body></html>`
writeFileSync(join(out, 'index.html'), hub)

/* llms.txt for the gallery */
const llms = `# ScrollVars fx, llms.txt (copy-paste effects)

> A growing library of scroll/pointer/state effects on the ScrollVars engine
> (npm i scrollvars, ${CORE_KB} KB gzip as ESM; the fx/sv.js IIFE on these pages is ${ENGINE_KB} KB). Each effect below includes when to
> use it and its knobs. Effects include Tailwind/CSS/React recipes; Sections
> expose the complete CLI source (CSS included). Engine API: see
> https://scrollvars.dev/llms.txt

${EFFECTS.map(
  (fx) => `## ${fx.title} (${fx.slug})

${fx.tagline}
Category: ${fx.category}
Use for: ${fx.when}
Knobs: ${fx.knobs}
Install: npx scrollvars add ${fx.slug}
Styles: ${fx.requires.styles.map(name => `scrollvars/styles/${name}.css`).join(', ') || 'included'}

${SECTION_PREVIEW_SLUGS.has(fx.slug) ? '' : `### Tailwind
\`\`\`html
${fx.tailwind}
\`\`\`

### CSS
\`\`\`html
${fx.css}
\`\`\`
`}
### React
\`\`\`tsx
${fx.react}
\`\`\`
`
).join('\n')}`
writeFileSync(join(out, 'llms.txt'), llms)


/* ─────────── shadcn-style registry: complete component files ─────────── */


const registry = EFFECTS.map((fx) => ({
  slug: fx.slug,
  category: fx.category,
  title: fx.title,
  tagline: fx.tagline,
  page: `https://scrollvars.dev/fx/${fx.slug}.html`,
  requires: fx.requires,
  file: COMPONENTS[fx.slug].file,
  content: COMPONENTS[fx.slug].content,
}))
writeFileSync(join(out, 'registry.json'), JSON.stringify({ version: 1, effects: registry }, null, 2))

console.log(`fx built: ${EFFECTS.length} effects + hub + llms.txt + registry.json + sv.js/sv.css`)

}
