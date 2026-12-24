import { LiquidType } from 'scrollvars/react/liquid-type'

export default function Page() {
  return (
    <main style={{ background: '#103416', color: '#f8fb20', padding: '80vh 6vw' }}>
      <LiquidType blur>
        <h1 style={{ fontSize: 'clamp(3rem, 10vw, 8rem)', lineHeight: 1 }}>
          A água desenha caminhos.
        </h1>
      </LiquidType>
    </main>
  )
}
