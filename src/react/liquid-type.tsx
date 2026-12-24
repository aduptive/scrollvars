'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { reportFailure } from '../core/lifetime.js'
import { mountLiquidType, type LiquidType as LiquidEffect, type LiquidTypeOptions } from '../recipes/liquid-type.js'

export interface LiquidTypeProps extends LiquidTypeOptions {
  /** One HTML heading, rendered directly or by a server/CMS component. */
  children: ReactNode
  /** Selector for an enclosing scroll panel, resolved when the heading mounts. Defaults to the document. */
  scrollRoot?: string
}

const HEADINGS = 'h1,h2,h3,h4,h5,h6'
const PENDING_MS = 100

// React marks every host element it has hydrated or created with these keys (React 17+).
const reactKey = (node: object, prefix: string) => Object.keys(node).find(key => key.startsWith(prefix))

/**
 * A heading may be changed once React owns it, or once it lives in markup React never
 * hydrates (dangerouslySetInnerHTML). Anything else still belongs to a dehydrated
 * Suspense boundary: touching it would make that boundary fail hydration.
 */
function hydrated(heading: HTMLElement, container: HTMLElement): boolean {
  let node: HTMLElement | null = heading
  while (node && node !== container && !reactKey(node, '__reactFiber$')) node = node.parentElement
  if (node === heading) return true
  if (!node || node === container) return false
  const props = reactKey(node, '__reactProps$')
  return !!props && !!(node as unknown as Record<string, { dangerouslySetInnerHTML?: unknown }>)[props]?.dangerouslySetInnerHTML
}

function resolveRoot(heading: HTMLElement, selector: string | undefined): HTMLElement | undefined | null {
  if (!selector) return undefined
  try {
    return heading.closest<HTMLElement>(selector) ?? undefined
  } catch (error) {
    reportFailure(error)
    return null
  }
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
    if (!container || typeof MutationObserver === 'undefined') return
    let heading: HTMLElement | null = null
    let pending: ReturnType<typeof setTimeout> | undefined
    let observer: MutationObserver | undefined
    let stopped = false

    const release = () => {
      stopped = true
      clearTimeout(pending)
      observer?.disconnect()
      effect.current?.destroy()
      effect.current = undefined
    }

    const attach = () => {
      if (stopped) return
      clearTimeout(pending)
      pending = undefined
      try {
        const next = container.querySelector<HTMLElement>(HEADINGS)
        if (next && !hydrated(next, container)) {
          // ponytail: polls a property read every 100 ms until React hydrates the boundary; React exposes no event for it.
          pending = setTimeout(attach, PENDING_MS)
          return
        }
        if (next === heading) return
        effect.current?.destroy()
        effect.current = undefined
        heading = next
        const root = next && resolveRoot(next, scrollRoot)
        if (next && root !== null) effect.current = mountLiquidType(next, { ...options.current, root })
      } catch (error) {
        release()
        reportFailure(error)
      }
    }

    try {
      // A streamed server component may deliver or replace its heading after hydration.
      observer = new MutationObserver(attach)
      observer.observe(container, { childList: true, subtree: true })
    } catch (error) {
      release()
      reportFailure(error)
      return
    }
    attach()
    return release
  }, [scrollRoot])

  return <div ref={host} style={{ display: 'contents' }}>{children}</div>
}
