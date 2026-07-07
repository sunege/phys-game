import type { Ball, ConstantForce, Rope, Spring, StaticBody, WorldParams } from '@/engine'
import type { Vec2 } from '@/engine'
import type { TrialLog } from '@/state/log'

/**
 * Observation capability the player has unlocked for a stage (requirement §5).
 * Cumulative: a higher level can see everything below it.
 *   1 position · 2 velocity · 3 acceleration · 4 force · 5 energy
 */
export type ObservationLevel = 1 | 2 | 3 | 4 | 5

export interface Observation {
  position: boolean
  velocity: boolean
  acceleration: boolean
  force: boolean
  energy: boolean
}

export function observationFromLevel(level: ObservationLevel): Observation {
  return {
    position: level >= 1,
    velocity: level >= 2,
    acceleration: level >= 3,
    force: level >= 4,
    energy: level >= 5,
  }
}

/** Which editor controls are available on a stage (requirement §6). */
export interface Editable {
  gravity: boolean
  friction: boolean
  /** Editable air-drag coefficient b (linear drag F = -b·v). */
  drag: boolean
  /** Editable per-ball mass of the selected ball (kg). */
  mass: boolean
  /** Editable per-ball restitution of the selected ball (0–1). */
  restitution: boolean
  /** Editable per-ball electric charge of the selected ball (signed). */
  charge: boolean
  /** Editable spring constant k of the selected spring connector (N/m). */
  springK: boolean
  /** Editable natural length L of the selected rope connector (m). */
  ropeLength: boolean
  /** Editable angle of the selected adjustable slope (swings the free end around a
   *  fixed pivot at constant length; degrees from horizontal). Per-object lever. */
  slopeAngle: boolean
  /** Editable uniform electric field E (global Ex/Ey, force q·E on charges). */
  electricField: boolean
  /** Editable uniform magnetic field B_z (global, Lorentz force q·v×B). */
  magneticField: boolean
  /** Editable field-zone parameters of the clicked rectangular field zone: the
   *  electric/magnetic magnitude, oscillation waveform, frequency and phase. The
   *  zone's size, position and authored E direction stay fixed. */
  fieldZone: boolean
  /** Editable initial position of the ball (slider + canvas drag). */
  initialPosition: boolean
  /** Editable initial velocity of the ball (slider + arrow-tip drag). */
  initialVelocity: boolean
}

/** A single editable control key. */
export type EditableKey = keyof Editable

/**
 * Editable keys that are *per-ball* (they act on one specific ball), hence can
 * be locked individually per ball via `BallSpec.lockedEditable`. The remaining
 * keys are global (gravity/friction/drag/fields) or per-connector (springK/
 * ropeLength/fieldZone) and are not meaningful to lock on a single ball.
 */
export const PER_BALL_EDITABLE_KEYS = [
  'initialPosition',
  'initialVelocity',
  'mass',
  'restitution',
  'charge',
] as const
export type PerBallEditableKey = (typeof PER_BALL_EDITABLE_KEYS)[number]

/** Inclusive min/max bounds for a 2D editable quantity. */
export interface Range2 {
  min: Vec2
  max: Vec2
}

/** Abilities granted the first time a stage is cleared (progression). Editable
 *  levers are no longer granted here — they are bought in the shop (a lever's
 *  teaching stage = its `requiredEditables` anchor; clearing it unlocks the
 *  purchase). See docs/expansion/08. */
export interface StageReward {
  /** Raise the player's observation level to at least this. */
  observationLevel?: ObservationLevel
  /** Coins awarded on first clear. Falls back to DEFAULT_CLEAR_COINS when unset,
   *  so every stage pays something the first time it is solved. */
  coins?: number
}

/**
 * Optional bonus objective on a stage (progression Phase C). Evaluated against a
 * finished run; completing it (once) awards coins. Predicates use only values
 * recorded in the run log so they stay deterministic and testable.
 */
export interface ExtraGoal {
  id: string
  /** Short title shown in the goals panel. */
  label: string
  /** One line on how to attempt it. */
  hint: string
  /** Coins awarded on first completion. */
  coins: number
  /** True when this run satisfies the goal. */
  test: (trial: TrialLog) => boolean
}

