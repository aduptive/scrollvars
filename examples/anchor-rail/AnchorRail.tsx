import type { ReactNode } from 'react'
import { RailController } from './RailController'

type AnchorRailProps = {
  id: string
  label: string
  children: ReactNode
  axis?: 'horizontal' | 'vertical'
  className?: string
  activationOffset?: number
}

// Server Component. The links and their content never enter the controller's props.
export function AnchorRail({
  id, label, children, axis = 'horizontal', className = '', activationOffset = 4,
}: AnchorRailProps) {
  return (
    <nav id={id} aria-label={label} data-axis={axis} className={`rail ${className}`.trim()}>
      <div data-track="" className="track">
        {children}
        <span data-indicator="" className="indicator" aria-hidden="true" hidden />
      </div>
      <RailController railId={id} axis={axis} activationOffset={activationOffset} />
    </nav>
  )
}
