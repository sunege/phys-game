import type { Vec2 } from './vec'

/**
 * Editable physics parameters — the levers the player ("physicist") adjusts.
 * MVP scope: gravity strength/on-off and friction coefficient.
 */
export interface WorldParams {
  /** Gravity strength in G (1G = 9.8 m/s²). Editable range 0–2. */
  gravityG: number
  /** Master switch for gravity. */
  gravityEnabled: boolean
  /** Kinetic friction coefficient μ′ (動摩擦係数), applied while a contact *slides*.
   *  Range 0–1. Named `friction` for backward compatibility — every existing stage's
   *  authored `friction` is its kinetic coefficient. */
  friction: number
  /**
   * Static friction coefficient μ (静止摩擦係数): the grip that must be overcome
   * before a resting/held contact starts to slide. Physically μ ≥ μ′ (`friction`).
   * Optional: when omitted it equals `friction`, which reproduces the original
   * single-coefficient behaviour exactly (static threshold = kinetic drop), so every
   * existing stage / DEFAULT_PARAMS stays bit-identical. Only once an author (or the
   * friction lever) raises μ above μ′ do the two regimes diverge — a contact then
   * holds harder than it slips. See `resolveContactVelocity`.
   */
  staticFriction?: number
  /**
   * Air-drag coefficient b (N·s/m) for linear drag F = -b·v. Optional so every
   * existing stage / DEFAULT_PARAMS stays valid unchanged. Omitted or ≤ 0 means
   * no drag. Editable range ~0–4. Gives a terminal velocity v_t = m·g / b.
   */
  drag?: number
  /**
   * Uniform electric field E (V/m, toy units), a constant vector filling all
   * space (up/down/left/right). The force on a ball carrying charge q is F = q·E
   * (`uniformElectricGen` in `forces.ts`) — constant, position-independent, like
   * a charged version of gravity. Conservative: the linear potential U = -q·(E·r)
   * keeps KE + PE closed (`uniformFieldPotentialEnergy`). Optional/omitted ≈ no
   * field, so existing stages are unchanged. A neutral ball feels nothing.
   */
  electricField?: Vec2
  /**
   * Uniform magnetic field component B_z (T, toy units) perpendicular to the 2D
   * plane (positive = out of the screen). It exerts the Lorentz force
   * F = q·(v × B) = q·B_z·(v_y, −v_x) on a moving charge — always perpendicular to
   * the velocity, so it does no work and only *curves* the path (cyclotron motion,
   * radius r = m·|v| / |q·B_z|). To keep |v| (and energy) exactly constant, `step`
   * integrates this term as an exact velocity rotation, not a force kick. Optional/
   * omitted ≈ no field, so existing stages are unchanged; a neutral or stationary
   * ball feels nothing.
   */
  magneticField?: number
}

