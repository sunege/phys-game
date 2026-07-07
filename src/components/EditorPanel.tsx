import { Fragment, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Lock, Minus, Plus } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Slider } from '@/components/ui/slider'
import { Button } from '@/components/ui/button'
import { RepeatButton } from '@/hooks/useRepeatPress'
import { cn } from '@/lib/utils'
import { evaluate } from '@/lib/calc'
import { useGame } from '@/state/store'
import {
  BFIELD_ABS_MAX,
  canonicalTeachingStage,
  CHARGE_ABS_MAX,
  CONSTANT_FORCE_MAG_MAX,
  EFIELD_ABS_MAX,
  leverPurchasable,
  MASS_MIN,
  resolveEditableStatus,
  SPRING_K_MIN,
  springStretchBounds,
  UPGRADES,
  useProgress,
  velocityRangeFor,
} from '@/state/progress'
import { STAGES, stageOrdinals, type EditableKey } from '@/stages'

/** Map a teaching-stage id to its 1-based map position (matches the map labels). */
const STAGE_ORDINALS = stageOrdinals(STAGES)

// Show up to 3 decimals (so fine ±step/5 nudges are visible) but trim trailing
// zeros, so common values still read cleanly (9.8, 0.5, 0).
const f = (n: number) => n.toFixed(3).replace(/\.?0+$/, '')

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

// Each parameter group gets a faint tinted card so related controls read as one
// block at a glance (replaces the old hairline separators). Display-only.
const GROUP = 'flex flex-col gap-2 rounded-lg bg-muted/50 p-3'

/** Air-drag slider upper bound (N·s/m). A constant for now (could become an
 *  upgradable cap later). 4 covers terminal velocities down to ~g/4. */
const DRAG_MAX = 4

/** A small −/+ button that nudges a slider by a fine amount (#4). Click = one step;
 *  press-and-hold auto-repeats (accelerating) via {@link RepeatButton}. */
function NudgeButton({
  dir,
  disabled,
  onStep,
}: {
  dir: 1 | -1
  disabled?: boolean
  onStep: () => void
}) {
  return (
    <RepeatButton
      onStep={onStep}
      disabled={disabled}
      title={dir < 0 ? '少し減らす' : '少し増やす'}
      className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground transition hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
    >
      {dir < 0 ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
    </RepeatButton>
  )
}

/**
 * A slider with −/+ buttons for fine adjustment (#4). The slider stays coarse for
 * big moves; each button nudges by 1/5 of the slider step. Laid out as
 * [−][slider grows][+] in a single row that never wraps (the slider is flex-1 and
 * min-w-0, the buttons fixed-width) so adding the buttons can't push to two lines.
 */
function FineSlider({
  min,
  max,
  step,
  value,
  disabled,
  onChange,
}: {
  min: number
  max: number
  step: number
  value: number
  disabled?: boolean
  onChange: (v: number) => void
}) {
  const fine = step / 5
  const nudge = (dir: 1 | -1) => {
    // Snap to the fine grid so repeated nudges don't accumulate float drift.
    onChange(clampN(Math.round((value + dir * fine) / fine) * fine, min, max))
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <NudgeButton dir={-1} disabled={disabled || value <= min} onStep={() => nudge(-1)} />
      <Slider
        className="min-w-0 flex-1"
        min={min}
        max={max}
        step={step}
        value={[value]}
        disabled={disabled}
        onValueChange={([v]) => onChange(v)}
      />
      <NudgeButton dir={1} disabled={disabled || value >= max} onStep={() => nudge(1)} />
    </div>
  )
}

/**
 * An inline, directly-typable value readout. It looks like the old static label
 * (mono, muted, right-aligned) but is an <input>: focus it and type an exact value.
 * The entry commits on blur or Enter, clamped to [min, max]; Escape or an
 * unparseable entry reverts to the live value. The slider/±buttons and this input
 * edit the same underlying parameter, so coarse and exact edits stay in sync.
 */
function ValueInput({
  value,
  min,
  max,
  disabled,
  format = f,
  onCommit,
  className,
}: {
  value: number
  min: number
  max: number
  disabled?: boolean
  format?: (n: number) => string
  onCommit: (v: number) => void
  className?: string
}) {
  // `draft` is the in-progress text while editing; null means "mirror the live
  // value". A ref shadows it so the blur handler reads the latest draft even when
  // Escape nulls it synchronously before the blur event fires (a plain state read
  // here would be a stale closure and re-commit the cancelled text).
  const [draft, setDraft] = useState<string | null>(null)
  const draftRef = useRef<string | null>(null)
  const set = (v: string | null) => {
    draftRef.current = v
    setDraft(v)
  }
  const commit = () => {
    const d = draftRef.current
    if (d != null) {
      // Accept a math expression, not just a bare number — e.g. `(3+sqrt(2))/3`
      // or `5*sin(30)` (degrees). A plain number still parses, so existing input
      // is unchanged. Unparseable entries fall through and revert below.
      const r = evaluate(d)
      if (r.ok) onCommit(clampN(r.value, min, max))
    }
    set(null) // revert to the (clamped) live value on next render
  }
  return (
    <input
      type="text"
      inputMode="decimal"
      disabled={disabled}
      value={draft ?? format(value)}
      title={disabled ? undefined : `直接入力できます。数式も可（例 (3+sqrt(2))/3）。範囲 ${f(min)}〜${f(max)}`}
      onChange={(e) => set(e.target.value)}
      onFocus={(e) => {
        set(format(value))
        e.currentTarget.select()
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          set(null)
          e.currentTarget.blur()
        }
      }}
      className={cn(
        'w-16 rounded border border-transparent bg-transparent px-1 py-0.5 text-right font-mono text-xs tabular-nums text-muted-foreground',
        'hover:border-input focus:border-ring focus:bg-background focus:text-foreground focus:outline-none',
        'disabled:pointer-events-none',
        className,
      )}
    />
  )
}

