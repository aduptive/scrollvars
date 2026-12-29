const $ = selector => document.querySelector(selector)
const glPanel = $('#gl')
const cssPanel = $('#article')
const canvas = $('#gl canvas')
const lens = $('.lens')
const input = $('#position')
const run = $('#run')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const chromium = navigator.userAgentData?.brands?.some(b => b.brand === 'Chromium') ??
  /(?:Chrome|Chromium)\//.test(navigator.userAgent)
let glass
let uploaded = false
let failed = false
let running = false
let cancelled = false
let stageWidth = 0
let mapSize = ''

// Rounded rectangle in a 4:3 scene. Each arc uses four vertices of Glass's 16-point polygon.
function glassPoints() {
  const points = []
  const rx = .07, ry = rx * 4 / 3
  for (const [cx, cy, start] of [
    [.77 - rx, .26 + ry, -90], [.77 - rx, .74 - ry, 0],
    [.23 + rx, .74 - ry, 90], [.23 + rx, .26 + ry, 180]
  ]) {
    for (let i = 0; i < 4; i++) {
      const angle = (start + 30 * i) * Math.PI / 180
      points.push(cx + rx * Math.cos(angle), cy + ry * Math.sin(angle))
    }
  }
  return points
}

// The red and green channels encode the inward sampling direction at the rim.
function buildMap() {
  const width = Math.round(lens.offsetWidth), height = Math.round(lens.offsetHeight)
  if (!width || !height) return
  const sceneWidth = cssPanel.querySelector('.scene').clientWidth
  const size = [width, height, sceneWidth].join('x')
  if (size === mapSize) return
  mapSize = size
  const radius = sceneWidth * .07, rim = sceneWidth * .065
  const map = document.createElement('canvas')
  map.width = width
  map.height = height
  const ctx = map.getContext('2d')
  const pixels = ctx.createImageData(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + .5 - width / 2, py = y + .5 - height / 2
      const qx = Math.abs(px) - width / 2 + radius, qy = Math.abs(py) - height / 2 + radius
      const ax = Math.max(qx, 0), ay = Math.max(qy, 0)
      const len = Math.hypot(ax, ay)
      const inset = radius - len - Math.min(Math.max(qx, qy), 0)
      const weight = inset >= 0 && inset < rim ? (1 - inset / rim) ** 2 : 0
      const nx = len ? ax / len : Number(qx > qy)
      const ny = len ? ay / len : Number(qy >= qx)
      const index = 4 * (x + width * y)
      pixels.data[index] = 128 - 127 * weight * Math.sign(px) * nx
      pixels.data[index + 1] = 128 - 127 * weight * Math.sign(py) * ny
      pixels.data[index + 2] = 128
      pixels.data[index + 3] = 255
    }
  }
  ctx.putImageData(pixels, 0, 0)
  const image = $('#map')
  image.setAttribute('width', width)
  image.setAttribute('height', height)
  image.setAttribute('href', map.toDataURL())
  $('#displace').setAttribute('scale', sceneWidth * .088)
  lens.classList.add('svg')
}

function move(position, active) {
  if (active !== 'css') glass?.update({ position: 42 + position })
  if (active !== 'gl') lens.style.transform = 'translateX(' + (100 * position / 54) + '%)'
}

function availability() {
  run.disabled = failed || !uploaded || running || reduced.matches
  input.disabled = running || reduced.matches
  if (reduced.matches) $('#status').textContent = 'Movimento reduzido ativo. Comparação visual estática.'
}

function glassError() {
  failed = true
  cancelled = true
  $('#gl-info').textContent = 'WebGL indisponível neste navegador.'
  availability()
}

