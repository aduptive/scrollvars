'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'

import type { EffectOptions } from '../canvas/index.js'
import { mountEffect } from '../canvas/index.js'
import type { TrackOptions } from '../core/driver.js'
import { scrollToScene, setPageOutputs, track, releaseBoot } from '../core/driver.js'
import { reducedMotion as effectiveReduce, onMotionChange } from '../core/motion.js'
import type { PointerOptions } from '../core/pointer.js'
import { trackPointer } from '../core/pointer.js'
import { scan } from '../core/scan.js'
import { toggles } from '../core/toggles.js'
import type { SliderHandle, SliderOptions } from '../core/slider.js'
import { slider } from '../core/slider.js'
import { splitParts } from '../core/split.js'
import { lifetime, reportFailure } from '../core/lifetime.js'
import type { LabelOverrides, Labels, MarqueeLabels, SliderLabels } from './labels.js'
import { DEFAULT_LABELS, blank, formatLabel, mergeLabels, overlay } from './labels.js'

export type { LabelOverrides, Labels, MarqueeLabels, SliderLabels }

const LabelsContext = /*#__PURE__*/ React.createContext<Labels>(DEFAULT_LABELS)

export interface ScrollVarsLabelsProps {
  /** Partial texts for every kit component below; nested providers merge. */
  labels: LabelOverrides
  children?: React.ReactNode
}

/** Translate the kit once for a subtree: plain strings, so a server
 * component can pass texts straight from a CMS dictionary. Per-request,
 * unlike a module-level setter, so concurrent locales never mix. */
export const ScrollVarsLabels: React.FC<ScrollVarsLabelsProps> = ({ labels, children }) => {
  const parent = React.useContext(LabelsContext)
  const value = React.useMemo(() => mergeLabels(parent, labels), [parent, labels])
  return <LabelsContext.Provider value={value}>{children}</LabelsContext.Provider>
}

/**
 * Zero-wrapper mode: drop one `<ScrollVarsBoot />` in the root layout and
 * write plain server components with `data-sv` attributes. No client
 * wrappers anywhere else. New nodes (route changes, streamed content) are
 * picked up automatically.
 *
 *   // app/layout.tsx
 *   <body><ScrollVarsBoot />{children}</body>
 *
 *   // any RSC. Stays on the server
 *   <section data-sv data-sv-once className="…">
 *     <h2 className="sv-rise">Title</h2>
 *   </section>
 */
/** Inline, runs before first paint when <ScrollVarsBoot /> is the first child of <body>:
 * adds html.sv-on immediately (no flash of visible-then-hidden content) and removes
 * it again if the driver has not booted within 3s, so a broken bundle still fails visible.
 * Once released the release is final: a driver that arrives at 4s (slow network, a
 * bundle behind a long task) would add sv-on back and send every offscreen entrance to
 * opacity 0, so content the visitor is already reading disappears. The observer costs
 * nothing on the normal path, it is only installed when the watchdog has fired. */
const PREPAINT =
  "(function(){try{if(!('IntersectionObserver'in window&&'ResizeObserver'in window))return;" +
  "var h=document.documentElement;if(window.__scrollvars==='released')return;h.classList.add('sv-on');" +
  "setTimeout(function(){if(window.__scrollvars===true)return;window.__scrollvars='released';h.classList.remove('sv-on');" +
  "try{new MutationObserver(function(){if(h.classList.contains('sv-on'))h.classList.remove('sv-on')})" +
  ".observe(h,{attributes:true,attributeFilter:['class']})}catch(e){}},3000)}catch(e){}})()"

export interface ScrollVarsBootProps {
  /** Disable document-wide variables when unused. Omit to keep the current global setting. */
  pageOutputs?: boolean
  /** CSP nonce, forwarded to the pre-paint script tag. Required under a
   * strict `script-src` that has no `'unsafe-inline'`. */
  nonce?: string
}

export const ScrollVarsBoot: React.FC<ScrollVarsBootProps> = ({ nonce, pageOutputs }) => {
  useEffect(() => {
    if (pageOutputs !== undefined) setPageOutputs(pageOutputs)
  }, [pageOutputs])
  useEffect(() => {
    const stopScan = scan()
    let stopToggles: () => void
    try { stopToggles = toggles() }
    catch (error) {
      stopScan()
      releaseBoot()
      if (typeof reportError === 'function') reportError(error)
      else console.error(error)
      return
    }
    // dev convenience: ?sv-debug mounts the overlay (code-split. Costs
    // nothing unless the flag is present)
    let stopDebug: (() => void) | undefined
    let disposed = false
    if (new URLSearchParams(location.search).has('sv-debug')) {
      import('../debug/index.js').then((m) => {
        if (disposed) return
        stopDebug = m.debug()
      })
    }
    return () => {
      disposed = true
      stopScan()
      stopToggles()
      stopDebug?.()
    }
  }, [])
  return <script nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: PREPAINT }} />
}

/** React 19 knows `inert` as a boolean attribute (a string would be dropped as falsy); React 18
 * does not know it and drops booleans, so it gets the empty string instead. Both render inert="". */
const INERT = (React.version.startsWith('18') ? { inert: '' } : { inert: true }) as unknown as Record<string, never>

type Callbacks = Pick<TrackOptions, 'onLive' | 'onScene' | 'onTravel' | 'onPin' | 'onFlow' | 'onStatus'>

/**
 * A ref whose `current` is an accessor instead of a plain field. React's
 * commit phase treats any object with a `current` property as an object
 * ref (`ref.current = node` on attach, `ref.current = null` on detach,
 * duck-typed, unchanged between React 18 and 19), so the setter itself
 * runs `attach`/cleanup instead of an effect keyed on the ref's identity.
 * A mount-effect alone misses a target that appears after the initial
 * render (conditional render, a node swapped for a new one): the setter
 * catches it the moment React assigns it. `attach` is read through a ref
 * so it always runs with the latest options; `deps` changing re-runs it
 * against the node already attached, so option changes still re-track.
 * The returned object is typed as `React.RefObject<T>` so it drops
 * straight into `ref={...}` like any other ref.
 */
