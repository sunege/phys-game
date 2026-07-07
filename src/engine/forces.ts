import { G, type Ball, type FieldOscillation, type SpringEnd, type World, type WorldParams } from './types'
import { add, dot, length, scale, sub, vec, type Vec2 } from './vec'

/** Current gravity acceleration vector (m/s², pointing down) for the params. */
export function gravityAccel(params: WorldParams): Vec2 {
  if (!params.gravityEnabled) return vec(0, 0)
  return vec(0, -G * params.gravityG)
}

/** Gravitational force on a ball (F = m·g), for the force scope. */
export function gravityForce(ball: Ball, params: WorldParams): Vec2 {
  return scale(gravityAccel(params), ball.mass)
}

/**
 * A force generator: given the whole world and one ball, returns the body/field
 * force (N) acting on that ball this step. Contact forces — surface support
 * (normal), friction, restitution — are handled separately by `collision.ts`;
 * generators cover only *volume/field* forces: gravity, air drag, and (later)
 * springs, central forces, buoyancy. The whole `world` is passed so a generator
 * can read other bodies or zones it depends on. Pure and deterministic: no
 * mutation, same input ⇒ same output.
 */
export type ForceGenerator = (ball: Ball, world: World) => Vec2

/** Gravity generator: F = m·g (zero when gravity is disabled). */
export const gravityGen: ForceGenerator = (ball, world) =>
  scale(gravityAccel(world.params), ball.mass)

/**
 * Linear air-drag generator: F = -b·v with b = `world.params.drag`. Opposes
 * motion and yields a terminal velocity v_t = m·g / b. Linear (not quadratic)
 * drag stays stable under semi-implicit Euler across a wide range (the per-step
 * factor 1 - b·dt/m stays in (-1, 1) for b < 2m/dt); quadratic drag can be added
 * later if a richer model is wanted. Off when drag is unset or ≤ 0.
 */
export const dragGen: ForceGenerator = (ball, world) => {
  const b = world.params.drag ?? 0
  return b > 0 ? scale(ball.velocity, -b) : vec(0, 0)
}

/**
 * Central-force generator: the net inverse-square pull on a ball from every
 * `attractor` in the world. Each contributes
 *   F = -gm·m·r / (|r|² + s²)^1.5      with r = ball − attractor, s = softening
 * an attractive force that falls off as 1/|r|² far from the centre (Newtonian
 * gravity / Coulomb form) and is smoothly capped within the softening length s so
 * it never diverges at r → 0 (Plummer softening — the exact negative gradient of
 * the potential −gm·m/√(|r|²+s²), so energy is conserved; see
 * `fieldPotentialEnergy`). Attractors are fixed, so this depends only on the
 * ball's own position — no N-body coupling, and deterministic in array order.
 * Empty (zero) when the world has no attractors, so other stages are untouched.
 */
export const attractorGen: ForceGenerator = (ball, world) => {
  let f = vec(0, 0)
  for (const s of world.statics) {
    if (s.type !== 'attractor') continue
    const r = sub(ball.position, s.position) // attractor → ball
    if (s.surfaceRadius != null) {
      // Solid-surface attractor: exact inverse square. Clamp the closeness to the
      // surface so the force never exceeds gm·m/R² — purely defensive, since a
      // ball reaching the surface crashes (the run fails) before it gets here.
      const d2 = Math.max(dot(r, r), s.surfaceRadius * s.surfaceRadius)
      f = add(f, scale(r, (-s.gm * ball.mass) / Math.pow(d2, 1.5)))
    } else {
      // Legacy field source: Plummer softening caps the force near the centre.
      const soft = s.softening ?? 0
      const denom = Math.pow(dot(r, r) + soft * soft, 1.5)
      if (denom < 1e-12) continue // coincident with a softening-free attractor
      f = add(f, scale(r, (-s.gm * ball.mass) / denom))
    }
  }
  return f
}

/**
 * Coulomb constant kₑ for this toy electrostatics. Tuned (not the SI value) so
 * authored source charges give forces on the same readable scale as the rest of
 * the sandbox; the physics (1/r², sign behaviour, energy conservation) is exact.
 */
export const COULOMB_K = 1

