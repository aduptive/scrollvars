// Gallery UI shared by the water previews. The downloadable effect has no UI dependency.
import { waterPresets } from './liquid-ripple.js'

export function mountWaterControls(form, effect, trigger, reset) {
  const preset = form.elements.namedItem('preset')
  const inputs = Array.from(form.querySelectorAll('[name*="."]'))
  const url = new URL(location.href)
  const hasOverrides = inputs.some(input => url.searchParams.has(input.name))
  const initial = url.searchParams.get('preset')
  let base = Object.prototype.hasOwnProperty.call(waterPresets, initial) ? initial : hasOverrides ? 'rings' : 'lagoon'

  function value(input) {
    if (input.type === 'checkbox') return input.checked
    return input.type === 'range' ? input.valueAsNumber : input.value
  }
  function store(input, setting) {
    if (input.type === 'checkbox') input.checked = setting === true || setting === 'true'
    else if (input.type !== 'select-one' || Array.from(input.options).some(option => option.value === setting)) {
      input.value = String(setting)
    }
  }
  function settings() {
    const result = { hover: {}, click: {}, caustics: {} }
    for (const input of inputs) {
      const [group,key] = input.name.split('.')
      result[group][key] = value(input)
      if (input.type === 'range') {
        const reading = input.value + input.dataset.unit
        input.parentElement.querySelector('output').value = reading
        input.setAttribute('aria-valuetext',reading)
      }
    }
    return result
  }
  function apply() {
    const next = settings()
    effect.set(next)
    preset.value = inputs.every(input => {
      const [group,key] = input.name.split('.')
      return value(input) === waterPresets[base][group][key]
    }) ? base : 'custom'
    trigger.disabled = !next.click.enabled
    form.querySelector('pre').textContent = JSON.stringify(next,null,2)
  }
  function writeUrl() {
    const dest = new URL(location.href)
    if (base === 'lagoon') dest.searchParams.delete('preset')
    else dest.searchParams.set('preset',base)
    for (const input of inputs) {
      const [group,key] = input.name.split('.')
      if (value(input) === waterPresets[base][group][key]) dest.searchParams.delete(input.name)
      else {
        // Explicit base keeps customized lagoon links distinct from older ripple-only links.
        dest.searchParams.set('preset',base)
        dest.searchParams.set(input.name,String(value(input)))
      }
    }
    history.replaceState(history.state,'',dest)
  }
  function load(name, overrides) {
    base = name
    for (const input of inputs) {
      const [group,key] = input.name.split('.')
      store(input,waterPresets[name][group][key])
      const raw = overrides?.get(input.name)
      if (raw && (input.type !== 'range' || Number.isFinite(Number(raw)))) store(input,raw)
    }
    apply()
  }
  load(base,url.searchParams)
  form.addEventListener('input', event => { if (event.target !== preset) apply() })
  form.addEventListener('change', event => {
    if (event.target === preset) load(preset.value)
    else apply()
    writeUrl()
  })
  reset.addEventListener('click', () => { load('lagoon'); writeUrl() })
  trigger.addEventListener('click', () => effect.ripple())
  function sync() {
    const disabled = !effect.available || matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.getAttribute('data-sv-motion') === 'reduce'
    trigger.hidden = disabled
    reset.disabled = preset.disabled = disabled
    for (const fieldset of form.querySelectorAll('fieldset')) fieldset.disabled = disabled
  }
  sync()
  return sync
}
