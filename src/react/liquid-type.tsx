'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { reportFailure } from '../core/lifetime.js'
import { mountLiquidType, type LiquidType as LiquidEffect, type LiquidTypeOptions } from '../recipes/liquid-type.js'

export interface LiquidTypeProps extends LiquidTypeOptions {
  /** One HTML heading, rendered directly or by a server/CMS component. */
  children: ReactNode
  /** Selector for the scroll panel enclosing this wrapper, resolved when the heading mounts. Defaults to the document. */
  scrollRoot?: string
}

const HEADINGS = 'h1,h2,h3,h4,h5,h6'
const PENDING_MS = 100

// React marks every host element it has hydrated or created with this key (React 17+).
const hasFiber = (node: object) => Object.keys(node).some(key => key.startsWith('__reactFiber$'))

/** True when a dehydrated Suspense (`$`, `$?`, `$!`, `$~`) or Activity (`&`) boundary opens before `node`. */
function insideBoundary(node: Node): boolean {
  let depth = 0
  for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
    if (sibling.nodeType !== 8) continue
    const data = (sibling as Comment).data
    if (data === '/$' || data === '/&') depth++
    else if (data === '$' || data === '$?' || data === '$!' || data === '$~' || data === '&') {
      if (depth === 0) return true
      depth--
    }
  }
  return false
}

/**
 * A heading may be changed once React owns it, or when it lives in markup React never
 * hydrates (dangerouslySetInnerHTML, innerHTML). A heading between the markers of a
 * dehydrated boundary still belongs to React's pending hydration.
 * The fiber key appears during hydration preparation, before the boundary commits, so
 * a sibling that suspends in the same boundary is not covered: wrap the boundary around
 * <LiquidType>, never inside it.
 */
function hydrated(heading: HTMLElement, container: HTMLElement): boolean {
  if (hasFiber(heading)) return true
  let top: HTMLElement = heading
  while (top.parentElement && top.parentElement !== container && !hasFiber(top.parentElement)) top = top.parentElement
  return !insideBoundary(top)
}

/** The panel encloses the wrapper, so the match starts above it and never selects the wrapper or its content. */
function resolveRoot(container: HTMLElement, selector: string | undefined): HTMLElement | undefined | null {
  if (!selector) return undefined
  try {
    return container.parentElement?.closest<HTMLElement>(selector) ?? undefined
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
        const root = next && resolveRoot(container, scrollRoot)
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