/**
 * Electrostatic (Coulomb) generator: the net force on a ball from every fixed
 * `charge` source in the world. Each contributes
 *   F = kₑ·q_ball·q_src·r / |r|³                  (solid surface: exact 1/r²), or
 *   F = kₑ·q_ball·q_src·r / (|r|² + s²)^1.5        (legacy: Plummer softening s)
 * with r = ball − source — repulsive when the charges share a sign (force points
 * away from the source) and attractive when they differ (toward it), falling off
 * as 1/|r|² far out. Like the attractor, a charge tames the r → 0 singularity two
 * ways: a `surfaceRadius` gives the *exact* inverse square (the closeness is
 * clamped to the surface so the force stays bounded, and a ball reaching it
 * crashes — see `step`); otherwise `softening` smoothly caps the force near the
 * centre. Either way it is the exact negative gradient of `chargePotentialEnergy`,
 * so energy is conserved. Charges are fixed, so this depends only on the ball's
 * own position and charge — no N-body coupling, deterministic in array order.
 * Zero for a neutral ball or a charge-free world, so other stages are untouched.
 */
export const coulombGen: ForceGenerator = (ball, world) => {
  const q = ball.charge ?? 0
  if (q === 0) return vec(0, 0)
  let f = vec(0, 0)
  for (const s of world.statics) {
    if (s.type !== 'charge') continue
    const r = sub(ball.position, s.position) // source → ball
    if (s.surfaceRadius != null) {
      // Solid-surface charge: exact inverse square. Clamp the closeness to the
      // surface so the force never exceeds kₑ·q·q_src/R² — purely defensive, since
      // a ball reaching the surface crashes (the run fails) before it gets here.
      const d2 = Math.max(dot(r, r), s.surfaceRadius * s.surfaceRadius)
      f = add(f, scale(r, (COULOMB_K * q * s.q) / Math.pow(d2, 1.5)))
    } else {
      // Legacy field source: Plummer softening caps the force near the centre.
      const soft = s.softening ?? 0
      const denom = Math.pow(dot(r, r) + soft * soft, 1.5)
      if (denom < 1e-12) continue // coincident with a softening-free charge
      f = add(f, scale(r, (COULOMB_K * q * s.q) / denom))
    }
  }
  return f
}

/**
 * Time-modulation multiplier m(t) ∈ [−1, 1] of a field-zone oscillation: with
 * θ = 2π·frequency·t + phase, m = sin θ (sine) or sign(sin θ) (square). 1 when
 * there is no oscillation (a constant/DC zone). Pure: depends only on the spec and
 * the deterministic time, so a modulated field stays reproducible.
 */
export function oscillationMultiplier(osc: FieldOscillation | undefined, time: number): number {
  if (!osc) return 1
  const theta = 2 * Math.PI * osc.frequency * time + osc.phase
  if (osc.waveform === 'square') return Math.sin(theta) >= 0 ? 1 : -1
  return Math.sin(theta)
}

/**
 * Effective electric field at a point and time: the world's global uniform field
 * `params.electricField` plus the (time-modulated) field of every `FieldZone`
 * whose rectangle contains the point. Membership is by the point itself (the ball
 * centre, like the in-fluid drag). With no field zones this is exactly the global
 * field, so existing stages are unchanged.
 */
export function electricFieldAt(world: World, p: Vec2, time: number): Vec2 {
  let E = world.params.electricField ?? vec(0, 0)
  for (const s of world.statics) {
    if (s.type !== 'field' || !s.electricField) continue
    if (!centerInRect(p, s.position, s.half)) continue
    E = add(E, scale(s.electricField, oscillationMultiplier(s.oscillation, time)))
  }
  return E
}

/**
 * Effective magnetic field B_z at a point and time: the world's global uniform
 * `params.magneticField` plus the (time-modulated) B of every `FieldZone` whose
 * rectangle contains the point. With no field zones this is exactly the global
 * field, so existing stages are bit-identical.
 */
export function magneticFieldAt(world: World, p: Vec2, time: number): number {
  let B = world.params.magneticField ?? 0
  for (const s of world.statics) {
    if (s.type !== 'field' || s.magneticField == null) continue
    if (!centerInRect(p, s.position, s.half)) continue
    B += s.magneticField * oscillationMultiplier(s.oscillation, time)
  }
  return B
}