function useAttachedRef<T extends HTMLElement>(
  attach: (node: T) => (() => void) | void,
  deps: React.DependencyList
): React.RefObject<T> {
  const nodeRef = useRef<T | null>(null)
  const cleanupRef = useRef<(() => void) | undefined>(undefined)
  const attachRef = useRef(attach)
  attachRef.current = attach
  const generation = useRef(0)

  const retrack = useCallback((node: T | null) => {
    const current = ++generation.current
    const cleanup = cleanupRef.current
    cleanupRef.current = undefined
    nodeRef.current = node
    try { cleanup?.() } catch (error) { reportFailure(error) }
    if (node && current === generation.current) {
      try {
        const release = attachRef.current(node) ?? undefined
        if (current === generation.current) cleanupRef.current = release
        else release?.()
      } catch (error) { reportFailure(error) }
    }
  }, [])

  const [ref] = useState<React.RefObject<T>>(() =>
    Object.defineProperty({}, 'current', {
      get: () => nodeRef.current,
      set: retrack,
      enumerable: true,
      configurable: true,
    }) as React.RefObject<T>
  )

  // deps changed while a node is already attached (no re-mount): retrack
  // it with the latest options. Skips the very first run, the setter
  // above already attached the initial node with these same options.
  const firstRun = useRef(true)
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false
      return
    }
    if (nodeRef.current) retrack(nodeRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return ref
}

/**
 * Track an element with the scroll driver.
 * No React state is touched on scroll. Values land as CSS variables.
 */
export function useTrack<T extends HTMLElement = HTMLDivElement>(
  options: TrackOptions = {}
): React.RefObject<T> {
  // latest-ref pattern: callbacks never force a re-track
  const callbacksRef = useRef<Callbacks>({})
  callbacksRef.current = {
    onLive: options.onLive,
    onScene: options.onScene,
    onTravel: options.onTravel,
    onPin: options.onPin,
    onFlow: options.onFlow,
    onStatus: options.onStatus,
  }

  const { view, travel, scenes, snap, once, pin, root, enter, exit } = options
  const hasTravelCb = !!options.onTravel
  const hasSceneCb = !!options.onScene
  const hasPinCb = !!options.onPin

  return useAttachedRef<T>(
    (node) =>
      track(node, {
        view,
        travel,
        scenes,
        snap,
        once,
        pin,
        root,
        enter,
        exit,
        onLive: (live) => callbacksRef.current.onLive?.(live),
        onFlow: (flow) => callbacksRef.current.onFlow?.(flow),
        onStatus: (status) => callbacksRef.current.onStatus?.(status),
        onScene: hasSceneCb ? (scene) => callbacksRef.current.onScene?.(scene) : undefined,
        onTravel: hasTravelCb
          ? (t, viewport) => callbacksRef.current.onTravel?.(t, viewport)
          : undefined,
        onPin: hasPinCb
          ? (p) => callbacksRef.current.onPin?.(p)
          : undefined,
      }),
    [view, travel, scenes, snap, once, pin, root, enter, exit, hasSceneCb, hasTravelCb, hasPinCb]
  )
}

/**
 * Animation knobs as component attributes. Sugar that compiles to the
 * corresponding CSS variables. The variables stay the real API; these
 * props just save the `style={{'--sv-…'}}` ceremony.
 */
export interface VarProps {
  /** Stagger position (`--sv-order`). */
  order?: number
  /** Travel distance, any CSS length (`--sv-distance`). */
  distance?: string
  /** Per-order delay in ms (`--sv-stagger`). */
  stagger?: number
  /** Transition duration in ms (`--sv-duration`). */
  duration?: number
  /** Timing function (`--sv-ease`). */
  ease?: string
}

function varStyle(
  { order, distance, stagger, duration, ease }: VarProps,
  style?: React.CSSProperties
): React.CSSProperties | undefined {
  if (
    order === undefined &&
    distance === undefined &&
    stagger === undefined &&
    duration === undefined &&
    ease === undefined
  ) {
    return style
  }
  const s: Record<string, string | number> = { ...style }
  if (order !== undefined) s['--sv-order'] = order
  if (distance !== undefined) s['--sv-distance'] = distance
  if (stagger !== undefined) s['--sv-stagger'] = `${stagger}ms`
  if (duration !== undefined) s['--sv-duration'] = `${duration}ms`
  if (ease !== undefined) s['--sv-ease'] = ease
  return s as React.CSSProperties
}

export interface TrackProps
  extends React.HTMLAttributes<HTMLElement>,
    TrackOptions,
    VarProps {
  as?: React.ElementType
}

/** The base building block: a tag tracked by the driver. */
export const Track: React.FC<TrackProps> = ({
  as: Tag = 'div',
  view,
  travel,
  scenes,
  snap,
  once,
  pin,
  root,
  enter,
  exit,
  onLive,
  onScene,
  onTravel,
  onPin,
  onFlow,
  onStatus,
  order,
  distance,
  stagger,
  duration,
  ease,
  className,
  style,
  children,
  ...rest
}) => {
  // A completed `once` reveal is released by the driver and keeps its
  // inline `--sv-live: 1` untracked (driver.ts): the per-frame class
  // re-assert that repairs a React className rewrite only runs for
  // tracked entries. Track owns className, so it has to carry `sv-live`
  // itself once completed, or a later className change drops it (N5).
  const [completed, setCompleted] = useState(false)
  const ref = useTrack({
    view, travel, scenes, snap, once, pin, root, enter, exit, onLive, onScene, onTravel, onPin, onFlow,
    onStatus: (status) => {
      if (status === 'attaching') setCompleted(false)
      else if (status === 'completed') setCompleted(true)
      onStatus?.(status)
    },
  })

  return (
    <Tag
      ref={ref}
      className={[className ? `sv ${className}` : 'sv', completed && 'sv-live'].filter(Boolean).join(' ')}
      style={varStyle({ order, distance, stagger, duration, ease }, style)}
      {...rest}
    >
      {children}
    </Tag>
  )
}

export type ItemEffect = 'rise' | 'fade' | 'slide-l' | 'slide-r' | 'drift' | 'tilt'

export interface ItemProps extends React.HTMLAttributes<HTMLElement>, VarProps {
  as?: React.ElementType
  /** Which preset animates this element (default 'rise'). */
  effect?: ItemEffect
}

/**
 * A child of a tracked section, fully configured by attributes:
 * `<Item effect="rise" order={2} distance="4rem">`. No classes, no
 * style-variable ceremony. Renders `sv-<effect>` + the vars.
 */
export const Item: React.FC<ItemProps> = ({
  as: Tag = 'div',
  effect = 'rise',
  order,
  distance,
  stagger,
  duration,
  ease,
  className,
  style,
  ...rest
}) => (
  <Tag
    className={className ? `sv-${effect} ${className}` : `sv-${effect}`}
    style={varStyle({ order, distance, stagger, duration, ease }, style)}
    {...rest}
  />
)

