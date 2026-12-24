// Optional, local-only frame cadence comparison for the same scroll path.
const controls = document.querySelector('.controls')
const refraction = document.getElementById('refraction')
const blur = document.getElementById('blur')
const button = document.createElement('button')
button.type = 'button'
button.textContent = 'Medir fluidez'
const status = document.createElement('output')
status.setAttribute('aria-live', 'polite')
controls.append(button, status)

const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
const pressed = control => control.getAttribute('aria-pressed') === 'true'
function setPressed(control, enabled) {
  if (pressed(control) !== enabled) control.click()
}

let measuring = false
button.addEventListener('click', async () => {
  if (measuring) return
  if (refraction.hidden || blur.hidden) {
    status.textContent = 'Para comparar os dois efeitos, o navegador precisa de WebGL e movimento habilitado.'
    return
  }

  const previous = [pressed(refraction), pressed(blur), scrollX, scrollY]
  const bounds = document.querySelector('h1').getBoundingClientRect()
  const start = Math.max(0, scrollY + bounds.bottom - innerHeight * .94)
  const end = Math.min(document.documentElement.scrollHeight - innerHeight,
    Math.max(start + 120, scrollY + bounds.top + innerHeight * .06))
  const samples = []
  measuring = true
  let interrupted = false
  const interrupt = () => { interrupted = true }
  document.addEventListener('visibilitychange', interrupt)
  button.disabled = true
  controls.inert = true
  status.textContent = 'Medindo a rolagem…'
  try {
    for (const enabled of [false, true]) {
      setPressed(refraction, enabled)
      setPressed(blur, enabled)
      scrollTo(0, start)
      for (let i = 0; i < 12; i++) await frame()
      let last = await frame()
      const times = []
      for (let i = 1; i <= 120; i++) {
        scrollTo(0, start + (end - start) * (1 - Math.abs(i - 60) / 60))
        const now = await frame()
        if (interrupted || refraction.hidden || blur.hidden) {
          status.textContent = 'Medição interrompida. Mantenha esta aba visível e tente de novo.'
          return
        }
        times.push(now - last)
        last = now
      }
      times.sort((a, b) => a - b)
      samples.push(times[113].toLocaleString('pt-BR', {maximumFractionDigits: 1}) + ' ms')
    }
    status.textContent = 'Intervalo entre quadros (p95) · Original ' + samples[0] + ' · Blur + refração ' + samples[1]
  } finally {
    document.removeEventListener('visibilitychange', interrupt)
    controls.inert = false
    setPressed(refraction, previous[0])
    setPressed(blur, previous[1])
    scrollTo(previous[2], previous[3])
    button.disabled = false
    measuring = false
  }
})
