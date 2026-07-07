import {
  angleInArc,
  ballInHazard,
  ballInWaypoint,
  bodyEdgeOffset,
  bodyVsBody,
  circleVsArc,
  circleVsSlope,
  circleVsWall,
  combineFriction,
  goalAcceptsBall,
  goalState,
  goalTimeOk,
  orderedWaypoints,
  polygonVsArc,
  polygonVsSlope,
  polygonVsWall,
  resolveArcContacts,
  resolveBallPair,
  resolveContactVelocity,
  resolvePenetration,
  resolveRopes,
  RESTITUTION_SPEED_THRESHOLD,
  settleBodyPair,
  settleStaticContact,
  type Contact,
} from './collision'
import {
  attractorGen,
  buoyancyForce,
  coulombGen,
  dragGen,
  fluidDragForce,
  gravityGen,
  magneticFieldAt,
  magneticForce,
  netFieldForce,
  springForceEntries,
  springForcesByBall,
  uniformElectricGen,
} from './forces'
import {
  FIXED_DT,
  type Arc,
  type Ball,
  type StaticBody,
  type Wall,
  type World,
  type WorldParams,
} from './types'
import { add, clone, dot, length, scale, sub, vec, type Vec2 } from './vec'

/** Skin distance (m) for detecting resting contact in the pre-move velocity pass. */
const CONTACT_SKIN = 0.02

/** Gauss–Seidel sweeps used to settle resting body stacks once a polygon body exists
 *  (see the loop in `step`). Enough to propagate a floor's support up a small stack so
 *  it reads as horizontal motion; a couple of bodies converge well within this. */
const SETTLE_ITERATIONS = 4

export const DEFAULT_PARAMS: WorldParams = {
  gravityG: 1,
  gravityEnabled: true,
  friction: 0,
}

/** Deep-clone a ball so a step never mutates the caller's snapshot unexpectedly. */
export function cloneBall(b: Ball): Ball {
  return {
    ...b,
    position: clone(b.position),
    velocity: clone(b.velocity),
    acceleration: clone(b.acceleration),
    gravityForce: clone(b.gravityForce),
    frictionForce: clone(b.frictionForce),
    ...(b.shape ? { shape: b.shape.map(clone) } : {}),
    appliedForces: b.appliedForces.map((f) => ({
      kind: f.kind,
      vector: clone(f.vector),
      ...(f.at ? { at: clone(f.at) } : {}),
    })),
  }
}

/** A wall corner counts as "filled" (internal, not an exposed convex corner) when
 *  an arc's curve passes through it. Within `1e-2` tolerance the corner lies on the
 *  arc circle and within its span — i.e. a tangent arc continues the surface there. */
const ARC_CORNER_TOL = 1e-2

function wallCornerFilledByArc(corner: Vec2, arcs: Arc[]): boolean {
  for (const arc of arcs) {
    const d = sub(corner, arc.position)
    if (Math.abs(length(d) - arc.radius) > ARC_CORNER_TOL) continue
    if (angleInArc(Math.atan2(d.y, d.x), arc.startAngle, arc.endAngle)) return true
  }
  return false
}

/** cos of the largest angle at which an arc's support normal still counts as
 *  "parallel" to a wall's contact normal (≈26°). Within this, the arc is tangent to
 *  the wall at the junction and owns the smooth surface there. */
const ARC_WALL_PARALLEL = 0.9
/** Band (m) for "the ball is riding the arc" when testing a wall-face junction —
 *  matches the arc solver's own contact skin. */
const ARC_JUNCTION_SKIN = 0.02

/** A flat *face* contact (a wall face or a slope segment) is shadowed (spurious)
 *  when the ball is simultaneously riding a tangent arc whose outward support normal
 *  is nearly parallel to that face's contact normal. There the arc is tangent to the
 *  face and already provides that support smoothly via resolveArcContacts (an
 *  energy-conserving distance constraint). Without suppressing the flat face, its
 *  pre-move pass mistakes the ball's legitimate tangential velocity along the curve
 *  for an inward impact and kicks it off just before it reaches the tangent point —
 *  e.g. a ball climbing a quarter-pipe onto a vertical wall is thrown off diagonally
 *  instead of continuing straight up, and a ball coasting back down a concave ramp
 *  onto the flat slope it joins is flung upward into a projectile hop at the junction.
 *  The arc's angular span ends at the tangent point, so once the ball passes the
 *  junction the arc no longer detects and the flat face takes over as the real
 *  surface. Empty `arcs` ⇒ never suppresses (arc-free worlds bit-unchanged). */