/** A dynamic circular body (the "Ball"). */
export interface Ball {
  id: string
  type: 'ball'
  position: Vec2
  velocity: Vec2
  /** Net acceleration recorded during the last step (for the acceleration scope). */
  acceleration: Vec2
  radius: number
  mass: number
  /** Coefficient of restitution for bounces (0 = inelastic, 1 = perfectly elastic). */
  restitution: number
  /**
   * Per-body friction coefficient μ — the body's *surface material*. Optional: when
   * omitted the body uses the world's `params.friction` (the scene-wide lever), so by
   * default nothing extra is authored and every existing stage is unchanged. A contact
   * between two surfaces uses the **geometric mean** √(μ_a·μ_b) of their coefficients
   * (`combineFriction` in `collision.ts`), each defaulting to the scene μ — the standard
   * mixing rule (symmetric; frictionless if either surface is). Set it only on the
   * specific bodies that should be slippery (ice, μ≈0.1) or grippy (rubber, μ≈0.9)
   * relative to the world default. Friction between two *dynamic* bodies acts only when
   * a polygon is involved (see `resolveBallPair`); two circles stay frictionless, so
   * circle-only stages are bit-identical.
   */
  friction?: number
  /**
   * Electric charge q (signed). Optional so existing balls/tests stay valid
   * (undefined ≈ 0 = neutral). Read by `coulombGen` in `forces.ts`: a charged
   * ball is repelled by like-sign `charge` sources and attracted by unlike-sign
   * ones. A per-body editing lever, like mass/restitution.
   */
  charge?: number
  /**
   * Optional **convex** polygon collision outline: the body's vertices as offsets
   * from its centre (`position`), in world units. When present the body collides as
   * a convex polygon (Separating Axis Theorem in `collision.ts`) instead of a circle
   * of `radius`, while still moving as a **point mass with translation only** — it
   * never rotates, so the offset set is fixed and `position` (the centroid) carries
   * all the dynamics. `radius` is kept as a bounding radius (broad-phase / FBD arrow
   * origin / fallback). Absent ⇒ an ordinary circular ball, and the polygon code is
   * never reached, so every existing stage is bit-identical. Authored convex (see
   * `isConvexPolygon`); SAT assumes convexity.
   */
  shape?: Vec2[]
  /**
   * Per-object **display-only** visibility flag (render-only; the engine never
   * reads it, so determinism and bit-for-bit stage output are unchanged). `true`
   * hides *all* of this body's annotations at once — the pre-run setup label
   * (name / mass / speed) and the velocity / acceleration / force overlays.
   * Absent/false = visible, so every existing stage renders exactly as before.
   * Authored per body (an editor checkbox) and flippable live in-game (right-click)
   * to quiet distractor objects so the learner focuses on the relevant body.
   */
  hideAnnotations?: boolean
  /** Gravitational force from the last step, N (for the force scope). */
  gravityForce: Vec2
  /** Friction force from the last step, N (zero when not in contact). */
  frictionForce: Vec2
  /**
   * Friction state from the last step (for the force scope):
   *  - 'none'    not in contact
   *  - 'static'  held by static friction (拘束) — no sliding
   *  - 'kinetic' sliding, kinetic friction (動摩擦) opposes motion
   */
  frictionRegime: FrictionRegime
  /**
   * Every force acting on the ball this step, labelled by kind, for the free-body
   * diagram (gravity / normal support / friction / drag / spring / contact).
   * Rebuilt each `step` (cleared, then pushed by the generators and the contact
   * solver). Display-only: it never feeds back into the motion, so determinism is
   * unaffected. Empty before the first step.
   */
  appliedForces: AppliedForce[]
}

export type FrictionRegime = 'none' | 'static' | 'kinetic'

/**
 * The kind of a force acting on a ball, for the free-body diagram. Field forces
 * (gravity, drag, spring, attractor) come from generators; contact forces (normal
 * support, friction, ball–ball contact) come from `collision.ts`.
 */
export type ForceKind =
  | 'gravity'
  | 'normal'
  | 'friction'
  | 'drag'
  | 'spring'
  | 'contact'
  | 'attractor'
  | 'buoyancy'
  | 'coulomb'
  | 'electric'
  | 'magnetic'
  | 'tension'
  // Constant-force tether (定力装置): a fixed magnitude+direction pull on one body,
  // independent of position/velocity/mass — so a = F/m varies with mass (the F=ma
  // lesson, contrasting mass-independent gravity). Emitted by `step` from
  // `world.constantForces`; absent when no device targets the ball.
  | 'constantForce'
  // Fictitious (pseudo) force −m·a_frame shown only in a non-inertial reference
  // frame (#7/#3). The engine never emits it — `step` works in the ground frame;
  // the renderer adds it for the free-body diagram when viewing from an
  // accelerating ball. Listed here so it gets a colour / legend entry.
  | 'inertial'

/** One labelled force vector (N) acting on a ball this step — display only. */
export interface AppliedForce {
  kind: ForceKind
  vector: Vec2
  /**
   * Application point, as an offset from the ball's centre (world units). The
   * free-body diagram draws the arrow from here so contact-derived forces
   * (normal support, friction, ball–ball contact, spring attachment) originate
   * at the contact / attachment point rather than the centre. Absent ⇒ the force
   * acts at the centre (the body/field forces: gravity, drag, buoyancy,
   * attractor, coulomb). Display-only — never affects the motion.
   */
  at?: Vec2
}

