import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

// Every user-facing word in the React kit is translatable: through a
// <ScrollVarsLabels> provider for a whole subtree, or a `labels` prop.
test('i18n: Slider and Marquee texts come from labels, provider and prop', async () => {
  global.window = undefined
  const React = (await import('react')).default
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { Slider, Marquee, ScrollVarsLabels } = await import('../dist/react/index.js')
  const h = React.createElement
  const pt = {
    slider: {
      name: 'carrossel de casos', carousel: 'carrossel', slide: 'slide',
      slideName: '{current} de {total}', status: 'Slide {current} de {total}',
      prev: 'slide anterior', next: 'próximo slide', goTo: 'ir para o slide {current}',
      play: 'retomar rotação', pause: 'pausar rotação',
    },
    marquee: { pause: 'Pausar animação' },
  }
  const html = renderToStaticMarkup(h(ScrollVarsLabels, { labels: pt },
    h(Slider, { arrows: true, dots: true, autoplay: 4000 }, h('div', null, 'a'), h('div', null, 'b')),
    h(Marquee, null, 'logo')))
  for (const text of ['aria-roledescription="carrossel"', 'aria-label="carrossel de casos"', 'aria-label="1 de 2"',
    'Slide 1 de 2', 'aria-label="slide anterior"', 'aria-label="próximo slide"', 'aria-label="ir para o slide 2"',
    'aria-label="pausar rotação"', '>Pausar animação</button>']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /previous slide|go to slide|of 2|stop slide rotation|Pause animation/)

  // nested provider and prop override only what they name
  const local = renderToStaticMarkup(h(ScrollVarsLabels, { labels: pt },
    h(ScrollVarsLabels, { labels: { slider: { next: 'avançar' } } },
      h(Slider, { arrows: true, label: 'cases', labels: { prev: 'voltar' } }, h('div', null, 'a'))),
    h(Marquee, { labels: { pause: 'Parar' } }, 'logo')))
  for (const text of ['aria-label="voltar"', 'aria-label="avançar"', 'aria-label="cases"', 'aria-label="1 de 1"', '>Parar</button>'])
    assert.ok(local.includes(text), text)

  // a missing dictionary key (undefined) keeps the inherited text
  const missing = renderToStaticMarkup(h(ScrollVarsLabels, { labels: { slider: { prev: undefined } } },
    h(Slider, { arrows: true, labels: { next: undefined } }, h('div', null, 'a'))))
  for (const text of ['aria-label="previous slide"', 'aria-label="next slide"']) assert.ok(missing.includes(text), text)

  // no provider: the English defaults stay, so existing pages do not change
  const plain = renderToStaticMarkup(h(Slider, { arrows: true }, h('div', null, 'a'), h('div', null, 'b')))
  for (const text of ['aria-label="carousel"', 'aria-label="previous slide"', 'Slide 1 of 2']) assert.ok(plain.includes(text), text)
})

// The tripwire against new hard-coded text: in src/react, user-facing words
// live in labels.ts only. A literal aria-label/aria-roledescription/title/alt,
// a JSX text node or a sentence in a template literal elsewhere fails here.
test('i18n: no hard-coded user-facing text outside src/react/labels.ts', () => {
  const dir = new URL('../src/react/', import.meta.url)
  const offenders = []
  for (const file of readdirSync(dir)) {
    if (!/\.tsx?$/.test(file) || file === 'labels.ts') continue
    const code = readFileSync(new URL(file, dir), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    const patterns = [
      /\b(?:aria-label|aria-roledescription|aria-valuetext|aria-placeholder|title|alt|placeholder)=["'][^"']*[A-Za-z]{2}/g,
      /['"](?:aria-label|aria-roledescription)['"]\s*\]?\s*[:?]{1,2}[^\n]*?['"`][A-Za-z]{2}[^'"`]*\s[^'"`]*['"`]/g,
      /`[^`\n]*(?<![\w-])[A-Za-z]{2,} [a-z]{2,}(?![\w-])[^`\n]*`/g,
      /\b(?:aria-label|aria-roledescription|title|alt)=\{[^}\n]*['"`][A-Za-z]{2}/g,
      /\b(?:label|title)\s*=\s*'[A-Za-z]{2,}[^']*'/g,
      />[^\S\n]*[A-Za-z][A-Za-z ,.'!?-]{2,}[^\S\n]*<\//g,
    ]
    for (const pattern of patterns) for (const match of code.matchAll(pattern)) offenders.push(`${file}: ${match[0].trim()}`)
  }
  assert.deepEqual(offenders, [])
})
