# Bench harness

## Gallery browser regressions

From the repository root:

```bash
npm run demo:sync
npm ci --prefix demo/bench/harness
npx --prefix demo/bench/harness playwright install chromium firefox webkit
npm run test:browsers             # or: npm run test:browsers -- webkit
```

Runs the generated gallery in all three engines: visible scroll changes,
rail endpoints at desktop/tablet/mobile widths, long CMS content after mount,
resize, reduced motion and no-JS fallbacks for all six Sections. CI runs an
engine matrix; release publishing requires all three to pass.

WebKit with a mobile viewport is not a physical iPhone or shipping Safari.
Before claiming device coverage, manually check Safari/iPhone: full scroll
in both directions, rotation and browser-toolbar height changes, large text,
keyboard focus and reduced motion. Record device/OS and results with a release.
The fit-to-flow fallback deliberately stays released after resizing back;
retracking starts a new measurement, avoiding a surprise jump while reading.

## Performance measurements

Published measurements are dated snapshots. Check out `meta.commit` from the
raw JSON to reproduce their exact sources; a newer patch is not implicitly
covered by an older measurement. Includes the CPU split the in-page
runner cannot measure. Serves the repo's demo/ locally, drives each engine
page in headless Chrome over CDP, waits for the page's own DONE payload
(frame stats) and reads `Performance.getMetrics`.

```bash
cd demo/bench/harness
npm i
npm run measure                    # main + deep DOM + six gallery sections, 3 runs each
node measure.mjs --runs=5          # more repetitions
node measure.mjs --throttle=4      # 4x synthetic CPU throttle (fixed-work ratio recorded)
CHROME=/path/to/chrome node measure.mjs
```

Scenarios: `main-900` (60 sections x 15 boxes; ScrollVars vs idiomatic GSAP
vs batched GSAP (one trigger per section, the expert version) vs
framer-motion) and `deep-{5,20,50}` (a realistic subtree under every box:
the style-recalc curve as DOM depth grows; both ScrollVars modes vs batched GSAP).
`gallery-*` measures each of the six generated premium-section pages, including
the surrounding gallery UI, with page outputs disabled.

Output: median-of-N tables on stdout + `../results/latest.json`. Engine
order rotates every repetition. Startup and scroll costs are separate. Raw
runs, source hashes, version, frame stalls and the fixed-work throttle ratio
are recorded in JSON. No frame interval is discarded for being slow.
`scrollvars-local.html` is the same page with `setPageOutputs(false)`; it is
a variant, not a second implementation. Run without competing browser/tests
or heavy workloads. Use `--out=name.json` for experiments. Metrics are not
a guarantee of physical-device performance.

The GSAP pages pin 3.15.0 (both scripts); React and Framer URLs also pin exact versions. GSAP + ScrollTrigger measure 45.2 KB gzip (level 6, bytes/1024), summed over their two CDN scripts.

The performance runner uses Puppeteer’s default 800×600 viewport for all pages.
Responsive fit-to-flow fallbacks may apply in gallery rows; these are not
measurements of every animation state. The separate browser suite checks active
pins at 1400×900 and narrow-screen fallbacks. Inspect per-run ranges as well as medians.

The normal profile is headless; the throttled profile uses a headed Chrome
window to avoid frame starvation. Compare engines within a profile. The fixed
work ratio calibrates that JavaScript loop, not the entire rendering pipeline.

## Direct rail experiment

`node measure.mjs --scenarios=rail --runs=3 --out=rail-experiment.json`
compares the existing CSS rail with callback-only tracking that writes
`translate` directly. Both use the same driver, four-decimal progress, scroll
path, DOM, dimensions and compositing hint; page outputs and the unused view
clock are disabled in both. Each rail has 20 cards with 5, 50 or 200 text
descendants per card. The direct version caches dimensions through its own
ResizeObserver; its startup cost is included separately. `rail-direct.html`
is an alias for the same fixture with `mode=direct`, not another source file.
The browser suite verifies identical positions, reverse scroll and resizing
in Chromium, Firefox and WebKit before performance is compared in Chrome.

Decision criterion, set before measurement: seek at least 15% lower median
total task time on the two larger workloads, with consistent repetitions,
no material frame regression and no more than 10% total-task regression on
the small workload. Confirm on a second profile before adopting. A small or
inconsistent gain does not justify a new runtime path. This fixture is an
experiment only: it does not establish reduced-motion, no-JS or production
lifecycle support for a new preset. Do not change the public API on this
evidence alone. Main-thread task time includes work beyond script/style/layout;
the CDP metrics do not isolate raster or GPU cost.

### Result: keep the candidate, not a blanket replacement

Measured 2026-09-09 UTC with Chrome 152.0.7977.83: 36 executions,
12 seconds each, three alternating repetitions per variant/workload/profile.
Sources are identical across profiles (all recorded SHA-256 hashes match).
Raw normal results: [`rail-experiment.json`](../results/rail-experiment.json),
source commit `06598fd`; synthetic 4x results:
[`rail-experiment-4x.json`](../results/rail-experiment-4x.json), source commit
`4757e8e`. These are experiments, separate from the published comparison table.

All values below are medians in milliseconds; reductions compare variants
within a profile, never normal versus throttled Chrome.

| Profile | Text descendants/card | Total task: CSS → direct | Reduction | Style recalc: CSS → direct |
| --- | ---: | ---: | ---: | ---: |
| Normal, headless | 5 | 964 → 529 | 45.1% | 486 → 41 |
| Normal, headless | 50 | 2008 → 587 | 70.8% | 1503 → 42 |
| Normal, headless | 200 | 2980 → 572 | 80.8% | 2564 → 40 |
| Synthetic 4x, headed | 5 | 293 → 116 | 60.4% | 143 → 5 |
| Synthetic 4x, headed | 50 | 1351 → 174 | 87.1% | 1024 → 5 |
| Synthetic 4x, headed | 200 | 4433 → 172 | 96.1% | 4016 → 4 |

Every direct run used less total task time than every CSS run within the same
workload/profile. Both variants delivered 60 fps with zero frames over 25ms;
p95 was 16.7–16.8ms normally and 18.5ms in the headed 4x profile. This proves
CPU savings in this fixture, not a visible smoothness improvement or a higher
frame-rate ceiling. The fixed-work calibration ratio was 3.96–4.17 (median
4.06). It is not a physical phone test. Startup medians differed by at most
2ms. End-of-run JS heap was higher in the direct variant (up to 2.3MB versus
0.9–2.1MB for CSS); this is not retained memory after forced GC, and no memory
improvement is claimed. Paint/raster/GPU time was not isolated.

The candidate passes the predeclared CPU/frame criterion. Keep the existing
CSS presets and public clocks intact: the prototype uses today's `onPin`
callback with `view:false` and no `pin` output, so no new core API is needed.
The next adoption gate is the real CaseStudyRail with representative CMS
content, including images/fonts arriving late, resizing, teardown, reduced
motion and fit-to-flow. Check whether the extra callback/measurement code is
worthwhile for ordinary three-card sections too. A private, non-inheriting
output on the moving rail is another candidate to compare before adding a
general rendering mode; public inherited clocks must not change semantics.

### Local private CSS clock experiment

`node measure.mjs --scenarios=rail-local --runs=3 --out=rail-local.json`
compares the inherited preset, direct translate and `mode=localized` on the
same fixture. The third path writes a private registered numeric property
with `inherits:false` on the rail itself; CSS computes the translate from
that clock and the driver's existing stage-width measurement. It adds no
extra ResizeObserver, dimension cache or per-frame layout read. Public
clocks are unchanged. The third property is registered in every variant's
stylesheet to keep startup inputs comparable. Unsupported registration can
still render the formula as an ordinary inherited custom property; no
performance claim is made for that fallback.

Three variants × three rotating repetitions give each variant each order
slot once. Geometry, reverse and resize checks cover all three browsers.
Predeclared criterion: retain the local clock as a candidate if it saves at
least 15% total task time versus inherited CSS in the two large workloads,
stays within 10% of direct JS there and introduces no material frame
regression. If its results overlap direct writes, prefer the smaller
implementation that leaves animation math in CSS. Real-gallery lifecycle
and accessibility validation still gates adoption.

The first three-way run is retained in
[`rail-local.json`](../results/rail-local.json), source commit `73d8eec`.
Its task timings varied strongly (for example, inherited CSS with 50 text
descendants/card measured 1637, 394 and 1693ms). The local-clock median on
the largest DOM was 685ms versus 443ms direct: **55% slower**, outside the
predeclared 10% allowance. Do not promote this variant from these results.

The harness now also records `animation` per rail sample: callbacks,
four-decimal progress changes and minimum/maximum progress. All three paths
use the same audit callback, reset before the scroll window. Inspect these
alongside runner frames: a 60fps workload clock alone does not prove that
the animation received the same number of updates. Counts are retained even
when unexpected, not filtered out. Recheck anomalously cheap samples for
missing updates before attributing variation to warmup, thermal conditions
or the renderer. Historical files predate this instrumentation; their frame
counts are runner counts, not independently audited animation delivery.

[`rail-local-cadence.json`](../results/rail-local-cadence.json) records the
first audit pass (source `a938697`, one repetition per cell, nine executions).
Every sample delivered 719 quantized progress changes for 720 runner frames,
with minimum below .001 and maximum above .999. This excludes missing
progress delivery in these nine samples; it does not retrospectively prove
the cause of the earlier outlier or measure GPU presentation.

| Text descendants/card | Inherited task ms | Direct task ms | Private-clock task ms |
| --- | ---: | ---: | ---: |
| 5 | 902 | 446 | 548 |
| 50 | 2052 | 545 | 578 |
| 200 | 3038 | 669 | 669 |

This single audit pass is not a new performance verdict. The private clock
ties direct writes in the largest cell here, versus the earlier 55% higher
median. There is no consistent advantage over the direct candidate, and the
earlier acceptance gate remains unmet. Keep it benchmark-only and prioritize
the real-gallery adoption gate; do not add a general output-mode API on
these results. Geometry and non-inheritance checks pass in all three browser
engines; the core and shipped component implementations have not changed.


### Real CaseStudyRail experiment

`node demo/bench/harness/measure.mjs --scenarios=casework --runs=4 --out=casework-experiment.json`

This loads the actual generated gallery page at 1400×900 (active pin), then
retracks its preview with the existing pin helper and `view:false` in both
variants. The direct variant cuts pin inheritance on the rail, caches its
measured travel with a ResizeObserver and writes `transform` from `onPin`.
The wrapper retains its public clock, pin height, sticky offset and flow
helper. This is benchmark-only: descendant CSS that consumes the inherited
pin clock would need an explicit contract before adopting this boundary.

Standard content and an identical-looking deep rich-text variant (13 nested
spans per word) are measured. Four rotating repetitions balance first/second
order. Both retain the full gallery, including code panels outside the pin;
progress-change counts therefore need not equal full-page runner frames.
Inspect progress coverage and variant cadence before comparing CPU totals.
Predeclared gate: at least 15% lower median task time for rich content, no
more than 10% regression for standard content, and no material frame-delivery
regression. Cross-browser checks cover forward/reverse geometry, resize,
live reduced motion, late CMS overflow, latched flow and cleanup. Passing
this gate is evidence for a candidate, not automatic component adoption.


[`casework-experiment.json`](../results/casework-experiment.json) records
four balanced repetitions (source `67545f2`, Chrome 152). Median task time
fell from 696.5 to 557.5ms for standard content (20.0%) and from 785 to
612ms for deep rich text (22.0%). Recalc fell from 216.5 to 89ms and from
347 to 92.5ms respectively; script time did not improve. All 16 samples
received 307 progress changes, covered 0–1 and delivered 60fps. This meets
the CPU gate, but proves headroom rather than smoother visible frames.

Before adopting the extra JS, compare a smaller alternative: keep the
existing CSS transform and set `--sv-pin:0` only on the static cards. This
stops clock inheritance into card contents while leaving the animated rail's
clock intact. Three rotating repetitions across CSS/direct/boundary variants
balance every order slot. Retain this CSS-only candidate if it saves at
least 15% task time on rich content, stays within 10% of direct writes in
both workloads and does not worsen frames. The same inheritance contract
caveat applies; no public driver clock changes are proposed.


`node demo/bench/harness/measure.mjs --scenarios=casework-boundary --runs=3 --out=casework-boundary.json`

[`casework-boundary.json`](../results/casework-boundary.json), source
`8a724ca`, compares the three paths in every order slot. All 18 samples
received 307 progress changes across 0–1, 720 frames, 60fps and zero frames
above 25ms. No observed frame advantage distinguishes them.

| Content | CSS task ms | Direct task ms | Static-card boundary task ms |
| --- | ---: | ---: | ---: |
| Standard | 642 | 501 | 530 |
| Deep rich text | 651 | 572 | 681 |

