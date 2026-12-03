'use client'
import * as React from 'react'

import { mountEffect, type EffectFrame, type EffectHandle } from 'scrollvars/canvas'
import { onMotionChange, prefersReducedMotion } from 'scrollvars'
// Glyph rectangles come from the browser's layout. Calibrate their baseline once
// per rasterization so explicit breaks and naturally wrapped lines both work.
function paintText(ctx: CanvasRenderingContext2D, heading: HTMLElement, bounds: DOMRect, style: CSSStyleDeclaration) {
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


export type RippleMotion = { radius: number, strength: number, speed: number, duration: number }
export type LiquidRippleOptions = { hover?: Partial<RippleMotion>, click?: Partial<RippleMotion> }

// CSS pixels, pixels of refraction, speed multiplier, seconds.
export const rippleDefaults = {
  hover: { radius: 155, strength: 4.5, speed: .70, duration: .95 },
  click: { radius: 720, strength: 9, speed: .80, duration: 5.6 },
} as const

const vertex = `
attribute vec2 corner;
varying vec2 uv;
void main() {
  uv = vec2(.5 + .5 * corner.x, .5 - .5 * corner.y);
  gl_Position = vec4(corner, 0., 1.);
}`
const fragment = `
precision highp float;
varying vec2 uv;
uniform sampler2D glyphs;
uniform vec2 size;
uniform vec4 ink;
// Each active slot holds its center in CSS pixels and age in seconds.
// The first slot follows the cursor. Three further slots hold expanding rings.
uniform vec3 pulses[4];
uniform vec4 hoverMotion;
uniform vec4 clickMotion;
uniform vec2 hoverPhaseGain;
void main() {
  vec2 p = uv * size;
  vec2 displacement = vec2(0.);
  for (int i = 0; i < 4; ++i) {
    float age = pulses[i].z;
    if (age < 0.) continue;
    vec2 delta = p - pulses[i].xy;
    float distanceToOrigin = length(delta);
    vec2 direction = delta / max(distanceToOrigin, 1.);
    float envelope, oscillation;
    if (i == 0) {
      float radial = distanceToOrigin / hoverMotion.x;
      envelope = (1. - smoothstep(0., 1., radial)) * (1. - smoothstep(0., hoverMotion.w, age));
      oscillation = hoverMotion.y * sin(radial * 5.8 - hoverPhaseGain.x) * hoverPhaseGain.y;
    } else {
      // Pace the wave across its configured radius over its lifetime.
      float front = distanceToOrigin - clickMotion.x * (age / clickMotion.w) * clickMotion.z;
      float width = clamp(clickMotion.x * .2, 65., 200.);
      float train = front < 0. ? width * 3. : width;
      envelope = (1. - smoothstep(0., train, abs(front)))
        * (1. - smoothstep(clickMotion.x * .8, clickMotion.x, distanceToOrigin))
        * (1. - smoothstep(clickMotion.w * .4, clickMotion.w, age))
        * smoothstep(0., .12, age);
      oscillation = clickMotion.y * cos(front / width * 5.);
    }
    displacement += direction * oscillation * envelope;
  }
  float glyph = texture2D(glyphs, uv + displacement / size).a;
  float opacity = glyph * ink.a;
  gl_FragColor = vec4(ink.rgb * opacity, opacity);
}`

/** Apply to a uniformly styled LTR heading. The optional target extends the hit area. */
function mountLiquidRipple(heading: HTMLElement, target = heading, options: LiquidRippleOptions = {}) {
  const canvas = document.createElement('canvas')
  const source = document.createElement('canvas')
  const glyphContext = source.getContext('2d')
  const webgl = canvas.getContext('webgl', {alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false})
  const fallback = { get available() { return false }, set(_next: LiquidRippleOptions) {}, ripple() {}, destroy() {} }
  if (!webgl || !glyphContext || !window.ResizeObserver || !window.IntersectionObserver) return fallback
  const gl = webgl
  const ctx = glyphContext

  const program = gl.createProgram()!
  for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return fallback
  }
  gl.useProgram(program)
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW)
  const corner = gl.getAttribLocation(program, 'corner')
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, param, gl.CLAMP_TO_EDGE)
  for (const param of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, param, gl.LINEAR)
  const size = gl.getUniformLocation(program, 'size')
  const pulses = gl.getUniformLocation(program, 'pulses[0]')
  const ink = gl.getUniformLocation(program, 'ink')
  const hoverUniform = gl.getUniformLocation(program, 'hoverMotion')
  const clickUniform = gl.getUniformLocation(program, 'clickMotion')
  const phaseGain = gl.getUniformLocation(program, 'hoverPhaseGain')
  const motion = { hover: { ...rippleDefaults.hover } as RippleMotion, click: { ...rippleDefaults.click } as RippleMotion }
  function set(next: LiquidRippleOptions) {
    for (const kind of ['hover', 'click'] as const) {
      const settings = motion[kind]
      for (const key of ['radius', 'strength', 'speed', 'duration'] as const) {
        const value = next[kind]?.[key]
        if (typeof value === 'number' && Number.isFinite(value)) settings[key] = Math.max(key === 'strength' ? 0 : .01, value)
      }
      gl.uniform4f(kind === 'hover' ? hoverUniform : clickUniform, settings.radius, settings.strength, settings.speed, settings.duration)
    }
  }
  set(options)
  type Pulse = { x: number, y: number, time: number }
  const slots: (Pulse | null)[] = Array(4).fill(null)
  const values = new Float32Array(12)
  let hoverX = 0, hoverY = 0, hoverStart = 0, previousFrame = 0
  let ring = 0, active = true, painting = false, ready = false
  let handle: EffectHandle | undefined
  const positioned = getComputedStyle(heading).position === 'static'
  const initialPosition = heading.style.position
  const fillProperty = '-webkit-text-fill-color'
  const initialFill = heading.style.getPropertyValue(fillProperty)
  const fillPriority = heading.style.getPropertyPriority(fillProperty)
  if (positioned) heading.style.position = 'relative'
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;visibility:hidden;'
  heading.append(canvas)

  function reset() {
    slots.fill(null)
    previousFrame = 0
    if (painting) {
      heading.style.setProperty(fillProperty, initialFill, fillPriority)
      canvas.style.visibility = 'hidden'
      painting = false
    }
    handle?.pause()
  }
  function rasterize() {
    if (!active || !canvas.width || !canvas.height) return
    reset()
    const box = canvas.getBoundingClientRect()
    if (!box.width || !box.height) {ready = false; return}
    source.width = canvas.width
    source.height = canvas.height
    const style = getComputedStyle(heading)
    ctx.fillStyle = style.getPropertyValue(fillProperty) || style.color
    ctx.fillRect(0, 0, 1, 1)
    const [r,g,b,a] = ctx.getImageData(0, 0, 1, 1).data
    gl.uniform4f(ink, r/255, g/255, b/255, a/255)
    ctx.clearRect(0, 0, source.width, source.height)
    ctx.setTransform(source.width / box.width, 0, 0, source.height / box.height, 0, 0)
    paintText(ctx, heading, box, style)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(size, box.width, box.height)
    ready = true
  }
  function frame(fx: EffectFrame) {
    if (fx.reducedMotion || !ready) {reset(); return}
    const now = performance.now()
    let live = false
    for (let i = 0; i < slots.length; i++) {
      const pulse = slots[i]
      if (!pulse) { values[i * 3 + 2] = -1; continue }
      const age = (now - pulse.time) / 1000
      if (age >= (i === 0 ? motion.hover.duration : motion.click.duration)) {
        slots[i] = null
        values[i * 3 + 2] = -1
        continue
      }
      values[i * 3] = pulse.x
      values[i * 3 + 1] = pulse.y
      if (i === 0) {
        const blend = 1 - Math.exp(-Math.max(0, now - previousFrame) / 85)
        hoverX += (pulse.x - hoverX) * blend
        hoverY += (pulse.y - hoverY) * blend
        values[0] = hoverX
        values[1] = hoverY
        const elapsed = (now - hoverStart) / 1000
        gl.uniform2f(phaseGain, elapsed * 9 * motion.hover.speed, 1 - Math.exp(-elapsed * 12))
      }
      values[i * 3 + 2] = age
      live = true
    }
    previousFrame = now
    if (!live) {reset(); return}
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform3fv(pulses, values)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (!painting) {
      heading.style.setProperty(fillProperty, 'transparent')
      canvas.style.visibility = 'visible'
      painting = true
    }
  }
  function emit(x: number, y: number, isRing: boolean) {
    if (!active || !ready || document.hidden || prefersReducedMotion()) return
    const now = performance.now()
    const box = canvas.getBoundingClientRect()
    const pulse = { x: x - box.left, y: y - box.top, time: now }
    if (isRing) slots[1 + ring++ % 3] = pulse
    else {
      if (!slots[0]) {
        hoverX = pulse.x
        hoverY = pulse.y
        hoverStart = previousFrame = now
      }
      slots[0] = pulse
    }
    handle?.resume()
  }
  function move(event: PointerEvent) {
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') emit(event.clientX, event.clientY, false)
  }
  function click(event: MouseEvent) { emit(event.clientX, event.clientY, true) }
  handle = mountEffect(canvas, { context: null, dprCap: 2, resize: rasterize, frame })
  handle.pause()
  target.addEventListener('pointermove', move, { passive: true })
  target.addEventListener('click', click)
  const stopMotion = onMotionChange(reset)
  document.addEventListener('visibilitychange', reset)
  document.fonts?.addEventListener('loadingdone', rasterize)
  const observer = new MutationObserver(() => {
    if (!heading.contains(canvas)) heading.append(canvas)
    rasterize()
  })
  observer.observe(heading, { subtree: true, childList: true, characterData: true })
  canvas.addEventListener('webglcontextlost', destroy, { once: true })
  function destroy() {
    if (!active) return
    active = false
    reset()
    stopMotion()
    observer.disconnect()
    document.removeEventListener('visibilitychange', reset)
    document.fonts?.removeEventListener('loadingdone', rasterize)
    target.removeEventListener('pointermove', move)
    target.removeEventListener('click', click)
    canvas.removeEventListener('webglcontextlost', destroy)
    handle?.destroy()
    canvas.remove()
    if (positioned && heading.style.position === 'relative') heading.style.position = initialPosition
    gl.deleteTexture(texture)
    gl.deleteBuffer(buffer)
    gl.deleteProgram(program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  return {
    get available() { return active },
    set,
    ripple() {
      const box = canvas.getBoundingClientRect()
      emit(box.left + box.width * .45, box.top + box.height * .42, true)
    },
    destroy,
  }
}


type Props = React.HTMLAttributes<HTMLHeadingElement> & { as?: 'h1' | 'h2' | 'h3', motion?: LiquidRippleOptions }

export function LiquidRipple({ as: Heading = 'h2', motion, children, ...props }: Props) {
  const ref = React.useRef<HTMLHeadingElement>(null)
  const handle = React.useRef<ReturnType<typeof mountLiquidRipple> | null>(null)
  React.useEffect(() => {
    if (!ref.current) return
    const effect = mountLiquidRipple(ref.current)
    handle.current = effect
    return () => { handle.current = null; effect.destroy() }
  }, [Heading])
  React.useEffect(() => {
    handle.current?.set({
      hover: { ...rippleDefaults.hover, ...motion?.hover },
      click: { ...rippleDefaults.click, ...motion?.click },
    })
  }, [Heading, motion])
  return <Heading {...props} ref={ref}>{children}</Heading>
}
