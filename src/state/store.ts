import { create } from 'zustand'
import {
  add,
  ballInHazard,
  buoyancyPotentialEnergy,
  chargePotentialEnergy,
  clone,
  constantForcePotentialEnergy,
  constrainToTethers,
  dissipatedPower,
  fieldPotentialEnergy,
  FIXED_DT,
  isAdjustableSlope,
  kineticEnergy,
  length,
  potentialEnergy,
  scale,
  setSlopeAngleDeg,
  slopeAngleDeg,
  springPotentialEnergy,
  step,
  sub,
  uniformFieldPotentialEnergy,
  vec,
  type Ball,
  type FieldWaveform,
  type FieldZone,
  type Slope,
  type Spring,
  type SpringEnd,
  type Vec2,
  type World,
  type WorldParams,
} from '@/engine'
import {
  defineStage,
  emptyStage,
  getStage,
  getStageData,
  observationFromLevel,
  type Editable,
  type EditableKey,
  type Observation,
  type ObservationLevel,
  type Range2,
  type StageData,
  type StageDef,
} from '@/stages'
import type { TrialBallOutcome, TrialLog } from './log'
import type { Sample } from './metrics'
import type { Snapshot } from './snapshot'
import { buildRewardNotice, type RewardNotice } from './reward-notice'
import {
  BFIELD_ABS_MAX,
  CHARGE_ABS_MAX,
  CONSTANT_FORCE_MAG_MAX,
  EFIELD_ABS_MAX,
  FIELD_FREQ_MAX,
  MASS_MIN,
  resolveEditable,
  resolveEditableStatus,
  ROPE_LEN_MAX,
  ROPE_LEN_MIN,
  SPRING_K_MIN,
  SPRING_STRETCH_MIN_LEN,
  springStretchBounds,
  useProgress,
  velocityRangeFor,
  type Progress,
} from './progress'

/**
 * Run lifecycle. Reaching the goal does NOT stop the run (there is no 'cleared'
 * status): a clear keeps `status` 'running' so the player can watch the motion
 * continue, signalled by the `cleared` flag + a celebration effect. Only a hazard
 * (or a solid field-source crash) ends a run, as 'failed'.
 */
export type Status = 'idle' | 'running' | 'paused' | 'failed'

/** Observation vector overlays the player can show/hide on the canvas. */
export type OverlayKey = 'velocity' | 'acceleration' | 'force' | 'trajectory'
export type OverlayVisibility = Record<OverlayKey, boolean>

/** Free-body view: show the individual component forces, or only their
 *  resultant (net). Mutually exclusive — the player switches between them so the
 *  diagram never shows "the forces" and "their sum" at once. Matches the
 *  `ForceView` the renderer accepts (`render/overlays`). */
export type ForceView = 'components' | 'resultant'

/** A measurement segment (ruler) placed on the canvas, in world coordinates. */
export interface Ruler {
  a: Vec2
  b: Vec2
}

/** A protractor instrument (two arms a–vertex–b) placed on the canvas, in world
 *  coordinates. Drag an arm end to aim it, drag the vertex to move the whole tool. */
export interface Protractor {
  vertex: Vec2
  a: Vec2
  b: Vec2
}

/** A burst of extra goals newly satisfied by a finished run, used to fire a
 *  transient celebration (toast + panel highlight). `at` is performance.now(). */
export interface ExtraGoalFlash {
  at: number
  goals: { id: string; label: string; coins: number }[]
}

/** Result of clearing a stage, surfaced for the clear banner (challenge scoring, B-3). */
export interface LastClear {
  /** This run's clear time, s. */
  time: number
  /** Best (fastest) recorded time for the stage, s. */
  best: number
  /** True if this run set a new best. */
  isBest: boolean
}

/** A snapped-rope dangle effect (#5): the rope id + the wall-clock time it broke
 *  (performance.now). The renderer resolves the rope's live endpoints by id and
 *  animates the severed ends swinging down, then fading. */
export interface RopeBreakEffect {
  id: string
  at: number
}

/** A shattered-wall debris effect (#6): the impact point + the breaking ball's
 *  motion direction (world coords), and the wall-clock break time. `id` dedupes
 *  the one-shot (a wall breaks at most once). */
export interface WallBreakEffect {
  id: string
  at: number
  origin: Vec2
  dir: Vec2
}

/**
 * Editing levers active in the sandbox. The sandbox mirrors the player's earned
 * progression (no god-mode): a lever is active when the player *owns* it. Unlike
 * the campaign it ignores the stage's `lockedEditable` (there is no lesson to
 * focus — the sandbox exposes every lever you have). Initial position still needs
 * the stage to declare a placement range (it is inherently spatial/per-stage).
 */
function sandboxEditable(def: StageDef, progress: Progress): Editable {
  const st = resolveEditableStatus(def, progress, null, true)
  const on = (k: EditableKey) => st[k] === 'editable'
  return {
    gravity: on('gravity'),
    friction: on('friction'),
    drag: on('drag'),
    mass: on('mass'),
    restitution: on('restitution'),
    charge: on('charge'),
    springK: on('springK'),
    ropeLength: on('ropeLength'),
    slopeAngle: on('slopeAngle'),
    electricField: on('electricField'),
    magneticField: on('magneticField'),
    fieldZone: on('fieldZone'),
    initialPosition: on('initialPosition'),
    initialVelocity: on('initialVelocity'),
  }
}

/**
 * Per-ball initial-condition override (keyed by ball id). Any field left unset
 * falls back to the ball's value from `build()`. Generalizes the old single
 * "ball[0] position/velocity" model so any ball can be edited (mass/restitution
 * too), the foundation for click-to-select editing and multi-ball stages.
 */
export interface BallOverride {
  position?: Vec2
  velocity?: Vec2
  mass?: number
  restitution?: number
  charge?: number
}


/** Effective initial state of one ball: its build() defaults with its override
 *  applied. Used to mirror the selected ball into the editor panel/handles. */
export interface BallView {
  position: Vec2
  velocity: Vec2
  mass: number
  restitution: number
  charge: number
}

/** Per-field-zone override (keyed by zone id). Each unset field falls back to the
 *  zone's authored value from build(). The zone's size, position and authored E
 *  *direction* stay fixed; only the field magnitudes and the time-modulation are
 *  editable (the `fieldZone` lever). */
interface FieldZoneOverride {
  /** Electric-field magnitude along the authored E direction (V/m, ≥ 0). */
  eMag?: number
  /** Magnetic field B_z, signed (T). */
  b?: number
  /** Oscillation waveform; 'none' removes the time-modulation. */
  waveform?: 'none' | FieldWaveform
  /** Oscillation frequency (Hz). */
  frequency?: number
  /** Oscillation initial phase (radians). */
  phase?: number
}

/** Resolved field-zone params for the editor panel (the selected zone). */
interface FieldZoneView {
  /** Whether the zone carries an authored E direction (so eMag is meaningful). */
  hasE: boolean
  eMag: number
  b: number
  waveform: 'none' | FieldWaveform
  frequency: number
  phase: number
}

/** Player-editable override for one constant-force tether ("定力装置"). The device's
 *  authored direction/magnitude are the defaults; the player adjusts whichever the
 *  author left unlocked. */
interface ConstantForceOverride {
  /** Force magnitude along the (possibly overridden) direction (N, ≥ 0). */
  magnitude?: number
  /** Force direction (radians; 0 = +x). */
  angle?: number
}

/** Resolved constant-force params for the panel (the selected device), including the
 *  author lock flags that gate editing (no progression involved). */
interface ConstantForceView {
  magnitude: number
  /** Direction in radians (0 = +x). */
  angle: number
  lockMagnitude: boolean
  lockDirection: boolean
}

function buildWorld(
  stage: StageDef,
  params: WorldParams,
  overrides: Record<string, BallOverride> = {},
  springK: Record<string, number> = {},
  ropeLength: Record<string, number> = {},
  fieldZone: Record<string, FieldZoneOverride> = {},
  springAnchor: Record<string, Vec2> = {},
  constantForce: Record<string, ConstantForceOverride> = {},
  slopeAngle: Record<string, number> = {},
): World {
  const { balls, statics, springs, ropes, constantForces } = stage.build()
  for (const ball of balls) {
    const o = overrides[ball.id]
    if (!o) continue
    if (o.position) ball.position = clone(o.position)
    if (o.velocity) ball.velocity = clone(o.velocity)
    if (o.mass != null) ball.mass = o.mass
    if (o.restitution != null) ball.restitution = o.restitution
    if (o.charge != null) ball.charge = o.charge
  }
  // Each spring override is keyed by spring id; absent = authored value untouched, so
  // spring-free / unedited stages stay bit-identical. The anchor override is an
  // *absolute* world position (a fixed peg the player placed), so it never follows the
  // ball — moving the ball afterwards changes the stretch, not the anchor.
  if (springs)
    for (const sp of springs) {
      if (springK[sp.id] != null) sp.k = springK[sp.id]
      if (springAnchor[sp.id]) applySpringAnchor(sp, springAnchor[sp.id])
    }
  if (ropes) for (const r of ropes) if (ropeLength[r.id] != null) r.length = ropeLength[r.id]
  // Adjustable slopes: swing the free end to the player-set angle (constant length,
  // pinned pivot). Absent override / non-adjustable slope ⇒ untouched authored
  // geometry, so slope-free / unedited stages stay bit-identical.
  for (const s of statics)
    if (s.type === 'slope' && isAdjustableSlope(s) && slopeAngle[s.id] != null)
      setSlopeAngleDeg(s, slopeAngle[s.id])
  for (const s of statics) {
    if (s.type !== 'field') continue
    const o = fieldZone[s.id]
    if (!o) continue
    // Electric magnitude scales the authored direction (which stays fixed).
    if (o.eMag != null && s.electricField) {
      const mag = length(s.electricField)
      if (mag > 1e-9) s.electricField = scale(s.electricField, o.eMag / mag)
    }
    if (o.b != null) s.magneticField = o.b
    // Oscillation: resolve waveform/frequency/phase against the authored values.
    const wave = o.waveform ?? s.oscillation?.waveform ?? 'none'
    s.oscillation =
      wave === 'none'
        ? undefined
        : { waveform: wave, frequency: o.frequency ?? s.oscillation?.frequency ?? 1, phase: o.phase ?? s.oscillation?.phase ?? 0 }
  }
  // Each constant-force override is keyed by device id; absent = authored force
  // untouched, so device-free / unedited stages stay bit-identical. magnitude and
  // angle are applied independently (override one, keep the authored other).
  if (constantForces)
    for (const cf of constantForces) {
      const o = constantForce[cf.id]
      if (!o) continue
      const mag = o.magnitude ?? length(cf.force)
      const ang = o.angle ?? Math.atan2(cf.force.y, cf.force.x)
      cf.force = vec(mag * Math.cos(ang), mag * Math.sin(ang))
    }
  return {
    params,
    balls,
    statics,
    ...(springs ? { springs } : {}),
    ...(ropes ? { ropes } : {}),
    ...(constantForces ? { constantForces } : {}),
    reachedGoal: false,
    failed: false,
    time: 0,
  }
}

/** Effective initial state of `ballId` for a stage: build() default + override. */
function ballView(
  stage: StageDef,
  overrides: Record<string, BallOverride>,
  ballId: string | null,
): BallView {
  const def = ballId ? stage.build().balls.find((b) => b.id === ballId) : undefined
  const o = (ballId && overrides[ballId]) || {}
  return {
    position: clone(o.position ?? def?.position ?? vec(0, 0)),
    velocity: clone(o.velocity ?? def?.velocity ?? vec(0, 0)),
    mass: o.mass ?? def?.mass ?? 1,
    restitution: o.restitution ?? def?.restitution ?? 0.3,
    charge: o.charge ?? def?.charge ?? 0,
  }
}

