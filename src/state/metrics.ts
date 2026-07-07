import { isAdjustableSlope, type AppliedForce } from '@/engine'
import type { EditableKey, ObservationLevel, StageDef } from '@/stages'
import type { TrialLog } from './log'

/** One per-step sample of a ball, used for the realtime graph and scrub replay. */
export interface Sample {
  t: number
  x: number
  y: number
  vx: number
  vy: number
  speed: number
  /** Momentum of the watched ball (p = m·v). */
  px: number
  py: number
  pMag: number
  /** Total momentum of the whole system (Σ m·v over every ball). */
  sysPx: number
  sysPy: number
  ax: number
  ay: number
  aMag: number
  gForce: number
  fForce: number
  ke: number
  pe: number
  /** Elastic potential energy (springs). 0 until springs exist (phase 5). */
  elasticPE: number
  /** Cumulative heat dissipated by friction/drag so far this run. */
  thermal: number
  /** Snapshot of this ball's free-body forces at this step (for scrub-replay FBD,
   *  #4). Display-only; omitted on samples taken before this feature. */
  forces?: AppliedForce[]
}

/** A selectable graph axis: a labelled accessor gated by observation level. */
export interface Metric<T> {
  key: string
  label: string
  unit: string
  /**
   * Category this axis belongs to. The axis dropdown renders one <optgroup> per
   * group (in first-seen order) so related quantities cluster together and stay
   * findable as the menu grows. Metrics with the same group string share a group.
   */
  group: string
  /** Minimum observation level at which this quantity can be plotted (§5). */
  minLevel: ObservationLevel
  /**
   * If set, this axis only appears once the player has unlocked that editable
   * lever. Used for input-parameter axes (gravity / friction / initial speed):
   * they are meaningful to plot exactly when the player can vary them.
   */
  requiresEditable?: EditableKey
  /**
   * If set, this axis only appears on stages where the predicate holds. Used for
   * per-object input axes (e.g. slope angle) that are meaningless on a stage
   * without that object — unlike `requiresEditable` (which gates on the player's
   * owned lever), this gates on the *stage* actually containing the object.
   * Absent = shown on every stage. Evaluated only when a stage is supplied to
   * {@link metricsFor}; if none is, the axis is omitted (fail-closed).
   */
  appliesTo?: (stage: StageDef) => boolean
  get: (d: T) => number
}

/** True if the stage builds at least one angle-adjustable slope (pivot + range). */
export function stageHasAdjustableSlope(stage: StageDef): boolean {
  return stage.build().statics.some((s) => s.type === 'slope' && isAdjustableSlope(s))
}

