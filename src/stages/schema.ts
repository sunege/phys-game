import { clone, isConvexPolygon, makeBall, type Ball, type ConstantForce, type Rope, type RopePoint, type Spring, type StaticBody, type Vec2 } from '@/engine'
import type { TrialLog } from '@/state/log'
import { PER_BALL_EDITABLE_KEYS, type ExtraGoal, type PerBallEditableKey, type StageDef } from './types'

/**
 * Data-driven stage authoring (Phase 1). A `StageData` is a fully
 * JSON-serializable description of a stage — bodies as data, extra goals as
 * declarative conditions — that `defineStage` turns into the runtime `StageDef`
 * (which still exposes `build()` and `extraGoals[].test`). This lets a future
 * editor round-trip stages and lets new stages be dropped in as plain data.
 */

/** Serializable spec for the dynamic ball (instantiated by `build`). */
export interface BallSpec {
  id?: string
  position: Vec2
  velocity?: Vec2
  radius?: number
  mass?: number
  restitution?: number
  /**
   * Per-body friction coefficient μ (the body's surface material). Omitted = use the
   * scene-wide `params.friction`. A contact combines the two surfaces' μ by the
   * geometric mean (see `Ball.friction`). Set it only on bodies that should be
   * slippery/grippy relative to the world default.
   */
  friction?: number
  /** Electric charge q (signed). Omitted = neutral (0). */
  charge?: number
  /**
   * Optional **convex** polygon collision outline: vertices as offsets from
   * `position` (the centroid). Makes this body collide as a translating convex
   * polygon instead of a circle (see `Ball.shape`). Authored by the editor's polygon
   * tool. When set, `radius` (if omitted) is derived as the bounding radius.
   */
  shape?: Vec2[]
  /**
   * Per-ball editing locks: per-body levers (initial position/velocity, mass,
   * restitution, charge) forbidden for *this* ball, on top of the stage-wide
   * `lockedEditable`. `defineStage` folds these (keyed by ball id) into
   * `StageDef.lockedEditablePerBall`. Omitted/empty = nothing extra locked.
   */
  lockedEditable?: PerBallEditableKey[]
  /**
   * Per-object **display-only** visibility flag (see `Ball.hideAnnotations`).
   * `true` hides this body's label and all overlay vectors at once; absent =
   * visible, so existing stages are unchanged. Authored in the editor and
   * flippable live in-game.
   */
  hideAnnotations?: boolean
}

/**
 * Editable-parameter scalars recorded in a finished run that an extra goal can
 * range-check (the `range` condition). Mirrors the editable axes of the results
 * graph (the `requiresEditable` rows of `RESULT_METRICS`); duration is *not* here
 * — it is an outcome, covered by the dedicated `durationAtMost`/`durationAtLeast`.
 */
export const GOAL_METRICS = [
  'initSpeed',
  'initVx',
  'initVy',
  'initX',
  'initY',
  'goalSpeed',
  'goalVx',
  'goalVy',
  'gravity',
  'friction',
  'drag',
  'mass',
  'charge',
  'springK',
  'ropeLength',
  'electricField',
  'magneticField',
] as const
export type GoalMetric = (typeof GOAL_METRICS)[number]

/**
 * Declarative extra-goal condition (replaces the old `test` function so goals
 * are serializable and editor-authorable). `success` is always implied — a goal
 * cannot be earned on a run that did not clear. The discrete `xxxAtMost/AtLeast`
 * kinds are kept for existing data; `range` is the general form — it bounds any
 * editable parameter by an optional min and/or max (a "範囲指定").
 */
export type ExtraGoalCondition =
  | { kind: 'initSpeedAtMost'; value: number }
  | { kind: 'initSpeedAtLeast'; value: number }
  | { kind: 'gravityAtMost'; value: number }
  | { kind: 'gravityAtLeast'; value: number }
  | { kind: 'frictionAtMost'; value: number }
  | { kind: 'frictionAtLeast'; value: number }
  | { kind: 'durationAtMost'; value: number }
  | { kind: 'durationAtLeast'; value: number }
  | { kind: 'range'; metric: GoalMetric; min?: number; max?: number }
  | { kind: 'and'; of: ExtraGoalCondition[] }