export interface RevealProps extends Omit<TrackProps, 'scenes' | 'travel'> {
  /** Animate every direct child with an automatic stagger. No classes needed. */
  auto?: boolean
}

/**
 * Entrance section: latches once, children rise in with a stagger.
 * With `auto`, direct children animate in DOM order (opt one out with
 * `sv-skip`); without it, mark children with `sv-rise` / `sv-fade` and
 * order them via `--sv-order`.
 */
export const Reveal: React.FC<RevealProps> = ({ auto, className, ...rest }) => (
  <Track
    once
    className={[auto && 'sv-auto', className].filter(Boolean).join(' ')}
    {...rest}
  />
)

export interface ParallaxProps extends Omit<TrackProps, 'scenes'> {}

/** Continuous drift tied to the scroll position. No transition lag. */
export const Parallax: React.FC<ParallaxProps> = ({ children, ...rest }) => (
  <Track {...rest}>
    <div className="sv-drift">{children}</div>
  </Track>
)

export interface ScenesState {
  /** Current scene index (re-renders only on integer change). */
  scene: number
  goTo: (scene: number, smooth?: boolean) => void
  /** True once reduced motion is confirmed (OS setting or the page's
   * data-sv-motion switch). Starts false so server and first client render
   * match. See `active` for the single condition that governs rendering
   * every scene at once. */
  reduced: boolean
  /** False whenever the scene index is not trustworthy on its own: before
   * the tracker's first successful frame (server render, no JS, not yet
   * attached), after a failed attach, after the pinned stage falls back to
   * document flow (driver.ts applyPinHelper, onFlow), or under reduced
   * motion. `<Scenes>` renders every scene stacked while this is false, so
   * content already in the pinned stretch stays reachable; a hand-rolled
   * `useScenes` consumer should do the same. Starts false so server and
   * first client render match. */
  active: boolean
}

export function useScenes<T extends HTMLElement = HTMLDivElement>(
  count: number,
  options: Omit<TrackOptions, 'scenes' | 'onScene'> = {}
) {
  const [scene, setScene] = useState(0)
  // A shrinking count strands the last index: the driver emits nothing at
  // all when scenes <= 1, so a 5 → 1 change would keep reporting scene 4
  // and every consumer would treat the only scene as past. Clamp here, on
  // the render that sees the new count, instead of waiting for an event
  // that never comes.
  const last = Math.max(count - 1, 0)
  if (scene > last) setScene(last)
  const current = Math.min(scene, last)

  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (effectiveReduce()) setReduced(true)
    return onMotionChange(setReduced)
  }, [])

  const [attached, setAttached] = useState(false)
  const [flowed, setFlowed] = useState(false)
  const onStatusRef = useRef(options.onStatus)
  onStatusRef.current = options.onStatus
  const onFlowRef = useRef(options.onFlow)
  onFlowRef.current = options.onFlow

  const ref = useTrack<T>({
    ...options,
    scenes: count,
    onScene: setScene,
    onStatus: (status) => {
      // A new lease (any dep change in useTrack, a replaced node) starts
      // here. `flowed` is otherwise carried from the PREVIOUS lease until
      // the driver re-announces onFlow, which it only does when the stage
      // has a fit node that does not overflow: a new lease with no fit node
      // never sends it, so a lease that once overflowed stayed inactive
      // forever. Reset it first; a later onFlow(true) in this same lease
      // still lands, since it always comes after 'attaching'.
      if (status === 'attaching') setFlowed(false)
      setAttached(status === 'active')
      onStatusRef.current?.(status)
    },
    onFlow: (flow) => {
      setFlowed(flow)
      onFlowRef.current?.(flow)
    },
  })

  const goTo = useCallback(
    (target: number, smooth = true) => {
      if (ref.current) scrollToScene(ref.current, target, count, smooth, options.root)
    },
    [count, options.root]
  )

  const active = attached && !flowed && !reduced

  return { ref, scene: current, goTo, reduced, active }
}

export interface ScenesProps extends Omit<TrackProps, 'scenes' | 'children'> {
  count: number
  /** Container height; defaults to one viewport per scene. */
  height?: string
  children: (state: ScenesState) => React.ReactNode
}

/**
 * Pinned storytelling: the container is N screens tall, the content sticks
 * and the scroll drives the scene index. The continuous `--sv-scene`
 * variable stays on the element for pure-CSS effects (progress bars).
 */
export interface SplitProps extends React.HTMLAttributes<HTMLElement>, VarProps {
  children: string
  /** 'word' (default) or 'char'. */
  by?: 'word' | 'char'
  as?: React.ElementType
}

// aria-label is prohibited on generic roles (p/span/div). Axe
// `aria-prohibited-attr`: so the readable text is a visually-hidden child.
const SR_ONLY: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
}

/**
 * SplitText-lite, server-rendered: the text arrives as word/char spans with
 * `--sv-order` already in the HTML. No client-side splitting, no layout
 * shift, no hydration flash. Pair with `sv-split-rise` (staggered entrance)
 * or `sv-reading` (scrubbed) on a tracked ancestor.
 */
export const Split: React.FC<SplitProps> = ({
  children,
  by = 'word',
  as: Tag = 'span',
  className,
  style,
  order,
  distance,
  stagger,
  duration,
  ease,
  ...rest
}) => {
  const words = children.split(/\s+/).filter(Boolean)
  let index = 0
  return (
    <Tag
      className={className ? `sv-split ${className}` : 'sv-split'}
      style={{
        '--sv-count': splitParts(children, by).length,
        ...varStyle({ order, distance, stagger, duration, ease }, style),
      } as React.CSSProperties}
      {...rest}
    >
      <span style={SR_ONLY}>{children}</span>
      {words.map((word, w) => (
        <React.Fragment key={w}>
          {w > 0 && ' '}
          {by === 'word' ? (
            <span aria-hidden="true" style={{ '--sv-order': index++ } as React.CSSProperties}>
              {word}
            </span>
          ) : (
            splitParts(word, 'char').map((ch, c) => (
              <span
                key={c}
                aria-hidden="true"
                style={{ '--sv-order': index++ } as React.CSSProperties}
              >
                {ch}
              </span>
            ))
          )}
        </React.Fragment>
      ))}
    </Tag>
  )
}

