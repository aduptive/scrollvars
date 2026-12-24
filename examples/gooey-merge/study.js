import { track } from '../../dist/index.js'

const $ = selector => document.querySelector(selector)
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const fusion = $('#fusion')
const discs = ['a', 'b', 'c'].map(id => $('#disc-' + id))
const labels = ['a', 'b', 'c'].map(id => $('#label-' + id))
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
function smooth(t) {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}

// Join the circles at matching tangents so the neck has no corner at either end.
function bridge(left, right, radius, angle) {
  if (!angle) return ''
  const dx = radius * Math.cos(angle), dy = radius * Math.sin(angle)
  const a = left + dx, b = right - dx
  if (b <= a) return ''
  const slope = dx / dy
  const handle = Math.min((b - a) * .50, dy * .86 / slope)
  const top = 169 - dy, bottom = 169 + dy, bend = handle * slope
  return `M${a} ${top} C${a+handle} ${top+bend},${b-handle} ${top+bend},${b} ${top}
    L${b} ${bottom} C${b-handle} ${bottom-bend},${a+handle} ${bottom-bend},${a} ${bottom} Z`
}

function drawBar(p) {
  const meet = smooth(p / .62), settle = smooth((p - .62) / .38)
  const left = 135 + 81 * meet - 28 * settle
  const radius = 114 + 38 * meet + 4 * settle
  const centers = [left, 500, 1000-left]
  const angle = smooth((p - .51) / .49) * .98
  const labelScale = radius / 156
  centers.forEach((x, i) => {
    discs[i].setAttribute('cx', x)
    discs[i].setAttribute('cy', 169)
    discs[i].setAttribute('r', radius)
    labels[i].setAttribute('transform', `translate(${x} 169) scale(${labelScale})`)
  })
  $('#bridges').setAttribute('d', bridge(left, 500, radius, angle) + bridge(500, centers[2], radius, angle))
  $('#equals').setAttribute('transform', `translate(${(500 + centers[2])/2} 169)`)
  fusion.value = String(Math.round(p * 100))
}
let barFrame = 0
function replay() {
  cancelAnimationFrame(barFrame)
  if (motion.matches) { drawBar(1); return }
  let start
  function tick(now) {
    start ??= now
    const t = Math.min(1, (now - start) / 2000)
    drawBar(t)
    if (t < 1) barFrame = requestAnimationFrame(tick)
  }
  barFrame = requestAnimationFrame(tick)
}
drawBar(1)
$('#replay').addEventListener('click', replay)
fusion.addEventListener('input', () => {
  cancelAnimationFrame(barFrame)
  drawBar(Number(fusion.value) / 100)
})
track($('.feature'), { view:false, once:true, onLive(live) { if (live) replay() } })

const field = $('.field')
const drop = $('.drop')
let dropX = 65, dropY = 50, pointer = null
const fieldBridge = $('.field-bridge path')
const fieldHeight = fieldBridge.ownerSVGElement.viewBox.baseVal.height

// Coordinates are percentages of the field width. The two divs paint the discs;
// only the small surface between their tangent points needs a new path.
function drawFieldBridge(x, y) {
  const big = 12, small = 7
  const dx = x - 44, dy = (y - 50) * fieldHeight / 100
  const distance = Math.hypot(dx, dy)
  const reach = big + small + 4
  if (distance <= big - small || distance >= reach) {
    fieldBridge.removeAttribute('d')
    return
  }

  const acos = value => Math.acos(clamp(value, -1, 1))
  const contact = (ra, rb) => acos((distance ** 2 + ra ** 2 - rb ** 2) / (2 * distance * ra))
  const weight = .58 * smooth((reach - distance) / (reach - big - small))
  const tangent = acos((big - small) / distance)
  const a = contact(big, small), b = contact(small, big)
  const angleA = a + weight * (tangent - a)
  const angleB = b + weight * (Math.PI - tangent - b)
  const ax = big * Math.cos(angleA), ay = big * Math.sin(angleA)
  const bx = distance - small * Math.cos(angleB), by = small * Math.sin(angleB)
  const span = (bx - ax) / 2
  const handle = (angle, radius) => Math.min(span, .8 * radius * Math.sin(angle) ** 2 / Math.max(.001, Math.abs(Math.cos(angle))))
  const ha = handle(angleA, big), hb = handle(angleB, small)
  const ya = ay - ha * Math.cos(angleA) / Math.sin(angleA)
  const yb = by - hb * Math.cos(angleB) / Math.sin(angleB)
  fieldBridge.setAttribute('transform', `translate(44 ${fieldHeight / 2}) rotate(${Math.atan2(dy, dx) * 180 / Math.PI})`)
  fieldBridge.setAttribute('d', `M${ax} ${-ay} C${ax+ha} ${-ya},${bx-hb} ${-yb},${bx} ${-by}
    V${by} C${bx-hb} ${yb},${ax+ha} ${ya},${ax} ${ay} Z`)
}
function place(x, y) {
  dropX = clamp(x, 8, 92)
  dropY = clamp(y, 15, 85)
  drop.style.left = dropX + '%'
  drop.style.top = dropY + '%'
  drawFieldBridge(dropX, dropY)
}
place(dropX, dropY)
function point(event) {
  const box = field.getBoundingClientRect()
  place(100 * (event.clientX - box.left) / box.width, 100 * (event.clientY - box.top) / box.height)
}
field.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return
  pointer = event.pointerId
  field.setPointerCapture(pointer)
  point(event)
})
field.addEventListener('pointermove', event => { if (pointer === event.pointerId) point(event) })
field.addEventListener('lostpointercapture', () => { pointer = null })
field.addEventListener('keydown', event => {
  const arrows = { ArrowLeft:[-4,0], ArrowRight:[4,0], ArrowUp:[0,-6], ArrowDown:[0,6] }
  if (!arrows[event.key]) return
  event.preventDefault()
  const [dx,dy] = arrows[event.key]
  place(dropX + dx, dropY + dy)
})

const svgNS = 'http://www.w3.org/2000/svg'
const orbits = []
for (let i = 0; i < 6; i++) {
  const arm = document.createElementNS(svgNS, 'g')
  const dot = document.createElementNS(svgNS, 'circle')
  arm.append(dot)
  $('#satellites').append(arm)
  const angle = i * 60
  arm.setAttribute('transform', 'rotate(' + angle + ')')
  dot.setAttribute('cx', 46)
  dot.setAttribute('r', 12 + i % 3 * 2)
  const spin = arm.animate([{transform:'rotate('+angle+'deg)'},{transform:'rotate('+(angle+360)+'deg)'}],{duration:18000,iterations:Infinity})
  const pulse = dot.animate([{transform:'translateX(-28px)'},{transform:'translateX(30px)'}],{duration:2000+i*70,delay:-i*450,iterations:Infinity,direction:'alternate',easing:'ease-in-out'})
  orbits.push(spin,pulse)
}
const toggle = $('#orbit-toggle')
let paused = motion.matches, inView = false
function syncOrbit() {
  const play = !paused && inView && !document.hidden
  for (const animation of orbits) play ? animation.play() : animation.pause()
  toggle.textContent = paused ? 'Animar órbita' : 'Pausar órbita'
}
toggle.addEventListener('click', () => { paused = !paused; syncOrbit() })
new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; syncOrbit() }).observe($('.orbit-stage'))
document.addEventListener('visibilitychange', syncOrbit)
motion.addEventListener('change', () => {
  paused = motion.matches
  if (paused) { cancelAnimationFrame(barFrame); drawBar(1) }
  syncOrbit()
})
syncOrbit()