export interface ExtraGoalData {
  id: string
  label: string
  hint: string
  coins: number
  condition: ExtraGoalCondition
}

/** Authoring shape: stage metadata + bodies-as-data + declarative extra goals. */
export interface StageData extends Omit<StageDef, 'build' | 'extraGoals'> {
  balls: BallSpec[]
  statics: StaticBody[]
  /** Spring/connector bodies (ball↔ball or ball↔anchor). Optional. */
  springs?: Spring[]
  /** Rope/inextensible connectors (ball↔ball or ball↔anchor). Optional. */
  ropes?: Rope[]
  /** Constant-force tethers ("定力装置") pulling individual balls. Optional. */
  constantForces?: ConstantForce[]
  extraGoals?: ExtraGoalData[]
}

const gravityG = (t: TrialLog) => (t.params.gravityEnabled ? t.params.gravityG : 0)
const initSpeed = (t: TrialLog) => Math.hypot(t.initVx, t.initVy)

/** Resolve a `range` metric to its scalar value for a finished run. Absent
 *  optional levers read as 0 (e.g. an uncharged ball, a drag-free stage). */
const METRIC_VALUE: Record<GoalMetric, (t: TrialLog) => number> = {
  initSpeed,
  initVx: (t) => t.initVx,
  initVy: (t) => t.initVy,
  initX: (t) => t.initX,
  initY: (t) => t.initY,
  // Velocity at the moment the run ends (= speed at the goal for a clear).
  goalSpeed: (t) => Math.hypot(t.endVx ?? 0, t.endVy ?? 0),
  goalVx: (t) => t.endVx ?? 0,
  goalVy: (t) => t.endVy ?? 0,
  gravity: gravityG,
  friction: (t) => t.params.friction,
  drag: (t) => t.params.drag ?? 0,
  mass: (t) => t.mass,
  charge: (t) => t.charge ?? 0,
  springK: (t) => t.springK ?? 0,
  ropeLength: (t) => t.ropeLength ?? 0,
  electricField: (t) => Math.hypot(t.params.electricField?.x ?? 0, t.params.electricField?.y ?? 0),
  magneticField: (t) => t.params.magneticField ?? 0,
}

/** Evaluate a condition against a finished run (caller also requires success). */
export function evalCondition(c: ExtraGoalCondition, t: TrialLog): boolean {
  switch (c.kind) {
    case 'initSpeedAtMost':
      return initSpeed(t) <= c.value
    case 'initSpeedAtLeast':
      return initSpeed(t) >= c.value
    case 'gravityAtMost':
      return gravityG(t) <= c.value
    case 'gravityAtLeast':
      return gravityG(t) >= c.value
    case 'frictionAtMost':
      return t.params.friction <= c.value
    case 'frictionAtLeast':
      return t.params.friction >= c.value
    case 'durationAtMost':
      return t.duration <= c.value
    case 'durationAtLeast':
      return t.duration >= c.value
    case 'range': {
      const v = METRIC_VALUE[c.metric](t)
      if (c.min != null && v < c.min) return false
      if (c.max != null && v > c.max) return false
      return true
    }
    case 'and':
      return c.of.every((sub) => evalCondition(sub, t))
  }
}

function toExtraGoal(data: ExtraGoalData): ExtraGoal {
  return {
    id: data.id,
    label: data.label,
    hint: data.hint,
    coins: data.coins,
    test: (trial) => trial.success && evalCondition(data.condition, trial),
  }
}