/** Renders a 2-component "(x, y) unit" readout from two {@link ValueInput}s, so
 *  composite levers (position / velocity / E-field) keep their compact label form
 *  while each component stays individually typable. */
function VecValue({ x, y, unit }: { x: ReactNode; y: ReactNode; unit?: string }) {
  return (
    <span className="flex items-center font-mono text-xs text-muted-foreground">
      {'('}
      {x}
      {', '}
      {y}
      {unit ? `) ${unit}` : ')'}
    </span>
  )
}

/**
 * Collapsible group for the not-yet-owned parameters (bought in the shop, not
 * earned by progressing). Collapsed by default to a single summary row, so the
 * panel leads with what the player can actually edit — the locked cards and
 * their unlock hints only unfold on demand.
 */
function LockedGroup({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="ショップで購入して他のステージにも持ち込めるパラメータ"
        className="flex w-full items-center gap-1.5 rounded-md px-1 py-1 text-xs font-medium text-muted-foreground transition hover:text-foreground"
      >
        <Lock className="size-3.5 shrink-0" />
        <span className="flex-1 text-left">ショップで増やせるパラメータ（{count}）</span>
        <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      {open && children}
    </div>
  )
}

/** Per-card hint on a locked parameter: how to get it. A lever is bought in the
 *  shop once its teaching stage is cleared; before that, a note points to that
 *  stage. Levers with no shop product yet (e.g. gravity) read as "今後解放予定". */
function LockNote({ leverKey }: { leverKey: EditableKey }) {
  const cleared = useProgress((s) => s.clearedStages)
  const product = UPGRADES.find((u) => u.editable === leverKey)
  let msg: string
  if (!product) {
    msg = '今後のステージで解放予定です'
  } else if (!leverPurchasable(leverKey, cleared)) {
    // Not bought yet and not buyable yet: point at the stage that teaches it (derived
    // from requiredEditables), or note there is no such stage yet.
    const teach = canonicalTeachingStage(leverKey)
    msg =
      teach != null
        ? `ステージ${STAGE_ORDINALS.get(teach) ?? teach}をクリアするとショップに並びます`
        : 'まだ習得できるステージがありません'
  } else {
    msg = `ショップで ${product.cost} コインで購入できます`
  }
  return (
    <p className="flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-500">
      <Lock className="size-3 shrink-0" />
      {msg}
    </p>
  )
}

