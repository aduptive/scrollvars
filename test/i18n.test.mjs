import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { scan } from './i18n-scan.mjs'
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

  // a blank translation counts as missing too: no control without a name
  const empty = renderToStaticMarkup(h(ScrollVarsLabels, { labels: { slider: { goTo: '', prev: '  ' }, marquee: { pause: ' ' } } },
    h(Slider, { arrows: true, dots: true, label: '', labels: { next: '' } }, h('div', null, 'a'), h('div', null, 'b')),
    h(Marquee, null, 'logo')))
  for (const text of ['aria-label="go to slide 2"', 'aria-label="previous slide"', 'aria-label="next slide"',
    'aria-label="carousel"', '>Pause animation</button>']) assert.ok(empty.includes(text), text)
  assert.doesNotMatch(empty, /aria-label="\s*"/)

  // no provider: the English defaults stay, so existing pages do not change
  const plain = renderToStaticMarkup(h(Slider, { arrows: true }, h('div', null, 'a'), h('div', null, 'b')))
  for (const text of ['aria-label="carousel"', 'aria-label="previous slide"', 'Slide 1 of 2']) assert.ok(plain.includes(text), text)
})

// The tripwire against new hard-coded text: in src/react, user-facing words
// live in labels.ts only. test/i18n-scan.mjs reads the compiled source, so a
// literal in an accessible-name attribute (even one word behind ?? or ||), a
// JSX text or {'expression'} child, multiline JSX, a sentence in a template
// literal or any non-English letter elsewhere fails here.
test('i18n: no hard-coded user-facing text outside src/react/labels.ts', () => {
  const dir = new URL('../src/react/', import.meta.url)
  const offenders = []
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!/\.tsx?$/.test(file) || file === 'labels.ts') continue
    for (const text of scan(readFileSync(new URL(file, dir), 'utf8'), file)) offenders.push(`${file}: ${text}`)
  }
  assert.deepEqual(offenders, [])
})

test('i18n: the tripwire catches every spelling of a hard-coded text', () => {
  const caught = {
    "<button>{'Pause animation'}</button>": 'Pause animation',
    '<button>\n  Pause\n  animation\n</button>': 'Pause animation',
    '<button>Pause</button>': 'Pause',
    '<button aria-label="戻る" />': '戻る',
    "<i title={p.t || 'Close'} />": 'Close',
    "<b aria-label={`${p.n} of ${p.total}`} />": '  of  ',
  }
  for (const [jsx, text] of Object.entries(caught)) assert.deepEqual(scan(`export const A = (p) => ${jsx}`), [text], jsx)
  assert.deepEqual(scan("export const f = (c) => ({ 'aria-roledescription': c.props['aria-roledescription'] ?? 'slide' })", 'f.ts'), ['slide'])
  // markup, developer messages and texts from labels pass
  assert.deepEqual(scan(`'use client'
export const A = (p) => <div className="sv-a sv-b" data-x="y" aria-hidden="true" aria-label={p.labels.next}>{p.children}</div>
export const f = () => { console.error('scrollvars: this went wrong'); throw new Error('bad thing happened') }`), [])
})