export const Scenes: React.FC<ScenesProps> = ({
  count,
  height,
  children,
  style,
  className,
  as: Tag = 'div',
  view,
  travel,
  snap,
  once,
  pin,
  root,
  enter,
  exit,
  onLive,
  onScene,
  onTravel,
  onPin,
  onFlow,
  onStatus,
  order,
  distance,
  stagger,
  duration,
  ease,
  ...rest
}) => {
  // Same reasoning as Track (N5): a completed `once` reveal keeps its
  // inline `--sv-live: 1` untracked, so Scenes has to carry `sv-live` in
  // its own rendered className once completed, or a later className
  // change drops it.
  const [completed, setCompleted] = useState(false)
  const { ref, scene, goTo, reduced, active } = useScenes(count, {
    pin: typeof pin === 'string' ? pin : pin === false ? undefined : (height ?? `${count * 100}vh`),
    root,
    enter,
    exit,
    view,
    travel,
    snap,
    once,
    onLive,
    onTravel,
    onPin,
    onFlow,
    onStatus: (status) => {
      if (status === 'attaching') setCompleted(false)
      else if (status === 'completed') setCompleted(true)
      onStatus?.(status)
    },
  })
  const onSceneRef = useRef(onScene)
  onSceneRef.current = onScene
  const sceneCallbackFailed = useRef(false)
  useEffect(() => {
    if (sceneCallbackFailed.current) return
    try { onSceneRef.current?.(scene) }
    catch (error) { sceneCallbackFailed.current = true; reportFailure(error) }
  }, [scene])

  // Which stacked index carries the "current" key. Tracks `scene` only
  // while active; once stacked (attach fails, flow, reduced motion) it
  // stops updating and holds whatever scene was live at the switch, so a
  // scene change during the stacked period moves no key at all. This is
  // what keeps a focused input or a playing video in a stacked scene alive
  // while the reader scrolls past other scenes: `key={scene}` there would
  // move the "current" fragment (and unmount/remount its neighbors) on
  // every scene change.
  const frozenIndexRef = useRef(scene)
  const wasActiveRef = useRef(active)
  // The scroll clock keeps reporting scene changes while stacked, so the
  // frozen index can drift away from the live scene during that period. A
  // stacked -> active switch that lands on a DIFFERENT scene than the one
  // frozen would otherwise hand that scene's state (a focused input, a
  // playing video) the fiber that belongs to the frozen one: the fix is a
  // DELIBERATE remount for that one transition, minted by bumping the
  // "current" key's own suffix. A matching stacked -> active switch (the
  // common case) keeps the key unchanged, so PR #92's no-remount guarantee
  // still holds there (verifier round, N1 follow-up).
  const remountKeyRef = useRef(0)
  if (!wasActiveRef.current && active && frozenIndexRef.current !== scene) {
    remountKeyRef.current++
  }
  wasActiveRef.current = active
  if (active) frozenIndexRef.current = scene
  const currentKey = `current-${remountKeyRef.current}`

  return (
    <Tag
      ref={ref}
      className={[className ? `sv ${className}` : 'sv', completed && 'sv-live'].filter(Boolean).join(' ')}
      style={varStyle({ order, distance, stagger, duration, ease }, style)}
      {...(rest as React.HTMLAttributes<HTMLElement>)}
    >
      <div className="sv-stage">
        {active
          // The current scene always sits under the SAME key, "current", in
          // both branches below: an active->stacked switch (attach, onFlow,
          // reduced motion, a failed/released tracker) or the reverse would
          // otherwise swap a keyed Fragment for a bare (or differently
          // keyed) child at that DOM position, and React unmounts the whole
          // subtree to remount it, destroying video/input/widget state on
          // every page load (active starts false and flips true on attach).
          // A single-item array here, not the bare child, keeps this an
          // array-to-array reconciliation both ways.
          ? [<React.Fragment key={currentKey}>{children({ scene, goTo, reduced, active })}</React.Fragment>]
          // Not active (server render, no JS yet, a failed attach, flow, or
          // reduced motion): the scene index alone is not trustworthy, so
          // every scene renders, stacked, instead of only the one the
          // scroll clock would have picked. Keeps content reachable in
          // every fallback state, not only under reduced motion.
          : Array.from({ length: count }, (_, i) => (
              <React.Fragment key={i === frozenIndexRef.current ? currentKey : i}>
                {children({ scene: i, goTo, reduced, active })}
              </React.Fragment>
            ))}
      </div>
    </Tag>
  )
}

/**
 * Mount a canvas effect (see `scrollvars/canvas`). Callbacks follow the
 * latest-ref pattern. Changing them never remounts the effect.
 */
export function useCanvasEffect(options: EffectOptions): React.RefObject<HTMLCanvasElement> {
  const optionsRef = useRef(options)
  optionsRef.current = options

  const { dprCap, autoPause, context } = options

  return useAttachedRef<HTMLCanvasElement>((node) => {
    const handle = mountEffect(node, {
      dprCap,
      autoPause,
      context,
      setup: (fx) => optionsRef.current.setup?.(fx),
      frame: (fx, dt) => optionsRef.current.frame(fx, dt),
      resize: (fx) => optionsRef.current.resize?.(fx),
    })
    return () => handle.destroy()
  }, [dprCap, autoPause, context])
}

/**
 * Featherweight carousel on native scroll + snap (see `scrollvars/slider`
 * docs in the core module). Returns the container ref, the active index
 * (re-renders only when it changes) and next/prev/goTo controls. Slides get
 * `--sd` / `.sv-active` for pure-CSS animation.
 */
export function useSlider(options: Omit<SliderOptions, 'onSlide'> = {}) {
  const handleRef = useRef<SliderHandle | null>(null)
  const [active, setActive] = useState(0)
  const { snap, drag, duration, axis, align, cssVars, rewind, loop } = options
  const onScrollRef = useRef(options.onScroll)
  onScrollRef.current = options.onScroll

  const ref = useAttachedRef<HTMLDivElement>(
    (node) => {
      const handle = slider(node, {
        snap,
        drag,
        duration,
        axis,
        align,
        cssVars,
        rewind,
        loop,
        onSlide: setActive,
        onScroll: (state) => onScrollRef.current?.(state),
      })
      handleRef.current = handle
      return () => {
        handleRef.current = null
        handle.destroy()
      }
    },
    [snap, drag, duration, axis, align, cssVars, rewind, loop]
  )

  const next = useCallback((smooth?: boolean) => handleRef.current?.next(smooth), [])
  const prev = useCallback((smooth?: boolean) => handleRef.current?.prev(smooth), [])
  const goTo = useCallback(
    (index: number, smooth?: boolean) => handleRef.current?.goTo(index, smooth),
    []
  )

  return { ref, active, next, prev, goTo, handle: handleRef }
}