function faceShadowedByArc(ball: Ball, faceNormal: Vec2, arcs: Arc[]): boolean {
  for (const arc of arcs) {
    const c = circleVsArc(ball, arc, ARC_JUNCTION_SKIN)
    if (c && dot(c.normal, faceNormal) > ARC_WALL_PARALLEL) return true
  }
  return false
}

/** Detect a contact between a ball and a static body (skin enlarges the radius).
 *  A shattered breakable wall no longer collides (pass-through). Arcs are *not*
 *  handled here — they are one-sided distance constraints resolved by
 *  resolveArcContacts (energy-conserving, like ropes), not by the projecting
 *  pre-move/penetration passes that would bleed energy on a curve.
 *
 *  `arcs` lets a flat-face contact be suppressed where a tangent arc owns the surface:
 *  (a) a wall *corner* an arc passes through is an internal vertex of the combined
 *  smooth surface (arc + wall face), not an exposed convex corner — without this a
 *  ball sliding off the arc onto the wall slams into the box's corner (a spurious
 *  diagonal normal) and is kicked up; and (b) a *flat face* (a wall face OR a slope
 *  segment) a tangent arc shadows (the ball is riding the arc with a parallel support
 *  normal) — without this the flat face's pre-move pass mistakes the ball's tangential
 *  velocity for an impact and throws it off (a quarter-pipe onto a vertical wall, or a
 *  concave ramp coasting back onto the flat slope it joins). See the two helpers. Empty
 *  `arcs` ⇒ identical to the old behaviour, so arc-free worlds are bit-unchanged. */
function detect(ball: Ball, s: StaticBody, skin: number, arcs: Arc[]): Contact | null {
  // Convex polygon bodies collide via SAT (wall / slope only for now). Circles
  // keep the exact original path below, so shape-free worlds are bit-identical.
  if (ball.shape) {
    if (s.type === 'wall') return s.broken ? null : polygonVsWall(ball, s, skin)
    if (s.type === 'slope') return polygonVsSlope(ball, s, skin)
    // Arcs are resolved here for polygons (the energy-conserving resolveArcContacts
    // is circle-only and skips shape bodies); circles still return null and ride the
    // arc solver, so arc-using stages with circle balls are bit-identical.
    if (s.type === 'arc') return polygonVsArc(ball, s, skin)
    return null
  }
  if (s.type === 'wall') {
    if (s.broken) return null
    const c = circleVsWall(ball, s, skin)
    if (!c || arcs.length === 0) return c
    // Closest feature is a corner ⟺ the ball centre is outside both slabs.
    const min = sub(s.position, s.half)
    const max = add(s.position, s.half)
    const outX = ball.position.x < min.x || ball.position.x > max.x
    const outY = ball.position.y < min.y || ball.position.y > max.y
    if (outX && outY) {
      const corner = vec(ball.position.x < min.x ? min.x : max.x, ball.position.y < min.y ? min.y : max.y)
      if (wallCornerFilledByArc(corner, arcs)) return null
    }
    // Wall *face* tangent-shadowed by an arc the ball is riding ⇒ suppress.
    if (faceShadowedByArc(ball, c.normal, arcs)) return null
    return c
  }
  if (s.type === 'slope') {
    const c = circleVsSlope(ball, s, skin)
    if (!c || arcs.length === 0) return c
    // A slope face a tangent arc shadows (the ball is riding the arc down onto the
    // flat slope it joins) is suppressed the same way a wall face is — otherwise the
    // slope's pre-move pass reads the ball's downhill-along-the-curve velocity as an
    // impact and hops it off the junction (arc→slope re-entry bounce). The arc's span
    // ends at the tangent point, so the slope resumes as the real surface past it.
    if (faceShadowedByArc(ball, c.normal, arcs)) return null
    return c
  }
  return null
}