/** The ball selected by default for a freshly-loaded stage (the first ball). */
function defaultSelectedId(stage: StageDef): string | null {
  return stage.build().balls[0]?.id ?? null
}

/** The spring edited by default for a stage (its first spring, if any). */
function defaultSpringId(stage: StageDef): string | null {
  return stage.build().springs?.[0]?.id ?? null
}

/** Effective spring constant k of `springId`: its build() default + override. */
function springKView(
  stage: StageDef,
  springOverrides: Record<string, number>,
  springId: string | null,
): number {
  if (!springId) return 0
  const def = stage.build().springs?.find((s) => s.id === springId)
  return springOverrides[springId] ?? def?.k ?? 0
}

/** World position of a spring endpoint, resolving a body reference against the
 *  (already override-applied) `balls`. Mirrors `springEndWorld` in the renderer but
 *  works on the raw arrays buildWorld holds before the World is assembled. */
function springEndPos(end: SpringEnd, balls: Ball[]): Vec2 | null {
  if ('anchor' in end) return clone(end.anchor)
  const b = balls.find((x) => x.id === end.body)
  if (!b) return null
  return end.at ? add(b.position, end.at) : clone(b.position)
}

/** Which end of a spring is a fixed anchor (the one the stretch lever moves). `a`
 *  wins when both are anchors; `null` for a ball↔ball spring (no anchor to slide,
 *  so the stretch lever doesn't apply). */
function springAnchorEnd(sp: Spring): 'a' | 'b' | null {
  if ('anchor' in sp.a) return 'a'
  if ('anchor' in sp.b) return 'b'
  return null
}

/** Realized stretch s (m) of `springId` in a built `world`: len − restLength from the
 *  live geometry (effective anchor + current ball), so it stays correct whether the
 *  ball or the anchor was moved. The panel mirror's single source of truth. */
function realizedSpringStretch(world: World, springId: string | null): number {
  if (!springId) return 0
  const sp = world.springs?.find((s) => s.id === springId)
  if (!sp) return 0
  const a = springEndPos(sp.a, world.balls)
  const b = springEndPos(sp.b, world.balls)
  return a && b ? length(sub(b, a)) - sp.restLength : 0
}

/**
 * Pin a spring's anchor end to an *absolute* world position `pos` (the point the player
 * placed it at via drag / the 伸び lever). Because it's absolute, the anchor never
 * follows the ball — moving the ball afterwards changes the stretch, not the anchor.
 * No-op for ball↔ball springs or a pinned (lockStretch) spring. Mutates `sp`.
 */
function applySpringAnchor(sp: Spring, pos: Vec2): void {
  if (sp.lockStretch) return // author pinned this anchor: never move it
  const end = springAnchorEnd(sp)
  if (!end) return
  sp[end] = { anchor: clone(pos) }
}

/** The rope edited by default for a stage (its first rope, if any). */
function defaultRopeId(stage: StageDef): string | null {
  return stage.build().ropes?.[0]?.id ?? null
}

/** Effective natural length L of `ropeId`: its build() default + override. */
function ropeLengthView(
  stage: StageDef,
  ropeOverrides: Record<string, number>,
  ropeId: string | null,
): number {
  if (!ropeId) return 0
  const def = stage.build().ropes?.find((r) => r.id === ropeId)
  return ropeOverrides[ropeId] ?? def?.length ?? 0
}

/** Resolved adjustable-slope params for the panel (the selected slope). */
interface SlopeAngleView {
  /** Whether the selected static is an adjustable slope (so the angle lever applies). */
  adjustable: boolean
  /** Current angle (deg from horizontal) of the pivot→free direction. */
  angleDeg: number
  /** Authored angle range (deg), normalized so min ≤ max. */
  minDeg: number
  maxDeg: number
}

/** The slope edited by default for a stage (its first adjustable slope, if any). */
function defaultSlopeId(stage: StageDef): string | null {
  return stage.build().statics.find((s) => s.type === 'slope' && isAdjustableSlope(s))?.id ?? null
}

/** Effective angle (deg) + range of `slopeId`: its build() default angle + override. */
function slopeAngleView(
  stage: StageDef,
  overrides: Record<string, number>,
  slopeId: string | null,
): SlopeAngleView {
  const empty: SlopeAngleView = { adjustable: false, angleDeg: 0, minDeg: 0, maxDeg: 0 }
  if (!slopeId) return empty
  const def = stage.build().statics.find((s) => s.id === slopeId && s.type === 'slope') as Slope | undefined
  if (!def || !isAdjustableSlope(def)) return empty
  const lo = Math.min(def.minAngleDeg!, def.maxAngleDeg!)
  const hi = Math.max(def.minAngleDeg!, def.maxAngleDeg!)
  return { adjustable: true, angleDeg: overrides[slopeId] ?? slopeAngleDeg(def), minDeg: lo, maxDeg: hi }
}

/** The field zone edited by default for a stage (its first field zone, if any). */
function defaultFieldZoneId(stage: StageDef): string | null {
  return stage.build().statics.find((s) => s.type === 'field')?.id ?? null
}

/** Effective field-zone params of `zoneId`: its build() default + override. */
function fieldZoneView(
  stage: StageDef,
  overrides: Record<string, FieldZoneOverride>,
  zoneId: string | null,
): FieldZoneView {
  const empty: FieldZoneView = { hasE: false, eMag: 0, b: 0, waveform: 'none', frequency: 1, phase: 0 }
  if (!zoneId) return empty
  const def = stage.build().statics.find((s) => s.id === zoneId && s.type === 'field') as FieldZone | undefined
  if (!def) return empty
  const o = overrides[zoneId] ?? {}
  const authoredMag = def.electricField ? length(def.electricField) : 0
  return {
    hasE: authoredMag > 1e-9,
    eMag: o.eMag ?? authoredMag,
    b: o.b ?? def.magneticField ?? 0,
    waveform: o.waveform ?? def.oscillation?.waveform ?? 'none',
    frequency: o.frequency ?? def.oscillation?.frequency ?? 1,
    phase: o.phase ?? def.oscillation?.phase ?? 0,
  }
}

/** The constant-force device edited by default for a stage (its first one, if any). */
function defaultConstantForceId(stage: StageDef): string | null {
  return stage.build().constantForces?.[0]?.id ?? null
}

/** Effective constant-force params of `id`: its build() default + override, plus the
 *  author lock flags. The angle is in radians (0 = +x). */
function constantForceView(
  stage: StageDef,
  overrides: Record<string, ConstantForceOverride>,
  id: string | null,
): ConstantForceView {
  const empty: ConstantForceView = { magnitude: 0, angle: 0, lockMagnitude: false, lockDirection: false }
  if (!id) return empty
  const def = stage.build().constantForces?.find((c) => c.id === id)
  if (!def) return empty
  const o = overrides[id] ?? {}
  return {
    magnitude: o.magnitude ?? length(def.force),
    angle: o.angle ?? Math.atan2(def.force.y, def.force.x),
    lockMagnitude: def.lockMagnitude ?? false,
    lockDirection: def.lockDirection ?? false,
  }
}

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Clamp a point to a range (no-op when the stage declares no bounds). */
function clampVec(p: Vec2, range?: Range2): Vec2 {
  if (!range) return clone(p)
  return vec(clampN(p.x, range.min.x, range.max.x), clampN(p.y, range.min.y, range.max.y))
}

/** Max recorded samples (caps memory for a ball held forever). */
const MAX_SAMPLES = 3000

// --- Trial accumulator (internal, non-reactive) ---------------------------
/** Per-ball start conditions + peak speed accumulated over a run (index parallel
 *  to world.balls), so the results graph can plot any ball's outcome (#2). */
interface TrialBallAcc {
  startX: number
  startY: number
  startVx: number
  startVy: number
  mass: number
  charge: number
  maxSpeed: number
}
interface TrialAcc {
  params: WorldParams
  /** One accumulator per ball; balls[0] is the focused ball (top-level log). */
  balls: TrialBallAcc[]
  dirty: boolean
  logged: boolean
}
let trialIdCounter = 0
let trial: TrialAcc | null = null

/** Monotonic id for manual snapshots (one per 記録 press). */
let snapshotIdCounter = 0

/** Build a fresh trial accumulator from the current params and start balls. */
function newTrial(params: WorldParams, balls: World['balls']): TrialAcc {
  return {
    params: { ...params },
    balls: balls.map((b) => ({
      startX: b.position.x,
      startY: b.position.y,
      startVx: b.velocity.x,
      startVy: b.velocity.y,
      mass: b.mass,
      charge: b.charge ?? 0,
      maxSpeed: 0,
    })),
    dirty: false,
    logged: false,
  }
}