**Do not adopt the CSS-only boundary.** It meets the standard-content gate,
but on rich text it is 4.6% more expensive than baseline and 19.1% more
expensive than direct writes. Its lower recalc (299→140ms) is insufficient:
script rises (90→141ms) and total task time rises. The experiment does not
establish why script varied; do not label this a proven JS regression caused
by the CSS rule.

Direct writes remain a candidate: standard-content savings repeat (20.0%
then 22.0%), but rich-content savings fall from 22.0% to 12.1%, below the
15% gate in this second series. Baseline rich samples range from 573 to
808ms despite equal progress/frame delivery. Do not silently adopt a public
clock inheritance boundary or add a new renderer API on this evidence.
Neither experimental variant is shipped in the component or core.

Next: run an identical-implementation A/A control to quantify run variance;
then isolate the actual active pin window (the full gallery currently spends
only 307 of 720 frames changing pin progress), retaining the full-page result
as a separate workload. Use the same visible content and record both update
cadence and total task time. Stop extending rail experiments if the added
complexity cannot clear that noise floor; profile another concrete bottleneck.


### CaseStudyRail A/A control

`node demo/bench/harness/measure.mjs --scenarios=casework-aa --runs=4 --out=casework-aa.json`

The two aliases load the same gallery URL, mount the same CSS-only baseline
with identical options and use the same HUD label. Only the result grouping
key differs. Four rotations balance their order. Standard and rich content
remain separate cells, with the same full-page scroll, viewport and cadence
audit. Compare paired task differences, medians and sample ranges; four runs
are a diagnostic control, not a statistical confidence interval. If either
cell's two identical medians differ by over 10%, do not promote a 12–22%
rail gain on this environment. Record the uncertainty and move to another
concrete bottleneck instead of tuning against noise.


[`casework-aa.json`](../results/casework-aa.json), source `bd73aa3`, has
16 identical-implementation executions. Standard medians were 824 and
842.5ms (2.2% apart); rich medians were 1007 and 995ms (1.2%). All samples
had 307 progress changes, 720 frames and no frames over 25ms. The predeclared
10% median gate passes, but individual standard pairs differed by −35.9%
to +23.8%; close medians do not prove that small gains are repeatable.

Next comparison isolates the active pin for all 12 seconds, retaining the
same real page and content. `--scenarios=casework-pin --runs=4` uses the
actual sticky offset and wrapper height, records its scroll endpoints and
balances order. Require complete forward/reverse progress delivery and at
least 20% median task savings in both content cells, with every paired run
favoring direct writes and no frame regression. This is a stronger candidate
gate, not a device-independent performance claim or permission to alter
public clock inheritance.


[`casework-pin.json`](../results/casework-pin.json), source `434b98d`,
records 16 active-pin executions. Every sample uses scroll endpoints
462.78125–2262.78125px and delivers 719 quantized progress changes over 720
frames. Minimum progress is below .001 and maximum is at least .999. All
samples deliver 60fps with zero frames over 25ms.

| Content | CSS task ms | Direct task ms | Task saving | CSS/direct recalc ms |
| --- | ---: | ---: | ---: | ---: |
| Standard | 1158.5 | 854 | 26.3% | 560 / 232.5 |
| Deep rich text | 1470 | 822.5 | 44.0% | 858.5 / 216 |

Every paired repetition favors direct writes. The predeclared active-window
gate passes. Script medians rise slightly; the saving comes from other CPU
work, particularly recalc. End heap is higher for direct (1.8–1.9MB versus
1.0–1.8MB); this is not a retained-memory comparison because GC was not
forced. Paint/raster/GPU presentation are not separately measured.

This establishes a scoped CPU candidate, not a default renderer change:
the prototype shadows the public pin clock on the rail. Shipped code must
preserve the existing inheritance contract; the prototype remains confined
to the benchmark. Do not relabel the stronger active-pin percentages as
full-page savings. Further rail benchmarking is lower priority than a
compatible integration or a separate confirmed runtime defect.

### Slider edge-glide regression

A separate real-browser reproduction found that five 200px slides inside a
300px rail tried to center the last slide at 750px, although the native
scroll range ends at 700px. With a 250ms glide, each engine attempted 12
out-of-range writes after reaching the edge, and the last `onScroll` still
reported `gliding:true` after the handle had stopped. At the starting edge,
WebKit could also round the final movement away and omit a scroll event.

The shared `goTo` path now clamps the destination to the logical scroll
range. Stopping an active glide queues one coalesced final measurement;
destroyed handles still schedule nothing. Browser regression checks count
out-of-range writes and verify completion at both edges in LTR, RTL and
vertical rails. A fitting rail is covered by a unit check that requires zero
animation frames. This removes observed useless writes; no new aggregate
CPU percentage is claimed for the slider fix.


The follow-up resize/removal reproduction started a 600ms glide toward
700px, then reduced the range to 300px after six frames. Chromium attempted
37 additional out-of-range writes; Firefox and WebKit attempted 36. The
existing ResizeObserver and child-list MutationObserver now retarget an
active glide through `goTo`; an empty rail stops and restores snap. There
are no new per-frame geometry reads or long-lived position caches. Checks
allow observer delivery, then require zero subsequent out-of-range writes
and a stopped final state for resize, removed destination and empty content.
They pass in all three engines, alongside the earlier edge/idle checks.


### Linked slider seek class-guard experiment

Run `node demo/bench/harness/slider-build.mjs` to freeze bundles from the
same v1.15.2 slider source; only the `stopGlide` class removal is guarded in
one. Both bundles load in every sample; the selected implementation varies.
The shipped core is unchanged. Browser checks cover 100 seeks (100→0 class
mutations), external class repair, real-glide interruption and destroy.

`node demo/bench/harness/measure.mjs --scenarios=slider-seek --runs=4 --out=slider-seek.json`

The 15/120-card linked sliders use the existing scroll driver and `seek()`,
with identical CSS transforms, content, precision and scroll path. The audit
counts delivered slider `onScroll` progress, not just upstream driver calls.
Four rotating repetitions balance order. Predeclared gate: retain the guard
only with at least 10% lower median task time in both cells, every paired run
favoring it and no material frame/cadence regression. Operation-count savings
alone do not establish CPU savings; keep an inconclusive guard benchmark-only
and move to a different bottleneck rather than adding geometry caches.


[`slider-seek.json`](../results/slider-seek.json), source `5b7a4c2`, contains
16 executions of the frozen 1.15.2 slider variants. The 15-card task medians
are 1115ms original and 1103.5ms guarded (1.0% less); one guarded repetition
is slower than its paired original. At 120 cards, medians are 2980.5 and
2535.5ms (14.9% less), with every pair favoring the guard. Large-slider recalc
medians are 1860→1616.5ms and script 465.5→405ms.

The predeclared gate fails in the small workload. **Do not adopt this as a
general core optimization from this experiment.** The 100→0 class mutations
remain a confirmed operation-count improvement and the large-workload result
is useful evidence, but neither makes the small gain consistent. Both
variants have occasional missed frames: 15-card delivery is 719–720 runner
frames / 717–718 slider progress changes; 120-card delivery is 717–720 /
715–718. Keep the individual samples, including those misses. There is no
established visible-fluidity gain or physical-device result.

No runtime or public API changed; the guarded implementation stays in the
benchmark fixture. Next hypothesis: measure the cost of publishing unused
slider clocks in a plain carousel, with identical non-clock-dependent CSS
in both variants. Prototype output suppression only in the benchmark first;
any future opt-in must preserve current defaults and inherited clocks for
existing consumers. Do not add a geometry cache or silently skip public
outputs based on guessed CSS usage.


### Unused slider outputs, plain carousel

`node demo/bench/harness/slider-build.mjs`

`node demo/bench/harness/measure.mjs --scenarios=slider-outputs --runs=4 --out=slider-outputs.json`

A third frozen variant omits only the writes of `--sd`, `--sv-progress` and
`--sv-slide`. It retains fresh geometry, classes, numeric state and callbacks;
it does not include the previous class-removal guard. Both compared variants
use the same plain CSS, which does not consume those clocks. The animated
scale rule is confined to the separate effects mode; suppression is rejected
there. All bundles load in every sample. No shipped API/default changes.

Cross-browser checks compare complete states/callbacks, active classes,
computed scale/color and scroll geometry through forward/reverse samples at
15 and 120 cards; only the inline output variables may differ. Four rotating
repetitions balance order. Predeclared gate: at least 20% lower median task
time for the 120-card workload, every paired large run favoring suppression,
no more than 5% median regression for 15 cards, and no material frame/cadence
regression. A successful frozen-source experiment still needs validation of
an actual opt-in implementation before adoption; default consumers must keep
their existing inherited variables.


[`slider-outputs.json`](../results/slider-outputs.json), source `cdb7ed9`,
contains 16 frozen-source executions. Task medians fall 1145.5→712.5ms
(37.8%) at 15 cards and 2764.5→1287ms (53.4%) at 120. Every pair favors
suppression. Recalc falls 373→3ms and 1512.5→24.5ms. Large-workload script
rises 652→708ms: the saving is total CPU, not universally lower JS time.
All samples deliver 718 slider updates / 720 frames at 60fps. End heap is
higher without outputs (roughly 1.9–2MB); no forced-GC retention claim.

The prototype passes the predeclared gate. Next validate an actual
`cssVars:false` option in core/useSlider/Slider, with default true. It skips
future writes of the three animation outputs; classes, callbacks, snap and
authored/existing inline values remain intact. Reuse the same two workloads
and gate for that implementation before adoption. Defaults must continue
emitting inherited outputs; no automatic CSS-usage detection.


`node demo/bench/harness/measure.mjs --scenarios=slider-api --runs=4 --out=slider-api.json`

This comparison calls the actual built core slider in both variants, once
with its default and once with `cssVars:false`; it does not substitute the
frozen implementation. The earlier bundles remain pinned to v1.15.2 in
`slider-build.mjs` so those prototypes can still be reproduced independently.
The same predeclared gate and plain-carousel workloads apply. Unit coverage
also checks existing inline values, callback/class behavior, React prop
consumption and changing the option on the same mounted rail.

[`slider-api.json`](../results/slider-api.json), clean source `6c0299c`,
records 16 actual-API executions in desktop headless Chrome. Median task
time falls 1145→615ms (46.3%) for 15 cards and 2784.5→1288ms (53.7%) for
120. Every paired run favors opting out. Recalc falls 388→2.5ms and
1553→23.5ms; large-workload script rises 656→700ms. All samples deliver
718 progress changes / 720 frames, 60fps and zero frames over 25ms.

The gate passes: retain the explicit option, with default behavior unchanged.
The 15-card opt-out includes one unusually low 102ms sample (others 641,
589 and 797ms); it remains in the data. Excluding it as a sensitivity check
would give 641ms, still 44.0% below the original median. End heap is higher
with opt-out (1.9–2MB versus 1.4–1.5MB); these samples do not establish
retained memory, paint/raster cost or physical-phone performance. CPU
headroom improved; visible fluidity did not. The option was unreleased in
this measurement snapshot; the published 1.15.2 package was unchanged.

Validation: 296 unit tests, React 18 typecheck and 98 targeted tests,
Chromium/Firefox/WebKit gallery checks (including both output modes), and
the full progressive-enhancement/installed-section invariant suite pass.

### Plain slider goTo workload

`node demo/bench/harness/measure.mjs --scenarios=slider-glide --runs=4 --out=slider-glide.json`

Compare the same actual slider with default outputs and `cssVars:false`,
15/120 cards, plain CSS, native snap, and no page-scroll driver. Twelve
commands run one second apart: slides 2,3,4,5,6,7,6,5,4,3,2,0, each using
the default 600ms glide. The remaining time is idle. The shared 12-second
runner supplies the clock/frame accounting; startup remains separate.
Audit every command's settled position and full state/callback. Reject a
run that skips a command or fails to settle. Three-browser checks compare
forward/reverse destinations and rendering with both output modes.

Predeclared scope gate: report a material benefit for this workload only
with at least 20% lower median task time at both sizes, all paired runs
favoring opt-out, matching settled trajectories and no material frame
regression. This is an API-driven carousel, not a physical swipe or phone
measurement; do not generalize the continuous-seek percentages to it.

Consumer audit: the gallery coverflow (`scripts/fx-data.mjs`) and the demo's
main carousel, vertical thumbs, wheel, window gallery and pinned carousel
all consume `--sd`. Keep their outputs enabled. The plain React slider
snippet contains an opaque user-supplied `Card`; do not assume that child
ignores the clocks or silently opt it out. No gallery consumer changes.

