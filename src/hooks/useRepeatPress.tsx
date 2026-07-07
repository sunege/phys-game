import {
  useCallback,
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

// Press-and-hold auto-repeat timing (ms). A single click fires exactly one step;
// holding past INITIAL_DELAY repeats, accelerating from REPEAT_START toward
// REPEAT_MIN (interval × REPEAT_DECAY each tick) so a long hold scrubs quickly
// without a runaway first tick.
const INITIAL_DELAY = 350
const REPEAT_START = 140
const REPEAT_DECAY = 0.85
const REPEAT_MIN = 45

/**
 * Hook for a button that nudges once on press and auto-repeats while held. `onStep`
 * fires immediately on pointer-down (so a tap = one step) and then repeatedly while
 * the pointer stays down, with a shrinking interval. The repeat stops on pointer
 * up / leave / cancel, window blur, and unmount. `disabled` is re-checked before the
 * initial press and every repeat tick, so the repeat halts the instant the value
 * reaches a bound (the caller's clamp is the final safety net).
 *
 * Returns handlers to spread onto the element; markup/styling is the caller's, so
 * the editor-panel buttons and the compact inspector buttons share one timing model.
 * Keyboard activation (Enter / Space) fires a single step per keydown — OS key-repeat
 * gives a (non-accelerating) hold-to-repeat for free.
 */
function useRepeatPress({ onStep, disabled }: { onStep: () => void; disabled?: boolean }) {
  // Latest values via refs so the timer chain never closes over stale props. Synced
  // after render (not during) so the lint rule against render-time ref writes holds.
  const stepRef = useRef(onStep)
  const disabledRef = useRef(disabled)
  useEffect(() => {
    stepRef.current = onStep
    disabledRef.current = disabled
  })

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clear = useCallback(() => {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const start = useCallback(() => {
    clear() // never stack two repeat chains
    if (disabledRef.current) return
    stepRef.current() // immediate step = a plain click
    // Begin the accelerating repeat after the initial hold delay.
    let interval = REPEAT_START
    const tick = () => {
      if (disabledRef.current) {
        clear()
        return
      }
      stepRef.current()
      interval = Math.max(REPEAT_MIN, interval * REPEAT_DECAY)
      timerRef.current = setTimeout(tick, interval)
    }
    timerRef.current = setTimeout(tick, INITIAL_DELAY)
  }, [clear])

  // A blur (tab switch, alt-tab) won't deliver pointerup, so stop on it too; also
  // clear any pending timer if the component unmounts mid-hold.
  useEffect(() => {
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('blur', clear)
      clear()
    }
  }, [clear])

  return {
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.button !== 0) return // primary button only; ignore right/middle
      e.preventDefault() // suppress text-selection / focus side effects during a hold
      start()
    },
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault() // stop Space from scrolling and from firing a synthetic click
      if (!disabledRef.current) stepRef.current()
    },
  }
}

/**
 * A button shell that nudges on press and auto-repeats while held (see the internal
 * useRepeatPress timing model). Styling and contents are the caller's so the editor
 * panel and the inspector popover can reuse one timing model with their own looks.
 */
export function RepeatButton({
  onStep,
  disabled,
  title,
  className,
  children,
}: {
  onStep: () => void
  disabled?: boolean
  title?: string
  className?: string
  children: ReactNode
}) {
  const handlers = useRepeatPress({ onStep, disabled })
  return (
    <button type="button" disabled={disabled} title={title} className={className} {...handlers}>
      {children}
    </button>
  )
}
