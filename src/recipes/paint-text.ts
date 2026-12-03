// Glyph rectangles come from the browser's layout. Calibrate their baseline once
// per rasterization so explicit breaks and naturally wrapped lines both work.
export function paintText(ctx: CanvasRenderingContext2D, heading: HTMLElement, bounds: DOMRect, style: CSSStyleDeclaration) {
  const probe = document.createElement('span')
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;padding:0;border:0;'
  probe.style.font = ctx.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ')
  probe.style.lineHeight = style.lineHeight
  const sample = document.createTextNode('M')
  const marker = document.createElement('i')
  marker.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline;'
  probe.append(sample, marker)
  document.body.append(probe)
  const range = document.createRange()
  range.selectNodeContents(sample)
  const baseline = marker.getBoundingClientRect().top - range.getBoundingClientRect().top
  probe.remove()

  ctx.fillStyle = 'white'
  if ('letterSpacing' in ctx) ctx.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
  const language = heading.closest('[lang]')?.getAttribute('lang') || undefined
  const displayText = (text: string) => {
    if (style.textTransform === 'uppercase') return text.toLocaleUpperCase(language)
    if (style.textTransform === 'lowercase') return text.toLocaleLowerCase(language)
    return text
  }
  const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT)
  let node: Node | null
  while ((node = walker.nextNode())) {
    const text = node.textContent ?? ''
    for (const match of text.matchAll(/\S+/gu)) {
      const start = match.index!
      const word = match[0]
      range.setStart(node, start)
      range.setEnd(node, start + word.length)
      const rects = range.getClientRects()
      if (!rects.length) continue
      if (rects.length === 1) {
        ctx.fillText(displayText(word), rects[0].left - bounds.left, rects[0].top - bounds.top + baseline)
        continue
      }
      // CSS can break a single long word across lines.
      let offset = start
      for (const char of word) {
        range.setStart(node, offset)
        offset += char.length
        range.setEnd(node, offset)
        const rect = range.getBoundingClientRect()
        ctx.fillText(displayText(char), rect.left - bounds.left, rect.top - bounds.top + baseline)
      }
    }
  }
}