[`slider-glide.json`](../results/slider-glide.json), clean source `5a54861`,
contains 16 executions. Task medians fall 508.5→323.5ms (36.4%) for 15
cards and 1319→603.5ms (54.2%) for 120. All four pairs at each size favor
opt-out. Recalc falls 168→6ms and 680→6ms; large-workload script rises
309→324ms. Every sample has 720 frames, 60fps and zero frames over 25ms.
The small carousel delivers 298–302 quantized progress changes; the long
one delivers 242 in every run because the same pixel movement covers a
smaller fraction of its total range. Do not compare those counts as FPS.

All twelve settled destinations, states and callbacks match exactly across
all eight runs at each size. The local path is identical at both sizes:
182,418,654,890,1126,1362,1126,890,654,418,182,0px. The scope gate passes;
unused outputs also cost materially in this discrete goTo workload. This
does not prove touch-gesture, paint/GPU or physical-device gains. End heap
is 1.6→1.5MB for 15 cards and 1.15→1.8MB for 120; no forced-GC retained
memory claim. Runtime code and public defaults did not change this round.

Validation: the shared runner's three unit cases preserve page/pin paths,
long frames and start/end accounting; its custom driver never also scrolls
the page. The full Chromium/Firefox/WebKit gallery matrix passes, including
forward/reverse goTo parity with both output settings. Next distinct check:
retained memory and idle work after repeated slider mount/destroy cycles;
do not infer a leak from an end-of-run heap sample or repeat these CPU A/Bs.

### Slider lifecycle retention and idle probe

`node demo/bench/harness/slider-lifecycle.mjs`

Three rotated repetitions compare DOM-only controls and actual sliders with
CSS outputs on/off. Each fresh browser context warms up 20 cycles, then
runs four batches of 25 mount/destroy cycles with 120 slides. Teardown
covers idle, active glide, pending wheel settle, active mouse drag and drag
release. These synthetic events test cleanup, not physical gesture speed.
After each batch, drain timer windows, collect garbage through CDP in
separate jobs and count WeakRefs to rails/handles. Drop the probe's WeakRefs
and collect again before recording heap, DOM nodes and listener counts.
Record pending/executed slider rAF callbacks and callbacks after destroy;
the probe's own waits bypass the frame counter.

Gate: zero live weak targets, pending frames, idle frames and callbacks
after destruction in every non-retaining checkpoint. A positive control
keeps five destroyed rails/handles alive on purpose and must detect all ten
objects. Heap bytes alone do not establish a leak: inspect post-warmup
trends and the DOM-only control. This is a desktop Chrome cleanup probe,
not a heap ranking, React lifecycle test or cross-device memory guarantee.

[`slider-lifecycle.json`](../results/slider-lifecycle.json), clean source
`7da7d97`, passes all checkpoints in Chrome 152. Across six slider contexts
(three per output mode), 600 measured cycles plus 120 warm-up cycles leave
zero live rail/handle targets, pending/idle frames or post-destroy callbacks.
DOM nodes remain 8 and listeners 1, matching each context's baseline and
the three DOM-only controls. The positive control detects all ten retained
objects, so the weak-target check is not vacuously passing.

Post-GC heap plateaus by cycle 50: 873620 bytes with outputs and
873412–873436 without, unchanged through cycles 75 and 100. DOM-only
controls plateau at 766444 bytes by cycle 25. The roughly 13KB increase
after slider warm-up stops growing; these data show no accumulating
rail/handle retention. The larger uncollected opt-out heap in earlier CPU
benchmarks is not evidence of a leak. No runtime change is justified by
this probe; React teardown and application-held references remain outside
its scope.

### React output-switch teardown gate

The existing `test/react.test.mjs` suite now mounts the actual Slider under
StrictMode with autoplay, alternates explicit/default CSS outputs while a
glide or mouse drag is active, and unmounts during a glide. The existing
DOM stubs gain local observer/timer/listener accounting for this test only.
There is one autoplay interval and three active observers while mounted;
reattachment cancels old work. Unmount leaves no counted observers,
intervals, frame requests, focus/input listeners or live external ref. A
previously saved imperative facade cannot schedule work afterward.

This passes in React 18 and 19 (99 React-18 targeted checks, 298 full unit
tests). It verifies resource ownership, not browser heap retention. No
additional runtime correction was needed beyond the validated `cssVars`
option prepared for 1.16.0; the core retention probe above remains the
separate evidence for collected rails/handles.

### 1.16.0 publication receipt