function instantiateBall(spec: BallSpec, i: number): Ball {
  const overrides: Partial<Ball> = {}
  if (spec.velocity) overrides.velocity = clone(spec.velocity)
  if (spec.radius != null) overrides.radius = spec.radius
  if (spec.mass != null) overrides.mass = spec.mass
  if (spec.restitution != null) overrides.restitution = spec.restitution
  if (spec.friction != null) overrides.friction = spec.friction
  if (spec.charge != null) overrides.charge = spec.charge
  if (spec.shape && spec.shape.length >= 3) {
    overrides.shape = spec.shape.map(clone)
    // Bounding radius (max |offset|) for broad-phase / FBD arrow origin when the
    // author didn't specify a radius.
    if (spec.radius == null)
      overrides.radius = Math.max(...spec.shape.map((v) => Math.hypot(v.x, v.y)))
  }
  // Display-only visibility flag (render-only; engine ignores it). Only carry it
  // when set, so unflagged balls stay bit-identical.
  if (spec.hideAnnotations) overrides.hideAnnotations = true
  return makeBall(spec.id ?? `ball${i}`, spec.position, overrides)
}

/** Deep-clone a static so each `build()` returns independent bodies. */
function cloneStatic(s: StaticBody): StaticBody {
  if (s.type === 'slope') return { ...s, a: clone(s.a), b: clone(s.b) }
  // Point / curve sources have a position but no half-extents.
  if (s.type === 'attractor' || s.type === 'charge' || s.type === 'arc')
    return { ...s, position: clone(s.position) }
  // Field zone: a rectangle plus its own nested field/oscillation specs, which
  // must be copied too (like slope's a/b) so each build() is fully independent.
  if (s.type === 'field')
    return {
      ...s,
      position: clone(s.position),
      half: clone(s.half),
      ...(s.electricField ? { electricField: clone(s.electricField) } : {}),
      ...(s.oscillation ? { oscillation: { ...s.oscillation } } : {}),
    }
  return { ...s, position: clone(s.position), half: clone(s.half) }
}

/** Deep-clone a spring/rope endpoint, preserving a body end's optional `at`
 *  attach offset (a polygon vertex / edge-midpoint tie). */
function cloneConnectorEnd(e: Spring['a']): Spring['a'] {
  if ('anchor' in e) return { anchor: clone(e.anchor) }
  return e.at ? { body: e.body, at: clone(e.at) } : { body: e.body }
}

/** Deep-clone a spring (and its anchor endpoints) so each `build()` is independent. */
function cloneSpring(sp: Spring): Spring {
  return { ...sp, a: cloneConnectorEnd(sp.a), b: cloneConnectorEnd(sp.b) }
}

/** Deep-clone a constant-force tether so each `build()` is independent. */
function cloneConstantForce(cf: ConstantForce): ConstantForce {
  return { ...cf, force: clone(cf.force) }
}

/** Deep-clone a rope (and its anchor endpoints) so each `build()` is independent.
 *  Authored data never carries the runtime `broken` latch (like a breakable wall),
 *  so each build starts with an intact rope. */
function cloneRope(r: Rope): Rope {
  const cloneEnd = cloneConnectorEnd
  const clonePoint = (p: RopePoint): RopePoint => ('body' in p ? { body: p.body } : clone(p))
  return {
    ...r,
    a: cloneEnd(r.a),
    b: cloneEnd(r.b),
    ...(r.pulleys ? { pulleys: r.pulleys.map(clonePoint) } : {}),
  }
}

// --- Runtime validation for stage JSON ------------------------------------
// Stages load from plain JSON (hand-edited or editor-exported), so we validate
// structure at load time and throw a clear error rather than failing deep in
// the engine. Kept dependency-free; swap in zod later if richer errors help.

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
const isVec2 = (v: unknown): v is Vec2 => isObj(v) && isNum(v.x) && isNum(v.y)

function fail(msg: string): never {
  throw new Error(msg)
}

const ARC_EDGES = new Set(['top', 'bottom', 'left', 'right', 'slope'])
const ARC_PINS = new Set(['tl', 'tr', 'bl', 'br', 'a', 'b'])

