import { useState, type ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Slider } from '@/components/ui/slider'
import { cn } from '@/lib/utils'

/** Compact form primitives for the editor inspector. */

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </div>
  )
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-center gap-1">{children}</span>
    </div>
  )
}

const fmt = (n: number): string => {
  if (!Number.isFinite(n)) return ''
  return String(Math.round(n * 1000) / 1000)
}

/** Round x up to a "nice" number (1/2/5 × 10ⁿ) — the slider's half-width. */
function niceCeil(x: number): number {
  if (x <= 0) return 1
  const p = Math.pow(10, Math.floor(Math.log10(x)))
  const n = x / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
}

/** Auto slider range centred on the current value (re-derived when the value
 *  leaves the band), clamped to any hard min/max. */
function autoRange(value: number, step: number, min?: number, max?: number): { lo: number; hi: number } {
  const span = niceCeil(Math.max(Math.abs(value), step * 10))
  let lo = value - span
  let hi = value + span
  if (min !== undefined) lo = Math.max(lo, min)
  if (max !== undefined) hi = Math.min(hi, max)
  if (hi <= lo) hi = lo + (step > 0 ? step : 1)
  return { lo, hi }
}

/** A small −/+ button that nudges by a fine amount (step/5). */
function NudgeBtn({ dir, disabled, onClick }: { dir: 1 | -1; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={dir < 0 ? '少し減らす' : '少し増やす'}
      className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
    >
      {dir < 0 ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
    </button>
  )
}

/**
 * Number editor: the manual entry box (kept) plus a slider and −/+ nudge buttons
 * for quick adjustment. The slider has a fixed range generated once around the
 * current value (most editor parameters have no natural bounds). Dragging the
 * slider stays within that range — it does not grow at the ends. The range is
 * only recentred when the value is set *outside* it (typed, nudged, or a
 * different body selected), so the slider stays relevant. A hard `min`/`max`,
 * when given, caps the range.
 */
export function NumberField({
  value,
  onChange,
  step = 0.1,
  min,
  max,
  disabled,
  className,
}: {
  value: number
  onChange: (v: number) => void
  step?: number
  min?: number
  max?: number
  disabled?: boolean
  className?: string
}) {
  // Local text buffer so partial input ("-", "1.") survives while typing; when
  // the field isn't focused, the external value wins (e.g. canvas drags).
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const display = editing ? text : fmt(value)

  // When *both* hard bounds are given, the slider spans exactly [min, max] (a fixed
  // band — e.g. an angle's −180…180); otherwise the band is auto-generated around the
  // current value and recentred only when the value is set *outside* it (typed,
  // nudged, or another body selected — never by dragging the slider, which clamps to
  // the band). The recentred band strictly contains the value, so this render-phase
  // adjustment converges (React's "adjust state while rendering" pattern).
  const fixedBand = min !== undefined && max !== undefined
  const [range, setRange] = useState(() => autoRange(value, step, min, max))
  if (!fixedBand && (value < range.lo || value > range.hi)) setRange(autoRange(value, step, min, max))
  const band = fixedBand ? { lo: min, hi: max } : range

  const nudge = (dir: 1 | -1) => {
    const fine = step / 5
    let v = Math.round((value + dir * fine) / fine) * fine
    if (min !== undefined) v = Math.max(v, min)
    if (max !== undefined) v = Math.min(v, max)
    onChange(v)
  }

  return (
    <span className={cn('flex w-56 items-center gap-1', className)}>
      <input
        type="number"
        inputMode="decimal"
        value={display}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onFocus={() => {
          setEditing(true)
          setText(fmt(value))
        }}
        onBlur={() => setEditing(false)}
        onChange={(e) => {
          setText(e.target.value)
          const v = parseFloat(e.target.value)
          if (Number.isFinite(v)) onChange(v)
        }}
        className="w-20 shrink-0 rounded border bg-background px-1.5 py-1 text-right font-mono text-xs disabled:opacity-50"
      />
      <NudgeBtn dir={-1} disabled={disabled} onClick={() => nudge(-1)} />
      <Slider
        className="min-w-0 flex-1"
        min={band.lo}
        max={band.hi}
        step={step}
        value={[value]}
        disabled={disabled}
        onValueChange={([v]) => onChange(v)}
      />
      <NudgeBtn dir={1} disabled={disabled} onClick={() => nudge(1)} />
    </span>
  )
}

export function TextField({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  className?: string
}) {
  return (
    <input
      type="text"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={cn('w-44 rounded border bg-background px-2 py-1 text-xs', className)}
    />
  )
}

export function TextArea({
  value,
  onChange,
  rows = 2,
}: {
  value: string
  onChange: (v: string) => void
  rows?: number
}) {
  return (
    <textarea
      value={value}
      rows={rows}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded border bg-background px-2 py-1 text-xs"
    />
  )
}

export function Checkbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5"
      />
      {label}
    </label>
  )
}

export function Select<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <select
      value={String(value)}
      onChange={(e) => {
        const raw = e.target.value
        const opt = options.find((o) => String(o.value) === raw)
        if (opt) onChange(opt.value)
      }}
      className="rounded border bg-background px-2 py-1 text-xs"
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

/** A labelled Vec2 editor: x and y stacked (each a full number field with its own
 *  slider, so the two rows don't crowd each other). */
export function Vec2Field({
  value,
  onChange,
  step,
}: {
  value: { x: number; y: number }
  onChange: (v: { x: number; y: number }) => void
  step?: number
}) {
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-center gap-1">
        <span className="w-3 text-[10px] text-muted-foreground">x</span>
        <NumberField value={value.x} step={step} onChange={(x) => onChange({ x, y: value.y })} />
      </span>
      <span className="flex items-center gap-1">
        <span className="w-3 text-[10px] text-muted-foreground">y</span>
        <NumberField value={value.y} step={step} onChange={(y) => onChange({ x: value.x, y })} />
      </span>
    </span>
  )
}