interface GameStore {
  stage: StageDef
  /** Observation booleans for the current player level (drives overlays). */
  observation: Observation
  /** Numeric player observation level (drives graph-axis gating). */
  observationLevel: ObservationLevel
  /** Editor controls active for this stage, resolved from player progress. */
  editable: Editable
  /** Which vector overlays are shown (player toggles; only ones unlocked apply). */
  overlayVisible: OverlayVisibility
  /**
   * Per-object display overrides, keyed by ball id (right-click toggle). A stored
   * *visible* boolean overrides that ball's author `hideAnnotations` flag, showing
   * or hiding its label and overlay vectors together. Display only, non-persistent;
   * resets on stage change.
   */
  ballDisplay: Record<string, boolean>
  /** Free-body view: individual component forces vs. the resultant (player
   *  toggle). Display only, non-persistent; applies when the force overlay is on. */
  forceView: ForceView
  /**
   * Selected graph axes for the realtime line chart and the results scatter.
   * Carried over across stages within a session (#3) so the player keeps the view
   * they set up. Display only, non-persistent; the chart resolves a stored key to
   * a sensible fallback when it isn't available at the current observation level /
   * unlocked editables (so a carried-over choice never breaks a stage).
   */
  realtimeAxisX: string
  realtimeAxisY: string
  resultAxisX: string
  resultAxisY: string
  /**
   * Playback rate for the loop (1 = realtime, <1 slow-mo, >1 fast). Display/UX
   * only: every physics step is still FIXED_DT, so the rate never changes the
   * simulation outcome (requirement §13 determinism). Non-persistent.
   */
  playbackSpeed: number
  /**
   * Strobe overlay: draw equally-time-spaced ghosts along the trajectory so the
   * spacing reveals speeding up (spread out) vs slowing down (bunched). Display
   * only, non-persistent.
   */
  strobe: boolean
  /**
   * Background coordinate grid (5 m gridlines + origin axes + coordinate tick
   * labels). On by default; the player can hide it to declutter the canvas.
   * Display only, non-persistent.
   */
  gridVisible: boolean
  /**
   * Immersive (fullscreen-within-the-browser) mode: the experiment canvas fills
   * the whole viewport and every panel hides into a screen edge, sliding in only
   * when the cursor approaches that edge. Display only, non-persistent; reset on
   * returning to the map or entering the sandbox editor.
   */
  immersive: boolean
  /**
   * Immersive-mode panel pins: while a side panel is pinned it stays revealed
   * (it no longer slides away when the cursor leaves its edge). Left = the two
   * charts, right = controls + parameter editor. Display only, non-persistent.
   */
  immersivePins: { left: boolean; right: boolean }
  /**
   * Reference frame for the velocity/acceleration overlays: null = ground frame,
   * or a ball id whose velocity/acceleration is subtracted (relative motion).
   * Display only — physics is unchanged. Reset to ground on each stage load.
   */
  referenceFrameId: string | null
  /**
   * Timeline scrub (A-2): when non-null, an index into `liveSeries` whose sample
   * is previewed on the canvas instead of the live ball — review any moment of a
   * stopped run. Null = live (no scrub). Display only; the world is untouched, so
   * resume/reset still work. Cleared on run/reset/loadStage.
   */
  scrubIndex: number | null
  /** Highest scrubbable index (= liveSeries.length − 1 of the last stopped run).
   *  Reactive bound for the timeline slider; updated only at stop transitions so
   *  the 60fps running path never churns React. */
  scrubMax: number
  /** Whether the ruler measurement tool (A-5) is active: canvas drags place/move
   *  the ruler instead of editing the ball. Display only, non-persistent. */
  rulerActive: boolean
  /** The measurement segment in world coordinates (A-5), or null when unset. */
  ruler: Ruler | null
  /** Whether the protractor tool is active: canvas drags move its arm ends/vertex
   *  instead of editing the ball. Display only, non-persistent. */
  protractorActive: boolean
  /** The protractor instrument in world coordinates, or null when unset. */
  protractor: Protractor | null
  /** Whether the calculator panel is open. Display only, non-persistent. A
   *  floating scratchpad for evaluating expressions while editing parameters. */
  calculatorOpen: boolean
  /** Recent evaluated calculator entries, newest first (capped). Kept across
   *  stages — it's a general scratchpad, not stage-specific. Non-persistent. */
  calcHistory: { expr: string; value: number }[]
  /**
   * Sandbox mode (B-1): free experimentation — every observation level and
   * editing lever is on and clearing a goal writes nothing to progression.
   * Shared stages (B-2) also load in this mode (an untrusted stage is never
   * allowed to mutate progress). Non-persistent.
   */
  sandbox: boolean
  /**
   * Sandbox editing (in-game editor): when true, the play screen shows the stage
   * editor instead of the experiment; the player builds a scene then switches to
   * 実験 to run it. Only meaningful while `sandbox` is true. Non-persistent.
   */
  sandboxEditing: boolean
  /**
   * Seed document for the sandbox editor — the authoring `StageData` of the
   * current sandbox session. Set when a sandbox session starts (entering a
   * sandbox stage / a shared stage); the live editor document is held by the
   * play screen and re-seeded from this only when a new session begins. Null
   * outside sandbox. Non-persistent.
   */
  sandboxData: StageData | null
  /** The most recent clear's time + record (challenge scoring, B-3), or null. */
  lastClear: LastClear | null
  /**
   * True once the current run has reached the goal. Independent of `status`: a
   * cleared run keeps simulating (status stays 'running') so the player can watch
   * the motion continue past the goal — the clear is signalled by `clearEffect` +
   * the banner instead of stopping. Reset on reset / run / loadStage. A hazard
   * still stops the run ('failed').
   */
  cleared: boolean
  /**
   * Celebration-burst trigger for the canvas: the wall-clock time (`at`, ms from
   * performance.now) and world `origin` (where the ball cleared), or null. The
   * renderer draws an expanding burst for a short window after `at`;
   * ExperimentCanvas computes its age each frame. Display only.
   */
  clearEffect: { at: number; origin: Vec2 } | null
  /**
   * Hazard / crash explosion trigger (#4): the wall-clock time (`at`) and world
   * `origin` of the failure (where the ball hit the hazard / crashed into a solid
   * source), or null. The renderer draws a violent burst for a short window;
   * ExperimentCanvas computes its age each frame. Display only.
   */
  failEffect: { at: number; origin: Vec2 } | null
  /**
   * Snapped-rope dangle effects (#5): one per rope that has broken this run.
   * Appended (never re-added — `broken` latches) as ropes snap; cleared on
   * run / reset / loadStage. The renderer animates each by id, ignoring old ones.
   */
  ropeBreakEffects: RopeBreakEffect[]
  /**
   * Shattered-wall debris effects (#6): one per breakable wall that has broken
   * this run. Same lifecycle as `ropeBreakEffects`.
   */
  wallBreakEffects: WallBreakEffect[]
  /**
   * First-clear unlock notice: set the first time a progression stage is cleared
   * (not in sandbox, and only when there is something to announce). The run is
   * paused while it is non-null so the player can read what they earned; the
   * RewardNotice modal renders it and `dismissReward` clears it. Null otherwise.
   */
  pendingReward: RewardNotice | null
  /**
   * Extra goals newly satisfied by the most recent finished run, for a transient
   * celebration effect (#3). Set in finalizeTrial; consumed by the toast / goals
   * panel. Cleared on run/reset/loadStage. Null when nothing fresh to show.
   */
  extraGoalFlash: ExtraGoalFlash | null
  /** Top-level screen: the stage-select map or an active stage. */
  view: 'map' | 'play'
  /** Live simulation world — mutated in place by `tick`; do NOT select in views. */
  world: World
  params: WorldParams
  status: Status

  /**
   * Per-step samples of the current/last run — mutated in place by `tick`
   * (no React churn). The graphs poll it via getState; the renderer reads the
   * (x, y) of each sample as the trajectory trail.
   */
  liveSeries: Sample[]
  /**
   * Per-ball metric samples (index parallel to `world.balls`) — the full version
   * of `liveSeries`, which is kept as an alias of `liveSeriesAll[0]` for the
   * focused ball. Lets the charts plot any ball and the scrub replay every body
   * (with its recorded forces). Mutated in place each step, polled (not selected).
   */
  liveSeriesAll: Sample[][]
  /** Which ball the charts plot (index into `world.balls`). Clamped on read; reset
   *  to 0 on stage load. Non-persistent UI state. */
  chartBallIndex: number
  /**
   * Per-ball position trails (index parallel to `world.balls`) for the current/
   * last run — mutated in place each step, polled by the renderer. Unlike
   * `liveSeries` (focused-ball metrics only) this covers every point mass so all
   * balls / movable pulleys can show a trajectory.
   */
  liveTrails: Vec2[][]
  /** Player-drawn predicted path (requirement §9). */
  predictedPath: Vec2[]
  /** Whether the player is currently drawing a prediction. */
  predicting: boolean

  /**
   * Per-ball initial-condition overrides applied before each run (keyed by ball
   * id). Edited via the editor sliders / canvas drag; only meaningful while idle,
   * and editing rebuilds the world fresh at idle. Unset fields fall back to the
   * stage's build() defaults.
   */
  initialOverrides: Record<string, BallOverride>
  /** Which ball the editor panel / handles act on (click-to-select). */
  selectedBallId: string | null
  /**
   * What the editor panel currently edits, set by a left-click on the canvas: a
   * ball, a spring, or the background field. `selectedBallId` is non-null iff this is
   * `'ball'`; `selectedSpringId` is the active spring when this is `'spring'`,
   * `selectedConstantForceId` the active device when `'constantForce'`, and
   * `selectedSlopeId` the active adjustable slope when `'slope'`. Routes the
   * right-hand EditorPanel between its ball / spring / constant-force / slope / field modes.
   */
  selectedKind: 'ball' | 'spring' | 'constantForce' | 'slope' | 'field'
  /**
   * Per-spring constant-k overrides applied before each run (keyed by spring id).
   * Like the ball overrides: only meaningful while idle, editing rebuilds the
   * world. Unset springs keep their build() default k.
   */
  springOverrides: Record<string, number>
  /**
   * Per-spring anchor overrides (keyed by spring id): the *absolute* world position the
   * player has slid the spring's fixed end to (the 伸び s lever / anchor drag). Absolute,
   * so the anchor stays put when the ball moves — only the stretch changes. Shares
   * `selectedSpringId` with the k override. Unset springs keep their authored anchor (so
   * unedited stages are bit-identical).
   */
  springAnchorOverrides: Record<string, Vec2>
  /** Which spring the editor panel acts on (the stage's first spring by default). */
  selectedSpringId: string | null
  /**
   * Per-rope natural-length overrides applied before each run (keyed by rope id).
   * Like the spring overrides: only meaningful while idle, editing rebuilds the
   * world. Unset ropes keep their build() default length.
   */
  ropeOverrides: Record<string, number>
  /** Which rope the editor panel acts on (the stage's first rope by default). */
  selectedRopeId: string | null
  /**
   * Per-slope angle overrides applied before each run (keyed by slope id), in degrees
   * from horizontal. Like the spring/rope overrides: only meaningful while idle,
   * editing rebuilds the world. Unset / non-adjustable slopes keep their authored
   * geometry (so unedited stages are bit-identical).
   */
  slopeAngleOverrides: Record<string, number>
  /** Which adjustable slope the editor panel acts on (first adjustable slope by default). */
  selectedSlopeId: string | null
  /**
   * Per-field-zone overrides applied before each run (keyed by zone id). Like the
   * spring/rope overrides: only meaningful while idle, editing rebuilds the world.
   * Unset zones keep their authored field/oscillation from build().
   */
  fieldZoneOverrides: Record<string, FieldZoneOverride>
  /** Which field zone the editor panel acts on (click-to-select; first by default). */
  selectedFieldZoneId: string | null
  /**
   * Per-device constant-force overrides applied before each run (keyed by device id).
   * Like the spring/rope/field overrides: only meaningful while idle, editing rebuilds
   * the world. Unset devices keep their authored force from build(). Whether a device
   * is editable at all is gated by its own author flags (lockMagnitude/lockDirection),
   * not the player's progression.
   */
  constantForceOverrides: Record<string, ConstantForceOverride>
  /** Which constant-force device the panel acts on (click-to-select; first by default). */
  selectedConstantForceId: string | null
  /**
   * The selected ball's effective initial conditions, mirrored for the editor
   * panel, canvas handles and tests. Kept in sync with `initialOverrides` and
   * `selectedBallId`.
   */
  initialPosition: Vec2
  initialVelocity: Vec2
  initialMass: number
  initialRestitution: number
  initialCharge: number
  /** The selected spring's effective k, mirrored for the editor panel/tests. */
  initialSpringK: number
  /** The selected spring's effective stretch s (m), mirrored for the editor panel.
   *  The panel can't read the live world, so this is its source of truth. */
  initialSpringStretch: number
  /** The selected rope's effective length L, mirrored for the editor panel/tests. */
  initialRopeLength: number
  /** The selected adjustable slope's effective angle + range, mirrored for the panel/tests. */
  initialSlopeAngle: SlopeAngleView
  /** The selected field zone's effective params, mirrored for the editor panel/tests. */
  initialFieldZone: FieldZoneView
  /** The selected constant-force device's effective params + lock flags, mirrored for the panel/tests. */
  initialConstantForce: ConstantForceView

  /** All experiments this session (requirement §10). */
  log: TrialLog[]
  /**
   * Manually-recorded instantaneous snapshots (一時停止 → タイムライン → 記録), kept
   * on a separate track from the auto-recorded `log` trials. The results chart
   * switches between the two datasets via a pulldown. Like `log`, this accumulates
   * across stages within a session and is filtered by stage id on read.
   */
  snapshots: Snapshot[]
  /** Which dataset the results chart plots. Display only, carried across stages. */
  resultDataset: 'trials' | 'snapshots'
  /**
   * Snapshot-chart axis selections. Separate from `resultAxisX/Y` because the
   * snapshot dataset offers a different metric set (instantaneous quantities +
   * input parameters). Carried across stages like the trial axes (#3).
   */
  snapshotAxisX: string
  snapshotAxisY: string