/** Static axis-aligned rectangle: walls, floors, ceilings. */
export interface Wall {
  id: string
  type: 'wall'
  /** Center position. */
  position: Vec2
  /** Half-extents (half width, half height). */
  half: Vec2
  /**
   * If set, the wall is *breakable*: it behaves as a solid wall until a ball
   * hits it with kinetic energy (½m|v|²) of at least this many joules, then it
   * shatters and becomes pass-through for the rest of the run. Undefined = an
   * ordinary indestructible wall. Makes the energy reading load-bearing — the
   * player must know the ball's KE to know whether it will break through.
   */
  breakEnergy?: number
  /**
   * Runtime flag: latched true once a breakable wall has shattered (set by
   * `step`). Never authored in stage data; each `build()` starts unbroken.
   */
  broken?: boolean
}

/** Static inclined surface, defined by two endpoints. */
export interface Slope {
  id: string
  type: 'slope'
  a: Vec2
  b: Vec2
  /**
   * Player-adjustable angle ("可変斜面"): the slope length is held fixed while the
   * player swings the free end around a fixed pivot. Authoring meta — `pivot` names
   * the endpoint that stays pinned (the anchor where the angle marker shows); the
   * *other* end is the draggable one. `minAngleDeg`/`maxAngleDeg` bound the
   * pivot→free direction (degrees from horizontal, +x = 0, CCW positive, world
   * frame where +y is up). The engine never reads these — they only gate the
   * `slopeAngle` per-object lever in the store/UI, which rewrites the free
   * endpoint before `build()`'s world reaches `step`. Absent on every existing
   * slope ⇒ a fixed surface, so all existing stages stay bit-identical. A slope
   * is "adjustable" only when `pivot`, `minAngleDeg` and `maxAngleDeg` are all set.
   */
  pivot?: 'a' | 'b'
  minAngleDeg?: number
  maxAngleDeg?: number
}

/** Goal trigger region (axis-aligned rectangle). */
export interface Goal {
  id: string
  type: 'goal'
  position: Vec2
  half: Vec2
  /**
   * Arrival speed window. To clear, the ball must be inside the goal AND moving
   * within [minSpeed, maxSpeed] (m/s). Each bound is optional:
   *  - `maxSpeed` only: "no faster than" — a small value (0.4) means "stop here",
   *    a larger one "land softly".
   *  - `minSpeed` only: "at least this fast" — arrive with momentum.
   *  - both: a band the player must thread (read the velocity scope and tune).
   * Undefined bounds impose no limit on that side; both undefined = reach it at
   * any speed.
   */
  maxSpeed?: number
  minSpeed?: number
  /**
   * Arrival-time window (seconds of simulated run time). To clear, the elapsed
   * time must lie within [minTime, maxTime] at the moment the ball satisfies the
   * overlap + speed window. Each bound is optional:
   *  - `maxTime` only: a deadline — "reach it within N seconds".
   *  - `minTime` only: a lockout — "not before N seconds" (forces a longer route).
   *  - both: a time band the run must hit.
   * Undefined bounds impose no limit on that side; both undefined = any time.
   * Unlike the speed window (an instantaneous, per-ball property gated by
   * `goalState`), time is a global run property, so it is checked separately
   * (`goalTimeOk`) and does not affect the goal's speed-feedback colour.
   */
  maxTime?: number
  minTime?: number
  /**
   * Restrict which ball(s) may clear this goal, by ball id. When set (non-empty),
   * only a listed ball satisfies the goal — other balls passing through are
   * ignored. Undefined or empty = any ball clears it (the default, and bit-
   * invariant with stages authored before this field). Lets a multi-ball stage
   * require a *specific* ball (or several) to reach the goal.
   */
  targetBalls?: string[]
}

/**
 * Hazard trigger region (axis-aligned rectangle). Touching it ends the run as a
 * failure — it is a pass-through trigger, not a solid (it does not deflect the
 * ball). Forces the player to route the trajectory around it.
 */