/** Realtime axes (time series within one run), gated by observation level. */
export const REALTIME_METRICS: Metric<Sample>[] = [
  { key: 't', label: '時間', unit: 's', group: '時間', minLevel: 1, get: (s) => s.t },
  { key: 'x', label: '位置x', unit: 'm', group: '位置', minLevel: 1, get: (s) => s.x },
  { key: 'y', label: '位置y', unit: 'm', group: '位置', minLevel: 1, get: (s) => s.y },
  { key: 'vx', label: '速度x', unit: 'm/s', group: '速度・運動量', minLevel: 2, get: (s) => s.vx },
  { key: 'vy', label: '速度y', unit: 'm/s', group: '速度・運動量', minLevel: 2, get: (s) => s.vy },
  { key: 'speed', label: '速さ', unit: 'm/s', group: '速度・運動量', minLevel: 2, get: (s) => s.speed },
  // Momentum (p = m·v) is a derived velocity quantity, so it unlocks with the
  // velocity scope (Lv2) — no new observation level. The system total is the
  // load-bearing reading for collisions: it stays continuous across an impact
  // (no jump) while each ball's own momentum is exchanged.
  { key: 'px', label: '運動量x', unit: 'kg·m/s', group: '速度・運動量', minLevel: 2, get: (s) => s.px },
  { key: 'py', label: '運動量y', unit: 'kg·m/s', group: '速度・運動量', minLevel: 2, get: (s) => s.py },
  { key: 'pMag', label: '運動量の大きさ', unit: 'kg·m/s', group: '速度・運動量', minLevel: 2, get: (s) => s.pMag },
  { key: 'sysPx', label: '系の運動量x', unit: 'kg·m/s', group: '速度・運動量', minLevel: 2, get: (s) => s.sysPx },
  { key: 'sysPy', label: '系の運動量y', unit: 'kg·m/s', group: '速度・運動量', minLevel: 2, get: (s) => s.sysPy },
  { key: 'ax', label: '加速度x', unit: 'm/s²', group: '加速度', minLevel: 3, get: (s) => s.ax },
  { key: 'ay', label: '加速度y', unit: 'm/s²', group: '加速度', minLevel: 3, get: (s) => s.ay },
  { key: 'aMag', label: '加速度の大きさ', unit: 'm/s²', group: '加速度', minLevel: 3, get: (s) => s.aMag },
  { key: 'gForce', label: '重力', unit: 'N', group: '力', minLevel: 4, get: (s) => s.gForce },
  { key: 'fForce', label: '摩擦力', unit: 'N', group: '力', minLevel: 4, get: (s) => s.fForce },
  { key: 'ke', label: '運動エネルギー', unit: 'J', group: 'エネルギー', minLevel: 5, get: (s) => s.ke },
  { key: 'pe', label: '位置エネルギー', unit: 'J', group: 'エネルギー', minLevel: 5, get: (s) => s.pe },
  // Heat from friction/drag, and the conserved total (KE + PE + 弾性 + 熱). The
  // total reads ~flat once dissipation is accounted for — the conservation law
  // made visible. The full breakdown is the stacked "エネルギー内訳" chart mode.
  { key: 'thermal', label: '熱エネルギー', unit: 'J', group: 'エネルギー', minLevel: 5, get: (s) => s.thermal },
  { key: 'eTotal', label: '総エネルギー', unit: 'J', group: 'エネルギー', minLevel: 5, get: (s) => s.ke + s.pe + s.elasticPE + s.thermal },
]

/**
 * Result axes (one value per completed trial). Outcome axes (displacement,
 * position, time, max speed) are gated by observation level; input-parameter
 * axes (gravity / friction / initial speed) additionally require that editable
 * to be unlocked, so the menu grows with both the observation level and the
 * editing abilities the player has earned.
 */
/** Axis-group label for input (editable-parameter) metrics. Exported so the
 *  snapshot dataset can reuse exactly these axes (see `state/snapshot`). */
export const RESULT_INPUT_GROUP = '入力（編集パラメータ）'
const IN = RESULT_INPUT_GROUP
const OUT_POS = '結果（位置・変位）'
const OUT_MOTION = '結果（速さ・時間）'