/** Validate one editor-only arc tangent connection (engine ignores it; we still
 *  check its shape so a hand-edited stage fails loudly, not deep in the editor). */
function validateArcConnection(c: unknown, where: string): void {
  if (!isObj(c)) fail(`${where} must be an object`)
  if (!isStr(c.host)) fail(`${where} needs a string host id`)
  if (!isStr(c.edge) || !ARC_EDGES.has(c.edge)) fail(`${where} edge must be one of ${[...ARC_EDGES].join('/')}`)
  if (c.pin !== undefined && (!isStr(c.pin) || !ARC_PINS.has(c.pin)))
    fail(`${where} pin must be one of ${[...ARC_PINS].join('/')}`)
}

const EDITABLE_KEYS = ['gravity', 'friction', 'drag', 'mass', 'restitution', 'charge', 'springK', 'ropeLength', 'slopeAngle', 'electricField', 'magneticField', 'fieldZone', 'initialPosition', 'initialVelocity'] as const

const CONDITION_KINDS = [
  'initSpeedAtMost',
  'initSpeedAtLeast',
  'gravityAtMost',
  'gravityAtLeast',
  'frictionAtMost',
  'frictionAtLeast',
  'durationAtMost',
  'durationAtLeast',
] as const

function validateCondition(c: unknown, path: string): void {
  if (!isObj(c) || !isStr(c.kind)) fail(`${path}: condition needs a string "kind"`)
  if (c.kind === 'and') {
    if (!Array.isArray(c.of)) fail(`${path}.of must be an array`)
    c.of.forEach((sub, i) => validateCondition(sub, `${path}.of[${i}]`))
    return
  }
  if (c.kind === 'range') {
    if (!isStr(c.metric) || !(GOAL_METRICS as readonly string[]).includes(c.metric))
      fail(`${path}: range needs a known "metric"`)
    if (c.min === undefined && c.max === undefined)
      fail(`${path}: range needs at least one of "min"/"max"`)
    if (c.min !== undefined && !isNum(c.min)) fail(`${path}: range "min" must be a number`)
    if (c.max !== undefined && !isNum(c.max)) fail(`${path}: range "max" must be a number`)
    return
  }
  if (!(CONDITION_KINDS as readonly string[]).includes(c.kind))
    fail(`${path}: unknown condition kind "${c.kind}"`)
  if (!isNum(c.value)) fail(`${path}: ${c.kind} needs a numeric "value"`)
}