export interface Hazard {
  id: string
  type: 'hazard'
  position: Vec2
  half: Vec2
}

/**
 * Waypoint trigger region (axis-aligned rectangle). An ordered must-pass gate:
 * the ball has to pass through every waypoint — in order — before any goal
 * counts as a clear. Pass-through (no collision response). Use to author
 * trajectory puzzles ("通過してからゴール"): the player must shape the path,
 * not merely reach the goal.
 */
export interface Waypoint {
  id: string
  type: 'waypoint'
  position: Vec2
  half: Vec2
  /**
   * Pass order (ascending). Lower must be passed first. When omitted, the
   * body's position in the `statics` array is used as the order.
   */
  order?: number
}

/**
 * Point attractor: a fixed source of a central (inverse-square) force, like a
 * planet or star, read by `attractorGen` in `forces.ts`. Give a ball a tangential
 * initial velocity and it orbits; the acceleration always points at the centre
 * (向心加速度). Two ways to tame the r → 0 singularity:
 *
 *  - **`surfaceRadius` (preferred): the star has a solid surface.** The force is
 *    the *exact* inverse square F = -gm·m·r / |r|³ (r = ball − attractor), and a
 *    ball reaching within `surfaceRadius` crashes — the run fails (`step` does a
 *    swept test so a fast ball can't tunnel through). Staying outside the surface
 *    keeps the force bounded (≤ gm·m/R²), and because the law is the *true* 1/r²
 *    (not softened) the orbits close — Bertrand's theorem — instead of slowly
 *    precessing into a rosette ("flower petals").
 *  - **`softening` (legacy): a pure field source with no surface.** The force is
 *    F = -gm·m·r / (|r|² + softening²)^1.5, capped near the centre by the
 *    softening length so it stays finite. Used when `surfaceRadius` is unset.
 *    Note the softened potential is not exactly 1/r, so such orbits precess
 *    slightly even with a perfect integrator.
 */
export interface Attractor {
  id: string
  type: 'attractor'
  /** Fixed position of the attractor. */
  position: Vec2
  /** Standard gravitational parameter gm = G·M (m³/s²); larger ⇒ stronger pull. */
  gm: number
  /**
   * Solid surface radius R (m). When set, the force is the exact inverse square
   * (no softening) and a ball reaching within R crashes the run. Closed orbits.
   */
  surfaceRadius?: number
  /** Legacy softening length (m), capping the force near the centre. Used only
   *  when `surfaceRadius` is unset. Default 0. */
  softening?: number
}

/**
 * Fluid zone: a rectangular region (water/oil pool) that bodies pass through but
 * which exerts two forces while a body is submerged — read by `fluidGen` in
 * `forces.ts`, not a solid surface:
 *  - **Buoyancy** F_up = density·V_displaced·g, upward (Archimedes: the weight of
 *    the displaced fluid). V_displaced is the part of the ball's sphere volume
 *    (4/3)πr³ inside the fluid — the full sphere when submerged, a spherical cap
 *    while straddling the surface (so there is no full-buoyancy jump that makes a
 *    float oscillate). A body floats when this exceeds its weight m·g (deep:
 *    m < density·(4/3)πr³) and sinks otherwise — the float/sink threshold is set
 *    by mass.
 *  - **Linear drag** F = -drag·v, opposing motion inside the fluid, which gives a
 *    terminal rise/sink speed and damps bobbing at the surface.
 * Buoyancy is the exact negative gradient of `buoyancyPotentialEnergy`, so the
 * conservative part conserves KE + PE and the drag dissipates to heat. No zones ⇒
 * zero force, so other stages are unchanged.
 */
export interface FluidZone {
  id: string
  type: 'fluid'
  position: Vec2
  half: Vec2
  /** Fluid density ρ (kg/m³). Buoyancy = ρ·V_displaced·g upward while submerged. */
  density: number
  /** Linear drag coefficient inside the fluid (N·s/m): F = -drag·v. */
  drag: number
}

/** Time-modulation waveform for a field zone: a smooth sine or a hard ±1 square. */
export type FieldWaveform = 'sine' | 'square'