/**
 * Uniform electric-field generator: the force F = q·E on a ball carrying charge q
 * in the *effective* electric field at its position (`electricFieldAt` = the
 * global `params.electricField` plus any field zone the ball is inside). Unlike
 * the point-charge `coulombGen` (a 1/r² central force from a fixed source), each
 * field is uniform within its region — a charged analogue of gravity — so the
 * force is constant and position-independent inside it. Zero for a neutral ball or
 * where the field is zero, so other stages are untouched. Conservative only for
 * the global constant field (see `uniformFieldPotentialEnergy`); a time-varying or
 * zone field does work and is intentionally non-conservative (it accelerates the
 * particle — the cyclotron principle).
 */
export const uniformElectricGen: ForceGenerator = (ball, world) => {
  const q = ball.charge ?? 0
  if (q === 0) return vec(0, 0)
  const E = electricFieldAt(world, ball.position, world.time)
  if (E.x === 0 && E.y === 0) return vec(0, 0)
  return scale(E, q)
}

/**
 * Lorentz force F = q·(v × B) on a moving charge in the *effective* magnetic field
 * at its position (`magneticFieldAt` = the global `params.magneticField` plus any
 * field zone the ball is inside): F = q·B_z·(v_y, −v_x). It is always
 * perpendicular to the velocity, so it does no work — it only curves the path
 * (cyclotron motion). Zero for a neutral or stationary ball, or where B is zero.
 * NOTE: this is *not* registered in `FORCE_GENERATORS` — adding it as a force kick
 * under explicit Euler would pump energy into the orbit (|v|² → (1+α²)|v|² per
 * step). `step` instead integrates it as an exact velocity rotation
 * (energy-conserving) and uses this only to record the free-body arrow.
 */
export function magneticForce(ball: Ball, world: World): Vec2 {
  const Bz = magneticFieldAt(world, ball.position, world.time)
  const q = ball.charge ?? 0
  if (Bz === 0 || q === 0) return vec(0, 0)
  return vec(q * Bz * ball.velocity.y, -q * Bz * ball.velocity.x)
}

/** Current gravity magnitude g (m/s²) used by buoyancy, 0 when gravity is off. */
function gravityMag(world: World): number {
  return world.params.gravityEnabled ? G * world.params.gravityG : 0
}

/** A ball's centre lying within an axis-aligned rectangle (centre + half).
 *  Used by the in-fluid drag (a body is "in" the fluid when its centre is). */
function centerInRect(p: Vec2, center: Vec2, half: Vec2): boolean {
  return Math.abs(p.x - center.x) <= half.x && Math.abs(p.y - center.y) <= half.y
}

/** Full volume of a sphere of radius r, (4/3)πr³ (the 3D displaced volume). */
function sphereVolume(r: number): number {
  return (4 / 3) * Math.PI * r * r * r
}

/**
 * Volume of a sphere (centre height `cy`, radius `r`) lying *below* a horizontal
 * plane at height `yp` — a spherical cap. It is 0 when the plane is at or below
 * the sphere's bottom, the full sphere when at or above its top, and
 *   (π/3)·h²·(3r − h)      with cap height h = (yp − cy) + r ∈ (0, 2r)
 * in between. This weights buoyancy by the *displaced volume*, so a ball
 * straddling the surface feels only its submerged fraction — there is no
 * full-buoyancy jump at the surface that would make a floating ball oscillate.
 */
function sphereVolumeBelow(yp: number, cy: number, r: number): number {
  const d = yp - cy
  if (d <= -r) return 0
  if (d >= r) return sphereVolume(r)
  const h = d + r
  return (Math.PI / 3) * h * h * (3 * r - h)
}

/**
 * Antiderivative of `sphereVolumeBelow` with respect to the centre height `cy`:
 * d/dcy of this equals −sphereVolumeBelow… actually +. It is normalised to 0
 * when the sphere is entirely above the plane and is continuous across both
 * boundaries, so −density·g·(value at y_top − value at y_bot) is the buoyancy
 * potential energy whose exact negative gradient is `buoyancyForce` (energy is
 * conserved across the surface, not just deep down).
 */