  loadStage: (id: number) => void
  /** Navigate back to the stage-select map. */
  goToMap: () => void
  /** Load an unlocked stage and switch to the play screen. */
  enterStage: (id: number) => void
  /** Open the sandbox editor (no progression). With no id, a blank stage; with an
   *  id, that stage as an editable base. Switches to play in 編集 mode. */
  enterSandbox: (id?: number) => void
  /** Load an externally-shared stage (B-2) into sandbox mode and switch to play. */
  loadSharedStage: (data: StageData) => void
  /** Enter the sandbox editor (build/arrange bodies). Stops any run. Sandbox only. */
  enterSandboxEdit: () => void
  /** Build a world from edited sandbox data and switch to the experiment (run). */
  runSandboxData: (data: StageData) => void
  reset: () => void
  run: () => void
  pause: () => void
  /** Advance exactly one fixed step while paused/idle (frame-by-frame study). */
  stepOnce: () => void
  /** Set the loop playback rate (clamped to a small positive range). */
  setPlaybackSpeed: (rate: number) => void
  /** Toggle the strobe trajectory overlay. */
  setStrobe: (on: boolean) => void
  /** Show/hide the background coordinate grid. */
  setGridVisible: (on: boolean) => void
  /** Enter/leave immersive fullscreen mode (canvas fills the viewport, panels
   *  hide into the screen edges). */
  setImmersive: (on: boolean) => void
  /** Pin/unpin an immersive side panel so it stays revealed. */
  setImmersivePin: (side: 'left' | 'right', on: boolean) => void
  /** Choose the velocity/acceleration reference frame (null = ground). */
  setReferenceFrame: (ballId: string | null) => void
  /** Scrub to a recorded sample index (clamped), or null to return to live. */
  setScrubIndex: (i: number | null) => void
  /** Choose which ball the charts plot (clamped to the ball count). */
  setChartBallIndex: (i: number) => void
  /** Toggle the ruler measurement tool; activating it creates a default segment. */
  setRulerActive: (on: boolean) => void
  /** Set (or clear) the ruler measurement segment in world coordinates. */
  setRuler: (seg: Ruler | null) => void
  /** Toggle the protractor tool; activating it creates a default instrument. */
  setProtractorActive: (on: boolean) => void
  /** Set (or clear) the protractor instrument in world coordinates. */
  setProtractor: (p: Protractor | null) => void
  /** Open or close the calculator panel. */
  setCalculatorOpen: (on: boolean) => void
  /** Record an evaluated expression at the top of the calculator history (capped). */
  addCalcHistory: (entry: { expr: string; value: number }) => void
  /** Empty the calculator history. */
  clearCalcHistory: () => void
  /** Dismiss the first-clear unlock notice (the run stays paused). */
  dismissReward: () => void
  /** Clear the extra-goal celebration flash once its effect has played. */
  clearExtraGoalFlash: () => void
  setGravityG: (g: number) => void
  toggleGravity: (on: boolean) => void
  /** Set the kinetic friction coefficient μ′ (動摩擦, applied while sliding). */
  setFriction: (f: number) => void
  /** Set the static friction coefficient μ (静止摩擦, the grip before sliding). */
  setStaticFriction: (f: number) => void
  /** Set the linear air-drag coefficient b (F = -b·v). */
  setDrag: (b: number) => void
  /** Set the uniform electric field E (per-axis clamped to ±EFIELD_ABS_MAX). */
  setElectricField: (e: Vec2) => void
  /** Set the uniform magnetic field B_z (clamped to ±BFIELD_ABS_MAX). */
  setMagneticField: (b: number) => void
  setInitialPosition: (p: Vec2) => void
  setInitialVelocity: (v: Vec2) => void
  /** Select which ball the editor panel / handles act on (null = none). */
  setSelectedBall: (id: string | null) => void
  /** Set the selected ball's mass (kg, clamped to (0, massMax]). Idle only. */
  setMass: (m: number) => void
  /** Set the selected ball's restitution (clamped 0–1). Idle only. */
  setRestitution: (e: number) => void
  /** Set the selected ball's charge (signed, clamped to ±CHARGE_ABS_MAX). Idle only. */
  setCharge: (q: number) => void
  /** Select which spring the inspector/editor acts on (right-click; null = none). */
  setSelectedSpring: (id: string | null) => void
  /** Left-click select a spring as the panel's edit target (`selectedKind='spring'`,
   *  clears the ball selection, mirrors its k / stretch for the panel). */
  selectSpring: (id: string) => void
  /** Set the selected spring's constant k (N/m, clamped to [SPRING_K_MIN, cap]). Idle only. */
  setSpringK: (k: number) => void
  /** Set the selected spring's stretch s (m, signed; slides the anchor along the axis).
   *  Clamped to {@link springStretchBounds}. Gated by the springK lever. Idle only. */
  setSpringStretch: (s: number) => void
  /** Select which rope the inspector/editor acts on (right-click; null = none). */
  setSelectedRope: (id: string | null) => void
  /** Set the selected rope's natural length L (m, clamped to [ROPE_LEN_MIN, MAX]). Idle only. */
  setRopeLength: (length: number) => void
  /** Select which adjustable slope the inspector/editor acts on (right-click; null = none). */
  setSelectedSlope: (id: string | null) => void
  /** Left-click select an adjustable slope as the panel's edit target
   *  (`selectedKind='slope'`, clears the ball selection, mirrors its angle). */
  selectSlope: (id: string) => void
  /** Set the selected adjustable slope's angle (deg from horizontal; clamped to the
   *  authored range; swings the free end at constant length). Idle only. */
  setSlopeAngle: (deg: number) => void
  /** Select which field zone the editor panel acts on (click-to-select; null = none). */
  setSelectedFieldZone: (id: string | null) => void
  /** Patch the selected field zone's editable params (magnitudes/oscillation). Idle only. */
  setFieldZoneParam: (patch: Partial<FieldZoneOverride>) => void
  /** Select which constant-force device the panel acts on (click-to-select; null = none). */
  setSelectedConstantForce: (id: string | null) => void
  /** Patch the selected constant-force device's magnitude/direction. Gated by the device's
   *  author lock flags (not progression). Idle only. */
  setConstantForceParam: (patch: Partial<ConstantForceOverride>) => void
  setOverlayVisible: (key: OverlayKey, on: boolean) => void
  /** Show/hide a single ball's annotations (label + overlays) — the right-click
   *  toggle. Display only; never rebuilds the world. */
  setBallDisplay: (ballId: string, visible: boolean) => void
  /** Switch the free-body overlay between component forces and the resultant. */
  setForceView: (view: ForceView) => void
  /** Choose a realtime-chart axis (carried over across stages, #3). */
  setRealtimeAxis: (which: 'x' | 'y', key: string) => void
  /** Choose a results-scatter axis (carried over across stages, #3). */
  setResultAxis: (which: 'x' | 'y', key: string) => void
  /** Clear accumulated trial logs — a single stage's, or all when no id (#1). */
  clearTrials: (stageId?: number) => void
  /**
   * Capture the currently-scrubbed moment of the chart-selected ball as a manual
   * snapshot. Only meaningful while stopped (paused/failed) with a recorded run;
   * a no-op otherwise. Switches the results chart to the snapshot dataset so the
   * new point is visible.
   */
  recordSnapshot: () => void
  /** Clear recorded snapshots — a single stage's, or all when no id. */
  clearSnapshots: (stageId?: number) => void
  /** Choose which dataset the results chart plots (trials vs snapshots). */
  setResultDataset: (dataset: 'trials' | 'snapshots') => void
  /** Choose a snapshot-chart axis (carried across stages, like the trial axes). */
  setSnapshotAxis: (which: 'x' | 'y', key: string) => void

  togglePredict: (on: boolean) => void
  addPredictionPoint: (p: Vec2) => void
  clearPrediction: () => void

  /** Advance one fixed step; called by the loop. */
  tick: () => void
}

const initialStage = getStage(1)
const initialParams = { ...initialStage.initialParams }
const initialWorld = buildWorld(initialStage, initialParams)
const initialSelected = defaultSelectedId(initialStage)
const initialView = ballView(initialStage, {}, initialSelected)
const initialSpringId = defaultSpringId(initialStage)
const initialRopeId = defaultRopeId(initialStage)
const initialSlopeId = defaultSlopeId(initialStage)
const initialFieldZoneId = defaultFieldZoneId(initialStage)
const initialConstantForceId = defaultConstantForceId(initialStage)
const initialProgress = useProgress.getState()

/**
 * Mutate world.params in place so the running sim picks up edits immediately.
 * Editing while running marks the trial dirty (excluded from results).
 */
function applyParams(get: () => GameStore, patch: Partial<WorldParams>) {
  const params = { ...get().params, ...patch }
  get().world.params = params
  if (get().status === 'running' && trial) trial.dirty = true
  return params
}

/**
 * Apply an initial-condition edit to the currently-selected ball: merge the
 * override and rebuild the world fresh at idle. Callers only invoke this from
 * the idle state, so there is no in-flight trial to finalize. Mirrors the
 * selected ball's effective state into initialPosition/Velocity/Mass/Restitution.
 */
function applyOverride(
  get: () => GameStore,
  set: (partial: Partial<GameStore>) => void,
  patch: BallOverride,
): void {
  const { stage, params, selectedBallId, selectedSpringId, initialOverrides, springOverrides, springAnchorOverrides, ropeOverrides, fieldZoneOverrides, constantForceOverrides, slopeAngleOverrides } = get()
  if (!selectedBallId) return
  const merged = { ...(initialOverrides[selectedBallId] ?? {}), ...patch }
  const overrides = { ...initialOverrides, [selectedBallId]: merged }
  const view = ballView(stage, overrides, selectedBallId)
  const world = buildWorld(stage, params, overrides, springOverrides, ropeOverrides, fieldZoneOverrides, springAnchorOverrides, constantForceOverrides, slopeAngleOverrides)
  set({
    initialOverrides: overrides,
    initialPosition: view.position,
    initialVelocity: view.velocity,
    initialMass: view.mass,
    initialRestitution: view.restitution,
    initialCharge: view.charge,
    // Anchors are fixed points: moving a ball changes the spring's stretch, so keep the
    // mirror in sync (correct when the player re-selects the spring).
    initialSpringStretch: realizedSpringStretch(world, selectedSpringId),
    world,
    status: 'idle',
    liveSeries: [],
    liveSeriesAll: [],
    liveTrails: [],
  })
}

/**
 * Load a stage definition into fresh idle state. Shared by `loadStage` (numbered
 * stages), `enterSandbox`, and `loadSharedStage`. Sandbox mode mirrors the
 * player's earned progression (observation level + owned levers, ignoring the
 * stage's lockedEditable) and never *writes* progression (the goal-clear path
 * checks `sandbox`); placeable objects are gated separately in the editor.
 */
