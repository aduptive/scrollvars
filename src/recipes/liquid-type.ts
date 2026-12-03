import { track, refresh, prefersReducedMotion } from '../core/driver.js'
import { onMotionChange } from '../core/motion.js'

export interface LiquidTypeOptions {
  /** Distort the text at the viewport edges. Defaults to true. */
  refraction?: boolean
  /** Gradually soften the text towards the edges. Defaults to false. */
  blur?: boolean
}

export interface LiquidType {
  readonly available: boolean
  set(options: LiquidTypeOptions): void
  destroy(): void
}

const vertex = `
attribute vec2 corner;
varying vec2 uv;
void main() {
  uv = vec2(corner.x * .5 + .5, .5 - corner.y * .5);
  gl_Position = vec4(corner, 0., 1.);
}`
const fragment = `
precision highp float;
varying vec2 uv;
uniform sampler2D glyphs, softGlyphs;
uniform bool refractText, blurText;
uniform vec2 size;
uniform float top, viewport;
uniform vec3 ink, paper;
void main() {
  vec2 p = uv * size;
  float y = top + p.y;
  float band = viewport * .15;
  float depth = clamp(min(y, viewport-y) / band, 0., 1.);
  if (depth >= 1.) discard;
  float edge = 1. - smoothstep(0., 1., depth);
  float unit = clamp(size.x / 900., .55, 1.45);
  vec2 q = vec2(p.x,y) / unit;
  vec2 wave = vec2(8. * sin(q.y*.055 + q.x*.009) + 4. * sin(q.x*.017 - q.y*.024),
                   6. * sin(q.x*.025 + q.y*.013) + 2.5 * cos(q.x*.046 - q.y*.017));
  vec2 lookup = refractText ? uv + wave * (unit * edge) / size : uv;
  float alpha = texture2D(glyphs,lookup).a;
  if (blurText) {
    float mask = depth < .42 ? mix(1., .86, depth / .42)
                 : depth < .72 ? mix(.86, .4, (depth-.42) / .3)
                 : mix(.4, 0., (depth-.72) / .28);
    alpha = mix(alpha, texture2D(softGlyphs, lookup).a, mask);
  }
  // Hand the last third of the band back to the native glyphs gradually.
  // The drawing buffer uses premultiplied alpha for browser compositing.
  float coverage = 1. - smoothstep(.65, 1., depth);
  gl_FragColor = vec4(mix(paper, ink, alpha) * coverage, coverage);
}`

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
        ctx.fillText(word, rects[0].left - bounds.left, rects[0].top - bounds.top + baseline)
        continue
      }
      // CSS can break a single long word across lines.
      let offset = start
      for (const char of word) {
        range.setStart(node, offset)
        offset += char.length
        range.setEnd(node, offset)
        const rect = range.getBoundingClientRect()
        ctx.fillText(char, rect.left - bounds.left, rect.top - bounds.top + baseline)
      }
    }
  }
}

const mounted = new WeakMap<HTMLElement, LiquidType>()