/** Validate untrusted JSON into a StageData (throws with a helpful message). */
export function validateStageData(raw: unknown): StageData {
  if (!isObj(raw)) fail('stage must be an object')
  const d = raw
  if (!isNum(d.id)) fail('id must be a number')
  const where = `stage ${String(d.id)}`
  for (const k of ['title', 'theme', 'learningGoal', 'objective'] as const) {
    if (!isStr(d[k])) fail(`${where}: ${k} must be a string`)
  }
  if (![1, 2, 3, 4, 5].includes(d.observationLevel as number))
    fail(`${where}: observationLevel must be 1–5`)
  if (d.lockedEditable !== undefined) {
    if (!Array.isArray(d.lockedEditable))
      fail(`${where}: lockedEditable must be an array of editable keys`)
    d.lockedEditable.forEach((k, i) => {
      if (!isStr(k) || !(EDITABLE_KEYS as readonly string[]).includes(k))
        fail(`${where}: lockedEditable[${i}] unknown key "${String(k)}"`)
    })
  }
  if (d.requiredEditables !== undefined) {
    if (!Array.isArray(d.requiredEditables))
      fail(`${where}: requiredEditables must be an array of editable keys`)
    const lockedSet = new Set(Array.isArray(d.lockedEditable) ? d.lockedEditable : [])
    d.requiredEditables.forEach((k, i) => {
      if (!isStr(k) || !(EDITABLE_KEYS as readonly string[]).includes(k))
        fail(`${where}: requiredEditables[${i}] unknown key "${String(k)}"`)
      // A required lever can't also be locked (the stage would forbid its own solution).
      if (lockedSet.has(k))
        fail(`${where}: requiredEditables[${i}] "${String(k)}" is also in lockedEditable`)
      // Editing the initial position is inert without a placement range.
      if (k === 'initialPosition' && !isObj(d.positionRange))
        fail(`${where}: requiredEditables lists initialPosition but no positionRange`)
    })
  }
  if (d.velocityLock !== undefined && d.velocityLock !== 'x' && d.velocityLock !== 'y')
    fail(`${where}: velocityLock must be "x" or "y"`)
  if (d.order !== undefined && !isNum(d.order)) fail(`${where}: order must be a number`)
  const p = d.initialParams
  if (!isObj(p) || !isNum(p.gravityG) || !isBool(p.gravityEnabled) || !isNum(p.friction))
    fail(`${where}: initialParams needs gravityG/gravityEnabled/friction`)
  if (isObj(p) && p.drag !== undefined && !isNum(p.drag))
    fail(`${where}: initialParams drag must be a number`)
  if (isObj(p) && p.staticFriction !== undefined && (!isNum(p.staticFriction) || p.staticFriction < 0))
    fail(`${where}: initialParams staticFriction must be a non-negative number`)
  if (isObj(p) && p.electricField !== undefined && !isVec2(p.electricField))
    fail(`${where}: initialParams electricField must be a Vec2`)
  if (isObj(p) && p.magneticField !== undefined && !isNum(p.magneticField))
    fail(`${where}: initialParams magneticField must be a number`)
  const cam = d.camera
  if (!isObj(cam) || !isVec2(cam.center) || !isNum(cam.metersWide))
    fail(`${where}: camera needs center(Vec2) and metersWide`)
  if (!Array.isArray(d.balls) || d.balls.length === 0) fail(`${where}: balls must be non-empty`)
  d.balls.forEach((b, i) => {
    if (!isObj(b) || !isVec2(b.position)) fail(`${where}: balls[${i}] needs a position`)
    if (isObj(b) && b.friction !== undefined && (!isNum(b.friction) || b.friction < 0))
      fail(`${where}: balls[${i}] friction must be a number ≥ 0`)
    if (isObj(b) && b.shape !== undefined) {
      if (!Array.isArray(b.shape) || b.shape.length < 3)
        fail(`${where}: balls[${i}] shape must be an array of ≥3 vertices`)
      b.shape.forEach((v, j) => {
        if (!isVec2(v)) fail(`${where}: balls[${i}] shape[${j}] must be a Vec2`)
      })
      if (!isConvexPolygon(b.shape as Vec2[]))
        fail(`${where}: balls[${i}] shape must be a convex polygon`)
    }
    if (isObj(b) && b.lockedEditable !== undefined) {
      if (!Array.isArray(b.lockedEditable))
        fail(`${where}: balls[${i}] lockedEditable must be an array of per-ball editable keys`)
      b.lockedEditable.forEach((k, j) => {
        if (!isStr(k) || !(PER_BALL_EDITABLE_KEYS as readonly string[]).includes(k))
          fail(`${where}: balls[${i}] lockedEditable[${j}] unknown per-ball key "${String(k)}"`)
      })
    }
    if (isObj(b) && b.hideAnnotations !== undefined && !isBool(b.hideAnnotations))
      fail(`${where}: balls[${i}] hideAnnotations must be a boolean`)
  })
  // Ball-id set (mirrors instantiateBall's default ids) — used to reject dangling
  // references in goal `targetBalls` and spring/rope connector ends below.
  const ballIds = new Set<string>()
  d.balls.forEach((b, i) => {
    if (isObj(b) && isStr(b.id)) ballIds.add(b.id)
    else ballIds.add(`ball${i}`)
  })
  if (!Array.isArray(d.statics)) fail(`${where}: statics must be an array`)
  d.statics.forEach((s, i) => {
    if (!isObj(s) || !isStr(s.type)) fail(`${where}: statics[${i}] needs a type`)
    if (s.type === 'slope') {
      if (!isVec2(s.a) || !isVec2(s.b)) fail(`${where}: statics[${i}] slope needs a/b`)
      // Adjustable-slope meta (all optional; absent ⇒ fixed slope).
      if (s.pivot !== undefined && s.pivot !== 'a' && s.pivot !== 'b')
        fail(`${where}: statics[${i}] slope pivot must be 'a' or 'b'`)
      if (s.minAngleDeg !== undefined && !isNum(s.minAngleDeg))
        fail(`${where}: statics[${i}] slope minAngleDeg must be a number`)
      if (s.maxAngleDeg !== undefined && !isNum(s.maxAngleDeg))
        fail(`${where}: statics[${i}] slope maxAngleDeg must be a number`)
    } else if (s.type === 'attractor') {
      if (!isVec2(s.position)) fail(`${where}: statics[${i}] attractor needs position`)
      if (!isNum(s.gm)) fail(`${where}: statics[${i}] attractor needs numeric gm`)
      if (s.softening !== undefined && !isNum(s.softening))
        fail(`${where}: statics[${i}] attractor softening must be a number`)
      if (s.surfaceRadius !== undefined && !isNum(s.surfaceRadius))
        fail(`${where}: statics[${i}] attractor surfaceRadius must be a number`)
    } else if (s.type === 'fluid') {
      if (!isVec2(s.position) || !isVec2(s.half))
        fail(`${where}: statics[${i}] fluid needs position/half`)
      if (!isNum(s.density) || !isNum(s.drag))
        fail(`${where}: statics[${i}] fluid needs numeric density/drag`)
    } else if (s.type === 'charge') {
      if (!isVec2(s.position)) fail(`${where}: statics[${i}] charge needs position`)
      if (!isNum(s.q)) fail(`${where}: statics[${i}] charge needs numeric q`)
      if (s.softening !== undefined && !isNum(s.softening))
        fail(`${where}: statics[${i}] charge softening must be a number`)
      if (s.surfaceRadius !== undefined && !isNum(s.surfaceRadius))
        fail(`${where}: statics[${i}] charge surfaceRadius must be a number`)
    } else if (s.type === 'arc') {
      if (!isVec2(s.position)) fail(`${where}: statics[${i}] arc needs position`)
      if (!isNum(s.radius)) fail(`${where}: statics[${i}] arc needs numeric radius`)
      if (!isNum(s.startAngle) || !isNum(s.endAngle))
        fail(`${where}: statics[${i}] arc needs numeric startAngle/endAngle`)
      if (s.concave !== undefined && !isBool(s.concave))
        fail(`${where}: statics[${i}] arc concave must be a boolean`)
      if (s.connect !== undefined) {
        if (!isObj(s.connect)) fail(`${where}: statics[${i}] arc connect must be an object`)
        if (s.connect.a !== undefined) validateArcConnection(s.connect.a, `${where}: statics[${i}] arc connect.a`)
        if (s.connect.b !== undefined) validateArcConnection(s.connect.b, `${where}: statics[${i}] arc connect.b`)
      }
    } else if (s.type === 'field') {
      if (!isVec2(s.position) || !isVec2(s.half))
        fail(`${where}: statics[${i}] field needs position/half`)
      if (s.electricField !== undefined && !isVec2(s.electricField))
        fail(`${where}: statics[${i}] field electricField must be a Vec2`)
      if (s.magneticField !== undefined && !isNum(s.magneticField))
        fail(`${where}: statics[${i}] field magneticField must be a number`)
      if (s.oscillation !== undefined) {
        const o = s.oscillation
        if (!isObj(o)) fail(`${where}: statics[${i}] field oscillation must be an object`)
        else {
          if (o.waveform !== 'sine' && o.waveform !== 'square')
            fail(`${where}: statics[${i}] field oscillation waveform must be "sine" or "square"`)
          if (!isNum(o.frequency) || !isNum(o.phase))
            fail(`${where}: statics[${i}] field oscillation needs numeric frequency/phase`)
        }
      }
    } else if (
      s.type === 'wall' ||
      s.type === 'goal' ||
      s.type === 'hazard' ||
      s.type === 'waypoint'
    ) {
      if (!isVec2(s.position) || !isVec2(s.half))
        fail(`${where}: statics[${i}] ${s.type} needs position/half`)
      if (s.type === 'goal') {
        for (const k of ['maxSpeed', 'minSpeed', 'maxTime', 'minTime'] as const) {
          if (s[k] !== undefined && !isNum(s[k])) fail(`${where}: statics[${i}] goal ${k} must be a number`)
        }
        if (s.targetBalls !== undefined) {
          if (!Array.isArray(s.targetBalls))
            fail(`${where}: statics[${i}] goal targetBalls must be an array of ball ids`)
          s.targetBalls.forEach((b, j) => {
            if (!isStr(b)) fail(`${where}: statics[${i}] goal targetBalls[${j}] must be a ball id string`)
            else if (!ballIds.has(b))
              fail(`${where}: statics[${i}] goal targetBalls[${j}] "${b}" is not a ball id`)
          })
        }
      }
      if (s.type === 'wall' && s.breakEnergy !== undefined && !isNum(s.breakEnergy))
        fail(`${where}: statics[${i}] wall breakEnergy must be a number`)
      if (s.type === 'waypoint' && s.order !== undefined && !isNum(s.order))
        fail(`${where}: statics[${i}] waypoint order must be a number`)
    } else {
      fail(`${where}: statics[${i}] unknown type "${s.type}"`)
    }
  })
  // Shared connector-endpoint validator (springs and ropes): a {body} end must
  // reference an existing ball id (dangling refs are rejected), an {anchor} end
  // must be a Vec2 (reuses the `ballIds` set built above).
  const validateEnd = (e: unknown, path: string): void => {
    if (!isObj(e)) fail(`${path}: connector end must be an object`)
    if ('anchor' in e) {
      if (!isVec2(e.anchor)) fail(`${path}: anchor must be a Vec2`)
    } else if ('body' in e) {
      if (!isStr(e.body)) fail(`${path}: body must be a ball id string`)
      if (!ballIds.has(e.body)) fail(`${path}: body "${e.body}" is not a ball id`)
      // Optional `at`: a body-frame attach offset (polygon vertex / edge-midpoint tie).
      if ('at' in e && e.at !== undefined && !isVec2(e.at)) fail(`${path}: at must be a Vec2`)
    } else {
      fail(`${path}: connector end needs "body" or "anchor"`)
    }
  }
  if (d.springs !== undefined) {
    if (!Array.isArray(d.springs)) fail(`${where}: springs must be an array`)
    d.springs.forEach((sp, i) => {
      const p = `${where}: springs[${i}]`
      if (!isObj(sp) || sp.type !== 'spring') fail(`${p} needs type "spring"`)
      if (!isStr(sp.id)) fail(`${p} needs a string id`)
      if (!isNum(sp.k) || !isNum(sp.restLength)) fail(`${p} needs numeric k/restLength`)
      if (sp.damping !== undefined && !isNum(sp.damping)) fail(`${p} damping must be a number`)
      if (sp.lockStretch !== undefined && !isBool(sp.lockStretch)) fail(`${p} lockStretch must be a boolean`)
      validateEnd(sp.a, `${p}.a`)
      validateEnd(sp.b, `${p}.b`)
    })
  }
  if (d.ropes !== undefined) {
    if (!Array.isArray(d.ropes)) fail(`${where}: ropes must be an array`)
    d.ropes.forEach((r, i) => {
      const p = `${where}: ropes[${i}]`
      if (!isObj(r) || r.type !== 'rope') fail(`${p} needs type "rope"`)
      if (!isStr(r.id)) fail(`${p} needs a string id`)
      if (!isNum(r.length)) fail(`${p} needs a numeric length`)
      if (r.rigid !== undefined && !isBool(r.rigid)) fail(`${p} rigid must be a boolean`)
      if (r.breakTension !== undefined && !isNum(r.breakTension))
        fail(`${p} breakTension must be a number`)
      if (r.pulleys !== undefined) {
        if (!Array.isArray(r.pulleys)) fail(`${p}.pulleys must be an array`)
        r.pulleys.forEach((pt, j) => {
          // A pulley is a fixed Vec2 point, or a { body } reference to a ball
          // (a movable pulley). A dangling body reference is rejected.
          if (isObj(pt) && 'body' in pt) {
            if (!isStr(pt.body)) fail(`${p}.pulleys[${j}].body must be a ball id string`)
            else if (!ballIds.has(pt.body)) fail(`${p}.pulleys[${j}].body "${pt.body}" is not a ball id`)
          } else if (!isVec2(pt)) {
            fail(`${p}.pulleys[${j}] must be a Vec2 or { body }`)
          }
        })
      }
      validateEnd(r.a, `${p}.a`)
      validateEnd(r.b, `${p}.b`)
    })
  }
  if (d.constantForces !== undefined) {
    if (!Array.isArray(d.constantForces)) fail(`${where}: constantForces must be an array`)
    d.constantForces.forEach((cf, i) => {
      const p = `${where}: constantForces[${i}]`
      if (!isObj(cf) || cf.type !== 'constantForce') fail(`${p} needs type "constantForce"`)
      if (!isStr(cf.id)) fail(`${p} needs a string id`)
      if (!isStr(cf.body)) fail(`${p}.body must be a ball id string`)
      else if (!ballIds.has(cf.body)) fail(`${p}.body "${cf.body}" is not a ball id`)
      if (!isVec2(cf.force)) fail(`${p}.force must be a Vec2`)
      if (cf.lockMagnitude !== undefined && !isBool(cf.lockMagnitude)) fail(`${p} lockMagnitude must be a boolean`)
      if (cf.lockDirection !== undefined && !isBool(cf.lockDirection)) fail(`${p} lockDirection must be a boolean`)
    })
  }
  if (d.extraGoals !== undefined) {
    if (!Array.isArray(d.extraGoals)) fail(`${where}: extraGoals must be an array`)
    d.extraGoals.forEach((g, i) => {
      if (!isObj(g) || !isStr(g.id) || !isStr(g.label) || !isStr(g.hint) || !isNum(g.coins))
        fail(`${where}: extraGoals[${i}] needs id/label/hint/coins`)
      validateCondition(g.condition, `${where}: extraGoals[${i}].condition`)
    })
  }
  return raw as unknown as StageData
}

/** Turn serializable stage data into the runtime stage definition. */
export function defineStage(data: StageData): StageDef {
  const { balls, statics, springs, ropes, constantForces, extraGoals, ...meta } = data
  // Fold each ball's per-ball lock into a map keyed by its resolved id (matching
  // instantiateBall's default `ball${i}`). Only non-empty entries are kept so a
  // stage with no per-ball locks omits the field entirely (bit-invariant).
  const lockedEditablePerBall: Record<string, PerBallEditableKey[]> = {}
  balls.forEach((b, i) => {
    if (b.lockedEditable && b.lockedEditable.length)
      lockedEditablePerBall[b.id ?? `ball${i}`] = [...b.lockedEditable]
  })
  return {
    ...meta,
    ...(Object.keys(lockedEditablePerBall).length ? { lockedEditablePerBall } : {}),
    extraGoals: extraGoals?.map(toExtraGoal),
    build: () => ({
      balls: balls.map(instantiateBall),
      statics: statics.map(cloneStatic),
      ...(springs ? { springs: springs.map(cloneSpring) } : {}),
      ...(ropes ? { ropes: ropes.map(cloneRope) } : {}),
      ...(constantForces ? { constantForces: constantForces.map(cloneConstantForce) } : {}),
    }),
  }
}