async function init() {
  await Promise.all(Array.from(document.images, img => img.decode()))
  $('#article-info').textContent = chromium ? 'Chromium · deslocamento SVG sobre o fundo' : 'CSS · vidro fosco sobre o fundo'
  if (chromium) {
    buildMap()
    new ResizeObserver(buildMap).observe(lens)
  }
  glass = SVGlass.mountGlass(canvas, {
    points: glassPoints(), dprCap: devicePixelRatio, edgeWidth: 6.5, refraction: 55, dispersion: 0,
    edgeGlow: 24, blur: 0,
    source() {
      uploaded = true
      $('#gl-info').textContent = 'WebGL · refração sobre a textura da cena'
      availability()
      return $('#gl img')
    },
    onError: glassError
  })
  // The slider works while the images decode, so start from its current value.
  move(Number(input.value), 'both')
  availability()
}

function showOnly(active) {
  if (active === 'css') glass.pause()
  glPanel.hidden = active === 'css'
  cssPanel.hidden = active === 'gl'
  if (active !== 'css') glass.resume()
}

function sample(active, scene) {
  return new Promise((resolve, reject) => {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio < .7) cancelled = true
    }, { threshold: .7 })
    observer.observe(scene)
    const gaps = []
    let start, previous
    function frame(now) {
      if (cancelled || document.hidden) {
        observer.disconnect()
        return reject(new Error('Medição interrompida. Mantenha a cena visível para medir de novo.'))
      }
      start ??= now
      const t = now - start - 1000
      // One warm-up second, then two identical round trips in four seconds.
      move(20 * Math.sin(t * Math.PI / 1000), active)
      if (t >= 0) {
        if (previous !== undefined) gaps.push(now - previous)
        previous = now
      }
      if (t >= 4000) {
        observer.disconnect()
        resolve(gaps)
      } else requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
}

run.addEventListener('click', async () => {
  if (run.disabled) return
  running = true
  cancelled = false
  availability()
  $('#stop').hidden = false
  $('table').hidden = true
  const samples = { gl: [], css: [] }
  const order = ['gl', 'css', 'css', 'gl']
  try {
    for (const [i, active] of order.entries()) {
      showOnly(active)
      const panel = active === 'gl' ? glPanel : cssPanel
      const scene = panel.querySelector('.scene')
      scene.scrollIntoView({ block: 'nearest', behavior: 'auto' })
      stageWidth = scene.clientWidth
      $('#status').textContent = 'Passagem ' + (i + 1) + '/4 · ' + panel.querySelector('h2').textContent
      samples[active].push(...await sample(active, scene))
    }
    const body = $('tbody')
    body.replaceChildren()
    for (const [key, label] of [['gl', 'ScrollVars Glass'], ['css', chromium ? 'CSS + SVG' : 'CSS fosco']]) {
      const times = samples[key].sort((a,b) => a-b)
      const fps = 1000 * times.length / times.reduce((a,b) => a+b, 0)
      const p95 = times[Math.ceil(times.length * .95) - 1]
      const row = body.insertRow()
      for (const value of [label, fps.toFixed(1), p95.toFixed(1) + ' ms']) row.insertCell().textContent = value
    }
    $('table').hidden = false
    $('#status').textContent = 'Concluído · cena de ' + stageWidth + ' × ' + Math.round(stageWidth * .75) + ' px · DPR ' + devicePixelRatio
  } catch (error) {
    $('#status').textContent = error.message
  } finally {
    showOnly('both')
    move(Number(input.value), 'both')
    running = false
    $('#stop').hidden = true
    availability()
    if (!cancelled) $('table').scrollIntoView({ block: 'nearest' })
  }
})
input.addEventListener('input', () => move(Number(input.value), 'both'))
$('#stop').addEventListener('click', () => { cancelled = true })
document.addEventListener('visibilitychange', () => { if (document.hidden) cancelled = true })
window.addEventListener('resize', () => {
  const scene = (glPanel.hidden ? cssPanel : glPanel).querySelector('.scene')
  if (running && scene.clientWidth !== stageWidth) cancelled = true
})
reduced.addEventListener('change', () => {
  cancelled = true
  input.value = 0
  move(0, 'both')
  if (!reduced.matches) $('#status').textContent = 'Pronto para medir.'
  availability()
})
init().catch(glassError)