/** Enhance an existing, uniformly styled LTR heading on a solid background. */
export function mountLiquidType(heading: HTMLElement, options: LiquidTypeOptions = {}): LiquidType {
  mounted.get(heading)?.destroy()
  const canvas = document.createElement('canvas')
  const source = document.createElement('canvas')
  const softened = document.createElement('canvas')
  const sharpContext = source.getContext('2d')
  const softContext = softened.getContext('2d')
  const webgl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, depth: false, stencil: false, antialias: false })
  const passive: LiquidType = { available: false, set() {}, destroy() {} }
  if (!webgl || !sharpContext || !softContext || typeof ResizeObserver === 'undefined') return passive
  const gl = webgl, ctx = sharpContext, soft = softContext

  const program = gl.createProgram()!
  const buffer = gl.createBuffer()
  const textures: WebGLTexture[] = []
  let active = true, width = 0, height = 0, softReady = false
  let headingHeight = 0, borderTop = 0
  let blur = options.blur ?? false, refraction = options.refraction ?? true
  let stopTrack: (() => void) | undefined, stopMotion: (() => void) | undefined
  const initialPosition = heading.style.position
  const positioned = getComputedStyle(heading).position === 'static'
  const observer = new ResizeObserver(resize)
  const mutations = new MutationObserver(records => {
    if (!active) return
    // Replacing textContent also removes the decorative canvas.
    if (canvas.parentNode !== heading) heading.append(canvas)
    if (records.some(record => record.addedNodes[0] !== canvas)) resize()
  })
  const uniform = (name: string) => gl.getUniformLocation(program, name)
  let size: WebGLUniformLocation | null, top: WebGLUniformLocation | null, viewport: WebGLUniformLocation | null
  let blurMode: WebGLUniformLocation | null, refractionMode: WebGLUniformLocation | null
  let paper: WebGLUniformLocation | null, ink: WebGLUniformLocation | null

  function destroy() {
    if (!active) return
    active = false
    mounted.delete(heading)
    observer.disconnect()
    mutations.disconnect()
    stopTrack?.()
    stopMotion?.()
    document.removeEventListener('visibilitychange', sync)
    document.fonts?.removeEventListener('loadingdone', resize)
    canvas.removeEventListener('webglcontextlost', destroy)
    canvas.remove()
    if (positioned && heading.style.position === 'relative') heading.style.position = initialPosition
    for (const texture of textures) gl.deleteTexture(texture)
    gl.deleteBuffer(buffer)
    gl.deleteProgram(program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  function draw(y: number) {
    if (!active || !width || canvas.hidden || document.hidden) return
    gl.uniform1f(top, y)
    gl.uniform1f(viewport, window.innerHeight)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  function prepareBlur() {
    softened.width = source.width
    softened.height = source.height
    soft.shadowColor = 'black'
    soft.shadowOffsetX = source.width
    soft.shadowBlur = 3.6 * source.width / width
    soft.drawImage(source, -source.width, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, softened)
    softReady = true
  }

  function sync() {
    if (!active) return
    const wave = refraction && !prefersReducedMotion()
    canvas.hidden = !(wave || blur)
    gl.uniform1i(refractionMode, Number(wave))
    gl.uniform1i(blurMode, Number(blur))
    if (blur && width && !softReady) prepareBlur()
    if (!canvas.hidden) draw(heading.getBoundingClientRect().top + borderTop)
  }

  function resize() {
    if (!active) return
    const rect = heading.getBoundingClientRect()
    headingHeight = rect.height
    borderTop = heading.clientTop
    width = heading.clientWidth
    height = heading.clientHeight
    if (!width || !height) return
    const dpr = Math.min(devicePixelRatio, 2, gl.getParameter(gl.MAX_TEXTURE_SIZE) / Math.max(width, height))
    source.width = canvas.width = Math.ceil(width * dpr)
    source.height = canvas.height = Math.ceil(height * dpr)
    const style = getComputedStyle(heading)
    // Resolve inherited background layers on a single pixel, only on layout changes.
    const backgrounds: string[] = []
    for (let el: HTMLElement | null = heading; el; el = el.parentElement) backgrounds.push(getComputedStyle(el).backgroundColor)
    function sampleColor(location: WebGLUniformLocation | null, colors: string[]) {
      for (const color of colors) {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
      }
      const [r,g,b] = ctx.getImageData(0, 0, 1, 1).data
      gl.uniform3f(location, r / 255, g / 255, b / 255)
    }
    sampleColor(paper, ['white', ...backgrounds.reverse()])
    sampleColor(ink, [style.color])
    ctx.clearRect(0, 0, source.width, source.height)
    ctx.setTransform(source.width / width, 0, 0, source.height / height, 0, 0)
    paintText(ctx, heading, new DOMRect(rect.left + heading.clientLeft, rect.top + heading.clientTop, width, height), style)
    gl.activeTexture(gl.TEXTURE0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
    softReady = false
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.uniform2f(size, width, height)
    sync()
    refresh()
  }

  try {
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, code)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('Liquid type shader unavailable')
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW)
    const corner = gl.getAttribLocation(program, 'corner')
    gl.enableVertexAttribArray(corner)
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
    for (const [unit, sampler] of ['glyphs', 'softGlyphs'].entries()) {
      const texture = gl.createTexture()!
      textures.push(texture)
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      for (const param of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, param, gl.CLAMP_TO_EDGE)
      for (const param of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, param, gl.LINEAR)
      gl.uniform1i(uniform(sampler), unit)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    }
    size = uniform('size')
    top = uniform('top')
    viewport = uniform('viewport')
    paper = uniform('paper')
    ink = uniform('ink')
    refractionMode = uniform('refractText')
    blurMode = uniform('blurText')
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;'
    if (positioned) heading.style.position = 'relative'
    heading.append(canvas)
    resize()
    observer.observe(heading)
    mutations.observe(heading, { subtree: true, childList: true, characterData: true })
    document.fonts?.addEventListener('loadingdone', resize)
    stopTrack = track(heading, { view: false, onTravel(t) {
      const vp = window.innerHeight
      draw(vp - t * (vp + headingHeight) + borderTop)
    } })
    stopMotion = onMotionChange(sync)
    canvas.addEventListener('webglcontextlost', destroy, { once: true })
    document.addEventListener('visibilitychange', sync)
  } catch {
    destroy()
    return passive
  }
  const effect: LiquidType = {
    get available() { return active },
    set(next) {
      refraction = next.refraction ?? refraction
      blur = next.blur ?? blur
      sync()
    },
    destroy,
  }
  mounted.set(heading, effect)
  return effect
}
