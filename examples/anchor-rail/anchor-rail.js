// Window scrolling, non-overlapping sections in document flow, LTR rail.
// Call refresh after a layout/anchor change not reported by ResizeObserver.
function defaultReducedMotion() {
  return document.documentElement.dataset.svMotion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function mountAnchorRail(rail, { axis = rail.dataset.axis || 'horizontal', regions, reducedMotion = defaultReducedMotion, activationOffset = 4, scope } = {}) {
  const vertical = axis === 'vertical'
  const track = rail.querySelector('[data-track]')
  const indicator = track.querySelector('[data-indicator]')
  const staticRegions = regions ? Array.from(regions) : []
  let items = [], sections = [], tones = [], current, frame = 0, dirty = true, realign = false
  const observed = new Set()
  const observer = new ResizeObserver(refresh)

  function measure() {
    const regionList = scope && !regions ? scope.querySelectorAll('[data-rail-dark]') : staticRegions
    const watched = new Set([document.body, rail, ...regionList])
    const scrollY = window.scrollY
    const trackRect = track.getBoundingClientRect()
    items = []
    for (const link of track.querySelectorAll('a[href^="#"]')) {
      let id
      try { id = decodeURIComponent(link.hash.slice(1)) } catch { continue }
      const section = document.getElementById(id)
      if (!section) continue
      watched.add(section)
      watched.add(link)
      const target = section.getBoundingClientRect()
      const rect = link.getBoundingClientRect()
      items.push({ link, start: rect[vertical ? 'top' : 'left'] - trackRect[vertical ? 'top' : 'left'],
        size: rect[vertical ? 'height' : 'width'], top: target.top + scrollY, bottom: target.bottom + scrollY })
    }
    sections = items.slice().sort((a, b) => a.top - b.top)
    tones = Array.from(regionList, region => {
      const rect = region.getBoundingClientRect()
      return { top: rect.top + scrollY, bottom: rect.bottom + scrollY, left: rect.left, right: rect.right }
    }).sort((a, b) => a.top - b.top)
    for (const node of observed) if (!watched.has(node)) { observer.unobserve(node); observed.delete(node) }
    for (const node of watched) if (!observed.has(node)) { observer.observe(node); observed.add(node) }
    const last = items.at(-1)
    const tail = Math.max(0, (vertical ? rail.clientHeight : rail.clientWidth) - (last?.size || 0))
    track.style.setProperty('--rail-tail', tail + 'px')
  }

  function containing(ranges, y) {
    let low = 0, high = ranges.length
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (ranges[mid].top <= y) low = mid + 1
      else high = mid
    }
    const item = ranges[low - 1]
    return item && y < item.bottom ? item : undefined
  }

  function update() {
    frame = 0
    const measured = dirty
    dirty = false
    // The sticky rail can move on screen before pinning or at its parent's end.
    const box = rail.getBoundingClientRect()
    const y = window.scrollY
    if (measured) measure()
    const active = containing(sections, y + (vertical ? box.top : box.bottom) + activationOffset)
    const tone = containing(tones, y + box.top + box.height / 2)
    const x = box.left + box.width / 2
    const dark = Boolean(tone && x >= tone.left && x < tone.right)
    if (rail.hasAttribute('data-over-dark') !== dark) rail.toggleAttribute('data-over-dark', dark)
    if (active?.link !== current || measured || realign) {
      realign = false
      if (current !== active?.link) {
        current?.removeAttribute('aria-current')
        current = active?.link
        current?.setAttribute('aria-current', 'location')
      }
      indicator.hidden = !active
      if (active) {
        indicator.style[vertical ? 'height' : 'width'] = active.size + 'px'
        indicator.style.transform = 'translate' + (vertical ? 'Y' : 'X') + '(' + active.start + 'px)'
        const behavior = measured || reducedMotion() ? 'instant' : 'smooth'
        rail.scrollTo(vertical ? { top: active.start, behavior } : { left: active.start, behavior })
      }
    }
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(update) }
  function refresh() { dirty = true; schedule() }
  function finishRailMotion(event) {
    if (!event.target.closest?.('a[href^="#"]')) return
    // End a pending rail animation before the browser starts its fragment scroll.
    rail.scrollTo({ left: rail.scrollLeft, top: rail.scrollTop, behavior: 'instant' })
    realign = true
    schedule()
  }
  // Streamed sections and App Router replacements can change offsets without resizing the body.
  const changes = scope && new MutationObserver(refresh)
  changes?.observe(scope, { subtree: true, childList: true, attributes: true, attributeFilter: ['id', 'href', 'data-rail-dark'] })
  rail.addEventListener('click', finishRailMotion)
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', refresh)
  update()
  return { refresh, destroy() {
    rail.removeEventListener('click', finishRailMotion)
    window.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', refresh)
    changes?.disconnect()
    observer.disconnect()
    cancelAnimationFrame(frame)
    current?.removeAttribute('aria-current')
    indicator.hidden = true
    indicator.style.removeProperty(vertical ? 'height' : 'width')
    indicator.style.removeProperty('transform')
    rail.removeAttribute('data-over-dark')
    track.style.removeProperty('--rail-tail')
  } }
}
