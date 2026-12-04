# Liquid Type · Ondas

A demo usa a posição do mouse para deformar as letras perto do cursor. Um clique ou toque cria uma onda circular a partir daquele ponto. O texto continua no HTML e o fundo da página aparece entre as letras. Funciona sobre cor sólida, foto ou vídeo.

## Integração no Next.js

1. Instale a versão da receita com `npm install scrollvars@1.23.0`.
2. Copie `node_modules/scrollvars/examples/liquid-type/ondas/LiquidRipple.tsx` para `components/fx/LiquidRipple.tsx`. O mesmo arquivo está disponível na [galeria](https://scrollvars.dev/fx/liquid-ripple.html).
3. No componente de servidor do hero, aplique o mesmo nível de título e a mesma classe que o layout já usa.

```tsx
import { LiquidRipple } from './components/fx/LiquidRipple'

export default function Hero() {
  return <LiquidRipple as="h1" className="hero-title">Mova as águas.</LiquidRipple>
}
```

Ajuste o caminho do import conforme a pasta do hero. O título e o conteúdo renderizam no servidor. O componente monta a parte interativa no cliente. Use texto com tipografia e cor uniformes, escrito da esquerda para a direita. Quebras de linha explícitas e automáticas são aceitas. Para um título já desenhado em canvas, aplique a receita ao título HTML que fornecerá os glifos.

## Ajuste do movimento

A prop `motion` aceita os grupos independentes `hover`, `click` e `caustics`. `hover` controla a passagem do mouse e `click` controla o clique ou toque. Cada grupo aceita `radius` (alcance em pixels CSS), `strength` (deslocamento em pixels), `speed` (multiplicador) e `duration` (segundos). O raio limita o alcance. A duração distribui a propagação no tempo. A velocidade ajusta quanto a frente da onda avança nesse intervalo, e as ondulações seguintes perdem força gradualmente.

```tsx
<LiquidRipple as="h1" motion={{
  hover: { radius: 155, strength: 4.5, speed: 0.7, duration: 0.95 },
  click: { radius: 720, strength: 9, speed: 0.8, duration: 5.6 },
}}>
  Mova as águas.
</LiquidRipple>
```

Em JavaScript, `effect.set({ click: { speed: 0.6 } })` ajusta só a velocidade do clique. Os demais valores continuam em uso.

## Integração em HTML e TypeScript

Baixe **Download the vanilla TypeScript recipe** da mesma galeria e importe o arquivo no bundler do site. Passe o título e, opcionalmente, uma área maior que receberá o mouse e o toque.

```ts
import { mountLiquidRipple } from './liquid-ripple'

const heading = document.querySelector<HTMLElement>('#hero-title')!
const hero = document.querySelector<HTMLElement>('#hero')!
const effect = mountLiquidRipple(heading, hero)
```

### Reflexos de luz e tipos de impacto

Use um dos quatro perfis exportados: `waterPresets.lagoon` (lagoa com gota), `waterPresets.pool` (piscina com pedra), `waterPresets.reflections` (só luz) e `waterPresets.rings` (ondas sem luz). Sem configuração, a receita conserva o comportamento de ondas sob demanda.

```tsx
import { LiquidRipple, waterPresets } from './components/fx/LiquidRipple'

<section className="hero">
  <LiquidRipple as="h1" surfaceSelector=".hero" motion={waterPresets.lagoon}>
    Mova as águas.
  </LiquidRipple>
</section>
```

O seletor opcional indica um ancestral que recebe o reflexo. Em HTML, passe esse elemento como segundo argumento de `mountLiquidRipple` e o perfil como terceiro. Cada grupo tem seu próprio `enabled`. Em `click.impact`, escolha `ring`, `drop` ou `stone`. Com `caustics.target`, escolha `text` para iluminar apenas as letras ou `background` para iluminar o fundo. A luz começa desligada. Cliques e toques sucessivos mantêm ondas independentes até o fim. Ao atingir a capacidade da GPU, os próximos impactos aguardam a primeira vaga. Em `caustics`, ajuste `intensity` (0–1), `scale` (pixels CSS por célula), `speed` (multiplicador, zero congela a luz), `sharpness` (0–1), `turbulence` (0–1), `angle` (graus) e `color` (hexadecimal de seis dígitos). A galeria salva a combinação no endereço e mostra o JSON para usar em `motion` ou `effect.set()`.

Um botão pode chamar `effect.ripple()` para disparar pelo teclado. Na desmontagem, chame `effect.destroy()`. O efeito respeita movimento reduzido, permite rolagem nativa e encerra a animação quando a última onda se dissipa e a luz está parada ou desligada. Para a demo local, rode `npm run demo:sync`, sirva a raiz do repositório e abra `/examples/liquid-type/ondas/`. A página da galeria está em `/demo/fx/liquid-ripple.html`.

## Validação local de 3 de dezembro de 2026

O arquivo baixado da galeria foi integrado a uma página de servidor em Next.js 16.5 (App Router), com ScrollVars 1.22.1. O build de produção gerou o título no HTML. Depois da hidratação, o toque ativou o efeito e o título voltou ao estado original. A galeria também foi testada da entrada pelo card até o download do componente.

A propagação foi verificada por comparação de pixels no Firefox com mouse e em WebKit e Chromium com toque emulado. A rolagem por arraste foi exercitada em Chromium móvel emulado. Durante as interações verificadas, a textura das letras foi reaproveitada e o canvas parou de desenhar em repouso. O teste físico do MacBook Air registrado na [receita de rolagem](../README.md) se refere àquela variante.