function sphereVolumeIntegralBelow(yp: number, cy: number, r: number): number {
  const d = yp - cy
  if (d <= -r) return 0
  if (d >= r) return sphereVolume(r) * (cy - yp) // sphere fully below the plane
  const h = d + r
  return -(Math.PI / 3) * r * h * h * h + (Math.PI / 12) * h * h * h * h
}

/** Submerged volume of a ball inside a fluid column spanning [yBot, yTop]:
 *  the sphere volume below the surface minus the part below the floor. */
function submergedVolume(ball: Ball, yTop: number, yBot: number): number {
  return (
    sphereVolumeBelow(yTop, ball.position.y, ball.radius) -
    sphereVolumeBelow(yBot, ball.position.y, ball.radius)
  )
}

/**
 * Buoyant force (N, upward) on a ball from every fluid zone it is submerged in:
 * Σ density·V_displaced·g. Archimedes' principle in 3D — the upthrust equals the
 * weight of the displaced fluid, where V_displaced is the part of the ball's
 * sphere volume (4/3)πr³ that lies inside the fluid column (a spherical cap while
 * it straddles the surface). Depends only on the ball's radius and the fluid
 * density (not its mass), so a light ball floats and a heavy one sinks. Zero when
 * there is no gravity (no weight to displace) or no fluid. Deterministic in
 * `statics` array order.
 */
export function buoyancyForce(ball: Ball, world: World): Vec2 {
  const g = gravityMag(world)
  if (g === 0) return vec(0, 0)
  let up = 0
  for (const s of world.statics) {
    if (s.type !== 'fluid') continue
    if (Math.abs(ball.position.x - s.position.x) > s.half.x) continue // outside the column
    const yTop = s.position.y + s.half.y
    const yBot = s.position.y - s.half.y
    up += s.density * submergedVolume(ball, yTop, yBot) * g
  }
  return vec(0, up)
}

/** Linear drag from every fluid zone the ball is in: Σ -drag·v. Recorded as a
 *  `drag` force, so it feeds the thermal (heat) budget like air drag. */
export function fluidDragForce(ball: Ball, world: World): Vec2 {
  let f = vec(0, 0)
  for (const s of world.statics) {
    if (s.type !== 'fluid' || s.drag <= 0) continue
    if (centerInRect(ball.position, s.position, s.half)) f = add(f, scale(ball.velocity, -s.drag))
  }
  return f
}

/** Fluid generator: buoyancy plus in-fluid drag from every zone (zero when the
 *  world has no fluid zones, so other stages are untouched). */
export const fluidGen: ForceGenerator = (ball, world) =>
  add(buoyancyForce(ball, world), fluidDragForce(ball, world))

/**
 * Constant-force tether generator ("定力装置"): the sum of every
 * `world.constantForces` device whose `body` is this ball — a fixed
 * magnitude+direction pull, independent of the ball's position, velocity, or mass
 * (so a = F/m varies with mass: the F=ma lesson). Zero when no device targets the
 * ball, and when the world has none (so tether-free stages are bit-untouched).
 */
export const constantForceGen: ForceGenerator = (ball, world) => {
  const tethers = world.constantForces
  if (!tethers || tethers.length === 0) return vec(0, 0)
  let f = vec(0, 0)
  for (const cf of tethers) if (cf.body === ball.id) f = add(f, cf.force)
  return f
}

/**
 * Field/volume force generators applied every step by `step`. New forces
 * (springs, central forces, buoyancy) are added here and `step` needs no change
 * — it sums whatever is registered. Order is fixed for determinism.
 */
export const FORCE_GENERATORS: ForceGenerator[] = [
  gravityGen,
  dragGen,
  attractorGen,
  fluidGen,
  coulombGen,
  uniformElectricGen,
  constantForceGen,
]

/**
 * Net field/volume force on a ball this step: the sum of every registered force
 * generator. Excludes contact forces (handled in `collision.ts`). Shared by
 * `step` and tests so they agree on the summation.
 */
export function netFieldForce(ball: Ball, world: World): Vec2 {
  let f = vec(0, 0)
  for (const gen of FORCE_GENERATORS) f = add(f, gen(ball, world))
  return f
}

