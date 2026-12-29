'use client'

import { useEffect } from 'react'
import { mountAnchorRail } from './anchor-rail.js'

type Props = { railId: string; axis: 'horizontal' | 'vertical'; activationOffset: number }

export function RailController({ railId, axis, activationOffset }: Props) {
  useEffect(() => {
    const rail = document.getElementById(railId)
    if (!rail) return
    const scope = rail.closest('[data-anchor-layout]') ?? document.body
    const handle = mountAnchorRail(rail, { axis, activationOffset, scope })
    return handle.destroy
  }, [railId, axis, activationOffset])
  return null
}
