# Sticky anchor rail

Run `node examples/anchor-rail/server.mjs` from the repository root with Node 20.
Open http://127.0.0.1:57419/ for the two independently scrollable views.
The standalone pages are `/horizontal` and `/vertical`. Add `?count=120#s-60` to exercise a larger document. All links and section IDs are present in the first HTML response.

## Next.js App Router

From this example directory, run `npm ci`, `npm run build` and `npm start -- -H 127.0.0.1 -p 57420`. The comparison is at http://127.0.0.1:57420/. Its two standalone routes use the same Server Component. Both routes can be prerendered at build time.

Copy `AnchorRail.tsx`, `RailController.tsx`, `anchor-rail.js`, its TypeScript declaration, and `rail.css` into your project. Import the stylesheet once. Render the rail from a Server Component:

```tsx
import { AnchorRail } from './AnchorRail'
import './rail.css'

export default function Contents() {
  const chapters = [{ id: 'overview', name: 'Overview' }, { id: 'notes', name: 'Notes' }]
  return (
    <div data-anchor-layout="">
      <AnchorRail id="contents" label="Chapters" axis="horizontal" className="chapters">
        {chapters.map(chapter => <a key={chapter.id} href={`#${chapter.id}`}>{chapter.name}</a>)}
      </AnchorRail>
      <main>{chapters.map(chapter =>
        <section id={chapter.id} key={chapter.id}><h2>{chapter.name}</h2></section>
      )}</main>
    </div>
  )
}
```

Both the link markup (including icons or badges) and the sections belong to the server. Give each rail its own ID. The client controller renders `null`; it receives only the rail ID, axis and activation offset. It attaches the DOM behavior on mount and disposes it on unmount or orientation changes. With no JavaScript, native fragment navigation still works. `data-anchor-layout` on the common ancestor scopes observation of streamed content and route changes. Mark non-overlapping dark bands within that scope with `data-rail-dark`.

Use `axis="vertical"` with a sticky sidebar layout and a constrained height. Set `activationOffset` in CSS pixels if the section should become active earlier. Customize the layout with the server-side `className`, your own anchor markup, normal CSS and variables for the sticky offset (`--rail-top`), spacing (`--rail-gap`), colors (`--rail-surface`, `--rail-ink`, `--rail-accent`) and indicator thickness/duration (`--rail-thickness`, `--rail-duration`). Keep interactive links directly in the track and use metric-stable active styles. See `app/theme.css` and `app/[axis]/page.jsx` for a working theme.

## Use in a page

Render a native navigation and its sections on the server. Load `rail.css` and import the example's ES module when the document is ready.

```html
<nav class="rail" data-axis="horizontal" aria-label="Contents">
  <div class="track" data-track>
    <a href="#overview">Overview</a>
    <a href="#notes">Notes</a>
    <span class="indicator" data-indicator hidden aria-hidden="true"></span>
  </div>
</nav>
<main>
  <section id="overview"><h2>Overview</h2></section>
  <section id="notes"><h2>Notes</h2></section>
</main>
```

```js
import { mountAnchorRail } from './anchor-rail.js'

const handle = mountAnchorRail(document.querySelector('.rail'), {
  regions: document.querySelectorAll('[data-dark]')
})
// After reordering links or moving sections without resizing them:
handle.refresh()
// On route/component disposal:
handle.destroy()
```

Use `data-axis="vertical"` for a sidebar. Give the rail a viewport-constrained height and provide the sidebar layout on its parent. The horizontal layout needs a `scroll-margin-top` on the targets equal to the sticky header height. The demo shows both in `demo.css`. The trailing space after the last link lets it reach the leading edge.

The selection line sits four pixels below the horizontal rail or four pixels below the top of the sidebar. This example targets the window scroller, left-to-right rails, unique section IDs and disjoint sections in normal flow. Optional contrast regions are also disjoint vertical bands. With nested or overlapping bands, define their priority before adapting the lookup. Pass a new region list on remount if its membership changes.

The helper watches the rail, links, targets, contrast regions and body for size changes. Ordinary window scrolls read the sticky rail rectangle once and look up the cached section and contrast intervals by binary search. Link and indicator geometry changes only on selection or layout changes. If ScrollVars is already loaded, supply its `prefersReducedMotion` function as the `reducedMotion` option. The standalone version honors the OS preference and the ScrollVars page-level motion attribute. No framework hydration is required.

## Verify the App Router recipe

With the local production preview running and the repository's Playwright browser harness installed, run `node examples/anchor-rail/test-next.mjs` from the repository root. The check first proves its React commit counter can see hydration, then exercises both orientations, a client-side route change, alignment of the last link and fragment navigation with JavaScript disabled in Chromium and mobile WebKit.