/**
 * Resultant (net) force on a ball: the sum of every recorded `appliedForce`
 * (gravity + drag + normal support + friction + contact + …). For a body in
 * equilibrium this is ≈ 0; for the free-body diagram it is drawn as the
 * resultant arrow. Reads the display-only force list, so call it after `step`.
 */
export function netForce(ball: Ball): Vec2 {
  let f = vec(0, 0)
  for (const af of ball.appliedForces) f = add(f, af.vector)
  return f
}

/**
 * Power dissipated as heat this step (W): the work rate of the non-conservative
 * contact/field forces that oppose motion — kinetic friction and air drag.
 * Each dissipative force has F·v < 0, so we accumulate max(0, -F·v). Multiply by
 * dt and sum over the run to get the thermal energy (the "heat" band of the
 * energy-breakdown graph), which closes the conservation budget
 * KE + PE + heat = const. Static friction and the normal force do no work.
 */
export function dissipatedPower(ball: Ball): number {
  let p = 0
  for (const f of ball.appliedForces) {
    if (f.kind === 'friction' || f.kind === 'drag') p += Math.max(0, -dot(f.vector, ball.velocity))
  }
  return p
}

/**
 * Resolve a spring endpoint to its current position and velocity. Returns null
 * for a `body` reference whose id is not in the world (a dangling reference), so
 * such a spring is silently skipped rather than crashing.
 */
export function endpointState(
  end: SpringEnd,
  byId: Map<string, Ball>,
): { pos: Vec2; vel: Vec2; ball: Ball | null } | null {
  if ('anchor' in end) return { pos: end.anchor, vel: vec(0, 0), ball: null }
  const ball = byId.get(end.body)
  if (!ball) return null
  // The attachment point: the body centre, offset by `at` for a vertex/edge tie.
  // Translation-only ⇒ the offset is constant, so the attach point moves with the
  // body and shares its velocity (no angular term).
  return { pos: end.at ? add(ball.position, end.at) : ball.position, vel: ball.velocity, ball }
}

/** One spring's force on one ball, plus where on the body it acts (for the FBD). */
export interface SpringForceEntry {
  /** Force (N) this single spring applies to the ball. */
  force: Vec2
  /** Offset from the ball centre to the attachment point, or undefined = centre. */
  at?: Vec2
}

/**
 * Per-spring force contributions on each ball this step, keyed by ball id — one
 * entry per spring attached to the ball (not summed), so the free-body diagram
 * can draw one arrow per spring. Each spring applies equal and opposite forces to
 * its two endpoints along its axis:
 *   F_on_A = [ k·(len − restLength) + c·(relative axial velocity) ] · û  (A→B)
 * so a stretched spring pulls the ends together and a compressed one pushes them
 * apart; the damping term opposes the rate of length change. Anchor endpoints
 * take the reaction without moving. The `at` offset grips the spring on the body
 * perimeter toward the other endpoint (or the explicit vertex/edge tie). Built in
 * spring-array order from the pre-step snapshot. Empty when the world has no
 * springs, so spring-free stages are untouched.
 */
export function springForceEntries(world: World): Map<string, SpringForceEntry[]> {
  const out = new Map<string, SpringForceEntry[]>()
  const springs = world.springs
  if (!springs || springs.length === 0) return out
  const byId = new Map(world.balls.map((b) => [b.id, b]))
  const push = (id: string, entry: SpringForceEntry) => {
    const list = out.get(id)
    if (list) list.push(entry)
    else out.set(id, [entry])
  }
  // Attachment offset: an explicit vertex/edge tie if given, else a point on the
  // ball's perimeter toward the spring's other endpoint. Undefined = act at centre.
  const attachOffset = (ball: Ball, explicit: Vec2 | undefined, other: Vec2): Vec2 | undefined => {
    if (explicit) return explicit
    const d = sub(other, ball.position)
    const len = length(d)
    if (len < 1e-9) return undefined
    return scale(d, ball.radius / len)
  }
  for (const sp of springs) {
    const A = endpointState(sp.a, byId)
    const B = endpointState(sp.b, byId)
    if (!A || !B) continue // dangling reference: no force
    const d = sub(B.pos, A.pos)
    const len = length(d)
    if (len < 1e-9) continue // coincident endpoints: direction undefined
    const dir = scale(d, 1 / len) // unit vector A → B
    let mag = sp.k * (len - sp.restLength) // + = pull the ends together
    if (sp.damping) mag += sp.damping * dot(sub(B.vel, A.vel), dir) // axial damping
    const forceOnA = scale(dir, mag) // toward B when stretched
    if (A.ball)
      push(A.ball.id, { force: forceOnA, at: attachOffset(A.ball, 'at' in sp.a ? sp.a.at : undefined, B.pos) })
    if (B.ball)
      push(B.ball.id, { force: scale(forceOnA, -1), at: attachOffset(B.ball, 'at' in sp.b ? sp.b.at : undefined, A.pos) })
  }
  return out
}

