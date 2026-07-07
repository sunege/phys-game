import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Full-screen "lightbox" for a chart, opened by the card's enlarge button. Shows
 * the same axis controls and a large plot area. Closes on the × button, the
 * backdrop, or Escape. The chart itself is passed in as `children` so each chart
 * reuses its own data/state.
 */
export function ChartLightbox({
  title,
  controls,
  children,
  onClose,
}: {
  title: string
  controls?: ReactNode
  children: ReactNode
  onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Portal to <body> so the overlay escapes any transformed / backdrop-filtered
  // ancestor (e.g. the immersive-mode edge panel), which would otherwise become
  // the containing block for `position: fixed` and clamp the lightbox to the
  // panel instead of the viewport. This keeps "拡大" truly full-screen everywhere.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="flex h-[80vh] w-[90vw] max-w-5xl flex-col overflow-hidden rounded-xl border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-4 border-b px-5 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <div className="flex items-center gap-3">
            {controls}
            <Button variant="ghost" size="sm" onClick={onClose} title="閉じる">
              <X className="size-4" />
            </Button>
          </div>
        </header>
        <div className="min-h-0 flex-1 p-4">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