/**
 * Time-modulation of a `FieldZone`'s field. The zone's electric and magnetic
 * amplitudes are scaled by a common multiplier m(t) ∈ [−1, 1]:
 *   θ = 2π·frequency·t + phase, and m = sin θ (sine) or sign(sin θ) (square).
 * Because the multiplier swings through zero and reverses sign, the field
 * periodically flips direction — exactly what a cyclotron's accelerating gap
 * needs (the E field reverses each half-period to re-accelerate the returning
 * particle). `phase` sets the initial offset so the field can be synchronised to
 * the particle's arrival. Time is the deterministic `World.time`, so a modulated
 * field stays reproducible. Absent ⇒ a constant (DC) field, m ≡ 1.
 */
export interface FieldOscillation {
  /** Sine (smooth) or square (hard ±1) modulation. */
  waveform: FieldWaveform
  /** Oscillation frequency in cycles per second of simulated time (Hz). */
  frequency: number
  /** Initial phase offset (radians). */
  phase: number
}

/**
 * Field zone: a rectangular region carrying its own uniform electric and/or
 * magnetic field — an authored static like a `FluidZone`, not a player lever.
 * While a ball's centre is inside the rectangle it feels the zone's field on top
 * of the world's global `params.electricField` / `magneticField`:
 *  - **electric** F = q·E (a charged analogue of gravity, read by `electricFieldAt`),
 *  - **magnetic** the Lorentz force q·(v × B_z) — integrated as an exact velocity
 *    rotation in `step` via `magneticFieldAt`, so it curves the path without doing
 *    work (cyclotron motion).
 * With an `oscillation` the zone's E and B are scaled together by m(t) ∈ [−1, 1]
 * (so they can reverse in time). Several zones let one author a cyclotron: two
 * constant-B "dee" zones to curve the particle and a thin oscillating-E gap zone
 * to accelerate it on every crossing. Membership is by ball centre (like the
 * in-fluid drag). No zones ⇒ the effective field is exactly the global one, so
 * every existing stage is bit-identical.
 */
export interface FieldZone {
  id: string
  type: 'field'
  position: Vec2
  half: Vec2
  /** Electric-field amplitude vector E (V/m, toy units); force q·E. Optional. */
  electricField?: Vec2
  /** Magnetic-field amplitude B_z (T, toy units; +out of screen). Optional. */
  magneticField?: number
  /** Optional time-modulation scaling E and B by a common m(t). Absent = constant. */
  oscillation?: FieldOscillation
}

/**
 * Point charge: a fixed source of an electrostatic (Coulomb) force, like a pinned
 * charged particle, read by `coulombGen` in `forces.ts`. The force on a ball
 * carrying charge q_ball *repels* when the two charges share a sign (force points
 * away from the source) and *attracts* when they differ (toward it), falling off
 * as 1/|r|² with r = ball − source. Like the attractor, two ways tame the r → 0
 * singularity:
 *
 *  - **`surfaceRadius` (preferred): the charge has a solid surface.** The force is
 *    the *exact* inverse square F = kₑ·q_ball·q·r / |r|³, and a ball reaching
 *    within `surfaceRadius` crashes — the run fails (`step` does a swept test so a
 *    fast ball can't tunnel through). Staying outside keeps the force bounded
 *    (≤ kₑ·|q_ball·q|/R²). Repelled balls never reach it; an attracted (opposite
 *    sign) ball plunges in and crashes.
 *  - **`softening` (legacy): a pure field source with no surface.** The force is
 *    F = kₑ·q_ball·q·r / (|r|² + softening²)^1.5, capped near the centre so it
 *    stays finite. Used when `surfaceRadius` is unset.
 *
 * A neutral ball (charge 0/undefined) feels nothing.
 */
export interface Charge {
  id: string
  type: 'charge'
  /** Fixed position of the charge. */
  position: Vec2
  /** Source charge q (signed); same sign as the ball repels, opposite attracts. */
  q: number
  /**
   * Solid surface radius R (m). When set, the force is the exact inverse square
   * (no softening) and a ball reaching within R crashes the run.
   */
  surfaceRadius?: number
  /** Legacy softening length (m) that caps the force near the centre. Used only
   *  when `surfaceRadius` is unset. Default 0. */
  softening?: number
}

