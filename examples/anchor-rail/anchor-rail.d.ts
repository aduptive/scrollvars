export function mountAnchorRail(rail: HTMLElement, options?: {
  axis?: 'horizontal' | 'vertical'
  activationOffset?: number
  regions?: Iterable<Element>
  reducedMotion?: () => boolean
  scope?: Element
}): { refresh(): void; destroy(): void }
