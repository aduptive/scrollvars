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
export type Impact = 'ring' | 'drop' | 'stone'
export type LightTarget = 'text' | 'background'
export type WaterLight = {
  target: LightTarget,
  enabled: boolean, intensity: number, scale: number, speed: number,
  sharpness: number, turbulence: number, angle: number, color: string,
}
export type LiquidRippleOptions = {
  hover?: Partial<RippleMotion & { enabled: boolean }>,
  click?: Partial<RippleMotion & { enabled: boolean, impact: Impact }>,
  caustics?: Partial<WaterLight>,
}

export const rippleDefaults = {
  hover: { enabled: true, radius: 155, strength: 4.5, speed: .70, duration: .95 },
  click: { enabled: true, impact: 'ring' as Impact, radius: 720, strength: 9, speed: .80, duration: 5.6 },
  caustics: { enabled: false, target: 'background' as LightTarget, intensity: .46, scale: 160, speed: .62, sharpness: .68, turbulence: .58, angle: 25, color: '#acfff1' },
}

export const waterPresets = {
  rings: rippleDefaults,
  lagoon: {
    hover: { ...rippleDefaults.hover, strength: 3 },
    click: { ...rippleDefaults.click, impact: 'drop' },
    caustics: { ...rippleDefaults.caustics, enabled: true },
  },
  pool: {
    hover: { ...rippleDefaults.hover, strength: 6 },
    click: { ...rippleDefaults.click, impact: 'stone', strength: 13, duration: 7 },
    caustics: { ...rippleDefaults.caustics, enabled: true, scale: 110, intensity: .64, speed: .95, sharpness: .82, color: '#bbf5ff' },
  },
  reflections: {
    hover: { ...rippleDefaults.hover, enabled: false },
    click: { ...rippleDefaults.click, enabled: false },
    caustics: { ...rippleDefaults.caustics, enabled: true, scale: 215, speed: .34, color: '#ffe7aa' },
  },
} satisfies Record<string, LiquidRippleOptions>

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
// The first slot follows the cursor. Remaining slots hold independently timed impacts.
uniform vec3 pulses[PULSE_CAPACITY];
uniform int pulseCount;
uniform bool lightOnText;
uniform vec4 hoverMotion;
uniform vec4 clickMotion;
uniform vec2 hoverPhaseGain;
uniform float impact;
uniform float drawType;
uniform vec4 lightMotion; // intensity, cell size, sharpness, curvature
uniform vec3 lightColor;
uniform vec2 lightDirection;
uniform float waterTime;