/**
 * Rotate a velocity by the cyclotron angle of a uniform magnetic field B_z over
 * one step. The Lorentz force q·(v × B) turns the velocity without changing its
 * magnitude, so the exact update is a rotation by φ = (q·B_z/m)·dt. Doing this as
 * a rotation (rather than a force kick) keeps |v| — and therefore the kinetic
 * energy — constant to machine precision; an explicit Euler kick would instead
 * grow |v|² by a factor (1 + φ²) every step and spiral the orbit outward.
 */
function rotateByMagneticField(v: Vec2, charge: number, Bz: number, mass: number, dt: number): Vec2 {
  const phi = (charge * Bz * dt) / mass
  const c = Math.cos(phi)
  const s = Math.sin(phi)
  return vec(v.x * c + v.y * s, -v.x * s + v.y * c)
}

/**
 * Does the swept segment p0 → p1 pass within `radius` of centre `c`? Used for the
 * attractor's solid surface: a continuous (swept) test so a fast ball can't tunnel
 * straight through the star in a single step and miss the crash.
 */
function segmentHitsCircle(p0: Vec2, p1: Vec2, c: Vec2, radius: number): boolean {
  const d = sub(p1, p0)
  const len2 = dot(d, d)
  let t = 0
  if (len2 > 1e-12) t = Math.max(0, Math.min(1, dot(sub(c, p0), d) / len2))
  const closest = add(p0, scale(d, t)) // nearest point on the segment to c
  const diff = sub(c, closest)
  return dot(diff, diff) <= radius * radius
}

/**
 * Resolve a breakable wall on contact: if the ball is driving into it (a genuine
 * inward impact, not resting/sliding) with kinetic energy ≥ `breakEnergy`, the
 * wall shatters and `true` is returned so the caller skips the collision
 * response (the ball passes through). The impact gate reuses the bounce
 * threshold so a wall is never broken by mere settling; the magnitude uses the
 * ball's total KE (½m|v|²) so it matches the energy the player observes.
 * Returns false for ordinary or already-broken walls.
 */
function breakOnImpact(ball: Ball, wall: Wall, normal: Vec2): boolean {
  if (wall.breakEnergy == null || wall.broken) return false
  const inwardSpeed = -dot(ball.velocity, normal)
  if (inwardSpeed <= RESTITUTION_SPEED_THRESHOLD) return false
  const ke = 0.5 * ball.mass * dot(ball.velocity, ball.velocity)
  if (ke < wall.breakEnergy) return false
  wall.broken = true
  return true
}

/**
 * Advance the world by exactly one fixed timestep. Mutates `world` in place and
 * returns it. Deterministic: same input world + params ⇒ same output.
 *
 * Order per ball (the key to a creep-free static friction):
 *   1. apply the net field force (gravity + drag + …) to velocity
 *   2. velocity-level contact response at the CURRENT position (support +
 *      static/kinetic friction) — so a held ball ends the step with zero velocity
 *   3. integrate position with the resolved velocity (no drift when held)
 *   4. position-level penetration correction + restitution (handles impacts)
 *   5. record net acceleration from the whole step's velocity change
 */