export const RESULT_METRICS: Metric<TrialLog>[] = [
  { key: 'gravityG', label: '重力', unit: 'G', group: IN, minLevel: 1, requiresEditable: 'gravity', get: (t) => (t.params.gravityEnabled ? t.params.gravityG : 0) },
  { key: 'friction', label: '動摩擦μ′', unit: '', group: IN, minLevel: 1, requiresEditable: 'friction', get: (t) => t.params.friction },
  { key: 'staticFriction', label: '静止摩擦μ', unit: '', group: IN, minLevel: 1, requiresEditable: 'friction', get: (t) => t.params.staticFriction ?? t.params.friction },
  { key: 'drag', label: '空気抵抗', unit: 'N·s/m', group: IN, minLevel: 2, requiresEditable: 'drag', get: (t) => t.params.drag ?? 0 },
  { key: 'mass', label: '質量', unit: 'kg', group: IN, minLevel: 1, requiresEditable: 'mass', get: (t) => t.mass },
  { key: 'charge', label: '電荷', unit: '', group: IN, minLevel: 1, requiresEditable: 'charge', get: (t) => t.charge ?? 0 },
  { key: 'springK', label: 'バネ定数', unit: 'N/m', group: IN, minLevel: 1, requiresEditable: 'springK', get: (t) => t.springK ?? 0 },
  { key: 'ropeLength', label: '糸の長さ', unit: 'm', group: IN, minLevel: 1, requiresEditable: 'ropeLength', get: (t) => t.ropeLength ?? 0 },
  { key: 'slopeAngle', label: '斜面角度', unit: '°', group: IN, minLevel: 1, requiresEditable: 'slopeAngle', appliesTo: stageHasAdjustableSlope, get: (t) => t.slopeAngle ?? 0 },
  { key: 'eField', label: '電場の大きさ', unit: 'V/m', group: IN, minLevel: 1, requiresEditable: 'electricField', get: (t) => Math.hypot(t.params.electricField?.x ?? 0, t.params.electricField?.y ?? 0) },
  { key: 'bField', label: '磁場', unit: 'T', group: IN, minLevel: 1, requiresEditable: 'magneticField', get: (t) => t.params.magneticField ?? 0 },
  { key: 'initX', label: '初期位置x', unit: 'm', group: IN, minLevel: 1, requiresEditable: 'initialPosition', get: (t) => t.initX },
  { key: 'initY', label: '初期位置y', unit: 'm', group: IN, minLevel: 1, requiresEditable: 'initialPosition', get: (t) => t.initY },
  { key: 'initSpeed', label: '初速の大きさ', unit: 'm/s', group: IN, minLevel: 2, requiresEditable: 'initialVelocity', get: (t) => Math.hypot(t.initVx, t.initVy) },
  { key: 'initVx', label: '初速x', unit: 'm/s', group: IN, minLevel: 2, requiresEditable: 'initialVelocity', get: (t) => t.initVx },
  { key: 'initVy', label: '初速y', unit: 'm/s', group: IN, minLevel: 2, requiresEditable: 'initialVelocity', get: (t) => t.initVy },
  { key: 'dispX', label: '変位x', unit: 'm', group: OUT_POS, minLevel: 1, get: (t) => t.dispX },
  { key: 'dispY', label: '変位y', unit: 'm', group: OUT_POS, minLevel: 1, get: (t) => t.dispY },
  { key: 'posX', label: '座標x', unit: 'm', group: OUT_POS, minLevel: 1, get: (t) => t.posX },
  { key: 'posY', label: '座標y', unit: 'm', group: OUT_POS, minLevel: 1, get: (t) => t.posY },
  { key: 'maxSpeed', label: '最大速度', unit: 'm/s', group: OUT_MOTION, minLevel: 2, get: (t) => t.maxSpeed },
  { key: 'duration', label: '所要時間', unit: 's', group: OUT_MOTION, minLevel: 1, get: (t) => t.duration },
]

/** Metrics available at the given observation level (ignores editable gating). */
export function metricsForLevel<T>(all: Metric<T>[], level: ObservationLevel): Metric<T>[] {
  return all.filter((m) => level >= m.minLevel)
}

/**
 * Metrics available given the observation level, the player's unlocked editables,
 * and (optionally) the current stage. An axis that requires an editable only
 * appears once that lever has been unlocked (player-owned, so it stays available
 * on every stage); an axis with an `appliesTo` predicate (per-object input axes
 * like slope angle) appears only on stages it holds for — and is omitted entirely
 * when no `stage` is supplied (fail-closed).
 */
export function metricsFor<T>(
  all: Metric<T>[],
  level: ObservationLevel,
  editables: EditableKey[],
  stage?: StageDef,
): Metric<T>[] {
  return all.filter(
    (m) =>
      level >= m.minLevel &&
      (!m.requiresEditable || editables.includes(m.requiresEditable)) &&
      (!m.appliesTo || (stage != null && m.appliesTo(stage))),
  )
}

/** Look up a metric by key, falling back to the first available one. */
export function resolveMetric<T>(all: Metric<T>[], key: string, level: ObservationLevel): Metric<T> {
  const avail = metricsForLevel(all, level)
  return avail.find((m) => m.key === key) ?? avail[0]
}

/**
 * Trials that count toward the accumulated results graph: this stage's runs
 * whose parameters stayed constant for the whole run (dirty = changed mid-run,
 * so excluded — the data point wouldn't reflect a single condition).
 */
export function accumulatedTrials(log: TrialLog[], stageId: number): TrialLog[] {
  return log.filter((t) => t.stageId === stageId && !t.dirty)
}