// A refracting wave surface concentrates light where its ray mapping folds.
// Approximate that mapping's Jacobian from the curvatures of four crossing swells.
vec3 swell(vec2 p, vec2 dir, float phase, float amplitude) {
  return amplitude * cos(dot(p, dir) + phase) * vec3(dir.x*dir.x, dir.x*dir.y, dir.y*dir.y);
}
float caustic(vec2 point) {
  vec2 p = vec2(dot(point, lightDirection), dot(point, vec2(-lightDirection.y, lightDirection.x)))
    * (8. / lightMotion.y);
  float t = waterTime;
  p += lightMotion.w * vec2(sin(.64*p.y+.31*t), sin(.53*p.x-.24*t));
  vec3 h = swell(p, vec2(.96,.28), t*.58, .87)
    + swell(p, vec2(-.37,1.16), -t*.74, .72)
    + swell(p, vec2(.82,-1.19), t*.38+.8, .41)
    + swell(p, vec2(-1.56,-.55), -t*.47+2.1, .26);
  float depth = .85 + lightMotion.w*.53;
  float jacobian = abs((1.+depth*h.x)*(1.+depth*h.z)-depth*depth*h.y*h.y);
  float width = mix(.33,.055,lightMotion.z);
  float ridge = width / (width + jacobian*jacobian/width);
  return .83*ridge + .17*exp(-2.6*jacobian);
}
void main() {
  vec2 p = uv * size;
  vec2 displacement = vec2(0.);
  for (int i = 0; i < PULSE_CAPACITY; ++i) {
    if (i >= pulseCount) break;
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
      float phase = front / width;
      float wave = cos(phase * 5.);
      if (impact > .5 && impact < 1.5) {
        // A drop produces short capillary ripples behind a narrow leading crest.
        wave = .68*cos(phase*9.) + .32*cos(phase*15. - age*1.2);
      } else if (impact > 1.5) {
        // A heavier impact adds a broad trough and a slower secondary swell.
        wave = 1.12*cos(phase*3.8) - .48*cos(phase*7.3 + age*.57);
      }
      oscillation = clickMotion.y * wave;
    }
    displacement += direction * oscillation * envelope;
  }
  float glyph = texture2D(glyphs, uv + displacement / size).a;
  float opacity = glyph * ink.a;
  float light = 0.;
  if (lightMotion.x > 0. && (!lightOnText || opacity > 0.)) {
    light = caustic(p + displacement*2.) * lightMotion.x;
  }
  if (lightOnText) {
    vec3 litInk = mix(ink.rgb, lightColor, light);
    gl_FragColor = vec4(litInk * opacity * drawType, opacity * drawType);
    return;
  }
  // Composite premultiplied light behind the readable type over any backdrop.
  float reflected = light*(1.-opacity);
  gl_FragColor = vec4(ink.rgb * opacity * drawType + lightColor * reflected, opacity * drawType + reflected);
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

  // Leave uniform space for lighting and material properties on smaller WebGL devices.
  const capacity = Math.max(2, Math.min(64, gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) - 16))
  const waterFragment = `#define PULSE_CAPACITY ${capacity}\n${fragment}`
  const program = gl.createProgram()!
  for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, waterFragment]] as const) {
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
  const pulseCount = gl.getUniformLocation(program, 'pulseCount')
  const lightOnText = gl.getUniformLocation(program, 'lightOnText')
  const ink = gl.getUniformLocation(program, 'ink')
  const hoverUniform = gl.getUniformLocation(program, 'hoverMotion')
  const clickUniform = gl.getUniformLocation(program, 'clickMotion')
  const phaseGain = gl.getUniformLocation(program, 'hoverPhaseGain')
  const motion = { hover: { ...rippleDefaults.hover }, click: { ...rippleDefaults.click } }
  const light = { ...rippleDefaults.caustics }
  const lighting = gl.getUniformLocation(program, 'lightMotion')
  const color = gl.getUniformLocation(program, 'lightColor')
  const direction = gl.getUniformLocation(program, 'lightDirection')
  const time = gl.getUniformLocation(program, 'waterTime')
  const impact = gl.getUniformLocation(program, 'impact')
  const drawType = gl.getUniformLocation(program, 'drawType')
  let phase = 0, lastWaterFrame = 0
  const hasLight = () => light.enabled && light.intensity > 0
  function set(next: LiquidRippleOptions) {
    if (!active) return
    for (const kind of ['hover', 'click'] as const) {
      const settings = motion[kind]
      for (const key of ['radius', 'strength', 'speed', 'duration'] as const) {
        const value = next[kind]?.[key]
        if (typeof value === 'number' && Number.isFinite(value)) settings[key] = Math.max(key === 'strength' ? 0 : .01, value)
      }
      if (typeof next[kind]?.enabled === 'boolean') settings.enabled = next[kind]!.enabled!
      gl.uniform4f(kind === 'hover' ? hoverUniform : clickUniform, settings.radius, settings.strength, settings.speed, settings.duration)
    }
    if (!motion.hover.enabled) slots[0] = null
    if (!motion.click.enabled) {
      slots.fill(null, 1)
      queuedImpacts.length = 0
    }
    if (next.click?.impact && ['ring','drop','stone'].includes(next.click.impact)) motion.click.impact = next.click.impact
    gl.uniform1f(impact, ['ring','drop','stone'].indexOf(motion.click.impact))
    const patch = next.caustics
    if (patch) {
      if (patch.target === 'text' || patch.target === 'background') light.target = patch.target
      if (typeof patch.enabled === 'boolean') light.enabled = patch.enabled
      if (patch.color && /^#[0-9a-f]{6}$/i.test(patch.color)) light.color = patch.color
      for (const key of ['intensity','sharpness','turbulence','scale','speed','angle'] as const) {
        const value = patch[key]
        if (typeof value !== 'number' || !Number.isFinite(value)) continue
        if (key === 'angle') light.angle = value % 360
        else if (key === 'speed') light.speed = Math.max(0,value)
        else if (key === 'scale') light.scale = Math.max(8,value)
        else light[key] = Math.min(1,Math.max(0,value))
      }
    }
    gl.uniform1i(lightOnText, light.target === 'text' ? 1 : 0)
    gl.uniform4f(lighting, light.enabled ? light.intensity : 0, light.scale, light.sharpness, light.turbulence)
    const rgb = parseInt(light.color.slice(1),16)
    gl.uniform3f(color,(rgb >> 16)/255,((rgb >> 8)&255)/255,(rgb & 255)/255)
    const angle = light.angle*Math.PI/180
    gl.uniform2f(direction,Math.cos(angle),Math.sin(angle))
    if (!document.hidden && !prefersReducedMotion() && (hasLight() || painting || slots.some(Boolean))) handle?.resume()
  }
  type Pulse = { x: number, y: number, time: number }
  const slots: (Pulse | null)[] = Array(capacity).fill(null)
  const queuedImpacts: Pulse[] = []
  const values = new Float32Array(capacity * 3)
  let hoverX = 0, hoverY = 0, hoverStart = 0, previousFrame = 0
  let active = true, painting = false, refracting = false, ready = false
  let handle: EffectHandle | undefined
  const surface = target.contains(heading) ? target : heading
  const positioned = getComputedStyle(surface).position === 'static'
  const initialPosition = surface.style.position
  const fillProperty = '-webkit-text-fill-color'
  const initialFill = heading.style.getPropertyValue(fillProperty)
  const fillPriority = heading.style.getPropertyPriority(fillProperty)
  if (positioned) surface.style.position = 'relative'
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;visibility:hidden;border-radius:inherit;'
  surface.append(canvas)

  function renderTypeInCanvas(next: boolean) {
    if (next === refracting) return
    if (next) heading.style.setProperty(fillProperty, 'transparent')
    else heading.style.setProperty(fillProperty, initialFill, fillPriority)
    refracting = next
  }
  function reset() {
    slots.fill(null)
    queuedImpacts.length = 0
    lastWaterFrame = previousFrame = 0
    if (painting) {
      renderTypeInCanvas(false)
      canvas.style.visibility = 'hidden'
      painting = false
    }
    handle?.pause()
  }
  function rasterize() {
    if (!active || !canvas.width || !canvas.height) return
    // Font and layout refreshes must not restart live waves.
    renderTypeInCanvas(false)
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
    if ((hasLight() || slots.some(Boolean)) && !prefersReducedMotion() && !document.hidden) handle?.resume()
  }
  function frame(fx: EffectFrame) {
    if (fx.reducedMotion || document.hidden || !ready) {reset(); return}
    const now = performance.now()
    let count = 0
    for (let i = 0; i < slots.length; i++) {
      let pulse = slots[i]
      const duration = i === 0 ? motion.hover.duration : motion.click.duration
      if (pulse && now - pulse.time >= duration * 1000) slots[i] = pulse = null
      if (!pulse && i > 0 && queuedImpacts.length) {
        pulse = queuedImpacts.shift()!
        pulse.time = now
        slots[i] = pulse
      }
      if (!pulse) { values[i * 3 + 2] = -1; continue }
      const age = (now - pulse.time) / 1000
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
      count = i + 1
    }
    const live = count > 0
    previousFrame = now
    if (!live && !hasLight()) {reset(); return}
    if (hasLight()) {
      if (lastWaterFrame) phase += Math.min(now-lastWaterFrame,64) * .001 * light.speed
      lastWaterFrame = now
      gl.uniform1f(time,phase)
    } else lastWaterFrame = 0
    gl.clear(gl.COLOR_BUFFER_BIT)
    const drawGlyphs = live || (hasLight() && light.target === 'text')
    gl.uniform1f(drawType, drawGlyphs ? 1 : 0)
    gl.uniform1i(pulseCount, count)
    gl.uniform3fv(pulses, values)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    renderTypeInCanvas(drawGlyphs)
    if (!painting) {
      canvas.style.visibility = 'visible'
      painting = true
    }
    if (!live && light.speed === 0) handle?.pause()
  }
  function emit(x: number, y: number, isRing: boolean) {
    if (!(isRing ? motion.click.enabled : motion.hover.enabled)) return
    if (!active || !ready || document.hidden || prefersReducedMotion()) return
    const now = performance.now()
    const box = canvas.getBoundingClientRect()
    const pulse = { x: x - box.left, y: y - box.top, time: now }
    if (isRing) {
      const free = slots.findIndex((slot, i) => i > 0 && !slot)
      if (free < 0 || queuedImpacts.length) queuedImpacts.push(pulse)
      else slots[free] = pulse
    } else {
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
  set(options)
  if (!hasLight()) handle.pause()
  target.addEventListener('pointermove', move, { passive: true })
  target.addEventListener('click', click)
  function syncMotion() {
    if (prefersReducedMotion() || document.hidden) reset()
    else if (hasLight()) handle?.resume()
  }
  const stopMotion = onMotionChange(syncMotion)
  document.addEventListener('visibilitychange', syncMotion)
  document.fonts?.addEventListener('loadingdone', rasterize)
  const observer = new MutationObserver(() => {
    if (!surface.contains(canvas)) surface.append(canvas)
    rasterize()
  })
  observer.observe(heading, { subtree: true, childList: true, characterData: true })
  const headingResize = surface === heading ? null : new ResizeObserver(rasterize)
  headingResize?.observe(heading)
  canvas.addEventListener('webglcontextlost', destroy, { once: true })
  function destroy() {
    if (!active) return
    active = false
    reset()
    stopMotion()
    observer.disconnect()
    headingResize?.disconnect()
    document.removeEventListener('visibilitychange', syncMotion)
    document.fonts?.removeEventListener('loadingdone', rasterize)
    target.removeEventListener('pointermove', move)
    target.removeEventListener('click', click)
    canvas.removeEventListener('webglcontextlost', destroy)
    handle?.destroy()
    canvas.remove()
    if (positioned && surface.style.position === 'relative') surface.style.position = initialPosition
    gl.deleteTexture(texture)
    gl.deleteBuffer(buffer)
    gl.deleteProgram(program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  return {
    get available() { return active },
    set,
    ripple() {
      const box = heading.getBoundingClientRect()
      emit(box.left + box.width * .45, box.top + box.height * .42, true)
    },
    destroy,
  }
}


type Props = React.HTMLAttributes<HTMLHeadingElement> & { as?: 'h1' | 'h2' | 'h3', motion?: LiquidRippleOptions, surfaceSelector?: string }

export function LiquidRipple({ as: Heading = 'h2', motion, children, surfaceSelector, ...props }: Props) {
  const ref = React.useRef<HTMLHeadingElement>(null)
  const handle = React.useRef<ReturnType<typeof mountLiquidRipple> | null>(null)
  React.useEffect(() => {
    if (!ref.current) return
    const surface = surfaceSelector ? ref.current.closest<HTMLElement>(surfaceSelector) : null
    const effect = mountLiquidRipple(ref.current, surface ?? ref.current)
    handle.current = effect
    return () => { handle.current = null; effect.destroy() }
  }, [Heading, surfaceSelector])
  React.useEffect(() => {
    handle.current?.set({
      caustics: { ...rippleDefaults.caustics, ...motion?.caustics },
      hover: { ...rippleDefaults.hover, ...motion?.hover },
      click: { ...rippleDefaults.click, ...motion?.click },
    })
  }, [Heading, surfaceSelector, motion])
  return <Heading {...props} ref={ref}>{children}</Heading>
}