Published 2026-09-09 from tag `v1.16.0`, source `6910682`, through
[release run 34337976966](https://github.com/aduptive/scrollvars/actions/runs/34337976966).
Every gate passed, including generated-file consistency, unit tests,
installed-section invariants, Chromium/Firefox/WebKit and tarball imports.
The npm registry returned version 1.16.0 and integrity
`sha512-9IrCkpe7xm7uG76UROZn0T0CkoYlzjDWiFBxk5TFmR66H7ZDOb3OEW3WgsfOQQwfEu0qQiT7xbgmWRRrwZ/47Q==`.

Demo deployment `5f308459-4aa2-4de8-bd71-1bdef35a654d`:
https://scrollvars-gns35022b-aduptives-projects.vercel.app.
Both public aliases were verified against that ID; the secondary redirects
to scrollvars.dev. Public docs show v1.16.0 and the public `/fx/sv.js` hash
matches the source bundle, `6dfad9dc399c4df5010345ac026a1711e1597b0cd963431afa666cd345ec91ae`.
The option previously described as unreleased is now available; no default
consumer was opted out and no experimental rail/class guard was shipped.

### Empty-driver and shared-root audit (1.16.0)

`node --test test/driver.test.mjs` passes all 41 cases. Two existing cases
now check the previously unasserted operation counts: after release and
draining any already-queued frame, 100 scroll/resize event pairs schedule
zero frames with page outputs disabled, make no released-element writes
and leave document outputs absent. Re-enabling page outputs still schedules
one frame without trackers. Two entries sharing a custom root read that
root's rect once per frame, then read it fresh on the next frame. Both
behaviors already existed; no runtime change or CPU-speed claim follows.

A suspected rootMargin test mismatch was also rejected by a browser probe.
An implicit-root observer with `rootMargin:'100% 0px 100% 0px'` produced:

| viewport | target top | root bounds top / bottom | intersecting |
|---|---|---|---|
| 1200×600 | 1500px | −600 / 1200px | false |
| 600×1200 | 2000px | −1200 / 2400px | true |

Installed Chromium, Firefox and WebKit agreed in all six cases (20×20px
absolute targets, fresh pages). This matches the existing fixture's height
calculation. The [specification discussion](https://github.com/w3c/IntersectionObserver/issues/391)
records the historical width/height ambiguity; do not rewrite the fixture
or recreate the culler on resize from a remembered rule that disagrees
with the tested engines. This probe is not a historical-browser guarantee.


### Main comparison refreshed for 1.16.0

`node measure.mjs --scenarios=main --runs=4 --out=main-current.json`
records the current main-only snapshot without replacing the older deep-DOM
and gallery measurements in `latest.json`. `scripts/bench-tables.mjs` uses
whichever main snapshot is newer; a later full run supersedes this refresh.
Each displayed group retains its own date/version and raw source link.

The September 9 run from clean source `e393f56` includes 20 executions,
rotating engine order. Median total task: ScrollVars defaults 4144.5ms,
page outputs off 1872ms, GSAP idiomatic 1800ms, batched GSAP 1669ms,
Framer 2111.5ms. All except the default ScrollVars row delivered median
60fps (default 59.6fps). ScrollVars local is 12.2% above batched GSAP,
4% above idiomatic GSAP and 11.3% below Framer in total task time.
The default remains 2.48 times batched GSAP's total task cost.

This does not establish a general speedup since 1.15.0: the local median
was 1743ms then, and environment/run variation prevents attributing the
new 1872ms to a regression. The published slider savings concern different
workloads. Document-wide inherited outputs remain the primary measured
weakness; changing their default would break existing consumers.
The summary tables now lead with total task CPU and FPS, keeping script,
style, memory and both output modes visible. Total task is CDP TaskDuration,
not the sum of displayed subcategories or a GPU/device measurement.

### Reentrant page-output enable (shipped in 1.16.1)

Confirmed against 1.16.0: with outputs disabled at the read phase, enabling
them inside a tracking callback published `--sv-page: 1.0000` at 50% scroll.
The frame used a placeholder span of 1 because it had not read document
height. The driver now marks that span unmeasured and skips page writes
until the frame already scheduled by `setPageOutputs(true)` reads it.
Disabling inside a callback still suppresses that frame immediately.

The regression test fails before the fix and passes afterward for
`onLive`, `onTravel`, `onPin` and `onScene`, including the reverse toggle.
It checks the intermediate frame, correct first published value and read
ordering. All 300 unit tests pass. A real-browser probe at viewport
800×1000, document height 3000 and scrollY 1000 records only `0.5000`
when enabling from `onTravel` in Chromium, Firefox and WebKit.
No additional geometry read, public default or variable inheritance change;
this is correctness evidence, not a new CPU benchmark or npm release.

### Repeated page-output enable at rest (shipped in 1.16.1)

Confirmed against source `45c791b`: calling `setPageOutputs(true)` from
`onTravel` sustained all 120 frames of a bounded unit probe without any
scroll input. The setter always scheduled another frame, even though the
setting was already true. A single guard now skips repeated enabling;
disabling still clears outputs, and a real false-to-true transition still
schedules the measured frame. The setting is not a refresh API.

The permanent test covers both `onTravel` and `onPin`, the re-enable path
and a later scroll event. All 301 unit tests pass. Browser probes compare
the bundled baseline source with the candidate on a stationary 3000px
document at viewport 800×1000. After 250ms settling, a further 250ms window
records callbacks/element rect reads of 15/15 in Chromium, 16/16 in Firefox
and 15/15 in WebKit for the baseline; every candidate records 0/0. Later
scroll input resumes callbacks in both versions and all three engines.
These counts prove removal of the idle loop in this callback pattern;
they do not quantify CPU savings or alter the published scroll benchmark.

### 1.16.1 publication receipt

Published 2026-09-09 from tag `v1.16.1`, source `a09a245`, through
[release run 34361573218](https://github.com/aduptive/scrollvars/actions/runs/34361573218).
Local gates passed: 301 unit tests, 99 React-18 checks and type checking,
installed-section integration and the Chromium/Firefox/WebKit suite.
CI repeated its release gates and passed the tarball installation/import
check before publishing with provenance. The two probes above are now
released; no defaults or public variable inheritance changed.

The registry's latest version is 1.16.1. The downloaded tarball's digest
matches its published integrity:
`sha512-I1soyioGMQ7VgDJ7MqaeeqWs0+DwLNlgnYHFWKP8wkqmwefqox7ysswJ9b9Qw3dtj2ohAVcGUDVO00Qy5DzODg==`.

Deployment `d32dfbe9-9e7b-4469-9d24-9e97f8b94e3d`:
https://scrollvars-6pz4mklpo-aduptives-projects.vercel.app.
Both aliases were verified against that ID, with the secondary redirecting
to scrollvars.dev. Public docs show v1.16.1; the public `/fx/sv.js` matches
the source hash `4588edad8fd62b301567e8dbf1ed405d1c17fd3a3e232b57e7aba60a93389154`.
The main benchmark still identifies its measured package as 1.16.0.


### Main demo page-output experiment

`node measure.mjs --scenarios=home --runs=4 --out=home-outputs.json`
uses the complete homepage at 1400×900 and the shared 12-second forward /
reverse scroll path. Fresh contexts use the same seeded Math.random for
procedural content. Both load the same HTML; after load and font readiness,
the harness sets page outputs on or off, then settles two frames before
the timed workload. Startup includes this configuration and is separate;
this experiment measures steady scrolling, not a pre-boot startup saving.
The runner records the page source hash, actual scroll range and frame tails.

The source audit finds no --sv-page/--sv-v consumers in the homepage;
register() forwards local travel/pin/scene callbacks and the HUD reads local
clocks. Before changing its boot wiring, require at least 15% lower median
TaskDuration with every rotated pair favorable, no material frame regression,
and browser checks of local clocks, HUD, pins, no-JS and reduced motion.
Keep the library default and main-900 benchmark controls unchanged.


#### Result: adopt the homepage opt-out

[`home-outputs.json`](../results/home-outputs.json), clean source `af8fabf`,
records four runs per mode, alternating first position (eight executions).
All runs traverse the same 0–82046px range. Median TaskDuration falls
5039.5→1911.5ms (**62.1%**); every pair favors outputs off. Style recalc
falls 3776.5→492.5ms. Script rises 183→260ms and layout 31→48.5ms, so this
is a total-work saving, not a reduction in every submetric. Median FPS
rises 59.25→60; slow-frame counts are [2,2,4,3] with outputs and [0,1,0,0]
without. This full-page synthetic sweep is not a physical-device guarantee
or the main-900 comparison, which remains unchanged.

The homepage generator now emits `SV.setPageOutputs(false)` before its
first registration. Chromium, Firefox and WebKit check equal local pin /
travel values, rail geometry and HUD with outputs on/off at 25%, 75% and
100% of the rail; the last card fits and reduced motion still returns the
rail to its static transform. The full existing browser matrix passes.
The 27 generator/runner checks pass; desktop rendering and mobile horizontal
scrolling of the updated results table were inspected. Homepage and bench
now share the same snapshot selector; the old partial CPU sum is replaced
by TaskDuration/FPS with date, both modes and all five engine rows.

The no-JS audit found an independent pre-existing demo defect: 18 section
headings under `section.demo.sv` have opacity 0 in both baseline and new
HTML because the page's custom entrance CSS lacks the `.sv-on` guard.
The hero heading stays visible. The opt-out does not cause this; a separate
fallback correction is still needed. Do not describe the entire homepage
as having passed a no-JS visibility gate. The shipped preset styles and fx
fallback tests are separate from this custom homepage CSS.

#### Follow-up: homepage static fallback corrected

The homepage test first failed against the unchanged page: entrance headings
and descriptions inherited opacity 0. Its authored CSS now has a shared
`html:not(.sv-on)` fallback: scenes return to flow, curtains uncover copy,
galleries show every card, the map and product-tour panels form readable
lists, and the CSS 3D card shows both faces. Canvas-only stages and inactive
controls are omitted; a noscript notice explains the static preview.
Five native carousels have named, focusable regions; the page-driven rail
restores native horizontal scrolling and the wheel keeps its vertical axis.

Chromium, Firefox and WebKit pass at 1400px and 390px with JavaScript disabled.
The check inspects ancestor opacity and real text rectangles/hit targets after
scrolling, catching occlusion and clipping as well as hidden text. Keyboard
arrows move each native carousel and its final card remains reachable.
WebKit needs an initial arrow and a settled frame after programmatic focus;
a bare overflow div reproduces this with JS enabled and disabled. The test
sends a second arrow after 100ms instead of adding page-side keyboard code.
Mobile screenshots of the rail, tour and pizza gallery were also inspected.

The existing full browser checks pass in all three engines, including the
homepage's animated pin/travel/HUD/rail endpoint and reduced-motion rail.
The build/sync and 30 generator/benchmark checks pass. This changes demo CSS
and markup only; runtime bundles, defaults and measured benchmark snapshots
stay unchanged. No new CPU improvement is claimed and no npm release is needed.

Separate pending finding: the homepage map's existing reduced-motion rule
sets height auto but leaves `contain: strict`. A Chromium mobile probe with
JS enabled and reduced motion reports a 0px stage containing a 746px world.
The no-JS fallback removes containment, but the JS-enabled reduced-motion
path still needs its own regression test and correction. Audit the other
custom homepage reduced-motion scenes in that next round; the fx gates do
not cover them.

Published from `f190293` to
https://scrollvars-i2wga8d6u-aduptives-projects.vercel.app,
deployment `50472513-c1ae-4846-b509-acc51e7f5b1c`. Both aliases were verified.
Public HTML matches the local source byte-for-byte; `/fx/sv.js` retains
hash `4588edad8fd62b301567e8dbf1ed405d1c17fd3a3e232b57e7aba60a93389154`.
A public mobile Chromium check with JS disabled confirms visible section
headings, a static rail and removed map containment. Package stays 1.16.1.

### Main-900 style-cost investigation

Priority changed back to CPU/style recalc at the user's request. The
homepage reduced-motion finding above is queued, not the performance task.
`main-style.js` mounts diagnostic variants on the existing 900-box page,
using the same driver, viewport, positions, speeds, 12-second path and
four-decimal travel values. Every variant reattaches the same sections and
records callbacks/progress changes. Geometry/opacity and inherited page
clocks are checked before the timed workload; setup remains separate.
No package renderer or default is changed.

Ranked hypotheses: typed inherited global properties might avoid unnecessary
style work; direct local translate/opacity writes might avoid variable
substitution; native content-visibility might skip offscreen style work.
The first screen (`--scenarios=main-style --runs=2`,
[`main-style-screen.json`](../results/main-style-screen.json), source files
captured in `3d51f9f`) produced these medians, in milliseconds:

| variant | TaskDuration | Style recalc |
|---|---:|---:|
| inherited CSS, globals on | 4335.5 | 3452 |
| typed globals, still inherited | 4252.5 | 3331.5 |
| direct output, globals on | 2595.5 | 1681 |
| CSS + content-visibility:auto, globals on | 2100.5 | 1001.5 |
| inherited CSS, globals off | 1949 | 427.5 |
| direct output, globals off | 1496 | 197 |

Two repetitions are screening, not a release claim. Typed globals show no
material benefit and would also change unset/fallback semantics, so reject
that route. Content-visibility is a layout-dependent authoring option,
not safe to apply to arbitrary pinned/sticky/fixed content. Its result must
not be presented as a general engine improvement or used exclusively on
ScrollVars to manufacture a competitive advantage.

The confirmation uses `--scenarios=main-style-confirm --runs=4`: CSS/direct
with globals on/off, GSAP batched and Framer in the same rotating batch.
Unlike the screening direct variant, direct-clocks also keeps the public
`--sv-t` output alongside the explicit renderer; only the consumption path
changes. The fast `node main-style-check.mjs` gate covers forward/reverse,
desktop/mobile resize, transforms, opacity and clocks in all three engines.
Require at least 15% lower median total task CPU in both matched modes,
each repetition favorable, no material frame-delivery regression and
comparable animation progress delivery. Preserve all raw runs. If it passes,
this establishes a renderer candidate, not an automatic rewrite of arbitrary
user CSS; real preset semantics and lifecycle still gate adoption.

Confirmation (`main-style-confirm.json`, clean source `3e62cbe`, four runs
per variant, 24 executions): keeping all measured clocks, direct rendering
reduces median task CPU 4128.5→2625.5ms (36.4%) with globals on; all four
repetitions favor it. Style recalc falls 3272→1666.5ms. With globals off,
task CPU falls only 1696→1612ms (5.0%), with one unfavorable repetition;
style recalc falls 368.5→225.5ms. The predeclared two-mode adoption gate
FAILS. Do not ship this as a universal fast path. In that same batch GSAP
batched records 1588ms task/171.5ms recalc, Framer 1855ms/77.5ms. The direct
globals-off prototype is close in total CPU, but still pays more style work.
All optimized runs report 60fps; the ordinary globals-on median is 59.9fps.
Geometry/clock gates passed in Chromium, Firefox and WebKit at two widths;
untimed checks wait 100ms after programmatic scroll because Firefox's async
scroll delivery also caused transient mismatches in the unmodified baseline.

Next hypothesis: paused native Web Animations driven by the same `onTravel`
may reduce style writes to one currentTime update per box. Test it against
CSS and direct output with the same clocks and both global modes; reject
unless total CPU improves without lost progress/geometry or excessive setup
cost. This remains an experiment, not a dependency or a runtime API.

Native-animation screen (`main-style-waapi.json`, clean source `7dc5df2`,
two runs per mode, 12 executions) rejects that route for this workload:
with globals on, CSS/direct/native task medians are 4316/2703.5/4494ms and
style recalc 3345/1690/3483.5ms. With globals off they are
1643/1357.5/1623.5ms task and 357.5/190.5/463.5ms recalc. Native animations
do not beat direct writes and increase style work even with globals off.
All variants preserve the 0–42600px path. Optimized direct runs deliver
60fps, no >25ms frames, and 1434–1435 progress changes; native globals-on
runs have 1425/1433 changes and 2/1 slow frames. The native experiment also
passes the cross-browser geometry/clock gate and cancels its 900 animations
on teardown, so this is a cost finding rather than an obvious missing-output
failure. Startup metrics include the untimed geometry preflight for these
diagnostic variants; do not compare them as clean startup benchmarks with
the competitor pages, which do not run that preflight.

The two-run direct globals-off improvement in this last batch (17.4%) does
not supersede the four-run confirmation's 5% and unfavorable repetition.
Retain both; do not cherry-pick the better batch or call the adoption gate
passed. The default/globals-on direct reduction is repeatable across batches,
but the package has not changed. All clocks/renderer code is experimental.

Next performance task: confirm the existing callback-only path (`view:false`,
`onTravel`, no redundant `travel:true`) against CSS and direct-with-clock
using both the main-900 and deep-DOM workloads. The first screen's 23% saving
without globals only had two runs and is not sufficient. Keep matched
geometry, progress delivery, full scroll range, raw runs and randomized or
balanced order. This measures the cost of publishing an unused local clock
separately from the cost of rendering. If it holds, validate a concrete
opt-in effect using the existing callback API (responsive dimensions,
authored styles, reduced motion, release/retrack and no-JS) before adding
an API or changing any preset. Do not silently suppress clocks used by CSS,
apply containment to arbitrary layouts, or change global defaults. The main
published benchmark and changelog stay unchanged until a runtime change is
actually adopted and measured.

#### Callback-only confirmation protocol

`node measure.mjs --scenarios=main-style-callback --runs=6 --out=main-style-callback.json`
compares CSS, direct-with-clock and callback-only direct output with global
outputs disabled in all three. Workloads: 60×15 plain boxes (900), then
30×5 boxes with 20 and 50 text descendants per box. Each uses the same
12-second forward/reverse path within its profile. Six repetitions cover
all six engine permutations, balancing positions and within-run predecessor
pairs; the raw file records the actual measurement order. No concurrent
browser tests or heavy work may run during measurement.

The `--callback` mode of `main-style-check.mjs` checks plain and deep DOM
at two viewport widths in Chromium, Firefox and WebKit, including absence
of unused clocks and matching transform/opacity. Geometry preflight stays
outside the measurement; startup contains that diagnostic work.

Predeclared promotion gate: callback-only must lower median total task CPU
by at least 15% versus CSS in all three profiles, every matched repetition
must favor it, and frame/progress delivery must not materially regress.
The middle variant isolates the cost of retaining an unused local clock;
report that difference separately. Passing permits validation of a concrete
opt-in effect, not a blanket renderer change. Failure means recording the
limit and choosing a different hypothesis, without lowering the gate.

Result (`main-style-callback.json`, clean source `1c03e6b`, 54 executions):

| profile | CSS task / recalc | direct + clock task / recalc | callback-only task / recalc |
|---|---:|---:|---:|
| 900 plain boxes | 1784.5 / 377.5 | 1574 / 217 | 1603 / 203.5 |
| 150 boxes, 20 text descendants each | 1636.5 / 526 | 1597 / 460.5 | 1368 / 189 |
| 150 boxes, 50 text descendants each | 1987 / 840.5 | 1890 / 744 | 1557.5 / 242.5 |

Milliseconds accumulated over 12 seconds; medians of six balanced runs.
Callback-only saves 10.2%, 16.4% and 21.6% task time versus CSS, and 46.1%,
64.1% and 71.1% style recalc. The all-profile gate FAILS: the plain profile
falls below 15% and one matched pair is unfavorable. Both deep profiles
favor callback-only in all six pairs. Keeping an unused local clock almost
erases the direct renderer's benefit in the deep profiles, but removing it
does not establish an improvement over direct-with-clock on plain boxes.
This supports selective avoidance of inherited outputs on large subtrees,
not a universal new renderer API. Keep the existing callbacks as the opt-in
mechanism pending a separate concrete effect gate.

Next independent hypothesis: the main fixture animates individual `translate`
but hints `will-change: transform, opacity`, while the competitor uses a
transform shorthand. `--scenarios=main-style-css` compares the unchanged CSS,
the matching `will-change: translate, opacity` hint, and a CSS-only
`transform: translate3d(...)` formula. All retain `travel:true`, the same
variables/values/appearance, globals off and original DOM. The `--css` fast
gate checks geometry, opacity, clocks, reverse and resize in all engines.
Screen two runs on main-900 and deep-50. Only consider a longer confirmation
if both show at least 15% lower task time without worse frame delivery;
do not assume a compositing hint is a fix without measurement.

The screen (`main-style-css.json`, clean source `d38ed4b`, 12 executions)
does not support either change. Main CSS/hint/transform task medians are
1754/1911.5/1663.5ms, with recalc 392/450/401ms. Deep-50 medians are
1891.5/1886/1852ms task, with recalc 780.5/822.5/786.5ms. The shorthand's
5.2%/2.1% task reductions miss the 15% screen gate; the matching hint raises
main task time and neither variant lowers median recalc. Keep the original
CSS. Cross-browser geometry checks passed; no rendering difference explains
away the negative result.

Next step: capture a separate diagnostic trace of ordinary CSS with globals
on/off and direct output, counting style-update scope and looking at where
main-thread task time goes. Use the same path and actual outputs. Trace
instrumentation must not contaminate the ordinary performance samples.
Inspect available CDP thread-time metrics as additional evidence about the
large timing spread; do not silently replace the historical TaskDuration
definition or compare different time domains. The local devtools-protocol
types expose Performance.enable timeDomain = timeTicks/threadTicks. Verify
what the installed browser actually reports before relying on it.
The target is a falsifiable new optimization of inherited-style work, not
another repetition of the failed renderer/hint/property/WAAPI screens.

#### The document-wide outputs, measured directly (`globals-cost.json`)

The renderer, hint, property and WAAPI screens all optimized inside the
`-off` configuration and treated globals-on as a control. That inverted the
question: the control condition was the finding. `globals-cost.mjs` measures
the same page and the same 12-second path in three variants: `on` (the
shipped default), `off` (`setPageOutputs(false)`), and `noinherit`, which
writes `--sv-page` and `--sv-v` exactly as `on` does but registers both with
`inherits: false`. The third variant is the discriminator: identical writes,
no subtree invalidation. Every run asserts the two properties really are
present on `<html>` (or absent in `off`) and samples a box's computed
`translate`/`opacity` at a fixed scroll position.

| profile | on task / recalc | off task / recalc | noinherit task / recalc |
|---|---:|---:|---:|
| 900 plain boxes (4 runs) | 4071.5 / 3249 | 1309.5 / 269 | 1243 / 267.5 |
| 50 boxes (3 runs) | 2047 / 1453 | 1107 / 276 | 1011 / 270 |
| 150 boxes, 50 text descendants (3 runs) | 1920 / 1222 | 1018 / 250 | 1012 / 266 |

Milliseconds over 12 seconds, medians, balanced order, Chrome 152.0.7977.85.
`noinherit` tracks `off` in all three profiles while writing both properties
every frame, so the cost is the inherited invalidation, not the write, the
velocity timer or the string formatting. The recalculation COUNT is the same
in all three (708 to 720): the same number of style updates, each traversing
the whole document instead of the animated elements. Sampled
`translate`/`opacity` are byte-identical across variants, so no variant wins
by rendering less.

Against the competitor numbers already recorded in `main-style-confirm.json`
(4 runs, same page): gsap-batched 1588ms task / 171.5ms recalc and framer
1855ms / 77.5ms, versus 4128.5ms / 3272ms for the shipped default and
1696ms / 368.5ms with the outputs off. The default is 2.6x GSAP's total task
time; without the two document-wide writes the same engine is within 7% of
GSAP and ahead of framer-motion. That gap, not the renderer, is what a
reviewer measures.

Nothing in this repository consumes either property: `grep` for
`var(--sv-page` and `var(--sv-v)` across `styles/`, `demo/`, `src/`, the
gallery and the docs returns nothing. Every page pays document-wide
invalidation on every scroll frame for two variables none of the library's
own presets or demos read.

Next step is a runtime change, not another screen: publish the page outputs
only when something can consume them. Detect the literal property names in
the document's own stylesheets at boot, treat any unreadable (cross-origin)
sheet as a consumer so the default fails safe, re-check when stylesheets
change, and keep `setPageOutputs(true)` as the explicit override for a JS
reader that CSS cannot reveal. That preserves the documented contract for
pages that use the variables and removes the cost for pages that do not.
Gate it on the published benchmark: the main-900 task median must fall to
within measurement noise of the `off` variant with the outputs suppressed
and must not move when a stylesheet does reference them.

#### Adopted, and what it cost the competitor gap (`main-after-autodetect.json`)

The runtime change landed on `perf/page-outputs-cost`: the driver asks the
document, on the first frame that could publish, whether anything can read the
two variables, and stays silent when nothing can. `demo/bench/scrollvars.html`
no longer calls `setPageOutputs(true)` on the default path, because a
benchmark page that configures the library measures the configuration rather
than the library, which is how five screens came to be run inside the very
setting that was the cost.

Same page, same path, four runs:

| engine | script | recalc | task | heap |
|---|---:|---:|---:|---:|
| scrollvars | 83ms | 322ms | 1543.5ms | 1.1MB |
| scrollvars-local | 80ms | 307ms | 1481ms | 1.0MB |
| gsap | 326.5ms | 124ms | 1394.5ms | 6.15MB |
| gsap-batched | 230.5ms | 139.5ms | 1374.5ms | 6.7MB |
| framer-motion | 917ms | 63ms | 1820.5ms | 10.6MB |

1543.5ms against 4128.5ms before, so 1.12x gsap-batched instead of 2.6x, and
0.85x framer-motion. The remaining gap is style recalculation (322ms against
139.5ms), which is what a library that writes custom properties and lets CSS
animate pays for the privilege; script time is 2.8x to 11x lower and heap is
6x to 10x lower. That is the honest shape of the trade, and it is a shape
worth publishing rather than the one the old default produced.

An adversarial review of the diff then found the same class of bug the change
exists to avoid, in a place the first fix had not reached: the inline-style
selector matches a substring, `--sv-view` matched `--sv-v`, and the driver
writes `--sv-view` inline on every tracked element, so every rescan after the
first frame said yes on every page. The invariant that should have caught it
could not: "a late stylesheet turns publishing back on" would have passed with
no consumer in that stylesheet at all. Twelve invariants now, including a late
stylesheet that reads nothing and must stay silent.

Remaining performance work, in the order the numbers justify: the style
recalculation gap itself (322ms against GSAP's 139.5ms on the same workload)
is now the largest single line, and it is the cost of writing `--sv-t` on 900
elements. The callback-only screen already measured 46 to 71 percent less
recalculation on deep DOM by not publishing an unread local clock, which is
the same shape of finding one level down. That is the next hypothesis worth a
protocol, and it should be measured against this new baseline rather than the
old one.

The stamped bench tables in README and AGENTS still carry the old numbers.
Regenerating them needs a full `measure.mjs` run (main, deep, gallery) on a
quiet machine.

#### Write precision: rejected (`precision-cost.json`)

Hypothesis: the driver writes every clock with `toFixed(4)`, so the value
changes on nearly every frame, and each change invalidates. Fewer decimals
should make many frames write the same string, which does not dirty style.
`precision-cost.mjs` wraps `setProperty` before boot and rounds every `--sv-*`
number the engine writes, keeping the engine's own call so only the browser's
handling of an unchanged value is measured. Main-900, three balanced runs:

| variant | task | recalc | recalc count |
|---|---:|---:|---:|
| four decimals (shipped) | 1431ms | 298ms | 719 |
| three decimals | 1544ms | 316ms | 719 |
| two decimals | 1432ms | 294ms | 719 |

No effect, and the reasoning was wrong twice over. The recalculation count is
one per frame, not one per element, so it was never going to move; and at a
normal scroll speed the progress of each box changes by more than 0.01 per
frame anyway, so even two decimals produces a different string almost every
time. Keep four decimals.

#### Invalid comparison: per-element clocks (`clocks-cost-deep50.json`)

**Withdrawn as performance evidence.** The archived samples show different
rendered output in every repetition. The baseline sampled opacity `1` and
translate `0px -121.877px`; `noinherit` sampled opacity `0.3` and translate
`0px 121.877px`. These values come directly from each variant's `sample`
field in the raw JSON, which is retained unchanged for audit.

The benchmark tracks each section with `travel: true, view: false`, then
its descendant boxes read `--sv-t`. Registering that property as
non-inheriting disconnects the boxes from the section's clock. The old
harness collected a visual sample but never compared it. Its runner's FPS
measured the scrolling workload, not whether the boxes still animated.

The timings below are historical observations of **unequal visual work**.
They do not establish the benefit of a working scoped-clock design.

The original hypothesis concerned inherited invalidation into the text
descendants of each box. The experiment registered `--sv-t` and `--sv-view`
with `inherits: false` after page load. Writes remained identical, but both
invalidation scope and rendered output changed. Historical deep-50 results,
three balanced runs:

| variant | task | recalc |
|---|---:|---:|
| shipped | 1704ms | 745ms |
| the same writes, not inheriting | 807ms | 167ms |

The previous interpretation extrapolated a competitive advantage from these
timings. That conclusion is withdrawn because the animation changed.

It cannot simply be adopted. `@property` registration is document-wide, and
the shipped presets read both clocks from a DESCENDANT of the tracked element:
`.sv .sv-drift` reads `--sv-view` and `:where(.sv .sv-range)` reads `--sv-t`.
Inheritance is load-bearing for them, so registering either as non-inheriting
breaks a preset for anyone who uses it.

Two ways out, both larger than a patch, neither taken here:

1. An explicit opt-in for authors whose own CSS reads the clocks only on the
   tracked element itself. Cheap to build and it hands the whole 53% to those
   pages, but it is a footgun: a `.sv-drift` mounted later silently stops
   animating, and a detection that reads today's CSS and today's markup cannot
   see tomorrow's. The page-outputs scan can fail safe because publishing more
   is harmless; here the safe direction is not scoping, which is the status
   quo, so detection buys nothing.
2. Stop the presets needing a descendant read: the driver writes the clock on
   the elements that animate rather than on the wrapper they hang under. More
   writes, each invalidating only itself, and a net win as soon as a subtree is
   larger than a handful of nodes. That is a design change to the write model
   and belongs to a major, with the stagger cases measured first.

No core change is justified by this screen. Scoping remains a plausible
hypothesis, but its benefit with equivalent animation is unmeasured.

The harness now samples a box through forward and reverse scroll positions,
requires baseline motion, and compares rendered translate and opacity before
and after registration. It aborts before accepting the altered workload's
timings or writing a result file. `test/clock-equivalence.test.mjs` exercises
that same comparator against the archived samples. The test was first run
with a no-op comparator and failed with `Missing expected exception`, then
passed with the comparison enabled. This proves the archived mismatch is
rejected, not that the browser preflight has executed in this environment.

On the follow-up worktree, Node 20 could not run the requested
`node measure.mjs --scenarios=main,deep --runs=3`: the sandbox refused the
server's listen call with `EPERM`. An explicit loopback listen was refused
too. There are no fresh same-session timings. The redesign is deferred,
not rejected on measured performance grounds, and the public API is unchanged.

The next valid experiment should retain section geometry and fan out a
non-inheriting travel clock to the boxes that consume it. It must compare
rendered motion before timing and count the extra writes. For production,
explicit consumer ownership must also handle nested trackers, insertion,
release and retracking. Stagger can retain the discrete inherited live flag;
pin, scene and range consumers need their own equivalent-motion fixtures.

#### Suppressing one clock of two buys nothing (`view-cost-main.json`)

If an unread `--sv-view` costs something, not writing it should show up.
`view-cost.mjs` drops every `--sv-view` write on main-900 and leaves `--sv-t`
alone. Three balanced runs: 1537ms task and 318ms recalculation against
1500ms and 314ms. Nothing.

The reason matters more than the result. Both clocks are written on the SAME
element in the same frame, so the subtree is invalidated by the first write
whether or not the second happens. Suppression only pays when it removes every
inherited write from an element, which is exactly why the earlier
callback-only screen won on the deep profiles (46 to 71 percent less
recalculation, `onTravel` replacing the clock entirely) and lost on the plain
one. Partial suppression is not a smaller version of the same win; it is no
win at all.

That closes the write-level ideas. What is left on this workload is the
invalidation scope itself, which the clocks screen above priced at 53 percent
and which the shipped presets stand in the way of.

### Round 2: what the deep-DOM gap actually is

Every timing below passed a rendered-output gate before it was kept. The gate
came out of the previous round's retraction and lives in `ab-runner.mjs`: it
snapshots the computed animatable properties of every element under a tracked
ancestor at four scroll positions, twice per position, keeps only the elements
that held still between the two samples (an entrance transition depends on the
wall clock and is never identical between two loads), requires the baseline to
have actually moved, and compares numerically with a 1% tolerance. Three
candidate designs were rejected by it before any of them produced a number.

#### The benchmark's flat profile is not shaped like a real page

`shape-probe.mjs` counts, per tracked element, how many descendants there are
against how many direct children:

| page | descendants | children | ratio |
|---|---:|---:|---:|
| bench main-900 | 15.0 | 15.0 | 1.0x |
| bench deep-50 | 260.0 | 5.0 | 52x |
| gallery sections | 9 to 24 | 1 to 4 | 2.3x to 24x |
| the scrollvars.dev home page | 23.0 | 1.2 | 18.5x |

Every design that narrows invalidation pays per consumer and saves per
non-consuming descendant, so this ratio decides whether it wins. The headline
benchmark sits at 1.0, where every descendant is a consumer, which is the
worst possible case for such a design and the least like a real page.

#### Two ways to narrow the invalidation, both measured

`scoped-write-cost.mjs` registers the clocks non-inheriting and has the driver
mirror each value onto the children that consume it, so consumers still
receive it. `forward-cost.mjs` keeps the single write and stops propagation
with an explicit `--sv-t: inherit` on the consumer selectors instead.

| workload | design | task | recalc |
|---|---|---:|---:|
| deep-50 | as shipped | 694ms | 278ms |
| deep-50 | mirrored writes | 490ms | 105ms |
| deep-50 | forwarded inheritance | 504ms | 120ms |
| main-900 | as shipped | 346ms | 78ms |
| main-900 | mirrored writes | 432ms | 106ms |
| main-900 | forwarded inheritance | 425ms | 108ms |

Both win about 60% of the style recalculation at 52x depth and both lose about
35% at 1x. They are the same trade in two shapes.

On the real home page at 18.5x, with the same gate: 1727ms task and 377ms
recalculation as shipped, against 1592ms and 365ms forwarded. About 8%, inside
a run-to-run spread of 1531 to 1932ms. **The synthetic deep profile
exaggerates by an order of magnitude what a real page stands to gain.**

#### Native scroll timelines do not avoid the style work

The strongest remaining idea was to stop computing the clock in JavaScript at
all: register `--sv-t` and animate it from 0 to 1 over `animation-timeline:
view()`, which the driver's own comment says has the same semantics as the
cover range. Chrome 152 supports it, and the gate confirms the semantics
claim: the rendered output matched the JavaScript path exactly.

main-900, three balanced runs: 468ms task and 118ms recalculation as shipped,
against 444ms and 112ms native. Five percent, inside the noise.

That result is the important one in this round. A browser animating a
registered custom property still resolves style for the affected subtree every
frame; it only removes the JavaScript that set the value. Our script time is
already 3 to 11 times lower than the competitors', so there was never much
there to remove. **The cost is the style resolution that a custom property
implies, and no amount of moving the write around changes it.**

#### Where that leaves the library

GSAP writes transforms straight onto elements: no custom property, no
inheritance, no cascade to re-resolve. ScrollVars writes a variable and lets
CSS own the animation, which is the whole product, and it buys a bundle a
sixth the size, a heap a sixth the size and a third of the script time. The
style resolution is what it costs. On a flat page that trade is a draw. On a
page with large subtrees under a tracked element it loses, in proportion to
how large those subtrees are.

Two honest options remain, and neither is a core rewrite:

1. Ship the narrowing as an OPT-IN for pages that are deep, with the ratio
   above as the guidance for when it pays. The measurement says roughly 60% of
   the style recalculation above 50x, 8% around 18x, a loss below about 5x.
2. Leave the model alone and say plainly in the benchmark what the trade is,
   which the restamped table now does.

A third path, tracking the element that animates instead of a wrapper, avoids
the whole problem for an author who can structure their markup that way and
costs nothing to document.

#### Two more, both negative, both behind the gate

A tighter culling band (`--variant=cull`, a quarter viewport each way instead
of a full one) is worse on main-900: 514ms against 420ms task, 131ms against
104ms recalculation. A narrower band makes elements cross it more often, and
every crossing costs an observer delivery plus a geometry pass. The shipped
margin is already on the right side of that trade.

Dropping the continuous view clock (`--variant=noview`) fails the gate on the
home page, correctly: seven `.sv-drift` elements read it. On sticky-steps,
which nothing reads it on, 267ms against 294ms: noise. On a real page the
per-element writes are not where the time goes, and the earlier finding
holds, since suppressing one write to an element that still gets another
saves nothing.

#### RETRACTED: every ab-runner variant that touched the DOM measured nothing

`ab-runner.mjs` applied its variants with `evaluateOnNewDocument`, and at
new-document time `document.head` is null: the `append` threw inside the
injected script, the page loaded untouched, and the run was recorded under
the variant's name. A probe confirms it: with the sheet injected that way the
document has no `@property`, the boxes read the section's clock as before,
and the page error log says `Cannot read properties of null (reading
'append')`.

Withdrawn as evidence, all of them baseline-against-baseline noise: the
"native view() timeline saves 5%" screen on main-900, the "8% on the home
page" and "14% worse on hero-cinematic" forwarding figures, the one-run
gallery timings, the timeline-scrub and deep-50 timings of the shipped sheet,
and the six "gate passes" on the gallery pages, which passed because nothing
was injected. The conclusion drawn from the native screen, that a browser
animating a registered property still resolves the subtree, is UNTESTED, not
established; the paragraph above that states it is wrong until re-measured.

Still valid, because those screens injected after load: the bench-page
mirror and forward results on deep-50 (490 and 504ms against 694 and 658ms)
and on main-900 (432 and 425ms against 346 and 357ms), the shape probe, and
the two negatives that touched no DOM (culling and the dropped view clock).

The runner now applies DOM-touching variants after `load`, and the shipped
sheet's gate asserts the stylesheet actually attached before it snapshots.
Registration and forwarding change inheritance the instant they land, so a
post-load injection is equivalent for the measurement, and it is what the
valid screens above already did. Everything withdrawn here is re-measured
below.

#### RETRACTED, the fourth trap: the runner's page query was truncated

`ab-runner.mjs` parsed its arguments by splitting on every `=`, so
`--page=/bench/scrollvars.html?s=30&p=5&deep=50` became
`/bench/scrollvars.html?s` and the page fell back to its defaults: 30
sections of 5 boxes with no deep subtree. Every bench-page run of that runner
measured the same flat 150-box page under whatever name it was given, which
is why "forward loses 15% on deep-50" and "the shipped sheet loses 60% on
deep-50" contradicted the standalone screens that had built the URL
correctly. Found by review, not by the numbers: the saved JSON records the
truncated page in its own meta.

Void: every `ab-*.json` result on a bench page before this fix. The standalone
screens (`forward-cost.mjs`, `scoped-write-cost.mjs`, `clocks-cost.mjs`) stand.

The same review found six more ways the runner could report a number that
did not mean what it claimed, and the runner now: prints the resolved page and
refuses a query key with no value; requires each variant to prove it applied
before timing; takes the rendered-output snapshot in a separate page load
from the timed run, so the timed page is as cold as the published one; fails
a variant whose frame count differs from the baseline's by more than 2
percent, since a run that drops frames visits fewer scroll positions and
looks cheaper; samples every tracked element and every direct child in full
plus a stride of deeper descendants, instead of the first 400 elements in
document order, and refuses to pass a comparison that covered fewer than half
of them; asserts the scroll height matches; and reverses the rotation every
round so each configuration follows each other one equally often.

#### Scoped clocks on deep-50, measured with the hardened runner

`ab-deep50-side-by-side.json`: the real deep-50 page (the baseline's 1231ms
against about 300ms for the flat default the truncated query used to load is
the proof), six runs with the rotation reversed every round, each variant
proved applied before timing, the gate in a separate load from the timed run,
every configuration at exactly 720 frames, rendered output equal on every
settled sampled element.

| configuration | task | style recalc | script |
|---|---:|---:|---:|
| as shipped | 1231ms | 553ms | 54.5ms |
| forward (JS registration, `.sv > *`) | 966ms | 223ms | 65.5ms |
| `styles/scoped.css` plus `.box { --sv-t: inherit }` | 892.5ms | 206.5ms | 62ms |

The shipped sheet, with the one line the page's author adds for their own
readers, takes 27.5% off the total task time and 62.7% off the style
recalculation on the profile where the library loses to GSAP. That is the
number the retracted screens were reaching for, and this one has no known
way to be wrong that the harness does not check for.

The other half of the gate, the flat profile and the real pages, follows.

#### Scoped clocks on main-900, the flat profile, same runner

`ab-main900-side-by-side.json`, six balanced runs, 720 frames in every
configuration, render equal:

| configuration | task | style recalc | script |
|---|---:|---:|---:|
| as shipped | 764.5ms | 155ms | 60.5ms |
| forward | 787.5ms | 176.5ms | 65.5ms |
| `styles/scoped.css` plus `.box { --sv-t: inherit }` | 795.5ms | 175ms | 56.5ms |

Four percent more task time and thirteen percent more style recalculation
where every descendant is a reader: the registration's per-holder cost with
nothing to save. Within the five percent the predeclared gate allowed. The
earlier standalone screens put this loss at twenty to thirty-five percent;
they were three single-load runs with no frame check, and this measurement
supersedes them.

Both halves of the gate for hypothesis 1 hold: 27.5% less task time on the
deep profile, 4% more on the flat one, rendering identical on both.

#### The sheet broke the library's own preset on the home page

With the hardened runner, `styles/scoped.css` failed the gate on
scrollvars.dev's home page: three `.sv-drift` parallax layers rendered
`0px | 1` under the sheet against `-112px | 0` without it. They are not
direct children of the tracked element. A non-inheriting property is its
initial value on every element in between, so `.sv .sv-drift { --sv-view:
inherit }` read a zero from the layer's parent. The contract's fine print,
"every element between the tracked ancestor and a reader must declare it
too", bit the library's own preset first, which is the best possible place
for it to bite.

The sheet now forwards along the path: `.sv :has(.sv-drift), .sv .sv-drift`
and the same for `.sv-range`, and the whole sheet sits under `@supports
selector(:has(a))`, so a browser that could register the clocks but not carry
them down stays on plain inheritance. The derived-forward test now demands
the path rule for every descendant reader, not only the reader.

#### Scoped clocks on timeline-scrub, the first real page through the hardened runner

`ab-timeline-scopedcss.json`, the sheet alone (its only clock readers are
the forwarded presets), six balanced runs, 720 frames each, render equal:
298ms against 320ms task, 93.5ms against 100ms style recalculation. Seven
percent worse. The page has three `sv-range` readers under a tracked element
with 23 descendants; the registration's per-holder cost outweighs what the
shallow subtrees save. Consistent with the flat profile, and the first
evidence that the gallery pages, as built, are on the losing side of the
sheet's trade.

#### Calibration: base against base on the home page

`ab-home-noop.json`, a variant that changes nothing, four runs: 1692.5ms
against 1714ms task, 433.5ms against 441ms style recalculation, 720 frames
both, the gate passing on every settled element including the parallax
layers and the map stations. So the runner's noise floor on this page is
about 1.3 percent of task time, and the gate does not cry wolf on it. Any
difference under that on this page is not a result.

Note for the next person who sees `div.map-station` differ under a variant on
the home page: it reads no clock. Its rotation is `var(--map-ang)`, which the
camera-path demo writes from a per-frame JavaScript lerp (`mapShown +=
(mapTarget - mapShown) * 0.1`, then `angleLerp(..., 0.08)`) fed by an
`onPin` callback. The settled angle depends on how many frames ran since the
scroll, not on any variable the sheet registers, so a difference there is
frame timing, not rendering. It passed base against base; a variant that
slows the preflight frames can move it without changing anything the sheet
is about. The gate cannot tell those apart, and this is the one known place
on the shipped pages where that matters.

#### The gate learns to tell time-dependent elements from scroll-dependent ones

With every reader forwarded, the home page still failed on its five map
stations, and the two values swapped roles between runs (-2.22deg in the
baseline one time, in the variant the next). The stations rotate by a
JavaScript lerp fed by an `onPin` callback, converging at 8 percent per frame:
after the gate's settle window it is 99 percent there, and the last percent
depends on how many frames ran, which the preflight of a slower or faster
variant changes. Nothing the sheet registers reaches them.

The position list already visits 0.4 twice, arriving from 0.15 and from 0.65.
An element that is a function of the scroll position reads the same at both
visits; a lerp still converging does not, because it arrived with a different
residual each time. The gate now excludes from the comparison, and from its
coverage count, every element that differs between the two visits in either
run, and reports how many it excluded. A unit test pins it. This is the
general form of the "held still between two samples" rule: the first catches
motion in time, the second catches motion in frames.

#### Scoped clocks on sticky-steps: a real page on the winning side

`ab-sticky-scopedcss.json`, the sheet alone, six balanced runs, 720 frames
each, render equal: 292.5ms against 258ms task, 83ms against 75.5ms style
recalculation. Twelve percent less task time and nine percent less
recalculation. One tracked element, two direct children, 24 descendants: a
shallow-looking page that still has ten non-reading nodes for every reader.
Against timeline-scrub's seven percent loss on a page with three readers,
this is the trade the sheet's documentation describes, on the library's own
pages, in both directions.

#### Scoped clocks on the home page, gate passed

`ab-home-scopedcss.json`: the sheet plus the page's own three readers
forwarded (`.sv :has(.card3d), .card3d, .spread-scrub > *`; the drift layers
are the sheet's), six balanced runs, 719.5 against 720 frames, the five map
stations excluded as time-dependent and every other settled element equal.
1615ms against 1445.5ms task, 408.5ms against 314.5ms style recalculation:
10.5 percent less task time and 23 percent less recalculation, against a
noise floor of 1.3 percent measured base against base on this same page.

Forty-six tracked elements at 18.5 non-reading descendants per reader, and
the sheet pays for itself on the library's own front page. With sticky-steps
at minus twelve and timeline-scrub at plus seven, the trade is now measured on
three shipped pages and lands where the shape probe said it would.

#### Scoped clocks on hero-cinematic: a real page on the losing side

`ab-hero-scopedcss.json`, the sheet plus the page's own reader forwarded
(`.sv :has(.hero-inner), .hero-inner`), six balanced runs, 720 frames each,
render equal: 281.5ms against 316.5ms task, 83ms against 107ms style
recalculation. Twelve percent more task time, twenty-nine percent more
recalculation. One tracked element, one child, eleven descendants, and the
reader is the child that holds most of them: registration pays on the holder
and there is almost nothing under it to save. Two wins and two losses on the
four shipped pages measured so far, each on the side the page's shape put it.

#### editorial-manifesto: the gate finds a gap in the scoped contract

With its reader forwarded (`.sv :has(.manifesto-copy p), .manifesto-copy
p`) the page still failed: paragraphs at opacity 0.28 under the sheet against
1 without it. Not a missing forward. The page's rule is
`--read: clamp(0, calc(var(--sv-t, 1) * ...), 1)`: unread paragraphs are
fully visible because `--sv-t` is undefined until the section is written and
the fallback 1 applies. A registered property is never undefined; it reads
its initial value, 0, and the fallback is dead. That is a semantic
consequence of registration the sheet's documentation did not state and now
does: declare the default on the tracked element (`.sv-manifesto { --sv-t: 1
}`), which the driver's inline write overrides on arrival, and the reader
sees what it saw before. The runner gained `--author=<css>` to carry such a
rule, and the page is measured again with it.

#### Scoped clocks on case-study-rail: neutral

`ab-casestudy-scopedcss.json`, the sheet alone, six balanced runs, 720
frames each, render equal: 282.5ms against 274.5ms task, 80.5ms against 79ms
style recalculation. Under three percent, inside the noise floor. One tracked
element, one child, 24 descendants, and a rail whose readers are its own
cards: nothing much to save, nothing much to pay.

#### editorial-manifesto, second failure: `:has()` is evaluated from the candidate

With the reader forwarded and the default moved, the paragraphs still read a
clock of 0. A probe through the path: the section holds 0.4283, `.manifesto-
copy` holds 0, the paragraphs hold 0. The path rule was `.sv
:has(.manifesto-copy p)`, and `:has()` evaluates its relative selector from
each candidate: `.manifesto-copy` has no `.manifesto-copy` inside it, so it
did not match its own path rule and stayed at the initial value, and
`inherit` on the paragraphs read that.

The rule that works names the reader's LAST compound: `.sv :has(p)` matches
every element on the way down to a paragraph, `.manifesto-copy` included.
The sheet's own forwards already had this shape (`:has(.sv-drift)`,
`:has(.sv-range)`, single-compound readers), which is why the presets never
hit it; the documentation now states the rule with a two-compound example,
and the CI gate's entry for the page is corrected.

#### Scoped clocks on editorial-manifesto: gate passed, losing side

`ab-editorial-scopedcss.json`, the sheet plus `.sv :has(p), .manifesto-copy
p` forwarded and `.sv-manifesto { --sv-t: 1 }` replacing the fallback, six
balanced runs, 720 frames each, render equal: 227ms against 247.5ms task,
66.5ms against 112.5ms style recalculation. Nine percent more task time,
sixty-nine percent more recalculation. The readers are the leaves, every
element on the way to them now holds a registered value, and there is nothing
underneath to save. The most expensive shape for the sheet, and the page
where its contract took two rounds to get right.

#### Hypothesis 1, settled

Seven measurements behind the hardened gate, six runs each, frames equal,
rendering equal:

| page | task | style recalc |
|---|---:|---:|
| deep-50 | -27.5% | -62.7% |
| home page (three own readers forwarded) | -10.5% | -23% |
| sticky-steps | -12% | -9% |
| case-study-rail | -3% (noise) | -2% |
| main-900 | +4% | +13% |
| timeline-scrub | +7% | +7% |
| hero-cinematic | +12% | +29% |
| editorial-manifesto (reader and default forwarded) | +9% | +69% |

The sheet pays per element that holds a registered value and saves per
descendant that no longer inherits one. It ships as an opt-in with that
sentence, the measurements above, the path rule, and the fallback clause,
and the CI gate keeps every shipped page rendering identically under it with
the author lines each one needs.

### Round 3

#### Containment: rejected (`ab-deep50-contain.json`)

`contain: layout style paint` on every tracked element that is not pinned
(`.sv:not([data-sv-pin]):not(:has(.sv-stage))`), deep-50, six balanced runs,
720 frames each, render equal: 783.5ms against 800ms task, 309ms against
319.5ms style recalculation. Two percent, noise. Style containment scopes
counters and quotes, not custom-property inheritance, and layout and paint
containment never touch style resolution, which is the only cost this page
has. A note for the next runner: Chrome serializes that value as the
shorthand `content`, and the first attempt's "did the variant apply" check
looked for the word `layout` and refused to run, which is the guard doing
its job on its own author.

#### Where the non-style time goes (`trace-fx-sticky-steps-html.json`)

`trace-breakdown.mjs` records a devtools timeline trace of one timed load
and sums self time per event on the page's renderer main thread. Tracing has
overhead, so the numbers are proportions only, never comparable with untraced
runs. sticky-steps, 720 frames, 364ms of self time:

| event | self | share |
|---|---:|---:|
| UpdateLayoutTree (style recalculation) | 86ms | 24% |
| RunTask (scheduler and uninstrumented task time) | 83ms | 23% |
| FunctionCall plus FireAnimationFrame (our JavaScript and the runner) | 80ms | 22% |
| PrePaint, Commit, Layerize, ScrollLayer (producing the frame) | 84ms | 23% |
| EventDispatch (the scroll event) | 20ms | 6% |
| IntersectionObserver, Paint, UpdateLayer | 10ms | 3% |

Layout does not make the list. Of the four large slices, two are ours to
change: the JavaScript, which on this page is already a fifth of what GSAP
spends, and the style recalculation that our writes cause. The other two,
producing the frame and scheduling the task, are what any page pays for
scrolling at 60 frames a second, and a competitor pays them too. There is
nothing hidden in the remainder to chase. The lever is the one already
named, and the rest of the time is the browser's.

The first run of this tool reported six milliseconds for the whole workload:
a `traceConfig` with `excludedCategories: ['*']` next to the includes came
back nearly empty, and the first of three `CrRendererMain` threads was an
idle one. An empty trace looks like a fast page. The tool now uses the
legacy categories string and the busiest renderer thread, and prints both.

`trace-deep50.json`, the deep profile, 720 frames, about 830ms of self time:
style recalculation 301ms (36%), scheduler 127ms (15%), Layerize 126ms
(15%), our JavaScript 76ms (9%), Commit 56ms, PrePaint 40ms, Paint 38ms,
the scroll event 19ms. Layerize is large here because 150 animated boxes are
150 composited layers reassigned every frame, and GSAP moving the same 150
transforms pays the same Layerize: the published gap between the two on this
profile (578ms) is smaller than the style slice alone (685ms of recalculation
against GSAP's 93), so style is the whole of the gap and the rest is shared.

#### Hypotheses 4 and 5, dropped by their own threshold

Astra's geometry cache and allocation reuse both live inside the JavaScript
slice, which the traces put at 22 percent on sticky-steps and 9 percent on
deep-50, and which is already a fifth to a quarter of what GSAP spends. The
queue's rule for both was "drop if under 5 percent". A change that removed
the ENTIRE JavaScript slice on deep-50 would save 9 percent; a cache that
trims part of it cannot reach 5, and on the profile where the library
actually loses it cannot reach 3. Recorded as bounded rather than screened.

#### One style recalculation per frame, and it touches 121 elements

A three-second scroll of deep-50 under a devtools trace: 182 frames, 180
`UpdateLayoutTree` events (0.99 per frame), zero `Layout`, no forced
recalculation from a read after a write, and an average of 121 elements
resolved per pass. The driver's several `setProperty` calls per element per
frame coalesce into one recalculation, as they should. So the number of
recalculations is not a lever; what one costs is the product of the elements
it touches (scoped clocks already narrowed that) and what resolving each one
costs, which is the only remaining question and the one Astra is asked.

### Round 4: Astra's second list

#### Selector load in the presets: rejected by the inverse (`ab-sticky-nthload.json`)

core.css's automatic stagger is eleven rules whose rightmost compound is an
unqualified `:nth-child()`, which puts them in Blink's universal bucket,
candidate-matched against every element in every recalculation. Rather than
rebuild the sheet without them, the screen adds eleven MORE of the same
shape: if those cost nothing measurable, removing the shipped ones saves
nothing measurable. sticky-steps, six balanced runs, 720 frames, render
equal: 253.5ms against 256ms task, 74ms against 78.5ms style recalculation.
Four and a half milliseconds of recalculation over twelve seconds for eleven
universal rules, so the shipped eleven are worth at most that, under two
percent of task time. Astra's own guess was 0 to 2 percent. Not worth the
presets' readability.

#### Typed inheriting clock: rejected (`ab-deep50-typed.json`)

`--sv-t` registered as `<number>`, `inherits: true`, initial `.5` to match
the fixture's own fallback, every write unchanged. deep-50, six balanced
runs, 720 frames, render equal: 733ms against 695.5ms task, 292ms against
287ms style recalculation. The recalculation, which is the cost, does not
move: resolving an element whose inherited variable changed is not about
parsing the token, it is about visiting the element. The five percent on
task sits at the edge of the noise floor and buys nothing on the slice that
matters. Astra's guess was approximately zero. Rejected.

#### Round 4, settled

Both of Astra's lists are exhausted. Everything that changes WHERE the
variables live is done (scoped clocks, shipped). Everything that changes HOW
they are written or resolved is measured at noise: precision, typing,
registration, containment, selector load, native timelines. The JavaScript
slice is bounded at 9 percent on the losing profile. The recalculation count
is one per frame. What remains is the number of elements a recalculation
visits, and the sheet is the tool for that.

### Round 5: the opt-in in the published table

`demo/bench/scrollvars.html?scoped=1` loads `styles/scoped.css` from a
served copy that `demo:sync` refreshes and both CI gates diff, plus the two
author lines the sheet's contract asks of the fixture: the boxes forward the
clocks, and their `var(--sv-t, 0.5)` fallback becomes a default on the
section. A probe before the full run: the clock is registered (`<html>`
reads the initial 0), a section past the viewport holds 1, its boxes hold 1,
the spans under a box hold 0 (not inheriting), and the sampled box renders
`0px -121.877px`, the same value the plain page renders at that scroll
position. `measure.mjs` runs the row on main and deep; `bench-tables.mjs`
labels it and stamps its bundle as the core plus the sheet.

#### The published run with the scoped row (`results/latest.json`, 24b4f20)

Three runs each, clean tree, the published methodology:

| profile | ScrollVars | with scoped.css | gsap-batched |
|---|---:|---:|---:|
| main-900 | 679ms | 766ms | 626ms |
| deep-5 | 514ms | 442ms | 553ms |
| deep-20 | 499ms | 437ms | 379ms |
| deep-50 | 653ms | 471ms | 380ms |

Style recalculation on deep-50: 269ms as shipped, 117ms with the sheet,
32ms for GSAP. With the sheet the library is ahead of GSAP at five
descendants per box and the gap at fifty narrows from 72 percent behind to
24. On the flat profile the sheet costs 13 percent, and the table says so
next to the win rather than instead of it.

### Round 6: Astra reviews the day's driver code

Eight findings, six real, all in the consumer detection for the document
outputs; the two left as documented limits are shadow roots and in-place
edits of an existing rule. Closed:

1. Publishing became its own consumer: the inline scan matched the two
   outputs the driver itself writes on `<html>`, so a page that published
   "meanwhile" for a pending sheet never unpublished when the sheet turned
   out to read nothing. `<html>` is excluded from the inline scan.
2. Text assigned into an existing `<style>` is a text node, which the
   observer ignored. It counts now.
3. A pending `<link>` inside an inserted wrapper, an `@import` found by the
   observer, and any `<link>` at all (an icon, a preload) were all handled by
   a shortcut that adopted the consumer without installing a load listener or
   checking `rel`. The observer's rescan goes through `resolvePageOutputs()`
   like the first frame does, so the same pending logic and listeners apply.
4. Listeners stacked: every resolution added a fresh load/error pair to every
   pending owner, and an explicit `setPageOutputs()` left them all in place.
   One pair per owner, removed on settle, on override and on the last release.
5. An `@import` inside an imported sheet has no owner node of its own; the
   owner is found up the `parentStyleSheet` chain.
6. A rescan frame queued before the last tracker was released could wake a
   driver with no work; it now does nothing once the watch is gone.

Two invariants pin the sharpest of these: a preload link added after boot
stays silent, and text assigned into an existing empty `<style>` counts.

### Round 7: the consumer watch's own cost, found after the queue emptied

Every screen in rounds 1 to 6 ran on a page whose DOM never changes after
load. The consumer watch (round 6) rescans the document once per frame that
adds an element, and that rescan serialized every rule of every stylesheet
through `cssText`: on a page that mounts one element per frame, the common
shape of a virtualized list or an infinite scroll, the watch was a per-frame
tax proportional to the size of the CSS, on exactly the pages the default
was meant to relieve. `mutation-cost.mjs`, one linked sheet of N rules, 5000
elements in the body, one element appended per frame for 120 frames, script
time over the window:

| | watch alive (auto, no consumer) | `setPageOutputs(false)` | per mutated frame |
|---|---:|---:|---:|
| 395c920, 5000 rules | 390 / 389ms | 5 / 7ms | 3.2ms |
| memo by rule count, 5000 rules | 24 / 27ms | 5 / 6ms | 0.17ms |

The pure rescan, median of five in page: 0.80ms at 1000 rules, 4.30ms at
5000, 16.30ms at 20000, linear at about 0.8us a rule.

Fix: a sheet read in full that reaches neither name is remembered with its
rule count, and a rescan skips it until the count moves. By count on purpose:
a CSS-in-JS runtime in production inserts a component's rules into one
existing sheet as the component mounts, and the mount's own elements are
what wake the watch, so that insertion is still seen (an invariant pins it).
An in-place edit that swaps one rule for another keeps the count and is
missed, but no node is added by such an edit, so the watch never saw it
either. The residual 0.17ms is the inline-style query over the 5000
elements; if it ever matters, scan only the added subtree for inline
readers. The gate counts `cssText` reads through the getter: 1860 for 30
plain elements before, 0 after.

### Round 8: the low-end table refreshed, and a page that lives

Two measurements that are about publishing honestly rather than about a
new lever.

**Low-end profile (4x CPU throttle, headful Chrome, main-900, 5 runs).**
The published table still showed the 1.15.0 snapshot, whose "page outputs
on" row (10711ms) described a default that no longer exists. Re-measured in
the calmest window the night offered (1-minute load 5.5 before, 3.8 after;
other sessions' Next.js builds held the machine between 20 and 110 the rest
of the time, and a conditional re-run at load 21 was skipped by its own
rule). Medians, with the run spread:

| engine | task total | runs |
|---|---:|---|
| ScrollVars (default) | 1735 ms | 1682 / 2563 / 1915 / 1735 / 1221 |
| ScrollVars + scoped.css | 2052 ms | 1809 / 2750 / 2178 / 2052 / 1467 |
| ScrollVars (document variables published) | 10743 ms | 10099 / 11661 / 11969 / 10743 / 10391 |
| gsap idiomatic | 1607 ms | 934 / 1773 / 1607 / 1912 / 1134 |
| gsap batched | 1519 ms | 1382 / 1541 / 1576 / 1519 / 1413 |
| framer-motion | 3232 ms | 3232 / 3744 / 3341 / 2933 / 2816 |

Run 2 is high for every engine (a load spike); the medians carry it. The
1.15.0 snapshot, taken on a calm machine, had gsap batched at 1068ms and the
opt-out at 1386ms: absolute numbers are not comparable across the two days,
the within-snapshot shape is (default at 1.14x gsap batched now, the old
opt-out at 1.30x then). The bench page says to compare within the profile.

**An app-shaped page (`app-shaped.mjs`, 3 runs, order rotated).** Every
bench page holds still after load. This one is generated to look like a
product site on a utility-class framework: sticky header, hero with entrance
presets, a card grid with stagger, a parallax band, a feed of forty tracked
items, a stream that mounts two rows and unmounts two every 250ms during the
scroll, a route change at six seconds that swaps the grid and the feed, and
a 5000-rule stylesheet. Three modes on the same 12-second scroll: the page
without the library, the default, the default plus `styles/scoped.css`. The
scoped mode is gated against the default on the static page (2459 of 2468
settled elements equal, every run); 240 mutations happened in every timed
run (asserted, or the run does not count).

| page | task total | script | style recalc | p95 | frames >25ms |
|---|---:|---:|---:|---:|---:|
| without the library | 126.8 ms (114.9–146) | 27.4 ms | 3.4 ms | 16.7 ms | 0 |
| ScrollVars | 331.9 ms (320.2–574.6) | 51.8 ms | 80.4 ms | 16.7 ms | 0 |
| ScrollVars + scoped.css | 299 ms (255.9–340.3) | 51.4 ms | 56 ms | 16.8 ms | 0 |

What the library adds to this page, animations included: about 205ms of
main-thread time over 12 seconds, 0.3ms a frame at 60fps; 172ms with the
sheet. No frame over 25ms in any mode. The round-7 memo is what keeps the
stream and the route change from costing a stylesheet walk per frame; the
watch stays alive here because nothing reads the document variables, which
is the common case this page models. Both results are stamped onto the
bench page and the README block by `scripts/bench-tables.mjs`.

## Perf lab: one page, any browser, one table

Every measurement above ran through headless Chrome over CDP on one Mac.
`demo/bench/lab/` is the same measurement idea run by hand, on whatever
browsers and devices are actually in front of Andrea: desktop Safari,
Firefox, Chrome, Edge, and an iPhone. It serves three fixed reference pages
(`long.html`, an about-30-section institutional page with entrance presets,
three pinned scenes, a slider and a marquee; `deep.html`, the deep-DOM shape
with a realistic subtree under every tracked box; `cubes.html`, the gallery's
cube-windows recipe at 42 shapes), a runner (`index.html`) and a tiny
zero-dependency Node server (`serve.mjs`). Each page carries a
`<meta name="lab-version">`: bump it whenever a reference page's content or
markup changes, since a number measured against yesterday's page is not
comparable to one measured against today's.

Run it:

```bash
npm run demo:sync                    # so demo/fx/sv.js is current
node demo/bench/lab/serve.mjs         # serves demo/ on :8080 by default
```

Then, on the Mac: `open http://localhost:8080/bench/lab/`. On a phone or
another machine on the same network or Tailscale tailnet: replace
`localhost` with this Mac's LAN/Tailscale IP. Press "Run the lab". It scrolls
each reference page top to bottom in `frames` steps (default 900, about 15
seconds at 60Hz), repeats `reps` times (default 3, alternating page order so
whichever page runs first does not systematically look faster or slower),
and lands back on the runner with a table: p50/p95/p99 frame interval, the
percentage of frames over 1.5x the measured vsync, Long Animation Frames
(Chrome only: count, total blocking time, script-attributed time; other
engines report `n/a`, not zero), and an untimed animated check per page (a
frozen page must not post a good frame-interval number). `?frames=60&reps=1`
on the runner URL gives a fast dry run, and `?autorun=1` starts a run
without a click (`open -a Safari 'http://localhost:8872/bench/lab/?autorun=1'`
from the Mac, one browser at a time so they do not compete for the CPU).
A dropped/backgrounded tab restarts
whichever page it was on, since a hidden tab gets no frames and its timings
are meaningless.

Results are sent to the server as chunked `result?` GET requests (plain
http is not a secure context, so no clipboard/fetch write) and logged to
`demo/bench/lab/results/<browser>-<timestamp>.json` (gitignored). A copy
button on the runner also puts the table on the clipboard via
`execCommand`, for anywhere the server is not reachable.

```bash
node demo/bench/lab/report.mjs > demo/bench/lab/results/report.md
```

merges every result file into one Markdown table (engine x page x metric)
and flags any run whose animated check failed.

What a number here means, and does not mean: Safari and older Firefox round
`performance.now()` and report no Long Animation Frames at all, so their
table rows describe smoothness (did a frame run long against the measured
vsync), not CPU cost or script attribution; only Chrome's LoAF columns speak
to cost. A phone's thermal state, a laptop on battery saver, and background
tabs all move these numbers meaningfully; record the device/OS and whatever
else was running alongside a result before treating it as comparable to a
past one. These are not stamped anywhere in README or the site: the lab is
for hand-run spot checks, not a published claim.

## SVG renderer comparison

`node demo/bench/harness/svg-scene.mjs` compares the same SVG scene through an
inherited ScrollVars clock, a numeric ScrollVars callback writing transforms,
and a specialized native scroll controller. It requires matching rendered
transforms before timing and keeps lifecycle behavior shared across variants.
Use `--gates` for browser checks only or `--serve` for the local preview.
See [the recipe and methodology](../../recipes/svg-scene/README.md). Mobile CPU
throttling is simulation; it is not a substitute for testing a physical phone.

## Rail callback comparison

`node demo/bench/harness/rail-cost.mjs` compares the gallery's five-card rail
markup using its inherited pin clock and a direct numeric callback. Both use
the shipped stylesheet and the same authored height. Use `--gates` for geometry
and fallback checks only; `--browser=chromium|firefox|webkit` selects one engine.
See [results and limitations](RAIL-CALLBACK.md). The direct fixture supports the
default rail start only and does not replace the gallery preset or pin helper.
## Optional wheel smoothing

From the repository root, build the package and install the harness browsers as above.
Run `node demo/bench/harness/smooth-gate.mjs` for browser behavior. Set
`BROWSERS=chromium` to select one engine.

For the comparison, pass the path to an external Lenis 1.3.30 ESM file.
A second, optional argument points to a clean baseline build's `dist` directory.
The script checks that the minified `track` bundle is byte-identical when
smoothing is omitted.

```sh
node demo/bench/harness/smooth-compare.mjs "$LENIS_ENTRY" "$BASELINE_DIST"
```

The JSON reports minified and gzip bytes, then two separate input tests.

- Synthetic line events use a controlled frame clock at 60 and 120 Hz. Start
  at 1000 px, send six lines, reverse after 50 ms and sample for 500 ms.
  Both integrations use 0.35. Line normalization and interpolation differ.
  Scripted events have no native default action, so this test compares only
  the smoothers.
- Real browser wheel events use pixels in this fixture. Send 12 steps of
  +120 px, then 12 of −120 px, at the cadence of Playwright's wheel input.
  Each of six rounds reverses the order of the four modes. Every fixture
  tracks the same sticky content. Both active smoothers use `lerp: 0.1`.
  Lenis accepts vertical deltas of at least 40 px and resets on reversal.
  The visual playground uses the standard Lenis wheel handling instead.
- Each run asserts 24 cancellations for Always and Lenis, zero for native
  and Discrete. The latter two must hit 2440 px and return to 1000 px.
  Active modes must have eased the approach and reversed. The final sample
  is taken after at least 120 ms of tail and may precede full settlement.
- FPS is the frame sample rate during input. Frame p95 and slow frame counts
  (over 25 ms) include the tail. Latency and reversal use event delivery to
  first observed position change, in ms. Compositor scrolling can precede
  event delivery, and a callback registered after the sampler can be visible
  a frame later. CPU figures are Chrome main-thread task, script, style and
  layout durations in ms, including instrumentation. They overlap.
  Use `CHROME=/path/to/chrome` to run a separate installed browser.

Before adoption, check event units with a physical mouse and trackpad, including
fast flicks and reversals, and compare the first input after an idle gap on
60 and 120 Hz displays. Test native touch, pinch zoom, inner panels, keyboard,
hash links and reduced motion on the same page.

### 1.24.0 local comparison, 2026-12-18

Headless Chrome 159.0.8154.110, 1200 × 800, six runs per mode. Medians in
milliseconds except FPS, count of gaps over 25 ms and gzip bytes. The very
low native sampling rate and broad first-sample spread make this unsuitable
for predicting hardware latency or recommending a smoother on speed.

| Input path | FPS | p95 | >25 ms | First | Reverse | Task | Script | Style | Layout | Extra gzip with track |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Native | 14.1 | 136.7 | 40 | 0.1 | 0.0 | 17.6 | 3.0 | 1.4 | 0 | 0 |
| Discrete (passes pixels through) | 14.1 | 134.1 | 43 | 110.7 | 0.1 | 35.2 | 7.6 | 2.7 | 0 | 1510 |
| Always | 13.3 | 140.4 | 45.5 | 141.1 | 75.3 | 62.2 | 16.1 | 6.0 | 0 | 1510 |
| Lenis 1.3.30 | 13.2 | 140.4 | 48.5 | 34.3 | 86.3 | 56.4 | 14.6 | 6.2 | 0 | 6113 |

The first moving sample for Always ranged from 38 to 207 ms, versus 0.4 to
115 ms for Lenis. All 144 pixel events per active mode were intercepted.
With simulated line input, Smooth advanced 70 px in 50 ms at both refresh
rates and reversed on the next frame. The minified baseline bundle remained
byte-identical at 6034 bytes gzip (esbuild 0.25.12, ES2020, gzip level 9).