/**
 * The right-hand editor panel follows the canvas selection: when a ball is selected
 * (left-click) it edits that ball's per-object levers (mass / restitution / charge /
 * initial position / velocity); with nothing selected it edits the *global* field
 * levers (gravity / friction / drag / uniform E / B). The right-click inspector edits
 * the same store state in place, so the two stay in sync.
 *
 * Every parameter the stage does not *forbid* is shown — even ones the player has
 * not unlocked yet. Unlocked levers come first as live controls; the not-yet-earned
 * ones follow in a "これから解放される" group, disabled with an unlock hint, so the
 * player can see what progression will hand them. Author-forbidden levers
 * (`lockedEditable`) stay hidden.
 */
export function EditorPanel() {
  const params = useGame((s) => s.params)
  const status = useGame((s) => s.status)
  const stage = useGame((s) => s.stage)
  const selectedBallId = useGame((s) => s.selectedBallId)
  const sandbox = useGame((s) => s.sandbox)
  const initialPosition = useGame((s) => s.initialPosition)
  const initialVelocity = useGame((s) => s.initialVelocity)
  const initialMass = useGame((s) => s.initialMass)
  const initialRestitution = useGame((s) => s.initialRestitution)
  const initialCharge = useGame((s) => s.initialCharge)
  const setGravityG = useGame((s) => s.setGravityG)
  const toggleGravity = useGame((s) => s.toggleGravity)
  const setFriction = useGame((s) => s.setFriction)
  const setStaticFriction = useGame((s) => s.setStaticFriction)
  const setDrag = useGame((s) => s.setDrag)
  const setElectricField = useGame((s) => s.setElectricField)
  const setMagneticField = useGame((s) => s.setMagneticField)
  const setMass = useGame((s) => s.setMass)
  const setRestitution = useGame((s) => s.setRestitution)
  const setCharge = useGame((s) => s.setCharge)
  const setInitialPosition = useGame((s) => s.setInitialPosition)
  const setInitialVelocity = useGame((s) => s.setInitialVelocity)
  const selectedKind = useGame((s) => s.selectedKind)
  const selectedSpringId = useGame((s) => s.selectedSpringId)
  const initialSpringK = useGame((s) => s.initialSpringK)
  const initialSpringStretch = useGame((s) => s.initialSpringStretch)
  const setSpringK = useGame((s) => s.setSpringK)
  const setSpringStretch = useGame((s) => s.setSpringStretch)
  const initialConstantForce = useGame((s) => s.initialConstantForce)
  const setConstantForceParam = useGame((s) => s.setConstantForceParam)
  const initialSlopeAngle = useGame((s) => s.initialSlopeAngle)
  const setSlopeAngle = useGame((s) => s.setSlopeAngle)
  const caps = useProgress((s) => s.caps)
  // Re-render when an unlock changes which levers move from locked → editable.
  const editables = useProgress((s) => s.editables)

  // Per-lever availability (editable / locked / hidden), so the panel can show
  // not-yet-unlocked levers disabled instead of omitting them.
  const editStatus = resolveEditableStatus(stage, { editables }, selectedBallId, sandbox)

  // Initial conditions are a setup-time edit: only while idle (before a run).
  const setupLocked = status !== 'idle'
  const posRange = stage.positionRange
  // Velocity bounds are a player-owned cap (upgradable), not per-stage.
  const velRange = velocityRangeFor(caps)
  // Uniform fields are global params; default to zero when the stage sets none.
  const eField = { x: params.electricField?.x ?? 0, y: params.electricField?.y ?? 0 }
  const bField = params.magneticField ?? 0

  // The selected spring's static shape (natural length + whether it has an anchor to
  // slide), read from the stage — components must not select the live world. Only
  // meaningful in spring mode.
  const selectedSpring =
    selectedKind === 'spring' && selectedSpringId
      ? stage.build().springs?.find((s) => s.id === selectedSpringId)
      : undefined
  const springCanStretch =
    !!selectedSpring &&
    ('anchor' in selectedSpring.a || 'anchor' in selectedSpring.b) &&
    !selectedSpring.lockStretch
  const stretchRange = selectedSpring
    ? springStretchBounds(selectedSpring.restLength)
    : { min: 0, max: 0 }

  // Selected constant-force device (定力装置): its magnitude / direction mirror, plus
  // the author lock flags that gate each slider. The stored angle is in radians (may
  // be [0, 2π) after wrapping); show it as degrees in −180…180 for the slider band.
  let cfAngleDeg = (initialConstantForce.angle * 180) / Math.PI
  if (cfAngleDeg > 180) cfAngleDeg -= 360
  const cfBothLocked = initialConstantForce.lockMagnitude && initialConstantForce.lockDirection

  // ---- Per-parameter renderers. `locked` forces the controls disabled and
  // appends an unlock hint, so the same control can serve the editable group and
  // the "これから解放される" group. ----

  const renderFieldParam = (k: EditableKey, locked: boolean): ReactNode => {
    switch (k) {
      case 'gravity':
        return (
          <div key="gravity" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">重力</span>
              <Button
                size="sm"
                variant={params.gravityEnabled ? 'default' : 'outline'}
                disabled={locked}
                onClick={() => toggleGravity(!params.gravityEnabled)}
              >
                {params.gravityEnabled ? 'ON' : 'OFF'}
              </Button>
            </div>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>強度</span>
              <span className="flex items-center font-mono">
                <ValueInput
                  value={params.gravityG}
                  min={0}
                  max={caps.gravityMax}
                  disabled={locked || !params.gravityEnabled}
                  onCommit={setGravityG}
                />
                {' G'}
              </span>
            </div>
            <FineSlider
              min={0}
              max={caps.gravityMax}
              step={0.05}
              value={params.gravityG}
              disabled={locked || !params.gravityEnabled}
              onChange={setGravityG}
            />
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      case 'friction':
        return (
          <div key="friction" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="text-sm font-medium">摩擦</div>
            {/* Two coefficients on one lever: static μ (grip before it slides) and
                kinetic μ′ (drag while sliding). Physically μ ≥ μ′. */}
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">静止摩擦</span>
              <span className="flex items-center font-mono text-xs text-muted-foreground">
                μ ={' '}
                <ValueInput
                  value={params.staticFriction ?? params.friction}
                  min={0}
                  max={caps.frictionMax}
                  disabled={locked}
                  onCommit={setStaticFriction}
                />
              </span>
            </div>
            <FineSlider
              min={0}
              max={caps.frictionMax}
              step={0.05}
              value={params.staticFriction ?? params.friction}
              disabled={locked}
              onChange={setStaticFriction}
            />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">動摩擦</span>
              <span className="flex items-center font-mono text-xs text-muted-foreground">
                μ′ ={' '}
                <ValueInput
                  value={params.friction}
                  min={0}
                  max={caps.frictionMax}
                  disabled={locked}
                  onCommit={setFriction}
                />
              </span>
            </div>
            <FineSlider
              min={0}
              max={caps.frictionMax}
              step={0.05}
              value={params.friction}
              disabled={locked}
              onChange={setFriction}
            />
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      case 'drag':
        return (
          <div key="drag" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">空気抵抗</span>
              <span className="flex items-center font-mono text-xs text-muted-foreground">
                b ={' '}
                <ValueInput
                  value={params.drag ?? 0}
                  min={0}
                  max={DRAG_MAX}
                  disabled={locked}
                  onCommit={setDrag}
                />
              </span>
            </div>
            <FineSlider
              min={0}
              max={DRAG_MAX}
              step={0.05}
              value={params.drag ?? 0}
              disabled={locked}
              onChange={setDrag}
            />
            <p className="text-xs text-muted-foreground">
              抵抗を上げると終端速度（重力と釣り合う速さ）が下がります
            </p>
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      case 'electricField':
        return (
          <div key="electricField" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">電場 E</span>
              <VecValue
                x={
                  <ValueInput
                    value={eField.x}
                    min={-EFIELD_ABS_MAX}
                    max={EFIELD_ABS_MAX}
                    disabled={locked}
                    onCommit={(v) => setElectricField({ x: v, y: eField.y })}
                  />
                }
                y={
                  <ValueInput
                    value={eField.y}
                    min={-EFIELD_ABS_MAX}
                    max={EFIELD_ABS_MAX}
                    disabled={locked}
                    onCommit={(v) => setElectricField({ x: eField.x, y: v })}
                  />
                }
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-xs text-muted-foreground">Ex</span>
              <FineSlider
                min={-EFIELD_ABS_MAX}
                max={EFIELD_ABS_MAX}
                step={0.5}
                value={eField.x}
                disabled={locked}
                onChange={(v) => setElectricField({ x: v, y: eField.y })}
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-xs text-muted-foreground">Ey</span>
              <FineSlider
                min={-EFIELD_ABS_MAX}
                max={EFIELD_ABS_MAX}
                step={0.5}
                value={eField.y}
                disabled={locked}
                onChange={(v) => setElectricField({ x: eField.x, y: v })}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              電荷に F = qE の力。向きと強さを変えると荷電ボールが動きます
            </p>
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      case 'magneticField':
        return (
          <div key="magneticField" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">磁場 B</span>
              <span className="flex items-center font-mono text-xs text-muted-foreground">
                Bz ={' '}
                <ValueInput
                  value={bField}
                  min={-BFIELD_ABS_MAX}
                  max={BFIELD_ABS_MAX}
                  disabled={locked}
                  onCommit={setMagneticField}
                />
              </span>
            </div>
            <FineSlider
              min={-BFIELD_ABS_MAX}
              max={BFIELD_ABS_MAX}
              step={0.1}
              value={bField}
              disabled={locked}
              onChange={setMagneticField}
            />
            <p className="text-xs text-muted-foreground">
              動く電荷に垂直なローレンツ力。経路が円弧に曲がります（符号で向き、強さで半径）
            </p>
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      default:
        return null
    }
  }

  const renderBallParam = (k: EditableKey, locked: boolean): ReactNode => {
    const dis = setupLocked || locked
    switch (k) {
      case 'mass':
        return (
          <div key="mass" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">質量</span>
              <span className="flex items-center font-mono text-xs text-muted-foreground">
                <ValueInput
                  value={initialMass}
                  min={MASS_MIN}
                  max={caps.massMax}
                  disabled={dis}
                  onCommit={setMass}
                />
                {' kg'}
              </span>
            </div>
            <FineSlider
              min={MASS_MIN}
              max={caps.massMax}
              step={0.1}
              value={initialMass}
              disabled={dis}
              onChange={setMass}
            />
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      case 'restitution':
        return (
          <div key="restitution" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">反発係数</span>
              <span className="flex items-center font-mono text-xs text-muted-foreground">
                e ={' '}
                <ValueInput
                  value={initialRestitution}
                  min={0}
                  max={1}
                  disabled={dis}
                  onCommit={setRestitution}
                />
              </span>
            </div>
            <FineSlider
              min={0}
              max={1}
              step={0.05}
              value={initialRestitution}
              disabled={dis}
              onChange={setRestitution}
            />
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      case 'charge':
        return (
          <div key="charge" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">電荷</span>
              <span className="flex items-center font-mono text-xs text-muted-foreground">
                q ={' '}
                <ValueInput
                  value={initialCharge}
                  min={-CHARGE_ABS_MAX}
                  max={CHARGE_ABS_MAX}
                  disabled={dis}
                  onCommit={setCharge}
                />
              </span>
            </div>
            <FineSlider
              min={-CHARGE_ABS_MAX}
              max={CHARGE_ABS_MAX}
              step={0.5}
              value={initialCharge}
              disabled={dis}
              onChange={setCharge}
            />
            <p className="text-xs text-muted-foreground">
              同じ符号の電荷とは反発し、ちがう符号とは引き合います
            </p>
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      case 'initialPosition':
        // status guarantees a placement range exists when this is not 'hidden'.
        if (!posRange) return null
        return (
          <div key="initialPosition" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">初期位置</span>
              <VecValue
                unit="m"
                x={
                  <ValueInput
                    value={initialPosition.x}
                    min={posRange.min.x}
                    max={posRange.max.x}
                    disabled={dis}
                    onCommit={(v) => setInitialPosition({ x: v, y: initialPosition.y })}
                  />
                }
                y={
                  <ValueInput
                    value={initialPosition.y}
                    min={posRange.min.y}
                    max={posRange.max.y}
                    disabled={dis}
                    onCommit={(v) => setInitialPosition({ x: initialPosition.x, y: v })}
                  />
                }
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 shrink-0 text-xs text-muted-foreground">x</span>
              <FineSlider
                min={posRange.min.x}
                max={posRange.max.x}
                step={0.1}
                value={initialPosition.x}
                disabled={dis}
                onChange={(v) => setInitialPosition({ x: v, y: initialPosition.y })}
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 shrink-0 text-xs text-muted-foreground">y</span>
              <FineSlider
                min={posRange.min.y}
                max={posRange.max.y}
                step={0.1}
                value={initialPosition.y}
                disabled={dis}
                onChange={(v) => setInitialPosition({ x: initialPosition.x, y: v })}
              />
            </div>
            <p className="text-xs text-muted-foreground">ボールをドラッグしても動かせます</p>
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      case 'initialVelocity':
        return (
          <div key="initialVelocity" className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">初速度</span>
              <VecValue
                unit="m/s"
                x={
                  <ValueInput
                    value={initialVelocity.x}
                    min={velRange.min.x}
                    max={velRange.max.x}
                    disabled={dis || stage.velocityLock === 'x'}
                    onCommit={(v) => setInitialVelocity({ x: v, y: initialVelocity.y })}
                  />
                }
                y={
                  <ValueInput
                    value={initialVelocity.y}
                    min={velRange.min.y}
                    max={velRange.max.y}
                    disabled={dis || stage.velocityLock === 'y'}
                    onCommit={(v) => setInitialVelocity({ x: initialVelocity.x, y: v })}
                  />
                }
              />
            </div>
            {/* A locked component (stage.velocityLock) keeps its authored value and
                hides its slider — only the free axis is editable. */}
            {stage.velocityLock !== 'x' && (
              <div className="flex items-center gap-2">
                <span className="w-4 shrink-0 text-xs text-muted-foreground">vx</span>
                <FineSlider
                  min={velRange.min.x}
                  max={velRange.max.x}
                  step={0.5}
                  value={initialVelocity.x}
                  disabled={dis}
                  onChange={(v) => setInitialVelocity({ x: v, y: initialVelocity.y })}
                />
              </div>
            )}
            {stage.velocityLock !== 'y' && (
              <div className="flex items-center gap-2">
                <span className="w-4 shrink-0 text-xs text-muted-foreground">vy</span>
                <FineSlider
                  min={velRange.min.y}
                  max={velRange.max.y}
                  step={0.5}
                  value={initialVelocity.y}
                  disabled={dis}
                  onChange={(v) => setInitialVelocity({ x: initialVelocity.x, y: v })}
                />
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {stage.velocityLock
                ? `${stage.velocityLock === 'x' ? 'y' : 'x'} 成分だけ編集できます（矢印ドラッグも同方向のみ）`
                : '矢印の先端をドラッグしても変えられます'}
            </p>
            {locked && <LockNote leverKey={k} />}
          </div>
        )
      default:
        return null
    }
  }

  const renderSpringK = (locked: boolean): ReactNode => {
    if (!selectedSpring) return null
    const dis = setupLocked || locked
    return (
      <Fragment key="springK">
        <div className={cn(GROUP, locked && 'opacity-60')}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">バネ定数 k</span>
            <span className="flex items-center font-mono text-xs text-muted-foreground">
              <ValueInput
                value={initialSpringK}
                min={SPRING_K_MIN}
                max={caps.springKMax}
                disabled={dis}
                onCommit={setSpringK}
              />
              {' N/m'}
            </span>
          </div>
          <FineSlider
            min={SPRING_K_MIN}
            max={caps.springKMax}
            step={0.5}
            value={initialSpringK}
            disabled={dis}
            onChange={setSpringK}
          />
          <p className="text-xs text-muted-foreground">大きいほど硬く、もとに戻ろうとする力が強くなります</p>
          {locked && <LockNote leverKey="springK" />}
        </div>

        {springCanStretch && (
          <div className={cn(GROUP, locked && 'opacity-60')}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">伸び s</span>
              <span className="flex items-center font-mono text-xs text-muted-foreground">
                <ValueInput
                  value={initialSpringStretch}
                  min={stretchRange.min}
                  max={stretchRange.max}
                  disabled={dis}
                  format={(n) => (n >= 0 ? '+' : '') + f(n)}
                  onCommit={setSpringStretch}
                />
                {' m'}
              </span>
            </div>
            <FineSlider
              min={stretchRange.min}
              max={stretchRange.max}
              step={0.1}
              value={initialSpringStretch}
              disabled={dis}
              onChange={setSpringStretch}
            />
            <p className="text-xs text-muted-foreground">
              自然長からの伸び（＋）・縮み（−）。アンカーをドラッグしても変えられます
            </p>
          </div>
        )}
      </Fragment>
    )
  }

  const renderSlopeAngle = (locked: boolean): ReactNode => {
    if (!initialSlopeAngle.adjustable) return null
    const dis = setupLocked || locked
    return (
      <div key="slopeAngle" className={cn(GROUP, locked && 'opacity-60')}>
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">斜面の角度 θ</span>
          <span className="flex items-center font-mono text-xs text-muted-foreground">
            <ValueInput
              value={initialSlopeAngle.angleDeg}
              min={initialSlopeAngle.minDeg}
              max={initialSlopeAngle.maxDeg}
              disabled={dis}
              onCommit={setSlopeAngle}
            />
            °
          </span>
        </div>
        <FineSlider
          min={initialSlopeAngle.minDeg}
          max={initialSlopeAngle.maxDeg}
          step={1}
          value={initialSlopeAngle.angleDeg}
          disabled={dis}
          onChange={setSlopeAngle}
        />
        <p className="text-xs text-muted-foreground">
          固定された端（アンカー）を中心に、長さそのままで傾きを変えられます。斜面上の○印をドラッグしても変えられます
        </p>
        {locked && <LockNote leverKey="slopeAngle" />}
      </div>
    )
  }

  /** Render a section's parameters: the editable ones first, then a "これから解放
   *  される" group with the not-yet-unlocked ones disabled. Falls back to
   *  `emptyMessage` when the section has nothing to show at all. */
  const renderSection = (
    order: EditableKey[],
    render: (k: EditableKey, locked: boolean) => ReactNode,
    emptyMessage: ReactNode,
  ): ReactNode => {
    const editableKeys = order.filter((k) => editStatus[k] === 'editable')
    const lockedKeys = order.filter((k) => editStatus[k] === 'locked')
    if (editableKeys.length === 0 && lockedKeys.length === 0) return emptyMessage
    return (
      <>
        {editableKeys.map((k) => render(k, false))}
        {lockedKeys.length > 0 && (
          <LockedGroup count={lockedKeys.length}>
            {lockedKeys.map((k) => render(k, true))}
          </LockedGroup>
        )}
      </>
    )
  }

  return (
    <Card className="flex h-full flex-col">
      <CardHeader>
        <CardTitle>
          {selectedKind === 'spring'
            ? 'バネの編集'
            : selectedKind === 'ball'
              ? 'オブジェクトの編集'
              : selectedKind === 'constantForce'
                ? '定力装置の編集'
                : selectedKind === 'slope'
                  ? '斜面の編集'
                  : '場の編集'}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        {selectedKind === 'spring' ? (
          editStatus.springK === 'hidden' || !selectedSpring ? (
            <p className="text-xs text-muted-foreground">
              このバネに編集できるパラメータはありません。右クリックで状態を確認できます。
            </p>
          ) : editStatus.springK === 'editable' ? (
            renderSpringK(false)
          ) : (
            <LockedGroup count={1}>{renderSpringK(true)}</LockedGroup>
          )
        ) : selectedKind === 'ball' ? (
          renderSection(
            ['mass', 'restitution', 'charge', 'initialPosition', 'initialVelocity'],
            renderBallParam,
            <p className="text-xs text-muted-foreground">
              選択中のオブジェクトに編集できるパラメータはありません。右クリックで状態を確認できます。
            </p>,
          )
        ) : selectedKind === 'slope' ? (
          editStatus.slopeAngle === 'hidden' || !initialSlopeAngle.adjustable ? (
            <p className="text-xs text-muted-foreground">
              この斜面に編集できるパラメータはありません。右クリックで状態を確認できます。
            </p>
          ) : editStatus.slopeAngle === 'editable' ? (
            renderSlopeAngle(false)
          ) : (
            <LockedGroup count={1}>{renderSlopeAngle(true)}</LockedGroup>
          )
        ) : selectedKind === 'constantForce' ? (
          cfBothLocked ? (
            <p className="text-xs text-muted-foreground">
              この定力装置はこのシーンでは編集できません（大きさ・向きとも固定）。右クリックで状態を確認できます。
            </p>
          ) : (
            <>
              {!initialConstantForce.lockMagnitude && (
                <div className={GROUP}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">力の大きさ F</span>
                    <span className="flex items-center font-mono text-xs text-muted-foreground">
                      <ValueInput
                        value={initialConstantForce.magnitude}
                        min={0}
                        max={CONSTANT_FORCE_MAG_MAX}
                        disabled={setupLocked}
                        onCommit={(v) => setConstantForceParam({ magnitude: v })}
                      />
                      {' N'}
                    </span>
                  </div>
                  <FineSlider
                    min={0}
                    max={CONSTANT_FORCE_MAG_MAX}
                    step={1}
                    value={initialConstantForce.magnitude}
                    disabled={setupLocked}
                    onChange={(v) => setConstantForceParam({ magnitude: v })}
                  />
                  <p className="text-xs text-muted-foreground">
                    力が一定なので、質量が大きいほど加速度 a=F/m は小さくなります
                  </p>
                </div>
              )}

              {!initialConstantForce.lockDirection && (
                <div className={GROUP}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium">向き θ</span>
                    <span className="flex items-center font-mono text-xs text-muted-foreground">
                      <ValueInput
                        value={cfAngleDeg}
                        min={-180}
                        max={180}
                        disabled={setupLocked}
                        onCommit={(v) => setConstantForceParam({ angle: (v * Math.PI) / 180 })}
                      />
                      °
                    </span>
                  </div>
                  <FineSlider
                    min={-180}
                    max={180}
                    step={5}
                    value={cfAngleDeg}
                    disabled={setupLocked}
                    onChange={(v) => setConstantForceParam({ angle: (v * Math.PI) / 180 })}
                  />
                  <p className="text-xs text-muted-foreground">先端をドラッグしても変えられます</p>
                </div>
              )}
            </>
          )
        ) : (
          renderSection(
            ['gravity', 'friction', 'drag', 'electricField', 'magneticField'],
            renderFieldParam,
            <p className="text-xs text-muted-foreground">
              編集できる場のパラメータはありません。ボールを選ぶと、その編集パラメータが表示されます。
            </p>,
          )
        )}
      </CardContent>
    </Card>
  )
}
