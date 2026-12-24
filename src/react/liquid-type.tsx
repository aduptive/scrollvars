'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { mountLiquidType, type LiquidType as LiquidEffect, type LiquidTypeOptions } from '../recipes/liquid-type.js'

export interface LiquidTypeProps extends LiquidTypeOptions {
  /** One HTML heading, rendered directly or by a server/CMS component. */
  children: ReactNode
  /** Selector for an enclosing scroll panel. Defaults to the document. */
  scrollRoot?: string
}

export function LiquidType({ children, blur = false, refraction = true, scrollRoot }: LiquidTypeProps) {
  const host = useRef<HTMLDivElement>(null)
  const effect = useRef<LiquidEffect | undefined>(undefined)
  const options = useRef({ blur, refraction })

  useEffect(() => {
    options.current = { blur, refraction }
    effect.current?.set(options.current)
  }, [blur, refraction])

  useEffect(() => {
    const container = host.current
    if (!container) return
    let heading: HTMLElement | null = null

    const attach = () => {
      const next = container.querySelector<HTMLElement>('h1,h2,h3,h4,h5,h6')
      if (next === heading) return
      effect.current?.destroy()
      heading = next
      effect.current = next ? mountLiquidType(next, {
        ...options.current,
        root: scrollRoot ? next.closest<HTMLElement>(scrollRoot) ?? undefined : undefined,
      }) : undefined
    }

    attach()
    // A streamed server component may deliver or replace its heading after hydration.
    const observer = new MutationObserver(attach)
    observer.observe(container, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      effect.current?.destroy()
      effect.current = undefined
    }
  }, [scrollRoot])

  return <div ref={host} style={{ display: 'contents' }}>{children}</div>
}
