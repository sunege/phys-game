import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Small rounded-full chip used across the screen headers (observation level,
 * coins, shop / sandbox entries…). Renders a <button> when `onClick` is given,
 * otherwise a static <span> — same look either way, so header rows read as one
 * consistent band of pills.
 */
export function Pill({
  onClick,
  title,
  className,
  children,
}: {
  onClick?: () => void
  title?: string
  className?: string
  children: ReactNode
}) {
  const base =
    'inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground'
  if (onClick)
    return (
      <button
        type="button"
        onClick={onClick}
        title={title}
        className={cn(base, 'transition hover:bg-accent hover:text-foreground', className)}
      >
        {children}
      </button>
    )
  return (
    <span title={title} className={cn(base, className)}>
      {children}
    </span>
  )
}
