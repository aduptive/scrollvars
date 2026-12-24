// Read the unit first. Some browsers change delta values for legacy readers.
// Even a large, integral pixel delta can be the first sample of a trackpad flick.
export function eligible(event: WheelEvent, mode: 'discrete' | 'always'): boolean {
  const unit = event.deltaMode
  if (event.deltaX !== 0 || event.deltaZ !== 0 || !Number.isFinite(event.deltaY) || !event.deltaY) return false
  if (!event.cancelable || event.defaultPrevented || event.buttons) return false
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
  return mode === 'always' ? unit === 0 || unit === 1 : unit === 1 && Number.isInteger(event.deltaY)
}

export function locked(): boolean {
  const root = getComputedStyle(document.documentElement)
  const body = getComputedStyle(document.body)
  return [root, body].some(style => /^(hidden|clip)$/.test(style.overflowY) || style.position === 'fixed')
    || root.scrollSnapType !== 'none'
}

export function ownsWheel(event: WheelEvent): boolean {
  for (const node of event.composedPath()) {
    if (!(node instanceof Element)) continue
    if (node.matches('input, textarea, select, [contenteditable], [data-sv-native]')) return true
    if (node === document.body || node === document.documentElement) break
    const style = getComputedStyle(node)
    if (style.overscrollBehaviorY === 'contain' || style.overscrollBehaviorY === 'none') return true
    if (/^(auto|scroll|overlay)$/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return true
  }
  return false
}