/**
 * Static circular-arc surface: a smooth curved ramp / bowl / bump, defined by a
 * centre, a radius and an angular span [startAngle, endAngle] (radians, swept CCW,
 * in the world frame where +y is up). Unlike a straight `Slope` segment, an arc
 * redirects a ball's velocity *gradually* along its curve — so a concave arc made
 * tangent to a floor and a slope rounds their sharp corner into a smooth launch
 * ramp (the velocity rotates instead of losing its into-the-surface component at a
 * kink). `concave` chooses which side is solid:
 *  - **convex** (`concave` false/omitted): the solid is the disc; the ball rides
 *    the *outside* of the arc (a hill / bump). The contact normal points radially
 *    outward (centre → ball). Assumes the ball stays outside, like the engine's
 *    other one-sided surfaces.
 *  - **concave** (`concave: true`): the solid is everything *outside* the circle;
 *    the ball rides the *inside* (a bowl / half-pipe / a floor↔slope fillet). The
 *    contact normal points radially inward (ball → centre).
 * The surface exists only along the drawn arc: a contact counts only when the
 * ball's direction from the centre lies within the angular span (past an endpoint
 * there is no contact — a tangent floor/slope, if present, takes over). Collision
 * is analytic (circle vs circle + an angular gate) — exact and cheap. Read by
 * `circleVsArc` in `collision.ts`; no arcs ⇒ no effect, so other stages are
 * unchanged.
 */
/** A wall's four axis-aligned edges (used as an arc's tangent direction). */
export type WallEdge = 'top' | 'bottom' | 'left' | 'right'
/** A wall's four corners (a pinned contact point for an arc connection). */
export type WallCorner = 'tl' | 'tr' | 'bl' | 'br'

/**
 * **Editor-only authoring metadata** describing how one end of an arc attaches to
 * a wall or slope so it stays *tangent* (no step / kink) to that surface. The
 * physics engine never reads this — the editor re-solves the arc's
 * centre/radius/angles from it whenever the host (or the arc's free end) moves
 * (`resolveArcConnections`). Optional/absent ⇒ a plain authored arc, unchanged.
 */
export interface ArcConnection {
  /** Id of the host wall or slope this arc end is tangent to. */
  host: string
  /** Which host edge gives the tangent direction (a wall edge, or the slope
   *  segment itself). */
  edge: WallEdge | 'slope'
  /** Pinned contact vertex: a wall corner or a slope endpoint. Omitted ⇒ the
   *  contact slides along the edge (a tangent fillet) instead of being pinned. */
  pin?: WallCorner | 'a' | 'b'
}

export interface Arc {
  id: string
  type: 'arc'
  /** Centre of the circle the arc lies on. */
  position: Vec2
  /** Radius of the arc (m). */
  radius: number
  /** Start angle of the solid arc (radians, CCW from +x). */
  startAngle: number
  /** End angle (radians). The arc is swept CCW from `startAngle` to `endAngle`;
   *  a zero / ≥2π span is treated as a full circle. */
  endAngle: number
  /** Solid side: omitted/false = convex (ride the outside), true = concave (ride
   *  the inside). */
  concave?: boolean
  /** Editor-only tangent connections (engine ignores). `a` = the `startAngle`
   *  endpoint, `b` = the `endAngle` endpoint. See `ArcConnection`. */
  connect?: { a?: ArcConnection; b?: ArcConnection }
}

export type StaticBody =
  | Wall
  | Slope
  | Goal
  | Hazard
  | Waypoint
  | Attractor
  | FluidZone
  | Charge
  | Arc
  | FieldZone
export type Body = Ball | StaticBody

/**
 * One endpoint of a spring/rope: attached to a ball (by id) or pinned to a fixed
 * world anchor point. An anchor absorbs the reaction force without moving.
 *
 * `at` (body ends only) offsets the attachment from the body's `position` in the
 * body frame. Bodies are translation-only, so this offset is constant — the
 * attachment point is simply `position + at`. It lets a spring/rope tie to a
 * polygon body's vertex or edge midpoint instead of its centroid. Omitted = attach
 * at the centre (the original behaviour, so existing data is unchanged).
 */