/**
 * Net spring force (N) on each ball this step, keyed by ball id — the sum of every
 * spring attached to the ball (see `springForceEntries` for the per-spring split).
 * Accumulated in spring-array order, so the result is deterministic regardless of
 * the Map's iteration order. Empty when the world has no springs (the common
 * case), so spring-free stages are untouched.
 */
export function springForcesByBall(world: World): Map<string, Vec2> {
  const out = new Map<string, Vec2>()
  for (const [id, entries] of springForceEntries(world)) {
    let f = vec(0, 0)
    for (const e of entries) f = add(f, e.force)
    out.set(id, f)
  }
  return out
}

/**
 * Total elastic potential energy ½·k·(len − restLength)² stored in every spring
 * (J) — the 弾性 band of the energy-breakdown graph. 0 when there are no springs.
 */
export function springPotentialEnergy(world: World): number {
  const springs = world.springs
  if (!springs || springs.length === 0) return 0
  const byId = new Map(world.balls.map((b) => [b.id, b]))
  let pe = 0
  for (const sp of springs) {
    const A = endpointState(sp.a, byId)
    const B = endpointState(sp.b, byId)
    if (!A || !B) continue
    const stretch = length(sub(B.pos, A.pos)) - sp.restLength
    pe += 0.5 * sp.k * stretch * stretch
  }
  return pe
}

/** Kinetic energy ½mv². */
export function kineticEnergy(ball: Ball): number {
  const v2 = ball.velocity.x * ball.velocity.x + ball.velocity.y * ball.velocity.y
  return 0.5 * ball.mass * v2
}

/**
 * Gravitational potential energy m·g·h, measured from `referenceY`
 * (defaults to world origin y=0).
 */
export function potentialEnergy(ball: Ball, params: WorldParams, referenceY = 0): number {
  const g = params.gravityEnabled ? G * params.gravityG : 0
  return ball.mass * g * (ball.position.y - referenceY)
}

/**
 * Central-force potential energy of a ball in the field of every attractor (J):
 * Σ −gm·m/√(|r|² + s²). It is the exact potential whose negative gradient is
 * `attractorGen`'s force, so KE + this stays constant on a frictionless orbit
 * (the conservation reading: a ball speeds up near the centre and slows out
 * far). Always ≤ 0 (bound), and 0 when the world has no attractors — so the
 * energy budget of every other stage is unchanged.
 */
export function fieldPotentialEnergy(ball: Ball, world: World): number {
  let pe = 0
  for (const s of world.statics) {
    if (s.type !== 'attractor') continue
    const r = sub(ball.position, s.position)
    if (s.surfaceRadius != null) {
      // Exact Kepler potential −gm·m/|r| (the negative gradient of the exact 1/r²
      // force), clamped flat inside the unreachable surface so it stays finite.
      pe += (-s.gm * ball.mass) / Math.max(length(r), s.surfaceRadius)
    } else {
      const soft = s.softening ?? 0
      pe += (-s.gm * ball.mass) / Math.sqrt(dot(r, r) + soft * soft)
    }
  }
  return pe
}

