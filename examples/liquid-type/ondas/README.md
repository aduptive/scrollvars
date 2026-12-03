# Liquid Type · Ondas

A demo usa a posição do mouse para deformar as letras perto do cursor. Um clique ou toque cria uma onda circular a partir daquele ponto. O texto continua no HTML e o fundo da página aparece entre as letras. Funciona sobre cor sólida, foto ou vídeo.

## Integração no Next.js

1. Use a versão publicada de ScrollVars no projeto: `npm install scrollvars@1.22.1`.
2. Na galeria local, abra **Liquid Type · Pointer ripples**, baixe **Download the React component** e salve como `components/fx/LiquidRipple.tsx`.
3. No componente de servidor do hero, aplique o mesmo nível de título e a mesma classe que o layout já usa.

```tsx
import { LiquidRipple } from './components/fx/LiquidRipple'

export default function Hero() {
  return <LiquidRipple as="h1" className="hero-title">Mova as águas.</LiquidRipple>
}
```

Ajuste o caminho do import conforme a pasta do hero. O título e o conteúdo renderizam no servidor. O componente monta a parte interativa no cliente. Use texto com tipografia e cor uniformes, escrito da esquerda para a direita. Quebras de linha explícitas e automáticas são aceitas. Para um título já desenhado em canvas, aplique a receita ao título HTML que fornecerá os glifos.

## Integração em HTML e TypeScript

Baixe **Download the vanilla TypeScript recipe** da mesma galeria e importe o arquivo no bundler do site. Passe o título e, opcionalmente, uma área maior que receberá o mouse e o toque.

```ts
import { mountLiquidRipple } from './liquid-ripple'

const heading = document.querySelector<HTMLElement>('#hero-title')!
const hero = document.querySelector<HTMLElement>('#hero')!
const effect = mountLiquidRipple(heading, hero)
```

Um botão pode chamar `effect.ripple()` para disparar pelo teclado. Na desmontagem, chame `effect.destroy()`. O efeito respeita movimento reduzido, permite rolagem nativa e encerra a animação quando a última onda se dissipa. Para a demo local, rode `npm run demo:sync`, sirva a raiz do repositório e abra `/examples/liquid-type/ondas/`. A página da galeria está em `/demo/fx/liquid-ripple.html`.

## Validação local de 3 de dezembro de 2026

O arquivo baixado da galeria foi integrado a uma página de servidor em Next.js 16.5 (App Router), com ScrollVars 1.22.1. O build de produção gerou o título no HTML. Depois da hidratação, o toque ativou o efeito e o título voltou ao estado original. A galeria também foi testada da entrada pelo card até o download do componente.

A propagação foi verificada por comparação de pixels no Firefox com mouse e em WebKit e Chromium com toque emulado. A rolagem por arraste foi exercitada em Chromium móvel emulado. Durante as interações verificadas, a textura das letras foi reaproveitada e o canvas parou de desenhar em repouso. O teste físico do MacBook Air registrado na [receita de rolagem](../README.md) se refere àquela variante.