export type SpringEnd = { body: string; at?: Vec2 } | { anchor: Vec2 }

/**
 * A spring / connector between two endpoints (ball↔ball or ball↔anchor). It is
 * neither a ball nor a static body — springs live in `World.springs`. Applies a
 * Hooke force F = k·(length − restLength) that pulls the ends together when
 * stretched and pushes them apart when compressed, plus optional linear damping
 * along its axis. The force is added to each ball's net field force in `step`
 * (display-safe: it only contributes to motion through the normal force sum, so
 * determinism is preserved). Stores elastic PE ½·k·(length − restLength)².
 */
export interface Spring {
  id: string
  type: 'spring'
  a: SpringEnd
  b: SpringEnd
  /** Spring constant k (N/m). */
  k: number
  /** Natural (unstretched) length (m). */
  restLength: number
  /** Optional linear damping coefficient c (N·s/m) along the spring axis. */
  damping?: number
  /**
   * Authoring flag: when true the player may **not** slide this spring's anchor along
   * its axis to change the stretch (the "伸び s" lever) — the anchor position is fixed
   * by the author. The spring constant k is unaffected. Editor metadata only; the
   * engine ignores it (it never moves anchors), so physics/determinism are unchanged.
   * Omitted = movable (the original behaviour, so existing data is unchanged).
   */
  lockStretch?: boolean
}

/**
 * A point a rope routes over (a pulley). Either a **fixed** world point (a pinned,
 * frictionless pulley — only redirects the tension, no mechanical advantage) or a
 * **movable** pulley given by a ball id: the ball *is* the pulley and carries its
 * own weight, so the rope's two strands share the load and the ball is supported by
 * twice the tension (a 2:1 mechanical advantage — "trade force for distance"). A
 * bare `Vec2` is fixed (so existing pulley data is unchanged); `{ body }` is movable.
 */
export type RopePoint = Vec2 | { body: string }

/**
 * A rope / inextensible connector between two endpoints (ball↔ball or ball↔anchor),
 * reusing `SpringEnd`. Unlike a spring, a rope is an *ideal constraint*, not a
 * penalty force: it transmits **tension only** and **cannot stretch past its
 * length**. When the endpoint separation exceeds `length` (taut) it is pulled back
 * to exactly `length` by a hard position+velocity projection (`resolveRopes` in
 * `collision.ts`), inverse-mass weighted (anchors absorb the reaction, like
 * springs). When the separation is below `length` (slack) it does nothing, so a
 * tethered ball falls/swings freely — giving pendulums and projectile-then-catch
 * motion. An ideal rope does no work, so it stores **no** potential energy and the
 * KE+PE budget stays closed (a taut pendulum conserves energy exactly). Ropes live
 * in `World.ropes`. Display-only: the tension is recorded as an `AppliedForce` of
 * kind 'tension' for the free-body diagram (magnitude = constraint impulse / dt).
 */
