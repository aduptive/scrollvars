const track = document.querySelector('#envelope-track')
const letter = document.querySelector('#convite')
const button = document.querySelector('.open')
const controls = document.querySelector('.controls')
const scrollMode = new URLSearchParams(location.search).get('modo') === 'rolagem'
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

function initEnvelope() {
  track.dataset.mode = scrollMode ? 'scroll' : 'click'
  controls.hidden = false
  controls.querySelector(scrollMode ? 'a:last-child' : 'a:first-child').setAttribute('aria-current', 'page')
  if (scrollMode) {
    SV.track(track, { pin: '220vh' })
    // The invitation remains in the accessibility tree throughout a scroll reveal.
    return
  }
  button.hidden = false
  function setOpen(open) {
    track.classList.toggle('is-open', open)
    button.setAttribute('aria-expanded', String(open))
    button.textContent = open ? 'Fechar convite' : 'Abrir convite'
    letter.inert = !open
  }
  setOpen(false)
  button.addEventListener('click', () => setOpen(!track.classList.contains('is-open')))
  reduced.addEventListener('change', () => {
    // Reduced motion exposes the invitation directly, including to assistive tech.
    letter.inert = !reduced.matches && !track.classList.contains('is-open')
  })
  if (reduced.matches) letter.inert = false
}

if (!scrollMode || typeof SV !== 'undefined') initEnvelope()