export function step(world: World, dt: number = FIXED_DT): World {
  const friction = world.params.friction // kinetic μ′
  // Static μ: the scene's separate static-friction coefficient. When the author
  // didn't set one it equals the kinetic value, so the two regimes coincide and
  // existing stages stay bit-identical.
  const staticFriction = world.params.staticFriction ?? friction
  // Spring forces, computed once from the pre-step snapshot so every spring uses
  // a consistent state (and so the result is order-independent / deterministic).
  // `springForce` is the per-ball sum (drives the motion); `springEntries` is the
  // per-spring split, recorded so the free-body diagram draws one arrow per spring.
  const springForce = springForcesByBall(world)
  const springEntries = springForceEntries(world)

  // Snapshot start-of-step positions for the constraint solvers (ropes and arc
  // surfaces), which resolve their velocity constraints at the pre-integration
  // geometry — this is what keeps a pendulum's / a half-pipe's energy (see
  // resolveRopes / resolveArcContacts). Built only when something needs it, so
  // worlds with neither are bit-identical.
  // Arc surfaces, listed once: used both to suppress wall-corner kicks at tangent
  // arc junctions (see `detect`) and to decide whether the pre-step snapshot is
  // needed. Empty for arc-free worlds, so they stay bit-identical.
  const arcs = world.statics.filter((s): s is Arc => s.type === 'arc')
  const needPre = (world.ropes != null && world.ropes.length > 0) || arcs.length > 0
  const stepPre = needPre
    ? new Map(world.balls.map((b) => [b.id, clone(b.position)] as const))
    : null
  // Per-ball field acceleration and start-of-step velocity, kept only when arcs exist:
  // the arc contact resolver fixes a coasting ball's speed from the start-of-step kinetic
  // energy plus the field work a·(C−P0), which keeps a frictionless curve exactly energy-
  // conserving (no drift). Null ⇒ arc-free, bit-identical.
  const arcFieldAccel = arcs.length > 0 ? new Map<string, Vec2>() : null
  const arcPreVel = arcs.length > 0
    ? new Map(world.balls.map((b) => [b.id, clone(b.velocity)] as const))
    : null

  for (const ball of world.balls) {
    const vStart: Vec2 = clone(ball.velocity)
    const pStart: Vec2 = clone(ball.position) // for the swept attractor-surface crash test
    // Net field/volume force this step (gravity + drag + springs + future
    // generators), excluding contact forces. Divide by mass for the pre-contact
    // accel; springs feed it too so the normal force responds to spring loads.
    const sf = springForce.get(ball.id) ?? vec(0, 0)
    const appliedAccel = scale(add(netFieldForce(ball, world), sf), 1 / ball.mass)
    arcFieldAccel?.set(ball.id, appliedAccel) // for the arc resolver's half-kick split
    ball.gravityForce = gravityGen(ball, world) // F = m·g, recorded for the force scope
    ball.frictionForce = vec(0, 0)
    ball.frictionRegime = 'none'

    // Reset the free-body force list and record the field forces. Contact forces
    // (normal/friction/ball–ball) are pushed below as they are resolved.
    ball.appliedForces = [{ kind: 'gravity', vector: clone(ball.gravityForce) }]
    const drag = dragGen(ball, world)
    if (drag.x !== 0 || drag.y !== 0) ball.appliedForces.push({ kind: 'drag', vector: drag })
    // One free-body arrow per spring attached to this ball (not the summed force),
    // each gripping its own attachment point.
    for (const e of springEntries.get(ball.id) ?? []) {
      if (e.force.x === 0 && e.force.y === 0) continue
      ball.appliedForces.push({ kind: 'spring', vector: clone(e.force), ...(e.at ? { at: clone(e.at) } : {}) })
    }
    const attractor = attractorGen(ball, world)
    if (attractor.x !== 0 || attractor.y !== 0)
      ball.appliedForces.push({ kind: 'attractor', vector: attractor })
    const buoyancy = buoyancyForce(ball, world)
    if (buoyancy.x !== 0 || buoyancy.y !== 0)
      ball.appliedForces.push({ kind: 'buoyancy', vector: buoyancy })
    const fluidDrag = fluidDragForce(ball, world)
    if (fluidDrag.x !== 0 || fluidDrag.y !== 0)
      ball.appliedForces.push({ kind: 'drag', vector: fluidDrag })
    const coulomb = coulombGen(ball, world)
    if (coulomb.x !== 0 || coulomb.y !== 0)
      ball.appliedForces.push({ kind: 'coulomb', vector: coulomb })
    const electric = uniformElectricGen(ball, world)
    if (electric.x !== 0 || electric.y !== 0)
      ball.appliedForces.push({ kind: 'electric', vector: electric })
    // Lorentz force (display only; integrated below as a rotation, not a kick).
    const magnetic = magneticForce(ball, world)
    if (magnetic.x !== 0 || magnetic.y !== 0)
      ball.appliedForces.push({ kind: 'magnetic', vector: magnetic })
    // Constant-force tether(s): each a fixed pull (already summed into appliedAccel
    // via netFieldForce). Record one free-body arrow per device, gripping the body
    // surface in that device's own pull direction — the polygon outline, not the
    // bounding circle (for a circle this is exactly r·F̂; `at` is display-only).
    for (const cf of world.constantForces ?? []) {
      if (cf.body !== ball.id) continue
      if (cf.force.x === 0 && cf.force.y === 0) continue
      const at = bodyEdgeOffset(ball, cf.force)
      ball.appliedForces.push({ kind: 'constantForce', vector: clone(cf.force), at })
    }

    // 1. Apply the net field force to velocity. A uniform magnetic field is
    //    integrated as an exact rotation (energy-conserving) rather than a force
    //    kick: the Lorentz force does no work, but explicit Euler on it would
    //    pump energy in (the orbit would spiral). Split the non-magnetic kick in
    //    half around the rotation (Boris pusher) so |v| is preserved exactly.
    // Effective B_z at the ball: the global field plus any field zone it is inside
    // (time-modulated). Reduces to params.magneticField with no zones, so
    // zone-free worlds are bit-identical. Read at the pre-move position and
    // pre-increment time, so it stays deterministic.
    const Bz = magneticFieldAt(world, ball.position, world.time)
    const q = ball.charge ?? 0
    if (Bz !== 0 && q !== 0) {
      const half = scale(appliedAccel, dt / 2)
      const vRot = rotateByMagneticField(add(ball.velocity, half), q, Bz, ball.mass, dt)
      ball.velocity = add(vRot, half)
    } else {
      // No magnetic field: bit-identical to the original integrator.
      ball.velocity = add(ball.velocity, scale(appliedAccel, dt))
    }

    // 2. Velocity-level contact response (resting/sliding) before moving.
    //    A breakable wall hit hard enough shatters instead of responding.
    //    The applied (field) accel sets the normal force used by friction, so
    //    any field force into the surface — not just gravity — counts.
    // Effective friction for this body against static surfaces: its own material μ
    // combined (geometric mean) with the surface μ, which defaults to the scene
    // value — computed for the kinetic and static coefficients alike. A body with
    // no per-body friction collapses to the scene coefficients exactly, so existing
    // stages stay bit-identical (and when static = kinetic both are equal).
    const ballKinetic =
      ball.friction === undefined ? friction : combineFriction(ball.friction, friction)
    const ballStatic =
      ball.friction === undefined ? staticFriction : combineFriction(ball.friction, staticFriction)
    for (const s of world.statics) {
      const c = detect(ball, s, CONTACT_SKIN, arcs)
      if (!c) continue
      if (s.type === 'wall' && breakOnImpact(ball, s, c.normal)) continue
      resolveContactVelocity(ball, c.normal, c.penetration, appliedAccel, ballStatic, ballKinetic, dt)
    }

    // 3. Integrate position with the resolved velocity.
    ball.position = add(ball.position, scale(ball.velocity, dt))

    // 4. Penetration correction + impact restitution (same break rule, so a
    //    fast ball that penetrated this frame breaks just like one caught above).
    for (const s of world.statics) {
      const c = detect(ball, s, 0, arcs)
      if (!c) continue
      if (s.type === 'wall' && breakOnImpact(ball, s, c.normal)) continue
      resolvePenetration(ball, c, dt, appliedAccel)
    }

    // 4b. Field sources (attractor stars, charge cores) with a surfaceRadius are
    //     solid: a ball that reaches (or sweeps through) the surface this step
    //     crashes — the run fails terminally.
    for (const s of world.statics) {
      if (s.type !== 'attractor' && s.type !== 'charge') continue
      if (s.surfaceRadius == null) continue
      if (segmentHitsCircle(pStart, ball.position, s.position, s.surfaceRadius + ball.radius)) {
        world.failed = true
        world.failReason = 'hazard'
      }
    }

    // 5. Net acceleration over the step (points along a slope while sliding,
    //    ~0 while held by static friction). Recorded before the ball–ball pass
    //    below, so the acceleration scope reflects field + contact forces; the
    //    collision impulse is read instead from the momentum scope.
    ball.acceleration = scale(sub(ball.velocity, vStart), 1 / dt)
  }

  // World-level pass: resolve body–body collisions after every ball has moved.
  // A momentum-conserving impulse exchanges velocity between overlapping bodies.
  // `bodyVsBody` dispatches by shape (circle / polygon), so a polygon block and the
  // ball — or two blocks — push each other (translation only); two circles reuse
  // `circleVsCircle` exactly, so circle-only worlds stay bit-identical. Fixed i<j
  // order keeps it deterministic; O(n²) is ample for the few bodies a stage uses.
  for (let i = 0; i < world.balls.length; i++) {
    for (let j = i + 1; j < world.balls.length; j++) {
      const a = world.balls[i]
      const b = world.balls[j]
      const c = bodyVsBody(a, b)
      if (!c) continue
      // Combined surface μ (each body's own, or the scene value when unset), static
      // and kinetic alike. It only bites when a polygon is involved — circle/circle
      // stays frictionless inside resolveBallPair, so circle-only worlds are
      // bit-identical regardless.
      const muS = combineFriction(a.friction ?? staticFriction, b.friction ?? staticFriction)
      const muK = combineFriction(a.friction ?? friction, b.friction ?? friction)
      resolveBallPair(a, b, c.normal, c.penetration, dt, muS, muK)
    }
  }

  // Settle resting stacks (only when a polygon body is present, so circle-only worlds
  // stay bit-identical). A single Gauss–Seidel sweep resolves each body against the
  // floor *before* the body–body pass, so a body resting on another body keeps a tiny
  // residual downward velocity each frame — the floor's support doesn't propagate up
  // the stack in one pass, so the velocity vector reads slightly below horizontal even
  // though the stack never sinks (the penetration correction puts it back). A few extra
  // sweeps that re-cancel the inward normal velocity at every resting contact let the
  // support reach the upper bodies, so a settled stack reads vᵧ ≈ 0. The sweeps also
  // fold their support into each body's acceleration and contact/normal FBD arrows, so
  // a stacked body's *vertical forces balance* (gravity vs support) and a = F_net/m
  // points along the real motion — without this the displayed acceleration leaned
  // sharply off-axis while friction acted. Velocity-only and restitution-free: a
  // genuine bounce has *outward* normal velocity and is left untouched.
  if (world.balls.some((b) => b.shape != null && b.shape.length >= 3)) {
    for (let iter = 0; iter < SETTLE_ITERATIONS; iter++) {
      for (const ball of world.balls) {
        for (const s of world.statics) {
          const c = detect(ball, s, CONTACT_SKIN, arcs)
          if (c) settleStaticContact(ball, c.normal, dt)
        }
      }
      for (let i = 0; i < world.balls.length; i++) {
        for (let j = i + 1; j < world.balls.length; j++) {
          // Detect with a skin so a pair the main pass resolved to *exactly* touching
          // is still settled — without it, float noise drops the contact on some frames
          // and the main pass's one-sweep residual leaks through as a periodic vᵧ pulse.
          const c = bodyVsBody(world.balls[i], world.balls[j], CONTACT_SKIN)
          if (c) settleBodyPair(world.balls[i], world.balls[j], c.normal, dt)
        }
      }
    }
  }

  // Rope constraints (inextensible, tension-only): a velocity-level constraint
  // solved at the start-of-step geometry (ropePre), in the same family as the
  // ball–ball pass. Records the tension on each endpoint for the free-body diagram
  // (and folds it into the acceleration, since tension is a sustained force, not a
  // collision impulse) and snaps a rope whose tension exceeds its breakTension. A
  // rope-free world (the common case) early-returns, so other stages are
  // bit-unchanged.
  resolveRopes(world, dt, stepPre)

  // Arc surfaces (one-sided distance constraints), resolved with the same
  // energy-conserving pre-step technique so a ball coasting a curved surface keeps
  // KE+PE (the projecting contact passes bled energy ∝ v² on a curve). Arc-free
  // worlds early-return (no snapshot), so other stages are bit-unchanged.
  resolveArcContacts(world, dt, stepPre, arcFieldAccel, arcPreVel)

  // Hazard check — touching a hazard fails the run terminally (latched).
  if (!world.failed) {
    const hit = world.balls.some((ball) =>
      world.statics.some((s) => s.type === 'hazard' && ballInHazard(ball, s)),
    )
    if (hit) {
      world.failed = true
      world.failReason = 'hazard'
    }
  }

  // Waypoints — ordered must-pass gates (latched). Advance through the next
  // expected gate(s) the balls overlap this step; the goal stays locked until
  // every gate has been passed, in order.
  const gates = orderedWaypoints(world.statics)
  let allGatesPassed = true
  if (gates.length > 0) {
    const reached = world.reachedWaypoints ?? (world.reachedWaypoints = [])
    let next = gates[reached.length]
    while (next && world.balls.some((ball) => ballInWaypoint(ball, next))) {
      reached.push(next.id)
      next = gates[reached.length]
    }
    allGatesPassed = reached.length >= gates.length
  }

  // Goal check — every waypoint passed AND overlap AND the goal's arrival-speed
  // window AND its arrival-time window. A failed run can never be a clear.
  world.reachedGoal =
    !world.failed &&
    allGatesPassed &&
    world.balls.some((ball) =>
      world.statics.some(
        (s) =>
          s.type === 'goal' &&
          goalAcceptsBall(s, ball) &&
          goalState(ball, s) === 'satisfied' &&
          goalTimeOk(s, world.time),
      ),
    )

  world.time += dt
  return world
}