export interface Rope {
  id: string
  type: 'rope'
  a: SpringEnd
  b: SpringEnd
  /** Natural length L (m): the rope is inextensible at this length (can't exceed it). */
  length: number
  /**
   * Rigid rod (a fixed-length joint): when true the constraint becomes
   * *bidirectional* — it also resists *compression*, holding its two endpoints at
   * exactly `length` instead of only preventing them from separating past it. Unlike
   * a rope (tension-only, goes slack when the ends close), a rigid rod transmits both
   * tension and compression and never sags — a stiff bar/strut between a body and an
   * anchor, or between two bodies. Absent/false = an ordinary (tension-only) rope, so
   * existing data is unchanged. Direct connectors only (pulleys stay tension-only).
   * Reuses the whole rope pipeline: the same `resolveRopes` solver (with the slack /
   * push-only gates lifted — see `solveRope`), the same length override lever, and
   * the same 'tension' free-body arrow (whose vector is the true axial force and may
   * point either way along the rod).
   */
  rigid?: boolean
  /**
   * Fixed pulley points the rope routes over, in order from end `a` to end `b`
   * (so `pulleys[0]` is nearest `a` and the last is nearest `b`). Absent/empty =
   * a direct two-point rope. With pulleys the rope's path is
   * a → pulleys[0] → … → pulleys[n] → b, and the inextensible constraint is on the
   * **total path length** (Σ of every segment ≤ `length`). A *fixed* (Vec2) pulley
   * only redirects the tension — the same tension pulls each ball toward it, no
   * mechanical advantage (an Atwood machine when both ends are balls). A *movable*
   * pulley (`{ body }`) is a ball that carries the load: its two adjacent strands
   * both pull it, so it feels ≈2× the rope tension and rises at half the speed of
   * the hauled end — a 2:1 mechanical advantage. Display-only sag/route in the
   * renderer.
   */
  pulleys?: RopePoint[]
  /**
   * If set, the rope is *breakable*: once the tension exceeds this many newtons it
   * snaps and becomes inert for the rest of the run. Undefined = unbreakable.
   */
  breakTension?: number
  /**
   * Runtime flag: latched true once a breakable rope has snapped (set by `step`).
   * Never authored in stage data; each `build()` starts unbroken.
   */
  broken?: boolean
}

/**
 * A constant-force device ("定力装置"): a tether attached to **one** body that pulls
 * it with a fixed force vector — a constant magnitude in a constant direction,
 * independent of the body's position, velocity, or mass. The mental model is a
 * string pulled with a steady force. Because the force (not the acceleration) is
 * fixed, the resulting acceleration a = F/m depends on the body's mass — the whole
 * point for F = ma experiments, contrasting with mass-independent gravity.
 *
 * Lives in `World.constantForces` (parallel to springs/ropes). It is neither a ball
 * nor a static body. The force is added to the target ball's net field force in
 * `step` and recorded as an `AppliedForce` of kind 'constantForce' for the
 * free-body diagram. Conservative (U = −F·r), so KE+PE stays closed.
 *
 * `lockMagnitude` / `lockDirection` are **authoring** flags: per scene the author
 * decides whether the player may edit the force's magnitude and/or direction. They
 * gate the in-game lever directly (independent of the player's acquired abilities —
 * "ユーザーの能力ではなく"); the engine ignores them.
 */
export interface ConstantForce {
  id: string
  type: 'constantForce'
  /** Id of the ball this device pulls. */
  body: string
  /** The constant force vector (N): its length is the magnitude, its angle the direction. */
  force: Vec2
  /** Authoring flag: when true the player may not edit the force magnitude. */
  lockMagnitude?: boolean
  /** Authoring flag: when true the player may not edit the force direction. */
  lockDirection?: boolean
}

/** Why a run ended in failure (terminal). */
export type FailReason = 'hazard'

export interface World {
  params: WorldParams
  balls: Ball[]
  statics: StaticBody[]
  /** Whether any ball currently satisfies a goal (overlap + arrival speed). */
  reachedGoal: boolean
  /**
   * Ids of waypoints passed so far, in the order they were passed (latched).
   * The goal stays locked until this covers every waypoint. Absent = none yet.
   */
  reachedWaypoints?: string[]
  /**
   * Latched once a ball touches a hazard: the run has failed terminally. Stays
   * true for the rest of the run (callers stop stepping). Absent/false = ok.
   */
  failed?: boolean
  /** Why the run failed (set alongside `failed`). */
  failReason?: FailReason
  /** Spring/connector forces between bodies and anchors (absent = none). */
  springs?: Spring[]
  /** Rope/inextensible constraints between bodies and anchors (absent = none). */
  ropes?: Rope[]
  /** Constant-force tethers ("定力装置") pulling individual bodies (absent = none). */
  constantForces?: ConstantForce[]
  /** Accumulated simulated time in seconds. */
  time: number
}

/** Gravitational acceleration for 1G, in m/s². */
export const G = 9.8

/** Fixed simulation timestep (requirement §13). */
export const FIXED_DT = 1 / 60
