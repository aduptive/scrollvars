const track = document.querySelector('#envelope-track')
const letter = document.querySelector('#convite')
const button = document.querySelector('.open')
const controls = document.querySelector('.controls')
const scrollMode = new URLSearchParams(location.search).get('modo') === 'rolagem'
const plain = matchMedia('(prefers-reduced-motion: reduce), (max-height: 34rem)')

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
  plain.addEventListener('change', () => {
    // The plain letter has no button, so it must be reachable by assistive tech.
    letter.inert = !plain.matches && !track.classList.contains('is-open')
  })
  if (plain.matches) letter.inert = false
}

if (!scrollMode || typeof SV !== 'undefined') initEnvelope()