function loadStageInto(
  set: (partial: Partial<GameStore>) => void,
  def: StageDef,
  sandbox: boolean,
): void {
  const progress = useProgress.getState()
  const params = { ...def.initialParams }
  const selectedBallId = defaultSelectedId(def)
  const view = ballView(def, {}, selectedBallId)
  const selectedSpringId = defaultSpringId(def)
  const selectedRopeId = defaultRopeId(def)
  const selectedSlopeId = defaultSlopeId(def)
  const selectedFieldZoneId = defaultFieldZoneId(def)
  const selectedConstantForceId = defaultConstantForceId(def)
  // Sandbox mirrors earned progression (no god-mode): same observation level and
  // owned levers as the campaign, just ignoring the stage's lockedEditable.
  const level: ObservationLevel = progress.observationLevel
  trial = null
  const world = buildWorld(def, params, {})
  set({
    stage: def,
    sandbox,
    observation: observationFromLevel(level),
    observationLevel: level,
    editable: sandbox ? sandboxEditable(def, progress) : resolveEditable(def, progress, selectedBallId),
    params,
    initialOverrides: {},
    selectedBallId,
    selectedKind: selectedBallId ? 'ball' : 'field',
    springOverrides: {},
    springAnchorOverrides: {},
    selectedSpringId,
    ropeOverrides: {},
    selectedRopeId,
    slopeAngleOverrides: {},
    selectedSlopeId,
    fieldZoneOverrides: {},
    selectedFieldZoneId,
    constantForceOverrides: {},
    selectedConstantForceId,
    ballDisplay: {}, // per-object display overrides are keyed by stage-specific ball ids
    initialPosition: clone(view.position),
    initialVelocity: clone(view.velocity),
    initialMass: view.mass,
    initialRestitution: view.restitution,
    initialCharge: view.charge,
    initialSpringK: springKView(def, {}, selectedSpringId),
    initialSpringStretch: realizedSpringStretch(world, selectedSpringId),
    initialRopeLength: ropeLengthView(def, {}, selectedRopeId),
    initialSlopeAngle: slopeAngleView(def, {}, selectedSlopeId),
    initialFieldZone: fieldZoneView(def, {}, selectedFieldZoneId),
    initialConstantForce: constantForceView(def, {}, selectedConstantForceId),
    world,
    status: 'idle',
    sandboxEditing: false, // every (re)load lands in the experiment, not the editor
    liveSeries: [],
    liveSeriesAll: [],
    chartBallIndex: 0, // ball set is stage-specific; back to the first ball
    liveTrails: [],
    predictedPath: [],
    predicting: false,
    referenceFrameId: null, // ball ids are stage-specific; back to ground frame
    scrubIndex: null,
    scrubMax: 0,
    rulerActive: false,
    ruler: null, // ruler coords are stage-specific (its camera frame)
    protractorActive: false,
    protractor: null, // protractor coords are stage-specific (its camera frame)
    lastClear: null,
    cleared: false,
    clearEffect: null,
    failEffect: null,
    ropeBreakEffects: [],
    wallBreakEffects: [],
    pendingReward: null,
    extraGoalFlash: null,
  })
}