/**
 * Populate each ball's display-only `appliedForces` / `acceleration` (and the
 * gravity / friction snapshots) for the *current setup pose*, without advancing
 * the live world — so the free-body and acceleration overlays respond to
 * parameter / position / velocity edits *before* the run starts (#1, #2).
 *
 * It runs one real `step` on a throwaway deep copy of the world — reusing the
 * engine as the single source of truth, so the preview includes the actual
 * contact response (a resting ball shows its normal force balancing gravity, a
 * ball on a slope the along-slope acceleration), not just the field forces — then
 * copies only the resulting force list + net acceleration back onto `world`'s
 * balls. The live world's positions / velocities / time / latches are never
 * touched, and the first real `step` overwrites these display fields anyway, so
 * determinism is unaffected.
 */
export function previewForces(world: World): void {
  const preview: World = {
    ...world,
    balls: world.balls.map(cloneBall),
    // Shallow-copy the things `step` may mutate (wall.broken, rope.broken,
    // reachedWaypoints) so the throwaway step can't leak into the live world.
    statics: world.statics.map((s) => ({ ...s })),
    ...(world.springs ? { springs: world.springs.map((sp) => ({ ...sp })) } : {}),
    ...(world.ropes ? { ropes: world.ropes.map((r) => ({ ...r })) } : {}),
    ...(world.constantForces ? { constantForces: world.constantForces.map((cf) => ({ ...cf })) } : {}),
    ...(world.reachedWaypoints ? { reachedWaypoints: [...world.reachedWaypoints] } : {}),
    reachedGoal: false,
    failed: false,
  }
  step(preview)
  for (let i = 0; i < world.balls.length; i++) {
    const src = preview.balls[i]
    const dst = world.balls[i]
    if (!src) continue
    dst.appliedForces = src.appliedForces
    dst.acceleration = src.acceleration
    dst.gravityForce = src.gravityForce
    dst.frictionForce = src.frictionForce
    dst.frictionRegime = src.frictionRegime
  }
}

/** Build a fresh ball with sensible defaults. */
export function makeBall(id: string, position = vec(0, 0), overrides: Partial<Ball> = {}): Ball {
  return {
    id,
    type: 'ball',
    position: clone(position),
    velocity: vec(0, 0),
    acceleration: vec(0, 0),
    radius: 0.25,
    mass: 1,
    restitution: 0.3,
    gravityForce: vec(0, 0),
    frictionForce: vec(0, 0),
    frictionRegime: 'none',
    appliedForces: [],
    ...overrides,
  }
}