const BREAKPOINTS: Record<string, number> = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536,
}

/** Media-query CSS for a responsive perView map. Breakpoints ARE media
 * queries here (Tailwind-style keys or raw min-width numbers).
 * Every interpolated part is coerced with Number(): this string goes into a
 * <style> through dangerouslySetInnerHTML, where React's `</style` escaping
 * no longer covers it, and perView can come from untyped data. A NaN renders
 * a declaration the CSS parser drops, never markup. */
function perViewCss(scope: string, perView: Record<string, number>): string {
  let css = ''
  const entries = Object.entries(perView)
    .filter(([key]) => key !== 'base')
    .sort(([a], [b]) => (BREAKPOINTS[a] ?? Number(a)) - (BREAKPOINTS[b] ?? Number(b)))
  if ('base' in perView) css += `${scope}{--sv-per-view:${Number(perView.base)}}`
  for (const [key, value] of entries) {
    // Number(BREAKPOINTS[key] ?? key), not BREAKPOINTS[key] ?? Number(key):
    // a key like "constructor" hits Object.prototype and would interpolate a
    // function's source
    const min = Number(BREAKPOINTS[key] ?? key)
    css += `@media (min-width:${min}px){${scope}{--sv-per-view:${Number(value)}}}`
  }
  return css
}

/**
 * Everything the rail renders, fragments opened, in render order. What the
 * ENGINE counts is the elements in it, which is what `Children.count` gets
 * wrong: a conditional slide (`{show && <Slide/>}`) counts as one and renders
 * none, a fragment counts as one and renders its children, and `cloneElement`
 * on a Fragment drops role and aria-* on the floor. One list feeds rendering,
 * counting and annotation, so the dots, the labels and the engine agree.
 * A child COMPONENT that itself returns a fragment still counts as one slide:
 * only rendering could tell, and the engine reads the real DOM anyway.
 * A child that is not an element (a bare string, a portal) stays in the list
 * untouched: it can carry no annotation and the engine cannot count it, but
 * dropping it would delete content the caller wrote. A portal in particular
 * renders somewhere else entirely, and `toArray().filter(isValidElement)`
 * would have removed it from the document.
 */
function slideList(children: React.ReactNode, prefix = ''): React.ReactNode[] {
  const list: React.ReactNode[] = []
  React.Children.toArray(children).forEach((child) => {
    if (!React.isValidElement<Record<string, unknown>>(child)) {
      list.push(child)
      return
    }
    // toArray keys each level from ".0", so a fragment's children would
    // collide with their uncles without the parent's key in front. The
    // separator is `:` because React escapes `:` (to `=2`) in an element key
    // and never leaves a bare one behind, while `.` and `$` pass through
    // untouched: joined on those, <Fragment key="a"><b/></Fragment> and a
    // sibling keyed "a.$b" both flatten to ".$a.$b".
    const key = prefix ? `${prefix}:${child.key ?? ''}` : (child.key ?? '')
    if (child.type === React.Fragment)
      list.push(...slideList((child.props as { children?: React.ReactNode }).children, key))
    else list.push(key === child.key ? child : React.cloneElement(child, { key }))
  })
  return list
}

export interface SliderComponentProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onScroll'> {
  /** Slides per view. A number, or a responsive map: `{ base: 1.2, md: 2.5, xl: 4 }`
   * (Tailwind breakpoint names or raw min-width numbers). Fractional = peek. */
  perView?: number | Record<string, number>
  /** Gap between slides (px number or CSS length). */
  gap?: number | string
  snap?: 'mandatory' | 'proximity'
  drag?: boolean
  duration?: number
  axis?: 'x' | 'y'
  /** Logical slide alignment; defaults to center. */
  align?: 'start' | 'center' | 'end'
  /** Publish animation CSS variables (default true); disable for plain carousels. */
  cssVars?: boolean
  /** Wrap arrow/keyboard navigation with a return glide (default false). */
  rewind?: boolean
  /** Continuous cycling of original slides; short rails fall back to rewind. */
  loop?: boolean
  arrows?: boolean
  dots?: boolean
  /** Auto-advance interval in ms (wraps to the start). Pauses on hover,
   * keyboard focus, offscreen and hidden tab; renders a visible pause/resume
   * control (APG carousel pattern). */
  autoplay?: number
  /** Accessible name for the carousel region. Default `labels.name`. */
  label?: string
  /** Texts for this instance, over any `<ScrollVarsLabels>` above it. */
  labels?: Partial<SliderLabels>
  pauseIcon?: React.ReactNode
  playIcon?: React.ReactNode
  prevIcon?: React.ReactNode
  nextIcon?: React.ReactNode
  /** Full control over each dot's content; wiring/aria stay handled. */
  renderDot?: (index: number, active: boolean) => React.ReactNode
  onSlide?: (index: number) => void
  children: React.ReactNode
}

/**
 * The batteries-included carousel: `useSlider` + chrome. Everything visual
 * hangs off stable classes (`sv-slider-shell`, `sv-arrow`, `sv-dots`,
 * `sv-dot`) and var knobs (`--sv-arrow-*`, `--sv-dot-*`). Override them
 * globally for the project or per instance via className/style. A ref
 * exposes the full SliderHandle for external controls placed anywhere.
 */
