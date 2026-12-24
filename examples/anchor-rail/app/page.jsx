import Link from 'next/link'

export default function Compare() {
  return <>
    <header><h1>Navegação por seção</h1>
      <Link href="/horizontal">Barra horizontal</Link><Link href="/vertical">Menu lateral</Link>
    </header>
    <main className="compare">
      <iframe src="/horizontal" title="Barra horizontal" />
      <iframe src="/vertical" title="Menu lateral" />
    </main>
  </>
}
