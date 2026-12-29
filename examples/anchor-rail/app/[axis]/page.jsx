import Link from 'next/link'
import { notFound } from 'next/navigation'
import { AnchorRail } from '../../AnchorRail'

const labels = ['Introdução', 'Território', 'Cartografia', 'Vegetação', 'Travessias', 'Mirantes', 'Percursos', 'Horizonte', 'Encontros', 'Luz natural', 'Relevo', 'Notas finais']

export function generateStaticParams() {
  return [{ axis: 'horizontal' }, { axis: 'vertical' }]
}

export default async function Page({ params }) {
  const { axis } = await params
  if (axis !== 'horizontal' && axis !== 'vertical') notFound()
  const vertical = axis === 'vertical'
  return <article className={axis}>
    <header><h1>{vertical ? 'Menu lateral' : 'Barra horizontal'}</h1>
      <Link href="/">Comparar</Link>
      <Link href={vertical ? '/horizontal' : '/vertical'}>{vertical ? 'Barra horizontal' : 'Menu lateral'}</Link>
    </header>
    <div className="layout" data-anchor-layout="">
      <AnchorRail id="contents" label="Seções do caderno" axis={axis} className="field-guide">
        {labels.map((label, index) => <a key={label} href={`#s-${index + 1}`}>{label}</a>)}
      </AnchorRail>
      <main>{labels.map((label, index) =>
        <section key={label} id={`s-${index + 1}`} data-dark={index % 2 || undefined} data-rail-dark={index % 2 || undefined}>
          <h2>{label}</h2><p>Caderno de campo sobre as formas e as cores da paisagem.</p>
        </section>
      )}</main>
    </div>
  </article>
}