export const Slider = /*#__PURE__*/ React.forwardRef<SliderHandle | null, SliderComponentProps>(
  function Slider(
    {
      perView,
      gap,
      snap,
      drag,
      duration,
      axis,
      align,
      cssVars,
      rewind,
      loop,
      arrows,
      dots,
      autoplay,
      label,
      labels: overrides,
      pauseIcon,
      playIcon,
      prevIcon,
      nextIcon,
      renderDot,
      onSlide,
      className,
      style,
      children,
      // pulled out of rest so the spread cannot replace autoplay's hover
      // pause: both are public props on HTMLAttributes
      onPointerEnter,
      onPointerLeave,
      nonce,
      ...rest
    },
    apiRef
  ) {
    const [navigation, setNavigation] = useState(0)
    const navigationRef = useRef(0)
    const { ref, active, next, prev, goTo, handle } = useSlider({
      snap, drag, duration, axis, align, cssVars, rewind, loop,
      onScroll: (state) => {
        const available = (state.canPrev ? 1 : 0) | (state.canNext ? 2 : 0)
        if (available === navigationRef.current) return
        navigationRef.current = available
        setNavigation(available)
      },
    })
    const uid = React.useId()
    const inherited = React.useContext(LabelsContext).slider
    const text = React.useMemo(() => overlay(inherited, overrides), [inherited, overrides])
    // Internal navigation and pause updates must not recreate unchanged slides.
    const { slides, count } = React.useMemo(() => {
      const items = slideList(children)
      const count = items.filter(React.isValidElement).length
      let position = 0
      const slides = items.map((child) => {
        if (!React.isValidElement<Record<string, unknown>>(child)) return child
        position += 1
        return React.cloneElement(child, {
          role: (child.props.role as string) ?? 'group',
          'aria-roledescription': blank(child.props['aria-roledescription']) ? text.slide : child.props['aria-roledescription'],
          'aria-label': blank(child.props['aria-label'])
            ? formatLabel(text.slideName, { current: position, total: count })
            : child.props['aria-label'],
        })
      })
      return { slides, count }
    }, [children, text.slide, text.slideName])

    React.useImperativeHandle(
      apiRef,
      // delegate at call time. The handle only exists after the passive
      // effect runs, so capturing handle.current here would freeze null
      () => ({
        next: (smooth?: boolean) => handle.current?.next(smooth),
        prev: (smooth?: boolean) => handle.current?.prev(smooth),
        goTo: (index: number, smooth?: boolean) => handle.current?.goTo(index, smooth),
        seek: (progress: number) => handle.current?.seek(progress),
        active: () => handle.current?.active() ?? 0,
        state: () =>
          handle.current?.state() ?? {
            active: 0,
            count: 0,
            position: 0,
            progress: 0,
            dragging: false,
            gliding: false,
            canPrev: false,
            canNext: false,
          },
        // dropping the ref is half the fix: the autoplay interval below keeps
        // firing on its own schedule, but its callback reads handle.current
        // on every tick and early-returns as a no-op the moment it is null
        destroy: () => {
          handle.current?.destroy()
          handle.current = null
        },
      }),
      []
    )

    const onSlideRef = useRef(onSlide)
    onSlideRef.current = onSlide
    const failedSlider = useRef(false)
    const stopAutoplay = useRef<(() => void) | undefined>(undefined)
    useEffect(() => {
      if (failedSlider.current) return
      try { onSlideRef.current?.(active) }
      catch (error) {
        failedSlider.current = true
        const failed = handle.current
        handle.current = null
        try { failed?.destroy() } catch { /* retain callback failure */ }
        try { stopAutoplay.current?.() } catch { /* retain callback failure */ }
        reportFailure(error)
      }
    }, [active])

    // autoplay: pauses on hover, offscreen and hidden tab
    const hovering = useRef(false)
    const [hovered, setHovered] = useState(false)
    const shellRef = useRef<HTMLDivElement>(null)
    const [paused, setPaused] = useState(false)
    const pointerPause = useRef<boolean | undefined>(undefined)
    const pausedRef = useRef(paused)
    pausedRef.current = paused
    // Reduced motion (the OS setting or the page's data-sv-motion switch)
    // starts the rotation paused and pauses it the moment the preference
    // flips; the visible control still resumes it, that is the user asking.
    // An effect rather than the initial state: the server rendered "stop
    // slide rotation" and the first client render has to match it.
    useEffect(() => {
      if (!autoplay || autoplay <= 0 || failedSlider.current) return
      const life = lifetime()
      const pause = () => { pausedRef.current = true; setPaused(true) }
      try {
        life.setup(() => {
          if (effectiveReduce()) pause()
          life.defer(onMotionChange(life.guard((reduced: boolean) => { if (reduced) pause() })))
        })
      } catch (error) { reportFailure(error) }
      return life.stop
    }, [autoplay])
    useEffect(() => {
      if (!autoplay || autoplay <= 0 || failedSlider.current) return
      const life = lifetime()
      stopAutoplay.current = life.stop
      let onscreen = true
      let hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
      let io: IntersectionObserver | undefined
      let timer: ReturnType<typeof setInterval> | undefined
      const el = ref.current
      // WCAG 2.2.2: the pause must be reachable without a mouse. Keyboard
      // focus anywhere inside the slider halts autoplay like hover does
      // Keyboard focus stops rotation until the user explicitly resumes it.
      const onFocusIn = life.guard(() => { pausedRef.current = true; setPaused(true) })
      const focusEl = shellRef.current ?? el
      const pointers = new Set<number>()
      let touching = false
      // Stops the interval itself off screen or with the tab hidden,
      // instead of leaving it running and skipping ticks: a background tab
      // full of never-visible carousels was still waking up on every one
      // of them. Every resume path (pointer up, touch end, intersection
      // back in, tab visible again) funnels through this one function.
      const restart = life.guard(() => {
        clearInterval(timer)
        timer = onscreen && !hidden ? setInterval(advance, autoplay) : undefined
      })
      const onDown = life.guard((event: PointerEvent) => { pointers.add(event.pointerId); clearInterval(timer) })
      const onUp = life.guard((event: PointerEvent) => {
        if (pointers.delete(event.pointerId) && !pointers.size && !touching) restart()
      })
      const clearHover = () => { hovering.current = false; setHovered(false) }
      const cancelInput = life.guard(() => {
        pointers.clear()
        touching = false
        clearHover()
        restart()
      })
      // Native touch scrolling cancels its pointer before the finger lifts.
      const onTouchStart = life.guard(() => { touching = true; clearInterval(timer) })
      const onTouchEnd = life.guard((event: TouchEvent) => {
        if (!touching || event.touches.length) return
        touching = false
        if (!pointers.size) restart()
      })
      const advance = life.guard(() => {
        if (
          pointers.size || touching ||
          pausedRef.current ||
          hovering.current ||
          !onscreen ||
          document.visibilityState === 'hidden'
        )
          return
        const h = handle.current
        if (!h) return
        const s = h.state()
        if (s.dragging) return
        if (!loop && (s.active >= s.count - 1 || s.progress >= 0.999)) h.goTo(0)
        else h.next()
      })
      const listen = (node: EventTarget | null, type: string, fn: EventListener, options?: AddEventListenerOptions) => {
        life.defer(() => node?.removeEventListener(type, fn, options))
        node?.addEventListener(type, fn, options)
      }
      life.defer(() => clearInterval(timer))
      life.defer(() => io?.disconnect())
      try {
        life.setup(() => {
          io = new IntersectionObserver(life.guard((entries: IntersectionObserverEntry[]) => {
            if (!entries.length) return
            onscreen = entries[entries.length - 1].isIntersecting
            if (!pointers.size && !touching) restart()
          }))
          if (el) io.observe(el)
          const onVisibility = life.guard(() => {
            hidden = document.visibilityState === 'hidden'
            if (hidden) cancelInput()
            else if (!pointers.size && !touching) restart()
          })
          listen(document, 'visibilitychange', onVisibility)
          listen(focusEl, 'focusin', onFocusIn)
          listen(el, 'pointerdown', onDown as EventListener)
          listen(el, 'touchstart', onTouchStart, { passive: true })
          listen(window, 'pointerup', onUp as EventListener)
          listen(window, 'pointercancel', onUp as EventListener)
          listen(window, 'blur', cancelInput)
          listen(window, 'pointermove', life.guard((event: PointerEvent) => {
            if (event.pointerType === 'mouse' && event.buttons === 0) onUp(event)
          }) as EventListener)
          listen(window, 'pointerout', life.guard((event: PointerEvent) => {
            if (event.relatedTarget === null) clearHover()
          }) as EventListener)
          listen(window, 'touchend', onTouchEnd as EventListener)
          listen(window, 'touchcancel', onTouchEnd as EventListener)
          restart()
        })
      } catch (error) { reportFailure(error) }
      return () => {
        if (stopAutoplay.current === life.stop) stopAutoplay.current = undefined
        try { life.stop() } catch (error) { reportFailure(error) }
      }
    }, [autoplay, handle, ref, loop])

    // a child combinator, not a descendant one: the rail of a slider nested
    // inside a slide is a descendant of this shell too, and a descendant scope
    // declares --sv-per-view right on it, where the inner shell's own rule can
    // no longer be inherited past it
    const scope = `[data-sv-uid="${uid}"] > .sv-slider`
    const styleVars: Record<string, string | number> = {}
    if (typeof perView === 'number') styleVars['--sv-per-view'] = perView
    if (align) styleVars['--sv-align'] = align
    if (gap !== undefined) styleVars['--sv-gap'] = typeof gap === 'number' ? `${gap}px` : gap

    const rotating = !!autoplay && autoplay > 0 && !paused && !hovered
    return (
      <div
        ref={shellRef}
        role="region"
        aria-roledescription={text.carousel}
        aria-label={blank(label) ? text.name : label}
        className={className ? `sv-slider-shell ${className}` : 'sv-slider-shell'}
        data-sv-uid={uid}
        style={{ ...style, ...styleVars } as React.CSSProperties}
        {...rest}
        onPointerEnter={(event) => {
          hovering.current = true
          setHovered(true)
          onPointerEnter?.(event)
        }}
        onPointerLeave={(event) => {
          hovering.current = false
          setHovered(false)
          onPointerLeave?.(event)
        }}
      >
        {perView && typeof perView === 'object' && (
          // raw text, not a child: react-dom 18 escapes `"` to `&quot;` inside
          // a <style>, and a raw-text entity never decodes, so the quoted uid
          // scope would drop every rule on the server. The raw sink also drops
          // React's `</style` escaping, so perViewCss coerces every value it
          // interpolates. Same CSP story as any inline <style>.
          <style nonce={nonce} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: perViewCss(scope, perView) }} />
        )}
        {!!autoplay && autoplay > 0 && (
          <button
            type="button"
            className="sv-pause"
            aria-label={paused ? text.play : text.pause}
            onPointerDown={() => { pointerPause.current = !paused }}
            onPointerCancel={() => { pointerPause.current = undefined }}
            onClick={() => {
              const next = pointerPause.current
              pointerPause.current = undefined
              setPaused((p) => next ?? !p)
            }}
          >
            {paused ? (playIcon ?? '\u25b6') : (pauseIcon ?? '\u23f8')}
          </button>
        )}
        <div
          ref={ref}
          tabIndex={0}
          className={perView !== undefined ? 'sv-slider sv-cols' : 'sv-slider'}
        >
          {slides}
        </div>
        {
          // Outside the rail: a scroll position, a class or a custom property
          // changing inside the rail is not "text added or changed" and a live
          // region announces none of it. This status is the only thing that
          // actually changes text, so it is the only thing that announces.
          // Silent while autoplay rotates (APG carousel rule): a sighted user
          // sees the motion, a screen reader user would get a slide read out
          // every few seconds with no way to stop it.
        }
        <span role="status" aria-live={rotating ? 'off' : 'polite'} aria-atomic="true" style={SR_ONLY}>
          {count > 0 ? formatLabel(text.status, { current: active + 1, total: count }) : ''}
        </span>
        {arrows && (
          <>
            <button
              type="button"
              className={`sv-arrow sv-arrow-prev${navigation & 1 ? '' : ' sv-disabled'}`}
              aria-label={text.prev}
              aria-disabled={!(navigation & 1)}
              onClick={() => { if (handle.current?.state().canPrev) prev() }}
            >
              {prevIcon ?? '\u2039'}
            </button>
            <button
              type="button"
              className={`sv-arrow sv-arrow-next${navigation & 2 ? '' : ' sv-disabled'}`}
              aria-label={text.next}
              aria-disabled={!(navigation & 2)}
              onClick={() => { if (handle.current?.state().canNext) next() }}
            >
              {nextIcon ?? '\u203a'}
            </button>
          </>
        )}
        {dots && (
          <div className="sv-dots">
            {Array.from({ length: count }, (_, i) =>
              renderDot ? (
                <button
                  key={i}
                  type="button"
                  aria-label={formatLabel(text.goTo, { current: i + 1, total: count })}
                  aria-current={i === active ? 'true' : undefined}
                  aria-disabled={i === active}
                  onClick={() => { if (i !== active) goTo(i) }}
                  style={{ all: 'unset', outline: 'revert', cursor: 'pointer' }}
                >
                  {renderDot(i, i === active)}
                </button>
              ) : (
                <button
                  key={i}
                  type="button"
                  className={i === active ? 'sv-dot on' : 'sv-dot'}
                  aria-label={formatLabel(text.goTo, { current: i + 1, total: count })}
                  aria-current={i === active ? 'true' : undefined}
                  aria-disabled={i === active}
                  onClick={() => { if (i !== active) goTo(i) }}
                />
              )
            )}
          </div>
        )}
      </div>
    )
  }
)