/**
 * Buoyancy potential energy of a ball in every fluid zone (J): the potential
 * whose exact negative vertical gradient is `buoyancyForce`. Deep in a zone's
 * column the upthrust F_b = density·V·g (V = (4/3)πr³) is constant and upward, so
 * U = F_b·(y_top − y) (deeper ⇒ more stored, like a held-down float); near the
 * surface the displaced volume tapers off as a spherical cap, and this uses the
 * matching antiderivative `sphereVolumeIntegralBelow` so the potential stays the
 * exact integral of the force right through the surface (U = 0 above it, flat
 * below the floor, continuous at both boundaries). Combined with gravity's m·g·h
 * this keeps KE + PE constant on the frictionless part — including while the ball
 * bobs at the surface — and the in-fluid drag accounts for the rest of the
 * budget. 0 without gravity or fluid, so every other stage's energy graph is
 * unchanged.
 */
export function buoyancyPotentialEnergy(ball: Ball, world: World): number {
  const g = gravityMag(world)
  if (g === 0) return 0
  const cy = ball.position.y
  const r = ball.radius
  let pe = 0
  for (const s of world.statics) {
    if (s.type !== 'fluid') continue
    if (Math.abs(ball.position.x - s.position.x) > s.half.x) continue // outside the column
    const yTop = s.position.y + s.half.y
    const yBot = s.position.y - s.half.y
    // U = −ρg·(P(y_top) − P(y_bot)), P = antiderivative of the submerged volume.
    pe +=
      -s.density *
      g *
      (sphereVolumeIntegralBelow(yTop, cy, r) - sphereVolumeIntegralBelow(yBot, cy, r))
  }
  return pe
}

/**
 * Electrostatic potential energy of a ball in the field of every charge source
 * (J): Σ kₑ·q_ball·q_src / |r| with a solid surface (exact Coulomb potential), or
 * Σ kₑ·q_ball·q_src / √(|r|² + s²) with legacy softening. Either way it is the
 * exact potential whose negative gradient is `coulombGen`'s force, so KE + this
 * stays constant on a frictionless path. Positive for like charges (a repelled
 * ball converts it to KE as it flies away), negative for unlike. 0 for a neutral
 * ball or a charge-free world, so every other stage's energy budget is unchanged.
 */
export function chargePotentialEnergy(ball: Ball, world: World): number {
  const q = ball.charge ?? 0
  if (q === 0) return 0
  let pe = 0
  for (const s of world.statics) {
    if (s.type !== 'charge') continue
    const r = sub(ball.position, s.position)
    if (s.surfaceRadius != null) {
      // Exact Coulomb potential kₑ·q·q_src/|r|, clamped flat inside the
      // unreachable surface so it stays finite.
      pe += (COULOMB_K * q * s.q) / Math.max(length(r), s.surfaceRadius)
    } else {
      const soft = s.softening ?? 0
      pe += (COULOMB_K * q * s.q) / Math.sqrt(dot(r, r) + soft * soft)
    }
  }
  return pe
}

/**
 * Potential energy of a charged ball in the uniform electric field (J):
 * U = −q·(E·r). It is the exact potential whose negative gradient is
 * `uniformElectricGen`'s force F = q·E, so KE + this stays constant as the ball
 * accelerates along the field (like gravity's m·g·h). 0 for a neutral ball or a
 * field-free world, so every other stage's energy budget is unchanged. The
 * uniform magnetic field has no potential — the Lorentz force does no work, so it
 * never appears in the energy budget (only KE matters).
 */
export function uniformFieldPotentialEnergy(ball: Ball, world: World): number {
  const E = world.params.electricField
  const q = ball.charge ?? 0
  if (!E || q === 0) return 0
  return -q * dot(E, ball.position)
}

/**
 * Potential energy of a body held by constant-force tethers (J): U = −Σ F·r over
 * every device targeting the ball. Each constant force is conservative (its
 * negative gradient is the constant F), so KE + this stays constant as the body
 * accelerates along the pull (like gravity's m·g·h, but mass-independent). 0 when
 * no device targets the ball, so every other stage's energy budget is unchanged.
 */
export function constantForcePotentialEnergy(ball: Ball, world: World): number {
  const tethers = world.constantForces
  if (!tethers || tethers.length === 0) return 0
  let u = 0
  for (const cf of tethers) if (cf.body === ball.id) u -= dot(cf.force, ball.position)
  return u
}
