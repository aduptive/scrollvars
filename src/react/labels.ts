/**
 * Every word the React kit puts in front of a person or a screen reader.
 * The only file in `src/react/` allowed to hold user-facing text: the
 * hard-coded-text test fails on a literal anywhere else. English defaults;
 * `{current}` (1-based slide number) and `{total}` are placeholders.
 */
export interface SliderLabels {
  /** Accessible name of the carousel region; the `label` prop still wins. */
  name: string
  /** `aria-roledescription` of the region. */
  carousel: string
  /** `aria-roledescription` of each slide. */
  slide: string
  /** Accessible name of each slide. */
  slideName: string
  /** Polite live status after a manual move. */
  status: string
  prev: string
  next: string
  /** Each dot. */
  goTo: string
  /** Autoplay control while paused / while rotating. */
  play: string
  pause: string
}

export interface MarqueeLabels {
  /** Text of the pause toggle (its pressed state is `aria-pressed`). */
  pause: string
}

export interface Labels {
  slider: SliderLabels
  marquee: MarqueeLabels
}

/** Partial overrides, per group: anything omitted keeps the inherited text. */
export type LabelOverrides = { [K in keyof Labels]?: Partial<Labels[K]> }

export const DEFAULT_LABELS: Labels = {
  slider: {
    name: 'carousel',
    carousel: 'carousel',
    slide: 'slide',
    slideName: '{current} of {total}',
    status: 'Slide {current} of {total}',
    prev: 'previous slide',
    next: 'next slide',
    goTo: 'go to slide {current}',
    play: 'start slide rotation',
    pause: 'stop slide rotation',
  },
  marquee: { pause: 'Pause animation' },
}

/** True for a text that names nothing: undefined, null, '' or whitespace. */
export const blank = (text: unknown): boolean => text == null || (typeof text === 'string' && !text.trim())

/** Overlay `over` on `base`, skipping blank values: a missing or empty
 * dictionary key keeps the inherited text instead of leaving a control
 * without a name. */
export function overlay<T extends object>(base: T, over?: Partial<T>): T {
  if (!over) return base
  const out = { ...base }
  for (const key of Object.keys(over) as (keyof T)[]) if (!blank(over[key])) out[key] = over[key] as T[keyof T]
  return out
}

export function mergeLabels(base: Labels, overrides?: LabelOverrides): Labels {
  if (!overrides) return base
  return {
    slider: overlay(base.slider, overrides.slider),
    marquee: overlay(base.marquee, overrides.marquee),
  }
}

/** Fill `{current}` and `{total}`; unknown placeholders stay as written. */
export function formatLabel(template: string, values: { current?: number; total?: number }): string {
  return template.replace(/\{(current|total)\}/g, (match, key: 'current' | 'total') =>
    values[key] === undefined ? match : String(values[key]))
}