export interface SlideProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Columns this slide spans (per-slide override. Vars cascade). */
  span?: number
}

/** One slide. Per-slide knobs are just vars: `span`, or any `--sv-*` in style. */
export const Slide: React.FC<SlideProps> = ({ span, style, ...rest }) => (
  <div
    style={span ? ({ ...style, '--sv-span': span } as React.CSSProperties) : style}
    {...rest}
  />
)

export interface MarqueeProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Seconds for one full loop (default 30). */
  speed?: number
  /** Texts for this instance, over any `<ScrollVarsLabels>` above it. */
  labels?: Partial<MarqueeLabels>
  children: React.ReactNode
}

/** Infinite strip (logos, taglines): two copies of the children on a CSS
 * animation. Includes a keyboard pause toggle; pauses on hover/focus and
 * stops under prefers-reduced-motion. Static until its toggle driver attaches. */
export const Marquee: React.FC<MarqueeProps> = ({ speed, labels, style, className, children, ...rest }) => {
  const inherited = React.useContext(LabelsContext).marquee
  const pauseText = overlay(inherited, labels).pause
  const ref = useAttachedRef<HTMLDivElement>((node) => toggles(node), [])
  return (
  <div
    ref={ref}
    className={className ? `sv-marquee sv-marquee-controlled ${className}` : 'sv-marquee sv-marquee-controlled'}
    style={
      speed ? ({ ...style, '--sv-marquee-duration': `${speed}s` } as React.CSSProperties) : style
    }
    {...rest}
  >
    <div className="sv-marquee-track">
      {children}
      <span className="sv-marquee-dup" aria-hidden="true" {...INERT}>
        {children}
      </span>
    </div>
    <button type="button" className="sv-marquee-pause" aria-pressed="false"
      data-sv-toggle="sv-paused" data-sv-target=".sv-marquee-track">{pauseText}</button>
  </div>
  )
}

