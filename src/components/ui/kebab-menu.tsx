import { createContext, useContext, useState, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'

// Lets any child (MenuItem, or a custom control like a <select>) close the
// popover after acting — without threading a prop through every level.
const MenuCloseContext = createContext<() => void>(() => {})

/** Close the enclosing {@link KebabMenu} (for custom children like selects). */
// eslint-disable-next-line react-refresh/only-export-components
export function useMenuClose() {
  return useContext(MenuCloseContext)
}

/**
 * The "⋯" overflow menu used by the screen headers: rarely-used actions (reset
 * progress, sandbox file I/O…) tuck in here so the header stays a single slim
 * band. A plain local popover (no portal): a fixed transparent backdrop closes
 * it on any outside click, Escape included via the backdrop's key handling being
 * unnecessary — the backdrop covers the viewport.
 */
export function KebabMenu({
  title = 'メニュー',
  align = 'right',
  children,
}: {
  title?: string
  align?: 'left' | 'right'
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        title={title}
        aria-label={title}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'inline-flex items-center rounded-full border bg-card px-2.5 py-1.5 text-muted-foreground transition hover:bg-accent hover:text-foreground',
          open && 'bg-accent text-foreground',
        )}
      >
        <MoreHorizontal className="size-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={close} />
          <div
            className={cn(
              'absolute top-full z-50 mt-1.5 flex w-60 flex-col gap-0.5 rounded-xl border bg-card p-1.5 shadow-lg',
              align === 'right' ? 'right-0' : 'left-0',
            )}
          >
            <MenuCloseContext.Provider value={close}>{children}</MenuCloseContext.Provider>
          </div>
        </>
      )}
    </div>
  )
}

/** One action row inside a {@link KebabMenu}; closes the menu after running. */
export function MenuItem({
  icon,
  danger,
  onClick,
  children,
}: {
  icon?: ReactNode
  danger?: boolean
  onClick: () => void
  children: ReactNode
}) {
  const close = useMenuClose()
  return (
    <button
      type="button"
      onClick={() => {
        close()
        onClick()
      }}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition',
        danger ? 'text-rose-600 hover:bg-rose-50' : 'text-foreground hover:bg-accent',
      )}
    >
      {icon}
      {children}
    </button>
  )
}