/** How the camera frames the world for a stage. */
export interface CameraFrame {
  /** World-space point shown at the canvas center. */
  center: Vec2
  /** How many world meters span the canvas width. */
  metersWide: number
}

export interface StageDef {
  id: number
  title: string
  theme: string
  /** What the player should come to understand (requirement §7). */
  learningGoal: string
  /** One-line objective shown to the player. */
  objective: string
  /**
   * Observation level this stage is designed around (the player reaches exactly
   * this on first visit via the unlock chain). Actual gating uses the player's
   * progress level, which can be higher on revisit.
   */
  observationLevel: ObservationLevel
  /**
   * Editing levers this stage forbids, even when the player has unlocked them.
   * Parameter abilities are player-owned and permanent (like the observation
   * level): every unlocked lever is editable on every stage by default. A stage
   * lists keys here only to deliberately lock them for its lesson — e.g. Stage 3
   * hides gravity for a pure friction puzzle. Omitted/empty = nothing locked.
   */
  lockedEditable?: EditableKey[]
  /**
   * Editing levers the *intended solution* needs (declared by the author, who
   * hand-verifies the stage is solvable before shipping). The progression test
   * checks every one is unlocked by the time the stage unlocks — i.e. the player
   * actually has the means to clear it. This replaces an automated solvability
   * solver: physical solvability is human-verified once; the chain coherence
   * ("can the player edit what the solution requires?") is what the test guards.
   * Must be a subset of the open levers (none may also appear in lockedEditable),
   * and `initialPosition` requires a `positionRange`. Omitted = no declared
   * requirement (only the generic "≥1 editable control on arrival" check applies).
   */
  requiredEditables?: EditableKey[]
  /**
   * Locks a *single component* of the initial velocity, leaving the other
   * editable: 'x' freezes vx (the player can only aim vertically), 'y' freezes vy
   * (only horizontally). Omitted = both components editable (when the player has
   * unlocked the `initialVelocity` lever and the stage does not fully lock it via
   * `lockedEditable: ['initialVelocity']`). Lets a stage fix a launch axis — e.g.
   * a horizontal-only shot — without forbidding velocity editing entirely.
   */
  velocityLock?: 'x' | 'y'
  /**
   * Per-ball editing locks, keyed by ball id. Derived by `defineStage` from each
   * `BallSpec.lockedEditable`: the listed per-body levers (initial position/
   * velocity, mass, restitution, charge) are forbidden for *that* ball only, on
   * top of the stage-wide `lockedEditable`. Lets a multi-ball stage fix one
   * ball's setup while leaving another's editable (e.g. a fixed "target" ball
   * the player can't move, plus a "cue" ball they aim). Omitted = no per-ball
   * lock (each ball edits whatever the player owns and the stage doesn't lock).
   */
  lockedEditablePerBall?: Record<string, PerBallEditableKey[]>
  /** Prerequisite stage that must be cleared before this one unlocks. */
  requires?: number
  /**
   * Display-order key for the map / selector, independent of `requires`. Smaller
   * sorts earlier. Omitted = fall back to the stage's `chainOrder` position (so a
   * stage with no `order` keeps its historical spot). Decouples "where it shows"
   * from "what unlocks it": one stage can gate several (branch), and a root
   * (`requires == null`) can sit anywhere instead of being hoisted to the front.
   * See `displayOrder` in `stages/index.ts`.
   */
  order?: number
  /** Abilities granted on first clear (progression reward). */
  reward?: StageReward
  /** Optional bonus objectives that award coins (progression Phase C). */
  extraGoals?: ExtraGoal[]
  /** Starting editable parameters. */
  initialParams: WorldParams
  /**
   * Bounds for the editable initial position (world meters). Used by the
   * position sliders and to clamp canvas drags. Its presence is what enables
   * initial-position editing (given the player unlocked it and the stage does
   * not lock it). The default value is the ball's position from `build()`.
   *
   * Note: there is deliberately no per-stage `velocityRange` — initial velocity
   * is bounded by a player-owned cap (`velocityRangeFor`), upgraded with coins.
   */
  positionRange?: Range2
  camera: CameraFrame
  /** Build the initial bodies (and any spring/rope/constant-force connectors). Called fresh on every reset. */
  build: () => { balls: Ball[]; statics: StaticBody[]; springs?: Spring[]; ropes?: Rope[]; constantForces?: ConstantForce[] }
}