export const useGame = create<GameStore>((set, get) => ({
  stage: initialStage,
  observation: observationFromLevel(initialProgress.observationLevel),
  observationLevel: initialProgress.observationLevel,
  editable: resolveEditable(initialStage, initialProgress, initialSelected),
  overlayVisible: { velocity: true, acceleration: true, force: true, trajectory: true },
  ballDisplay: {},
  forceView: 'components',
  // Graph-axis selections (#3): carried over across stages (never reset by
  // loadStageInto). Defaults read sensibly once the player levels up; the charts
  // fall back gracefully when a stored key isn't available yet.
  realtimeAxisX: 't',
  realtimeAxisY: 'speed',
  resultAxisX: 'gravityG',
  resultAxisY: 'dispX',
  playbackSpeed: 1,
  strobe: false,
  gridVisible: true,
  immersive: false,
  immersivePins: { left: false, right: false },
  referenceFrameId: null,
  scrubIndex: null,
  scrubMax: 0,
  chartBallIndex: 0,
  rulerActive: false,
  ruler: null,
  protractorActive: false,
  protractor: null,
  calculatorOpen: false,
  calcHistory: [],
  sandbox: false,
  sandboxEditing: false,
  sandboxData: null,
  lastClear: null,
  cleared: false,
  clearEffect: null,
  failEffect: null,
  ropeBreakEffects: [],
  wallBreakEffects: [],
  pendingReward: null,
  extraGoalFlash: null,
  view: 'map',
  world: initialWorld,
  params: initialParams,
  status: 'idle',

  liveSeries: [],
  liveSeriesAll: [],
  liveTrails: [],
  predictedPath: [],
  predicting: false,

  initialOverrides: {},
  selectedBallId: initialSelected,
  selectedKind: initialSelected ? 'ball' : 'field',
  springOverrides: {},
  springAnchorOverrides: {},
  selectedSpringId: initialSpringId,
  ropeOverrides: {},
  selectedRopeId: initialRopeId,
  slopeAngleOverrides: {},
  selectedSlopeId: initialSlopeId,
  fieldZoneOverrides: {},
  selectedFieldZoneId: initialFieldZoneId,
  constantForceOverrides: {},
  selectedConstantForceId: initialConstantForceId,
  initialPosition: clone(initialView.position),
  initialVelocity: clone(initialView.velocity),
  initialMass: initialView.mass,
  initialRestitution: initialView.restitution,
  initialCharge: initialView.charge,
  initialSpringK: springKView(initialStage, {}, initialSpringId),
  initialSpringStretch: realizedSpringStretch(initialWorld, initialSpringId),
  initialRopeLength: ropeLengthView(initialStage, {}, initialRopeId),
  initialSlopeAngle: slopeAngleView(initialStage, {}, initialSlopeId),
  initialFieldZone: fieldZoneView(initialStage, {}, initialFieldZoneId),
  initialConstantForce: constantForceView(initialStage, {}, initialConstantForceId),

  log: [],
  snapshots: [],
  resultDataset: 'trials',
  snapshotAxisX: 't',
  snapshotAxisY: 'speed',

  loadStage(id) {
    // Switching stages preserves the current mode (sandbox stays sandbox).
    const sandbox = get().sandbox
    loadStageInto(set, getStage(id), sandbox)
    // Re-seed (or clear) the editor document for the new session.
    set({ sandboxData: sandbox ? getStageData(id) : null })
  },

  goToMap() {
    set({
      view: 'map',
      sandbox: false,
      sandboxEditing: false,
      sandboxData: null,
      immersive: false,
      immersivePins: { left: false, right: false },
    })
  },

  enterStage(id) {
    if (!useProgress.getState().isUnlocked(id)) return
    loadStageInto(set, getStage(id), false)
    set({ view: 'play', sandboxData: null })
  },

  enterSandbox(id) {
    // No id → a fresh blank stage; an id → that stage as an editable base. Either
    // way the sandbox opens in the editor (it's authoring-first now), seeding the
    // editor document via `sandboxData`.
    const data = id == null ? emptyStage() : getStageData(id)
    loadStageInto(set, defineStage(data), true)
    set({ view: 'play', sandboxData: structuredClone(data), sandboxEditing: true })
  },

  loadSharedStage(data) {
    // The data is already validated by the caller (decodeStageData). Sandbox
    // mode keeps an untrusted, unregistered stage from touching progression.
    loadStageInto(set, defineStage(data), true)
    set({ view: 'play', sandboxData: structuredClone(data) })
  },

  enterSandboxEdit() {
    get().reset() // stop any run and return the world to its initial state
    set({ sandboxEditing: true, immersive: false })
  },

  runSandboxData(data) {
    // Rebuild the live world from the edited scene and enter the experiment.
    // Stays in sandbox mode; leaves `sandboxData` (the editor seed) untouched so
    // the editor keeps its document and undo history across the toggle.
    loadStageInto(set, defineStage(data), true)
    set({ view: 'play', sandboxEditing: false })
  },

  reset() {
    // A run that never reached the goal is logged as a failed attempt — which can
    // itself satisfy an extra goal, so finalizeTrial may set a fresh flash. Leave
    // extraGoalFlash alone here (run/loadStage clear stale ones) so that flash shows.
    finalizeTrial(get, set, false)
    const { stage, params, initialOverrides, springOverrides, springAnchorOverrides, ropeOverrides, fieldZoneOverrides, constantForceOverrides, slopeAngleOverrides } = get()
    set({
      world: buildWorld(stage, params, initialOverrides, springOverrides, ropeOverrides, fieldZoneOverrides, springAnchorOverrides, constantForceOverrides, slopeAngleOverrides),
      status: 'idle',
      liveSeries: [],
      liveSeriesAll: [],
      liveTrails: [],
      scrubIndex: null,
      scrubMax: 0,
      lastClear: null,
      cleared: false,
      clearEffect: null,
      failEffect: null,
      ropeBreakEffects: [],
      wallBreakEffects: [],
      pendingReward: null,
    })
  },

  run() {
    const status = get().status
    if (status === 'paused') {
      set({ status: 'running', scrubIndex: null }) // resume the same trial (drop any scrub)
      return
    }
    if (status === 'failed') get().reset()

    trial = newTrial(get().params, get().world.balls)
    const seriesAll = get().world.balls.map(() => [] as Sample[])
    set({
      status: 'running',
      // liveSeries aliases the focused ball's series so existing consumers
      // (prediction grading, scrub-t readout) keep working unchanged.
      liveSeries: seriesAll[0] ?? [],
      liveSeriesAll: seriesAll,
      liveTrails: [],
      predicting: false,
      scrubIndex: null,
      scrubMax: 0,
      lastClear: null,
      cleared: false,
      clearEffect: null,
      failEffect: null,
      ropeBreakEffects: [],
      wallBreakEffects: [],
      pendingReward: null,
      extraGoalFlash: null,
    })
  },

  pause() {
    // Pausing exposes the samples so far for scrubbing (timeline bound).
    if (get().status === 'running') set({ status: 'paused', scrubMax: lastSampleIndex(get) })
  },

  stepOnce() {
    let status = get().status
    if (status === 'running') return // use 一時停止 instead; コマ送り is for the stopped states
    if (status === 'failed') {
      get().reset() // back to idle, then start a fresh paused trial below
      status = 'idle'
    }
    if (status === 'idle') {
      trial = newTrial(get().params, get().world.balls)
      const seriesAll = get().world.balls.map(() => [] as Sample[])
      set({
        status: 'paused',
        liveSeries: seriesAll[0] ?? [],
        liveSeriesAll: seriesAll,
        liveTrails: [],
        predicting: false,
        cleared: false,
        clearEffect: null,
        failEffect: null,
        ropeBreakEffects: [],
        wallBreakEffects: [],
        pendingReward: null,
        extraGoalFlash: null,
      })
    }
    advance(get, set)
    // Frame-stepping shows the latest frame live; keep the scrub bound current.
    set({ scrubIndex: null, scrubMax: lastSampleIndex(get) })
  },

  setPlaybackSpeed(rate) {
    set({ playbackSpeed: clampN(rate, 0.1, 4) })
  },

  setStrobe(on) {
    set({ strobe: on })
  },

  setGridVisible(on) {
    set({ gridVisible: on })
  },

  setImmersive(on) {
    set({ immersive: on })
  },

  setImmersivePin(side, on) {
    set((s) => ({ immersivePins: { ...s.immersivePins, [side]: on } }))
  },

  setReferenceFrame(ballId) {
    set({ referenceFrameId: ballId })
  },

  setScrubIndex(i) {
    if (i === null) {
      set({ scrubIndex: null })
      return
    }
    set({ scrubIndex: clampN(Math.round(i), 0, get().scrubMax) })
  },

  setChartBallIndex(i) {
    set({ chartBallIndex: Math.max(0, Math.round(i)) })
  },

  setRulerActive(on) {
    if (!on) {
      set({ rulerActive: false })
      return
    }
    // Activating with no segment yet drops a default horizontal ruler centred in
    // the view so there is something to grab right away.
    const { ruler, stage } = get()
    if (ruler) {
      set({ rulerActive: true })
      return
    }
    const { center, metersWide } = stage.camera
    const dx = metersWide * 0.15
    set({
      rulerActive: true,
      ruler: { a: vec(center.x - dx, center.y), b: vec(center.x + dx, center.y) },
    })
  },

  setRuler(seg) {
    set({ ruler: seg ? { a: clone(seg.a), b: clone(seg.b) } : null })
  },

  setProtractorActive(on) {
    if (!on) {
      set({ protractorActive: false })
      return
    }
    // Activating with no instrument yet drops a default right-angle protractor
    // centred in the view (one arm horizontal, one vertical) to grab right away.
    const { protractor, stage } = get()
    if (protractor) {
      set({ protractorActive: true })
      return
    }
    const { center, metersWide } = stage.camera
    const d = metersWide * 0.15
    set({
      protractorActive: true,
      protractor: {
        vertex: vec(center.x, center.y),
        a: vec(center.x + d, center.y),
        b: vec(center.x, center.y + d),
      },
    })
  },

  setProtractor(p) {
    set({
      protractor: p ? { vertex: clone(p.vertex), a: clone(p.a), b: clone(p.b) } : null,
    })
  },

  setCalculatorOpen(on) {
    set({ calculatorOpen: on })
  },

  addCalcHistory(entry) {
    // Newest first; drop a duplicate of the immediately previous expression and
    // cap the list so the panel stays compact.
    const prev = get().calcHistory.filter((h) => h.expr !== entry.expr)
    set({ calcHistory: [entry, ...prev].slice(0, 10) })
  },

  clearCalcHistory() {
    set({ calcHistory: [] })
  },

  dismissReward() {
    // つづける resumes the motion that was paused only to show the notice (#2).
    // The trial is already finalized/logged, so running on simply continues the
    // post-clear motion (advance won't re-record: `trial.logged` guards it).
    const resume = get().status === 'paused' && get().pendingReward !== null
    set({ pendingReward: null, ...(resume ? { status: 'running', scrubIndex: null } : {}) })
  },

  clearExtraGoalFlash() {
    set({ extraGoalFlash: null })
  },

  setGravityG(g) {
    set({ params: applyParams(get, { gravityG: g }) })
  },

  toggleGravity(on) {
    set({ params: applyParams(get, { gravityEnabled: on }) })
  },

  setFriction(f) {
    set({ params: applyParams(get, { friction: f }) })
  },
  setStaticFriction(f) {
    set({ params: applyParams(get, { staticFriction: f }) })
  },

  setDrag(b) {
    set({ params: applyParams(get, { drag: b }) })
  },

  setElectricField(e) {
    if (!get().editable.electricField) return
    const clamped = vec(
      clampN(e.x, -EFIELD_ABS_MAX, EFIELD_ABS_MAX),
      clampN(e.y, -EFIELD_ABS_MAX, EFIELD_ABS_MAX),
    )
    set({ params: applyParams(get, { electricField: clamped }) })
  },

  setMagneticField(b) {
    if (!get().editable.magneticField) return
    set({ params: applyParams(get, { magneticField: clampN(b, -BFIELD_ABS_MAX, BFIELD_ABS_MAX) }) })
  },

  setInitialPosition(p) {
    const { editable, stage, status, world, selectedBallId } = get()
    // Setup-only edit: ignored unless idle (the ball is at its start position).
    if (!editable.initialPosition || status !== 'idle') return
    // Clamp to the author's box, then project onto any rope / rigid-rod tether so a
    // tethered ball can only be placed where its distance constraint is satisfiable
    // (a rope confines it to its reachable disk; a rod pins it to its circle). The
    // tether is the final authority — a rod may sit just outside the box to stay on
    // its circle. No tether ⇒ this is a no-op, so untethered balls are unchanged.
    const inBox = clampVec(p, stage.positionRange)
    const constrained = selectedBallId ? constrainToTethers(world, selectedBallId, inBox) : inBox
    applyOverride(get, set, { position: constrained })
  },

  setInitialVelocity(v) {
    const { editable, status, stage, initialVelocity } = get()
    if (!editable.initialVelocity || status !== 'idle') return
    // A locked velocity component keeps its authored value (the slider for it is
    // hidden and a canvas drag can't move it).
    const next = {
      x: stage.velocityLock === 'x' ? initialVelocity.x : v.x,
      y: stage.velocityLock === 'y' ? initialVelocity.y : v.y,
    }
    // Velocity bounds come from the player's cap, not the stage.
    const range = velocityRangeFor(useProgress.getState().caps)
    applyOverride(get, set, { velocity: clampVec(next, range) })
  },

  setSelectedBall(id) {
    const { stage, initialOverrides, selectedBallId, selectedKind, sandbox } = get()
    // A ball id selects 'ball'; null returns the panel to the background 'field'. Also
    // run when the id matches but the kind differs (e.g. clearing a spring selection
    // by clicking empty background, where selectedBallId is already null).
    const kind = id ? 'ball' : 'field'
    if (id === selectedBallId && selectedKind === kind) return
    // Mirror the newly-selected ball's effective state into the panel fields, and
    // recompute the per-body editability — the new ball may lock different levers
    // (`lockedEditablePerBall`). The sandbox ignores stage locks (no lesson), so
    // its editable is constant across balls.
    const view = ballView(stage, initialOverrides, id)
    const progress = useProgress.getState()
    set({
      selectedBallId: id,
      selectedKind: kind,
      editable: sandbox ? sandboxEditable(stage, progress) : resolveEditable(stage, progress, id),
      initialPosition: view.position,
      initialVelocity: view.velocity,
      initialMass: view.mass,
      initialRestitution: view.restitution,
      initialCharge: view.charge,
    })
  },

  setMass(m) {
    const { editable, status } = get()
    if (!editable.mass || status !== 'idle') return
    const { massMax } = useProgress.getState().caps
    applyOverride(get, set, { mass: clampN(m, MASS_MIN, massMax) })
  },

  setRestitution(e) {
    const { editable, status } = get()
    if (!editable.restitution || status !== 'idle') return
    applyOverride(get, set, { restitution: clampN(e, 0, 1) })
  },

  setCharge(q) {
    const { editable, status } = get()
    if (!editable.charge || status !== 'idle') return
    applyOverride(get, set, { charge: clampN(q, -CHARGE_ABS_MAX, CHARGE_ABS_MAX) })
  },

  setSelectedSpring(id) {
    const { stage, world, springOverrides, selectedSpringId } = get()
    if (id === selectedSpringId) return
    // Mirror the newly-selected spring's effective k / stretch into the panel fields
    // (no world rebuild — purely a transient selection, like setSelectedFieldZone).
    set({
      selectedSpringId: id,
      initialSpringK: springKView(stage, springOverrides, id),
      initialSpringStretch: realizedSpringStretch(world, id),
    })
  },

  selectSpring(id) {
    const { stage, world, springOverrides, selectedKind, selectedSpringId, sandbox } = get()
    if (selectedKind === 'spring' && id === selectedSpringId) return
    // Make this spring the panel's edit target: clear the ball selection (so the
    // canvas ball handles hide) and mirror its k / stretch. springK is a global lever,
    // so editability is the no-ball resolution.
    const progress = useProgress.getState()
    set({
      selectedKind: 'spring',
      selectedSpringId: id,
      selectedBallId: null,
      editable: sandbox ? sandboxEditable(stage, progress) : resolveEditable(stage, progress, null),
      initialSpringK: springKView(stage, springOverrides, id),
      initialSpringStretch: realizedSpringStretch(world, id),
    })
  },

  setSpringK(k) {
    const { editable, status, stage, params, selectedSpringId, springOverrides, springAnchorOverrides, ropeOverrides, fieldZoneOverrides, constantForceOverrides, slopeAngleOverrides, initialOverrides } = get()
    if (!editable.springK || status !== 'idle' || !selectedSpringId) return
    const clamped = clampN(k, SPRING_K_MIN, useProgress.getState().caps.springKMax)
    const next = { ...springOverrides, [selectedSpringId]: clamped }
    set({
      springOverrides: next,
      initialSpringK: clamped,
      world: buildWorld(stage, params, initialOverrides, next, ropeOverrides, fieldZoneOverrides, springAnchorOverrides, constantForceOverrides, slopeAngleOverrides),
      status: 'idle',
      liveSeries: [],
      liveSeriesAll: [],
      liveTrails: [],
    })
  },

  setSpringStretch(s) {
    const { editable, status, world, stage, params, selectedSpringId, springOverrides, springAnchorOverrides, ropeOverrides, fieldZoneOverrides, constantForceOverrides, slopeAngleOverrides, initialOverrides } = get()
    if (!editable.springK || status !== 'idle' || !selectedSpringId) return
    const sp = world.springs?.find((x) => x.id === selectedSpringId)
    const end = sp ? springAnchorEnd(sp) : null
    // No anchor to slide (ball↔ball), or the author pinned it: ignore.
    if (!sp || !end || sp.lockStretch) return
    // Convert the target stretch into an *absolute* anchor position along the current
    // ball→anchor axis, so the anchor becomes a fixed point that won't follow the ball.
    const anchorPos = springEndPos(sp[end], world.balls)
    const otherPos = springEndPos(end === 'a' ? sp.b : sp.a, world.balls)
    if (!anchorPos || !otherPos) return
    const d = sub(anchorPos, otherPos)
    const dl = length(d)
    const axis = dl > 1e-6 ? scale(d, 1 / dl) : vec(1, 0)
    const { min, max } = springStretchBounds(sp.restLength)
    const clamped = clampN(s, min, max)
    const targetLen = Math.max(SPRING_STRETCH_MIN_LEN, sp.restLength + clamped)
    const newAnchor = add(otherPos, scale(axis, targetLen))
    const next = { ...springAnchorOverrides, [selectedSpringId]: newAnchor }
    set({
      springAnchorOverrides: next,
      initialSpringStretch: clamped,
      world: buildWorld(stage, params, initialOverrides, springOverrides, ropeOverrides, fieldZoneOverrides, next, constantForceOverrides, slopeAngleOverrides),
      status: 'idle',
      liveSeries: [],
      liveSeriesAll: [],
      liveTrails: [],
    })
  },

  setSelectedRope(id) {
    const { stage, ropeOverrides, selectedRopeId } = get()
    if (id === selectedRopeId) return
    // Mirror the newly-selected rope's effective length into the panel field.
    set({ selectedRopeId: id, initialRopeLength: ropeLengthView(stage, ropeOverrides, id) })
  },

  setRopeLength(length) {
    const { editable, status, stage, params, selectedRopeId, springOverrides, springAnchorOverrides, ropeOverrides, fieldZoneOverrides, constantForceOverrides, slopeAngleOverrides, initialOverrides } = get()
    if (!editable.ropeLength || status !== 'idle' || !selectedRopeId) return
    const clamped = clampN(length, ROPE_LEN_MIN, ROPE_LEN_MAX)
    const next = { ...ropeOverrides, [selectedRopeId]: clamped }
    set({
      ropeOverrides: next,
      initialRopeLength: clamped,
      world: buildWorld(stage, params, initialOverrides, springOverrides, next, fieldZoneOverrides, springAnchorOverrides, constantForceOverrides, slopeAngleOverrides),
      status: 'idle',
      liveSeries: [],
      liveSeriesAll: [],
      liveTrails: [],
    })
  },

  setSelectedSlope(id) {
    const { stage, slopeAngleOverrides, selectedSlopeId } = get()
    if (id === selectedSlopeId) return
    // Mirror the newly-selected slope's effective angle + range into the panel field.
    set({ selectedSlopeId: id, initialSlopeAngle: slopeAngleView(stage, slopeAngleOverrides, id) })
  },

  selectSlope(id) {
    const { stage, slopeAngleOverrides, selectedKind, selectedSlopeId, sandbox } = get()
    if (selectedKind === 'slope' && id === selectedSlopeId) return
    // Make this slope the panel's edit target: clear the ball selection (so the canvas
    // ball handles hide) and mirror its angle. slopeAngle is a per-object lever, so
    // editability is the no-ball resolution (like selectSpring).
    const progress = useProgress.getState()
    set({
      selectedKind: 'slope',
      selectedSlopeId: id,
      selectedBallId: null,
      editable: sandbox ? sandboxEditable(stage, progress) : resolveEditable(stage, progress, null),
      initialSlopeAngle: slopeAngleView(stage, slopeAngleOverrides, id),
    })
  },

  setSlopeAngle(deg) {
    const { editable, status, stage, params, selectedSlopeId, initialOverrides, springOverrides, springAnchorOverrides, ropeOverrides, fieldZoneOverrides, constantForceOverrides, slopeAngleOverrides } = get()
    if (!editable.slopeAngle || status !== 'idle' || !selectedSlopeId) return
    const view = slopeAngleView(stage, slopeAngleOverrides, selectedSlopeId)
    if (!view.adjustable) return
    const clamped = clampN(deg, view.minDeg, view.maxDeg)
    const next = { ...slopeAngleOverrides, [selectedSlopeId]: clamped }
    set({
      slopeAngleOverrides: next,
      initialSlopeAngle: { ...view, angleDeg: clamped },
      world: buildWorld(stage, params, initialOverrides, springOverrides, ropeOverrides, fieldZoneOverrides, springAnchorOverrides, constantForceOverrides, next),
      status: 'idle',
      liveSeries: [],
      liveSeriesAll: [],
      liveTrails: [],
    })
  },

  setSelectedFieldZone(id) {
    const { stage, fieldZoneOverrides, selectedFieldZoneId } = get()
    if (id === selectedFieldZoneId) return
    // Mirror the newly-selected zone's effective params into the panel fields.
    set({ selectedFieldZoneId: id, initialFieldZone: fieldZoneView(stage, fieldZoneOverrides, id) })
  },

  setFieldZoneParam(patch) {
    const { editable, status, stage, params, selectedFieldZoneId, initialOverrides, springOverrides, springAnchorOverrides, ropeOverrides, fieldZoneOverrides, constantForceOverrides } = get()
    if (!editable.fieldZone || status !== 'idle' || !selectedFieldZoneId) return
    // Clamp each provided field to its fixed range (others left untouched).
    const clean: FieldZoneOverride = {}
    if (patch.eMag != null) clean.eMag = clampN(patch.eMag, 0, EFIELD_ABS_MAX)
    if (patch.b != null) clean.b = clampN(patch.b, -BFIELD_ABS_MAX, BFIELD_ABS_MAX)
    if (patch.frequency != null) clean.frequency = clampN(patch.frequency, 0, FIELD_FREQ_MAX)
    if (patch.phase != null) clean.phase = ((patch.phase % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    if (patch.waveform != null) clean.waveform = patch.waveform
    const merged = { ...(fieldZoneOverrides[selectedFieldZoneId] ?? {}), ...clean }
    const next = { ...fieldZoneOverrides, [selectedFieldZoneId]: merged }
    set({
      fieldZoneOverrides: next,
      initialFieldZone: fieldZoneView(stage, next, selectedFieldZoneId),
      world: buildWorld(stage, params, initialOverrides, springOverrides, ropeOverrides, next, springAnchorOverrides, constantForceOverrides),
      status: 'idle',
      liveSeries: [],
      liveSeriesAll: [],
      liveTrails: [],
    })
  },

  setSelectedConstantForce(id) {
    const { stage, constantForceOverrides, selectedConstantForceId, selectedKind, sandbox } = get()
    // Re-run when the id matches but the panel isn't in constant-force mode yet (e.g.
    // the device was selected, then a ball was clicked, then this device clicked again).
    if (id === selectedConstantForceId && (!id || selectedKind === 'constantForce')) return
    // Selecting a device makes it the panel's edit target (like selectSpring): switch
    // the right-hand panel into constant-force mode and clear the ball selection (so
    // the canvas ball handles hide). Editing is gated by the device's own author lock
    // flags — not progression — so `editable` is just the no-ball resolution.
    const progress = useProgress.getState()
    set({
      selectedConstantForceId: id,
      initialConstantForce: constantForceView(stage, constantForceOverrides, id),
      ...(id
        ? {
            selectedKind: 'constantForce' as const,
            selectedBallId: null,
            editable: sandbox ? sandboxEditable(stage, progress) : resolveEditable(stage, progress, null),
          }
        : {}),
    })
  },

  setConstantForceParam(patch) {
    const { status, stage, params, selectedConstantForceId, initialOverrides, springOverrides, springAnchorOverrides, ropeOverrides, fieldZoneOverrides, constantForceOverrides, slopeAngleOverrides } = get()
    if (status !== 'idle' || !selectedConstantForceId) return
    // Editing is gated by the *device's* author flags, not the player's progression
    // ("ユーザーの能力ではなく"): a locked axis ignores its patch field.
    const view = constantForceView(stage, constantForceOverrides, selectedConstantForceId)
    const clean: ConstantForceOverride = {}
    if (patch.magnitude != null && !view.lockMagnitude) clean.magnitude = clampN(patch.magnitude, 0, CONSTANT_FORCE_MAG_MAX)
    if (patch.angle != null && !view.lockDirection) clean.angle = ((patch.angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    if (clean.magnitude == null && clean.angle == null) return // nothing editable changed
    const merged = { ...(constantForceOverrides[selectedConstantForceId] ?? {}), ...clean }
    const next = { ...constantForceOverrides, [selectedConstantForceId]: merged }
    set({
      constantForceOverrides: next,
      initialConstantForce: constantForceView(stage, next, selectedConstantForceId),
      world: buildWorld(stage, params, initialOverrides, springOverrides, ropeOverrides, fieldZoneOverrides, springAnchorOverrides, next, slopeAngleOverrides),
      status: 'idle',
      liveSeries: [],
      liveSeriesAll: [],
      liveTrails: [],
    })
  },

  setOverlayVisible(key, on) {
    set({ overlayVisible: { ...get().overlayVisible, [key]: on } })
  },

  setBallDisplay(ballId, visible) {
    set({ ballDisplay: { ...get().ballDisplay, [ballId]: visible } })
  },

  setForceView(view) {
    set({ forceView: view })
  },

  setRealtimeAxis(which, key) {
    set(which === 'x' ? { realtimeAxisX: key } : { realtimeAxisY: key })
  },

  setResultAxis(which, key) {
    set(which === 'x' ? { resultAxisX: key } : { resultAxisY: key })
  },

  clearTrials(stageId) {
    set({ log: stageId == null ? [] : get().log.filter((t) => t.stageId !== stageId) })
  },

  recordSnapshot() {
    const { status, scrubIndex, scrubMax, chartBallIndex, liveSeriesAll, world, stage } = get()
    // Only when stopped with a recorded run — the moment-capture lives in the
    // paused/scrubbed state. Running / idle (no samples) is a no-op.
    if (status !== 'paused' && status !== 'failed') return
    const ballIndex = clampN(chartBallIndex, 0, Math.max(0, liveSeriesAll.length - 1))
    const series = liveSeriesAll[ballIndex]
    if (!series || series.length === 0) return
    // The scrubbed index, or the latest sample when not scrubbing.
    const idx = clampN(scrubIndex ?? scrubMax, 0, series.length - 1)
    const sample = series[idx]
    if (!sample) return
    // Start conditions + run params come from the trial accumulator (still alive
    // while paused/failed); fall back to the live ball if it's somehow missing.
    const acc = trial?.balls[ballIndex]
    const b = world.balls[ballIndex]
    const slopeAngle = firstAdjustableSlopeAngle(world)
    const snapshot: Snapshot = {
      id: ++snapshotIdCounter,
      stageId: stage.id,
      ballIndex,
      sample, // historical samples are never mutated after creation
      params: { ...(trial?.params ?? get().params) },
      initX: acc?.startX ?? b?.position.x ?? 0,
      initY: acc?.startY ?? b?.position.y ?? 0,
      initVx: acc?.startVx ?? 0,
      initVy: acc?.startVy ?? 0,
      mass: acc?.mass ?? b?.mass ?? 1,
      ...(acc && acc.charge !== 0 ? { charge: acc.charge } : {}),
      ...(world.springs && world.springs.length > 0 ? { springK: world.springs[0].k } : {}),
      ...(world.ropes && world.ropes.length > 0 ? { ropeLength: world.ropes[0].length } : {}),
      ...(slopeAngle !== undefined ? { slopeAngle } : {}),
    }
    set({ snapshots: [...get().snapshots, snapshot], resultDataset: 'snapshots' })
  },

  clearSnapshots(stageId) {
    set({
      snapshots: stageId == null ? [] : get().snapshots.filter((s) => s.stageId !== stageId),
    })
  },

  setResultDataset(dataset) {
    set({ resultDataset: dataset })
  },

  setSnapshotAxis(which, key) {
    set(which === 'x' ? { snapshotAxisX: key } : { snapshotAxisY: key })
  },

  togglePredict(on) {
    if (on && get().status !== 'idle') get().reset()
    set({ predicting: on, predictedPath: on ? [] : get().predictedPath })
  },

  addPredictionPoint(p) {
    if (!get().predicting) return
    get().predictedPath.push(p) // mutated in place; canvas reads via getState
  },

  clearPrediction() {
    set({ predictedPath: [] })
  },

  tick() {
    advance(get, set)
  },
}))

/** Highest valid index into the current liveSeries (0 when empty). The timeline
 *  scrub bound; computed only at low-frequency stop transitions, never per frame. */
function lastSampleIndex(get: () => GameStore): number {
  return Math.max(0, get().liveSeries.length - 1)
}

/**
 * Advance the live world by exactly one fixed step: integrate physics, append a
 * sample, then resolve a latched failure or a goal reach. Shared by the running
 * loop (`tick`) and manual `stepOnce`, so frame-stepping into the goal still
 * clears. Finalize is gated on the trial (not the status) so it also works while
 * paused; `!trial.logged` keeps it idempotent.
 */
function advance(
  get: () => GameStore,
  set: (partial: Partial<GameStore>) => void,
): void {
  const { world } = get()
  step(world)

  // Per-ball position trails (every point mass, for the trajectory overlay).
  // Mutated in place like liveSeries; the renderer polls via getState.
  // Rolling window: once a trail fills (~50s at 60fps) drop its oldest point so
  // the trail keeps drawing past the cap instead of freezing. (liveSeries below
  // stays cap-and-stop — the scrubber/charts index into it by sample.)
  const trails = get().liveTrails
  for (let i = 0; i < world.balls.length; i++) {
    const t = trails[i] ?? (trails[i] = [])
    t.push({ x: world.balls[i].position.x, y: world.balls[i].position.y })
    if (t.length > MAX_SAMPLES) t.shift()
  }

  if (trial) {
    // System momentum: Σ m·v over every ball (stays continuous across a ball–ball
    // impact, the conservation reading for collision stages). Same for all balls.
    let sysPx = 0
    let sysPy = 0
    for (const b of world.balls) {
      sysPx += b.mass * b.velocity.x
      sysPy += b.mass * b.velocity.y
    }
    const elasticPE = springPotentialEnergy(world) // world-level (shared)

    // One sample per ball into its own series (cap-and-stop at MAX_SAMPLES ≈ 50s;
    // the scrubber/charts index into these by sample). liveSeries aliases
    // liveSeriesAll[0] so the focused ball's data still lands there.
    const all = get().liveSeriesAll
    for (let i = 0; i < world.balls.length; i++) {
      const b = world.balls[i]
      const speed = length(b.velocity)
      if (trial.balls[i]) trial.balls[i].maxSpeed = Math.max(trial.balls[i].maxSpeed, speed)
      const arr = all[i] ?? (all[i] = [])
      if (arr.length >= MAX_SAMPLES) continue
      // Per-ball cumulative heat = last sample's heat + this step's dissipation, so
      // each ball's KE+PE+弾性+熱 closes independently.
      const prevThermal = arr.length ? arr[arr.length - 1].thermal : 0
      arr.push({
        t: world.time,
        x: b.position.x,
        y: b.position.y,
        vx: b.velocity.x,
        vy: b.velocity.y,
        speed,
        px: b.mass * b.velocity.x,
        py: b.mass * b.velocity.y,
        pMag: b.mass * speed,
        sysPx,
        sysPy,
        ax: b.acceleration.x,
        ay: b.acceleration.y,
        aMag: length(b.acceleration),
        gForce: length(b.gravityForce),
        fForce: length(b.frictionForce),
        ke: kineticEnergy(b),
        // Potential energy = uniform-gravity m·g·h plus any central-force
        // (attractor) and buoyancy potential, so KE+PE stays flat on a
        // frictionless orbit / inside a fluid (drag aside).
        pe:
          potentialEnergy(b, world.params) +
          fieldPotentialEnergy(b, world) +
          buoyancyPotentialEnergy(b, world) +
          chargePotentialEnergy(b, world) +
          uniformFieldPotentialEnergy(b, world) +
          constantForcePotentialEnergy(b, world),
        elasticPE,
        thermal: prevThermal + dissipatedPower(b) * FIXED_DT,
        // Snapshot the free-body forces so the scrub replay can redraw the FBD at
        // this moment (#4). appliedForces is rebuilt each step, so deep-copy.
        forces: b.appliedForces.map((f) => ({
          kind: f.kind,
          vector: { x: f.vector.x, y: f.vector.y },
          ...(f.at ? { at: { x: f.at.x, y: f.at.y } } : {}),
        })),
      })
    }
  }

  // Break effects (#5 ropes, #6 walls): spawn a one-shot animation for any rope
  // that snapped or breakable wall that shattered this step. Runs every step
  // (breaks happen mid-run); each id is recorded once (broken latches).
  detectBreakEffects(get, set)

  // Hazard touch (or any latched failure) ends the run as a failure. Fire the
  // crash explosion at the offending ball's position (#4).
  if (world.failed && trial && !trial.logged) {
    finalizeTrial(get, set, false)
    // Expose the full recorded run for timeline scrubbing (A-2).
    set({
      status: 'failed',
      scrubMax: lastSampleIndex(get),
      failEffect: { at: performance.now(), origin: clone(failureOrigin(world)) },
    })
    return
  }

  // Goal reached: the run keeps running so the player can keep watching the
  // motion — the clear is signalled by a celebration burst + the banner, not by
  // stopping (a hazard still stops, above). Finalize / record exactly once;
  // `trial.logged` guards re-entry if the ball leaves and re-enters the goal.
  if (world.reachedGoal && trial && !trial.logged) {
    finalizeTrial(get, set, true)
    const stageId = get().stage.id
    const time = world.time
    const clearEffect = {
      at: performance.now(),
      origin: clone(world.balls[0]?.position ?? vec(0, 0)),
    }
    if (get().sandbox) {
      // Sandbox: free experimentation, no progression — just celebrate.
      set({ cleared: true, clearEffect, lastClear: { time, best: time, isBest: false } })
      return
    }
    // Progression: record the clear, apply its reward, then refresh the derived
    // abilities so newly-unlocked overlays/controls appear at once. Also keep the
    // fastest clear time as a local record (challenge scoring, B-3).
    const before = useProgress.getState()
    const firstClear = !before.clearedStages.includes(stageId)
    const beforeLevel = before.observationLevel
    useProgress.getState().clearStage(stageId)
    const isBest = useProgress.getState().recordClearTime(stageId, time)
    const progress = useProgress.getState()
    // On the *first* clear, pause the motion and surface a notice listing the
    // abilities just unlocked (only when there is something to announce). On a
    // re-clear the run keeps going as before.
    const notice = firstClear ? buildRewardNotice(get().stage, beforeLevel) : null
    const announce = notice && notice.unlocks.length > 0 ? notice : null
    set({
      cleared: true,
      clearEffect,
      observation: observationFromLevel(progress.observationLevel),
      observationLevel: progress.observationLevel,
      editable: resolveEditable(get().stage, progress, get().selectedBallId),
      lastClear: { time, best: progress.bestTimes[stageId] ?? time, isBest },
      ...(announce
        ? { status: 'paused' as const, pendingReward: announce, scrubMax: lastSampleIndex(get) }
        : {}),
    })
  }
}

/** Angle (deg) of the world's first angle-adjustable slope, or undefined if the
 *  scene has none. Recorded per run so 斜面角度 can be a results-chart input axis. */
function firstAdjustableSlopeAngle(world: World): number | undefined {
  const s = world.statics.find((x): x is Slope => x.type === 'slope' && isAdjustableSlope(x))
  return s ? slopeAngleDeg(s) : undefined
}

/** Commit the in-progress trial to the log exactly once. */
function finalizeTrial(
  get: () => GameStore,
  set: (partial: Partial<GameStore>) => void,
  success: boolean,
): void {
  if (!trial || trial.logged) return
  trial.logged = true
  const { stage, world, log } = get()

  // Per-ball outcome for every ball that had a start accumulator (index parallel
  // to world.balls). balls[0] is mirrored into the top-level fields for back-compat.
  const ballOutcomes: TrialBallOutcome[] = trial.balls.map((acc, i) => {
    const b = world.balls[i]
    const finalX = b ? b.position.x : acc.startX
    const finalY = b ? b.position.y : acc.startY
    return {
      posX: finalX,
      posY: finalY,
      dispX: finalX - acc.startX,
      dispY: finalY - acc.startY,
      maxSpeed: acc.maxSpeed,
      initX: acc.startX,
      initY: acc.startY,
      initVx: acc.startVx,
      initVy: acc.startVy,
      // End-of-run velocity = the ball's last stepped velocity (the speed at the
      // goal for a cleared run). Falls back to 0 if the ball is gone.
      endVx: b ? b.velocity.x : 0,
      endVy: b ? b.velocity.y : 0,
      mass: acc.mass,
      ...(acc.charge !== 0 ? { charge: acc.charge } : {}),
    }
  })
  const head = ballOutcomes[0] ?? {
    posX: 0, posY: 0, dispX: 0, dispY: 0, maxSpeed: 0, initX: 0, initY: 0, initVx: 0, initVy: 0, endVx: 0, endVy: 0, mass: 1,
  }
  const slopeAngle = firstAdjustableSlopeAngle(world)
  const entry: TrialLog = {
    id: ++trialIdCounter,
    stageId: stage.id,
    params: trial.params,
    success,
    posX: head.posX,
    posY: head.posY,
    dispX: head.dispX,
    dispY: head.dispY,
    maxSpeed: head.maxSpeed,
    initX: head.initX,
    initY: head.initY,
    initVx: head.initVx,
    initVy: head.initVy,
    endVx: head.endVx,
    endVy: head.endVy,
    mass: head.mass,
    ...(head.charge !== undefined ? { charge: head.charge } : {}),
    ...(world.springs && world.springs.length > 0 ? { springK: world.springs[0].k } : {}),
    ...(world.ropes && world.ropes.length > 0 ? { ropeLength: world.ropes[0].length } : {}),
    ...(slopeAngle !== undefined ? { slopeAngle } : {}),
    balls: ballOutcomes,
    duration: world.time,
    hitHazard: world.failReason === 'hazard',
    dirty: trial.dirty,
  }
  set({ log: [...log, entry] })

  // Award any extra goals this run satisfied (idempotent in progress). Skipped
  // in sandbox mode, which never writes to progression. The ones newly awarded
  // this run fire a celebration flash (toast + goals-panel highlight, #3).
  if (!get().sandbox) {
    const fresh: ExtraGoalFlash['goals'] = []
    for (const goal of stage.extraGoals ?? []) {
      if (
        goal.test(entry) &&
        useProgress.getState().completeExtraGoal(`${stage.id}:${goal.id}`, goal.coins)
      ) {
        fresh.push({ id: goal.id, label: goal.label, coins: goal.coins })
      }
    }
    if (fresh.length > 0) set({ extraGoalFlash: { at: performance.now(), goals: fresh } })
  }
}

/**
 * Spawn one-shot break animations (#5 ropes, #6 walls) for anything that newly
 * broke this step. Broken flags latch true, so "broken but not yet recorded" is
 * a fresh break; each effect is appended once (the renderer drops faded ones), so
 * there is no re-trigger. No-op when nothing broke (the common case).
 */
function detectBreakEffects(
  get: () => GameStore,
  set: (partial: Partial<GameStore>) => void,
): void {
  const { world } = get()
  let ropes = get().ropeBreakEffects
  let walls = get().wallBreakEffects
  const now = performance.now()

  for (const r of world.ropes ?? []) {
    if (!r.broken || ropes.some((e) => e.id === r.id)) continue
    if (ropes === get().ropeBreakEffects) ropes = [...ropes]
    ropes.push({ id: r.id, at: now })
  }

  for (const s of world.statics) {
    if (s.type !== 'wall' || !s.broken || walls.some((e) => e.id === s.id)) continue
    if (walls === get().wallBreakEffects) walls = [...walls]
    // The breaking ball just passed through, so the nearest ball to the wall is
    // it: its velocity is the motion direction and its position (clamped to the
    // wall) the impact point.
    const ball = nearestBallToRect(world, s.position, s.half)
    walls.push({
      id: s.id,
      at: now,
      origin: ball ? clampToRect(ball.position, s.position, s.half) : clone(s.position),
      dir: ball ? clone(ball.velocity) : vec(1, 0),
    })
  }

  if (ropes !== get().ropeBreakEffects || walls !== get().wallBreakEffects) {
    set({ ropeBreakEffects: ropes, wallBreakEffects: walls })
  }
}

/** The ball nearest an axis-aligned rectangle (centre + half), or null if none. */
function nearestBallToRect(world: World, center: Vec2, half: Vec2): World['balls'][number] | null {
  let best: World['balls'][number] | null = null
  let bestD = Infinity
  for (const b of world.balls) {
    const dx = Math.max(Math.abs(b.position.x - center.x) - half.x, 0)
    const dy = Math.max(Math.abs(b.position.y - center.y) - half.y, 0)
    const d = Math.hypot(dx, dy)
    if (d < bestD) {
      bestD = d
      best = b
    }
  }
  return best
}

/** Clamp a point into an axis-aligned rectangle (centre + half). */
function clampToRect(p: Vec2, center: Vec2, half: Vec2): Vec2 {
  return vec(
    clampN(p.x, center.x - half.x, center.x + half.x),
    clampN(p.y, center.y - half.y, center.y + half.y),
  )
}

/**
 * World position of whatever caused a run to fail, for the crash explosion (#4):
 * a ball currently inside a hazard, else a ball that reached a solid field-source
 * surface, else the first ball.
 */
function failureOrigin(world: World): Vec2 {
  for (const b of world.balls) {
    for (const s of world.statics) {
      if (s.type === 'hazard' && ballInHazard(b, s)) return b.position
    }
  }
  for (const b of world.balls) {
    for (const s of world.statics) {
      if (s.type !== 'attractor' && s.type !== 'charge') continue
      if (s.surfaceRadius == null) continue
      if (length(sub(b.position, s.position)) <= s.surfaceRadius + b.radius + 0.1) return b.position
    }
  }
  return world.balls[0]?.position ?? vec(0, 0)
}
