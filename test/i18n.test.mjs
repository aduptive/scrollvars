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
    h(Marquee, null, 'logo'), h(Marquee, { labels: { pause: '' } }, 'logo'),
    h(Slider, null, h('div', { 'aria-label': ' ', 'aria-roledescription': '' }, 'c'))))
  for (const text of ['aria-label="go to slide 2"', 'aria-label="1 of 1"', 'aria-roledescription="slide"', 'aria-label="previous slide"', 'aria-label="next slide"',
    'aria-label="carousel"', '>Pause animation</button>']) assert.ok(empty.includes(text), text)
  assert.doesNotMatch(empty, /aria-label="\s*"|aria-roledescription="\s*"|sv-marquee-pause"[^>]*>\s*<\/button>/)

  // no provider: the English defaults stay, so existing pages do not change
  const plain = renderToStaticMarkup(h(Slider, { arrows: true }, h('div', null, 'a'), h('div', null, 'b')))
  for (const text of ['aria-label="carousel"', 'aria-label="previous slide"', 'Slide 1 of 2']) assert.ok(plain.includes(text), text)
})

// The tripwire against new hard-coded text: in src/react, user-facing words
// live in labels.ts only. test/i18n-scan.mjs parses the compiled source, so
// any lettered literal that reaches a JSX child or an accessible-name prop
// (through ternaries, ??, arrays, templates or helper calls), and prose or
// non-English letters anywhere else, fail here. Lookups and comparisons pass.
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
  Object.assign(caught, {
    "<button>{p.paused ? 'Play' : 'Pause'}</button>": ['Play', 'Pause'],
    "<button>{p.label ?? 'Close'}</button>": 'Close',
    '<b>Close.</b>': 'Close.',
    '<button>Pick a slide</button>': 'Pick a slide',
    "<button>{p.label ?? (p.paused ? 'Play' : 'Pause')}</button>": ['Play', 'Pause'],
    "<button aria-label={['Play', 'Pause'][p.index]} />": ['Play', 'Pause'],
    "<button aria-label={`${p.paused ? 'Play' : 'Pause'}`} />": ['Play', 'Pause'],
    "<span>{formatLabel('Slide {current} of {total}', p.v)}</span>": 'Slide {current} of {total}',
    '<button children="Close" />': 'Close',
    '<input type="button" value="Next" />': 'Next',
    '<Foo prevLabel="Previous" />': 'Previous',
    "<b>{[p.a, p.b].join(' of ')}</b>": ' of ',
    "<b aria-label={(() => { return ['Close', 'Open'][p.i] })()} />": ['Close', 'Open'],
    "<Slider labels={{ prev: 'Back', status: 'Slide {current} of {total}' }} />": ['Back', 'Slide {current} of {total}'],
    "<ScrollVarsLabels labels={{ marquee: { pause: 'Stop' } }}>{p.c}</ScrollVarsLabels>": 'Stop',
    "<button>{p.items.map((item) => item.paused ? 'Play' : 'Pause')}</button>": ['Play', 'Pause'],
    '<Tip content="Copy" closeText="Close" />': ['Copy', 'Close'],
    "<Slider labels={{ name: 'Featured projects' }} dots renderDot={(i) => i ? 'Last' : 'First'} />": ['Featured projects', 'Last', 'First'],
    "<ScrollVarsLabels labels={{ slider: { name: 'Top picks' } }} />": 'Top picks',
    '<input type="submit" defaultValue="Search" />': 'Search',
    '<Slider arrows prevIcon="Previous" nextIcon="Next" />': ['Previous', 'Next'],
  })
  for (const [jsx, text] of Object.entries(caught)) assert.deepEqual(scan(`export const A = (p) => ${jsx}`), [text].flat(), jsx)
  assert.deepEqual(scan("export const f = (c) => ({ 'aria-roledescription': c.props['aria-roledescription'] ?? 'slide' })", 'f.ts'), ['slide'])
  assert.deepEqual(scan("export const f = (el, x) => el.setAttribute('aria-label', x ? 'Open' : 'Close')", 'f.ts'), ['Open', 'Close'])
  assert.deepEqual(scan("export const f = (el) => { el.textContent = 'Close all' }", 'f.ts'), ['Close all'])
  assert.deepEqual(scan("export const f = () => announceError('Something went wrong')", 'f.ts'), ['Something went wrong'])
  assert.deepEqual(scan("export const f = (el) => { el.title = 'Close' }", 'f.ts'), ['Close'])
  assert.deepEqual(scan("export const f = (el) => el.append('Paused')", 'f.ts'), ['Paused'])
  // a listener or failure callback is judged on its own body
  assert.deepEqual(scan("export const f = (el, live) => el.addEventListener('click', () => { live.textContent = 'Paused now' })", 'f.ts'), ['Paused now'])
  assert.deepEqual(scan("export const f = (x) => reportFailure(() => { x.textContent = 'Failed to load' })", 'f.ts'), ['Failed to load'])
  // a component returning text renders it
  assert.deepEqual(scan("const Icon = (p) => p.paused ? 'Play' : 'Pause'\nexport function Glyph() { return 'Stop' }"), ['Play', 'Pause', 'Stop'])
  assert.deepEqual(scan("export const A = ({ prevIcon = 'Previous' }) => prevIcon"), ['Previous'])
  assert.deepEqual(scan("export function A({ label = 'Close' }) { return <b aria-label={label} /> }"), ['Close'])
  // a regex holding a quote does not hide the text after it
  assert.deepEqual(scan('const r = /"/\nexport const A = () => <b>Hello world</b>'), ['Hello world'])
  // markup, developer messages and texts from labels pass
  assert.deepEqual(scan(`export const A = (p) => <b className="slide active" role="button group" data-a="on off"
    aria-label={p.labels[p.paused ? 'play' : 'pause']}>{p.by === 'word' ? p.a : p.b}</b>
export const B = (p) => <i aria-label={p.dir === 'rtl' ? p.labels.next : p.labels.prev}
  dangerouslySetInnerHTML={{ __html: '(function(){ var a = 1; })()' }} />
export const C = (p) => <b aria-labelledby="id1 id2" aria-label={p.labels?.[p.paused ? 'play' : 'pause']}
  title={\`\${p.dir === 'rtl' ? p.labels.next : p.labels.prev} (\${p.count})\`}>
  {splitParts(p.word, 'char').map((c) => <i key={c}>{c}</i>)}</b>
export const D = (p) => <><button aria-label={['rtl', 'auto'].includes(p.dir) ? p.labels.next : p.labels.prev}
  type="submit" value="next" /><input type="hidden" value="next slide" name="field name" aria-errormessage="error-id" />
  <button>{['rtl', 'auto'].includes(p.dir) && p.labels.next}</button>
  <button>{p.items.filter((x) => ['hidden', 'inactive'].includes(x.type)).length}</button>
  <img srcSet="a.jpg 1x, b.jpg 2x" sizes="(min-width: 640px) 50vw" alt={p.alt} /></>
export const q = (ref) => ref.current?.querySelector('button, a[href]')
export const g = (el) => { el.style.transition = 'opacity 0.3s ease'; el.className = 'sv-a sv-b' }
export const h = () => CSS.supports('animation-timeline: view()') || fail(new TypeError('bad thing happened'))
export const f = (el) => el.querySelector('button span')`), [])
  assert.deepEqual(scan(`'use client'
export const A = (p) => <div className="sv-a sv-b" data-x="y" aria-hidden="true" aria-label={p.labels.next}>{p.children}</div>
export const f = () => { console.error('scrollvars: this went wrong'); throw new Error('bad thing happened') }`), [])
})