export interface AccordionProps
  extends Omit<React.DetailsHTMLAttributes<HTMLDetailsElement>, 'title'> {
  title: React.ReactNode
  /** Same name = native exclusive group (one open at a time). */
  group?: string
  children: React.ReactNode
}

/** Native <details> with animated height. Accessibility for free. */
export const Accordion: React.FC<AccordionProps> = ({
  title,
  group,
  className,
  children,
  ...rest
}) => (
  <details
    className={className ? `sv-accordion ${className}` : 'sv-accordion'}
    name={group}
    {...rest}
  >
    <summary>{title}</summary>
    {children}
  </details>
)

export interface ModalProps extends React.DialogHTMLAttributes<HTMLDialogElement> {
  open: boolean
  onClose?: () => void
  children: React.ReactNode
}

/** Native <dialog> + the sv-pop entry/exit preset. */
export const Modal: React.FC<ModalProps> = ({ open, onClose, className, children, ...rest }) => {
  const ref = useRef<HTMLDialogElement>(null)
  // Rendered, so a modal that starts open IS open in the server markup and
  // stays open before hydration and without JS (README: open ones open).
  // Frozen at the first render on purpose: from mount on the effect owns the
  // attribute, and React writing it would strip `open` off a modal dialog
  // without taking it out of the top layer, leaving an invisible dialog that
  // still blocks the page.
  const initialOpen = useRef(open).current
  // Whether THIS effect already promoted the dialog into the top layer.
  const promoted = useRef(false)
  const failed = useRef(false)
  const attached = useRef(false)
  useEffect(() => {
    attached.current = true
    return () => { attached.current = false }
  }, [])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    try {
    // Branch once on real <dialog> support. Without it the element is
    // unknown: `dialog.open` is undefined, so a check on it can only ever
    // open and never close. Drive the attribute in both directions instead,
    // and let styles/state.css keep the unknown element visible (the
    // documented open static panel).
    // set/removeAttribute, never toggleAttribute: the engines that land in
    // this branch are exactly the ones without <dialog> (Safari below 15.4,
    // Firefox below 98), and Safari 11 / Firefox 60 to 62 are inside the
    // README floor while predating toggleAttribute. There it would throw
    // and React would tear the tree down.
    if (failed.current || typeof dialog.showModal !== 'function') {
      if (open) dialog.setAttribute('open', '')
      else dialog.removeAttribute('open')
      return
    }
    if (open) {
      // An `open` attribute (the server markup, or React's own first client
      // render) leaves the dialog open but NOT modal, and showModal() throws
      // on an open NON-modal one: a `!dialog.open` guard would skip it and
      // leave it non-modal forever. Drop the attribute, then promote it.
      // removeAttribute, never close(): close() fires a close event, and a
      // controlled parent answers that by setting open back to false, which
      // closes the modal it just server-rendered open.
      // Exactly once, though. showModal() on an already modal dialog returns
      // early by spec, but dropping the attribute first walks past that early
      // return, and the second call records whatever is focused INSIDE the
      // dialog as the element to restore: close() then aims focus at a hidden
      // node and it falls to the body instead of the trigger. StrictMode
      // double-invokes this effect in development, which is the default in
      // Next.js and in the Vite and CRA templates.
      // A ref, not `dialog.matches(':modal')`: that selector throws a
      // SyntaxError in Chrome 61 to 104, which have <dialog> without `:modal`
      // and are inside the README floor.
      if (!dialog.open) dialog.showModal()
      else if (!promoted.current) {
        dialog.removeAttribute('open')
        dialog.showModal()
      }
      promoted.current = true
    } else {
      promoted.current = false
      if (dialog.open) dialog.close()
    }
    } catch (error) {
      const firstFailure = !failed.current
      failed.current = true
      promoted.current = false
      try {
        if (typeof dialog.close === 'function' && dialog.open) dialog.close()
        if (open) dialog.setAttribute('open', '')
        else dialog.removeAttribute('open')
      } catch { /* preserve the promotion error */ }
      if (firstFailure) reportFailure(error)
    }
  }, [open])

  return (
    <dialog
      ref={ref}
      className={className ? `sv-pop ${className}` : 'sv-pop'}
      open={initialOpen}
      onClose={() => {
        if (failed.current || !attached.current) return
        try { onClose?.() }
        catch (error) { failed.current = true; reportFailure(error) }
      }}
      {...rest}
    >
      {children}
    </dialog>
  )
}

/** Pointer tilt for every `.sv-tilt` descendant. One delegated listener. */
export function usePointer<T extends HTMLElement = HTMLDivElement>(
  options: PointerOptions = {}
): React.RefObject<T> {
  const selector = options.selector

  return useAttachedRef<T>((node) => trackPointer(node, { selector }), [selector])
}
