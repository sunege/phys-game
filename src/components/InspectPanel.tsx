import { useLayoutEffect, useRef, useState } from 'react'
import { Minus, Plus, X } from 'lucide-react'
import { RepeatButton } from '@/hooks/useRepeatPress'
import { cn } from '@/lib/utils'

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** A numeric −/+ control attached to an inspector row. The panel snaps to the
 *  fine grid (step/5) like the editor panel's FineSlider, clamps to [min,max],
 *  then calls `apply` with the absolute next value. */
export interface InspectNudge {
  kind: 'nudge'
  value: number
  min: number
  max: number
  step: number
  /** Greyed (transiently locked, e.g. while paused / gravity off). */
  disabled?: boolean
  apply: (next: number) => void
}

/** A small multiple-choice control (the only non-numeric lever: field waveform). */
export interface InspectChoice {
  kind: 'choice'
  value: string
  options: { value: string; label: string }[]
  disabled?: boolean
  apply: (next: string) => void
}

export type InspectControl = InspectNudge | InspectChoice

/** One labelled value shown in the inspector (e.g. 質量 / 2 kg). A row with a
 *  `control` is an editable lever the player owns — rendered with inline +/-
 *  (or choice) buttons; without one it's a read-only readout. */
export interface InspectRow {
  label: string
  value: string
  control?: InspectControl
}

/**
 * A click-to-inspect popover describing whatever object (ball / spring / rope) or
 * the field state the player clicked. `key` identifies the target so clicking the
 * same thing again toggles it closed. `x`/`y` are canvas-relative pixels to anchor
 * at; `flip` opens it leftward when the anchor is near the right edge.
 */
export interface InspectState {
  key: string
  /** Stage the snapshot was taken on; the canvas hides it once the stage changes. */
  stageId: number
  title: string
  rows: InspectRow[]
  /** Optional explanatory paragraph shown below the rows — used where the raw
   *  numbers are scaled/abstract (attractor, charge) and need a plain-language
   *  description of what the object is and what force it produces. */
  note?: string
  x: number
  y: number
  flip: boolean
  /** Canvas height (px) at open time, so the panel can clamp itself fully on-screen. */
  rectH: number
}

/** A compact −/+ button for an inspector nudge row (click = one step; hold = repeat). */
function NudgeBtn({ dir, disabled, onStep }: { dir: 1 | -1; disabled?: boolean; onStep: () => void }) {
  return (
    <RepeatButton
      onStep={onStep}
      disabled={disabled}
      title={dir < 0 ? '少し減らす' : '少し増やす'}
      className="flex size-5 shrink-0 items-center justify-center rounded border bg-background text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
    >
      {dir < 0 ? <Minus className="size-3" /> : <Plus className="size-3" />}
    </RepeatButton>
  )
}

/** Render one row: a read-only readout, a numeric +/- nudge, or a choice toggle. */
function InspectRowView({ row }: { row: InspectRow }) {
  const c = row.control
  if (c?.kind === 'nudge') {
    const fine = c.step / 5
    // Snap to the fine grid so repeated nudges don't accumulate float drift.
    const nudge = (dir: 1 | -1) =>
      c.apply(clampN(Math.round((c.value + dir * fine) / fine) * fine, c.min, c.max))
    return (
      <div className="flex items-center justify-between gap-3">
        <dt className="text-muted-foreground">{row.label}</dt>
        <dd className="flex items-center gap-1">
          <NudgeBtn dir={-1} disabled={c.disabled || c.value <= c.min} onStep={() => nudge(-1)} />
          <span className="min-w-14 text-right font-mono text-foreground">{row.value}</span>
          <NudgeBtn dir={1} disabled={c.disabled || c.value >= c.max} onStep={() => nudge(1)} />
        </dd>
      </div>
    )
  }
  if (c?.kind === 'choice') {
    return (
      <div className="flex items-center justify-between gap-3">
        <dt className="text-muted-foreground">{row.label}</dt>
        <dd className="flex items-center gap-1">
          {c.options.map((o) => (
            <button
              key={o.value}
              type="button"
              disabled={c.disabled}
              onClick={() => c.apply(o.value)}
              className={cn(
                'rounded border px-1.5 py-0.5 text-[11px] transition disabled:pointer-events-none disabled:opacity-40',
                o.value === c.value
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {o.label}
            </button>
          ))}
        </dd>
      </div>
    )
  }
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-muted-foreground">{row.label}</dt>
      <dd className="font-mono text-foreground">{row.value}</dd>
    </div>
  )
}

/**
 * Small popover that surfaces an object's parameters on right-click. Levers the
 * player owns get inline +/- (or choice) controls to edit in place; other values
 * are read-only and only appear once the 状態パネル (tool-inspect) tool is bought.
 * Pinned beside the clicked object; dismissed with the × button (or by clicking the
 * same target again / empty background, handled by the canvas). Pointer events are
 * stopped so clicking inside it never reaches the canvas.
 */
export function InspectPanel({
  data,
  onClose,
}: {
  data: InspectState | null
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  // On open, place the click point a quarter of the panel's height below its top edge
  // (so the popover straddles the cursor) AND keep the whole panel on-screen: clamp
  // the top so the bottom doesn't spill past the canvas. Measured once per target
  // after layout — later rows grow downward only, so this top edge stays fixed.
  const [top, setTop] = useState(0)
  const anchorKey = data?.key
  const anchorY = data?.y
  const canvasH = data?.rectH
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || anchorY == null || canvasH == null) return
    const h = el.offsetHeight
    const desired = anchorY - h / 4
    const maxTop = canvasH - h - 4 // keep the bottom edge inside the canvas
    setTop(Math.min(Math.max(4, desired), Math.max(4, maxTop)))
  }, [anchorKey, anchorY, canvasH])
  if (!data) return null
  return (
    <div
      ref={ref}
      className="pointer-events-auto absolute z-30 w-max max-w-64 overflow-y-auto rounded-lg border bg-card/95 p-2 text-xs shadow-lg backdrop-blur-sm"
      style={{
        left: data.x,
        top,
        // Cap the height to the canvas so a tall panel scrolls internally instead of
        // forcing the top edge up to the canvas top — keeps the open point near the
        // cursor while staying fully on-screen.
        maxHeight: data.rectH - 16,
        transform: data.flip ? 'translate(calc(-100% - 14px), 0)' : 'translate(14px, 0)',
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="mb-1 flex items-center justify-between gap-3 border-b pb-1">
        <span className="font-medium text-foreground">{data.title}</span>
        <button
          type="button"
          onClick={onClose}
          title="閉じる"
          className="rounded p-0.5 text-muted-foreground transition hover:bg-accent hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <dl className="flex flex-col gap-1">
        {data.rows.map((r) => (
          <InspectRowView key={r.label} row={r} />
        ))}
      </dl>
      {data.note && (
        <p className="mt-1.5 border-t pt-1.5 leading-snug text-muted-foreground">{data.note}</p>
      )}
    </div>
  )
}
