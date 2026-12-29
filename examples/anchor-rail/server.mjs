import http from 'node:http'
import { readFile } from 'node:fs/promises'

const labels = ['Introdução', 'Território', 'Cartografia', 'Vegetação', 'Travessias', 'Mirantes', 'Percursos', 'Horizonte', 'Encontros', 'Luz natural', 'Relevo', 'Notas finais']
const escapePage = (title, body, extra = '') => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/demo.css"><link rel="stylesheet" href="/rail.css">${extra}<body>${body}</body></html>`
function page(axis, count) {
  const names = Array.from({ length: count }, (_, i) => labels[i % labels.length] + (i >= labels.length ? ' ' + (i + 1) : ''))
  const links = names.map((label, i) => `<a href="#s-${i + 1}">${label}</a>`).join('')
  const sections = names.map((label, i) => `<section id="s-${i + 1}" ${i % 2 ? 'data-dark' : ''}><h2>${label}</h2><p>Caderno de campo sobre as formas e as cores da paisagem.</p></section>`).join('')
  const title = axis === 'vertical' ? 'Menu lateral' : 'Barra horizontal'
  return escapePage(title, `<article class="${axis}"><header><h1>${title}</h1><a href="/">Comparar orientações</a></header><div class="layout"><nav class="rail" data-axis="${axis}" aria-label="Seções do caderno"><div data-track class="track">${links}<span class="indicator" data-indicator hidden aria-hidden="true"></span></div></nav><main>${sections}</main></div></article><script type="module">import { mountAnchorRail } from '/anchor-rail.js'; mountAnchorRail(document.querySelector('nav'), { regions: document.querySelectorAll('[data-dark]') })</script>`)
}
const comparison = escapePage('Navegação por seção', `<header><h1>Navegação por seção</h1><a href="/horizontal">Abrir barra horizontal</a><a href="/vertical">Abrir menu lateral</a></header><main class="compare"><iframe title="Barra horizontal" src="/horizontal"></iframe><iframe title="Menu lateral" src="/vertical"></iframe></main>`, '<style>.compare{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;padding:.5rem}.compare iframe{width:100%;height:76vh;border:1px solid #abb4ab}@media(max-width:46rem){.compare{grid-template-columns:1fr}.compare iframe{height:67vh}}</style>')
const assets = new Map([['/rail.css','text/css'], ['/demo.css','text/css'], ['/anchor-rail.js','text/javascript']])
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const type = assets.get(url.pathname)
  if (type) {
    try {
      const asset = await readFile(new URL('.' + url.pathname, import.meta.url))
      res.writeHead(200, { 'Content-Type': type }).end(asset)
    } catch { res.writeHead(500).end() }
  } else if (['/', '/horizontal', '/vertical'].includes(url.pathname)) {
    const count = Math.max(2, Math.min(500, parseInt(url.searchParams.get('count'), 10) || 12))
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(url.pathname === '/' ? comparison : page(url.pathname.slice(1), count))
  } else { res.writeHead(404).end() }
}).listen(Number(process.env.PORT || 57419), process.env.HOST || '127.0.0.1', function () { console.log('Anchor rail preview:', this.address()) })
