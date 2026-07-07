import { describe, expect, it } from 'vitest'
import {
  ballInGoal,
  bodyVsBody,
  combineFriction,
  contactOffset,
  contactPoint,
  goalState,
  isConvexPolygon,
  polygonCentroid,
  polygonVsArc,
  polygonVsCircle,
  polygonVsPolygon,
  polygonVsSlope,
  polygonVsWall,
  resolveBallPair,
} from './collision'
import { DEFAULT_PARAMS, makeBall, step } from './world'
import { add, length, vec, type Vec2 } from './vec'
import type { Arc, Ball, Goal, Slope, Wall, World } from './types'

/** A square outline of half-size `h` centred on the body (CCW vertex offsets). */
const square = (h: number): Vec2[] => [vec(-h, -h), vec(h, -h), vec(h, h), vec(-h, h)]

/** A rectangle outline of half-extents (hx, hy) centred on the body (CCW). */
const rect = (hx: number, hy: number): Vec2[] => [vec(-hx, -hy), vec(hx, -hy), vec(hx, hy), vec(-hx, hy)]

function makeWorld(balls: Ball[], statics: World['statics'] = []): World {
  return { params: { ...DEFAULT_PARAMS }, balls, statics, reachedGoal: false, time: 0 }
}

describe('polygon geometry helpers', () => {
  it('detects convex vs concave outlines (either winding)', () => {
    expect(isConvexPolygon(square(1))).toBe(true)
    expect(isConvexPolygon([...square(1)].reverse())).toBe(true)
    // A classic concave "arrow" / dart.
    const concave = [vec(0, 0), vec(2, 1), vec(0, 2), vec(0.5, 1)]
    expect(isConvexPolygon(concave)).toBe(false)
    expect(isConvexPolygon([vec(0, 0), vec(1, 0)])).toBe(false) // < 3 vertices
  })

  it('computes the centroid of a square at its centre', () => {
    const c = polygonCentroid([vec(0, 0), vec(2, 0), vec(2, 2), vec(0, 2)])
    expect(c.x).toBeCloseTo(1)
    expect(c.y).toBeCloseTo(1)
  })
})

describe('goal detection uses the polygon body, not the bounding circle', () => {
  const goal: Goal = { id: 'g', type: 'goal', position: vec(3, 0), half: vec(0.5, 0.5) }
  it('does not clear when only the bounding circle overlaps the goal', () => {
    // Square body spans x∈[0.2,2.2]; the goal starts at x=2.5, so the body is clear of
    // it — but the bounding circle (r=√2≈1.41 about (1.2,0)) would reach it.
    const block = makeBall('m', vec(1.2, 0), { shape: square(1), radius: Math.SQRT2 })
    expect(ballInGoal(block, goal)).toBe(false)
  })
  it('clears when the polygon body actually enters the goal', () => {
    const block = makeBall('m', vec(1.6, 0), { shape: square(1), radius: Math.SQRT2 }) // body to x=2.6
    expect(ballInGoal(block, goal)).toBe(true)
    expect(goalState(block, goal)).toBe('satisfied') // no speed window ⇒ in-goal = clear
  })
  it('leaves a circle ball judged by its radius (unchanged)', () => {
    const ball = makeBall('c', vec(1.2, 0), { radius: Math.SQRT2 })
    expect(ballInGoal(ball, goal)).toBe(true) // its radius reaches the goal
  })
})

describe('contactOffset (force application point)', () => {
  it('puts a polygon contact on the supporting face, a circle on its rim', () => {
    // A square resting on the floor: outward normal +y ⇒ contact at the bottom edge,
    // directly below the centre (centre of pressure), i.e. offset (0, −h).
    const block = makeBall('b', vec(0, 0), { shape: square(0.5), radius: 0.71 })
    const offBlock = contactOffset(block, vec(0, 1))
    expect(offBlock.x).toBeCloseTo(0)
    expect(offBlock.y).toBeCloseTo(-0.5) // the face, not the bounding radius 0.71
    // A shape-free ball is unchanged: the rim point −r·n (bit-identical to before).
    const circle = makeBall('c', vec(0, 0), { radius: 0.3 })
    const offCircle = contactOffset(circle, vec(0, 1))
    expect(offCircle.x).toBeCloseTo(0)
    expect(offCircle.y).toBeCloseTo(-0.3)
  })
})

describe('contactPoint (body-body force application point)', () => {
  it('rides along a polygon face as a circle moves across it', () => {
    const block = makeBall('p', vec(0, 0), { shape: square(0.5), radius: 0.71 })
    const n = vec(0, 1) // a = block → b = circle, circle sits above the top face
    const cpLeft = contactPoint(block, makeBall('c', vec(-0.3, 0.7), { radius: 0.3 }), n)
    const cpRight = contactPoint(block, makeBall('c', vec(0.3, 0.7), { radius: 0.3 }), n)
    expect(cpLeft.y).toBeCloseTo(0.5) // both on the top face
    expect(cpRight.y).toBeCloseTo(0.5)
    expect(cpLeft.x).toBeCloseTo(-0.3) // the contact tracks the circle's x …
    expect(cpRight.x).toBeCloseTo(0.3) // … so the force on the block follows the ball
  })

  it('keeps a circle-circle contact on the line of centres', () => {
    const a = makeBall('a', vec(0, 0), { radius: 0.5 })
    const b = makeBall('b', vec(1, 0), { radius: 0.5 })
    expect(contactPoint(a, b, vec(1, 0))).toEqual(vec(0.5, 0))
  })

  it('polygon-polygon: lands at the centre of the contact overlap, not a corner', () => {
    // Wide floor block (x∈[-2,2], y∈[-0.5,0.5]) with a small block resting on it,
    // offset to x∈[0,1] (y∈[0.4,1.4]). The faces overlap in x∈[0,1] at y≈0.45.
    const floorBlk = makeBall('floor', vec(0, 0), { shape: rect(2, 0.5), radius: 2.1 })
    const small = makeBall('small', vec(0.5, 0.9), { shape: square(0.5), radius: 0.71 })
    const cp = contactPoint(floorBlk, small, vec(0, 1)) // normal floor → small = up
    expect(cp.x).toBeCloseTo(0.5) // centre of the x∈[0,1] overlap, NOT a far corner (±2)
    expect(cp.y).toBeCloseTo(0.45) // halfway between the two faces (0.4 ↔ 0.5)
  })
})

describe('polygonVsWall (SAT)', () => {
  // Floor wall: top surface at y = 0.5.
  const floor: Wall = { id: 'floor', type: 'wall', position: vec(0, 0), half: vec(5, 0.5) }

  it('reports the face normal and penetration depth for an overlap', () => {
    // Unit square centred at y = 0.9 ⇒ bottom at 0.4, 0.1 below the wall top.
    const ball = makeBall('b', vec(0, 0.9), { shape: square(0.5), radius: 0.71 })
    const c = polygonVsWall(ball, floor)
    expect(c).not.toBeNull()
    expect(c!.normal.x).toBeCloseTo(0)
    expect(c!.normal.y).toBeCloseTo(1) // pushes the square up, out of the floor
    expect(c!.penetration).toBeCloseTo(0.1)
  })

  it('returns null when clearly separated', () => {
    const ball = makeBall('b', vec(0, 3), { shape: square(0.5), radius: 0.71 })
    expect(polygonVsWall(ball, floor)).toBeNull()
  })

  it('registers a resting near-contact within the skin band', () => {
    // Bottom at 0.51 — 0.01 above the wall top, inside a 0.02 skin.
    const ball = makeBall('b', vec(0, 1.01), { shape: square(0.5), radius: 0.71 })
    const c = polygonVsWall(ball, floor, 0.02)
    expect(c).not.toBeNull()
    expect(c!.normal.y).toBeCloseTo(1)
    expect(c!.penetration).toBeLessThan(0) // within skin, not yet overlapping
  })
})

describe('polygonVsSlope (SAT)', () => {
  it('finds the perpendicular contact on a 45° slope', () => {
    const slope: Slope = { id: 's', type: 'slope', a: vec(-2, -2), b: vec(2, 2) }
    // A small square straddling the line just above-left of it.
    const ball = makeBall('b', vec(-0.3, 0.3), { shape: square(0.3), radius: 0.43 })
    const c = polygonVsSlope(ball, slope)
    expect(c).not.toBeNull()
    // Normal points toward the ball centre (up-left): perpendicular to a→b.
    expect(c!.normal.x).toBeLessThan(0)
    expect(c!.normal.y).toBeGreaterThan(0)
    expect(Math.abs(c!.normal.x + c!.normal.y)).toBeCloseTo(0) // ⟂ to (1,1)
  })
})

describe('polygon body integration in step', () => {
  it('a square block falls under gravity and rests on a floor wall', () => {
    const floor: Wall = { id: 'floor', type: 'wall', position: vec(0, 0), half: vec(5, 0.5) }
    const block = makeBall('block', vec(0, 4), { shape: square(0.5), radius: 0.71 })
    const world = makeWorld([block], [floor])
    for (let i = 0; i < 600; i++) step(world)
    const b = world.balls[0]
    // The square's bottom (centre − 0.5) should rest on the wall top (y = 0.5).
    expect(b.position.y).toBeGreaterThan(0.95)
    expect(b.position.y).toBeLessThan(1.06)
    expect(length(b.velocity)).toBeLessThan(0.05)
  })

  it('a pushed block shows acceleration along its net force (a = F_net/m)', () => {
    // No gravity: a circle drifts into a stationary square block and pushes it. The
    // block's *displayed* acceleration must point along its net free-body force (the
    // contact force here), not stay at zero — i.e. a = F_net/m for a sustained contact.
    const ball = makeBall('ball', vec(-1, 0), { radius: 0.3, mass: 1, restitution: 0 })
    ball.velocity = vec(2, 0)
    const block = makeBall('block', vec(0, 0), { shape: square(0.5), radius: 0.71, mass: 2, restitution: 0 })
    const world = makeWorld([ball, block], [])
    world.params.gravityEnabled = false
    let pushed = false
    for (let i = 0; i < 120 && !pushed; i++) {
      step(world)
      const b = world.balls[1]
      const net = b.appliedForces.reduce((s, f) => add(s, f.vector), vec(0, 0))
      if (length(net) > 1e-6) {
        pushed = true
        expect(b.acceleration.x).toBeCloseTo(net.x / b.mass, 5) // a = F_net/m
        expect(b.acceleration.y).toBeCloseTo(net.y / b.mass, 5)
        expect(b.acceleration.x).toBeGreaterThan(0) // pushed in +x, not zero
      }
    }
    expect(pushed).toBe(true)
  })

  it('a ball pushes a movable square block (Phase 2, momentum conserved)', () => {
    // No gravity, frictionless: an equal-mass circle moving +x strikes a stationary
    // square. With restitution 0 it is a perfectly inelastic collision ⇒ both end at
    // the common velocity (½·v₀ for equal masses) and total momentum is conserved.
    const ball = makeBall('ball', vec(-1, 0), { radius: 0.3, mass: 1, restitution: 0 })
    ball.velocity = vec(3, 0)
    const block = makeBall('block', vec(0, 0), { shape: square(0.5), radius: 0.71, mass: 1, restitution: 0 })
    const world = makeWorld([ball, block], [])
    world.params.gravityEnabled = false
    const p0 = world.balls[0].velocity.x * 1 + world.balls[1].velocity.x * 1
    for (let i = 0; i < 60; i++) step(world)
    const [a, b] = world.balls
    expect(b.velocity.x).toBeGreaterThan(0.5) // the block was pushed
    expect(a.velocity.x).toBeCloseTo(1.5, 1)
    expect(b.velocity.x).toBeCloseTo(1.5, 1)
    expect(a.velocity.x + b.velocity.x).toBeCloseTo(p0, 1) // momentum conserved
  })
})

describe('dynamic polygon contacts (SAT)', () => {
  it('polygonVsCircle: face overlap normal + depth, and miss', () => {
    const block = makeBall('p', vec(0, 0), { shape: square(0.5), radius: 0.71 })
    // Circle to the right, overlapping the right face by 0.1 (centre at 0.7, r 0.3).
    const hit = makeBall('c', vec(0.7, 0), { radius: 0.3 })
    const c = polygonVsCircle(block, hit)
    expect(c).not.toBeNull()
    expect(c!.normal.x).toBeCloseTo(1) // poly → circle (push the circle out, to +x)
    expect(c!.normal.y).toBeCloseTo(0)
    expect(c!.penetration).toBeCloseTo(0.1)
    expect(polygonVsCircle(block, makeBall('c', vec(2, 0), { radius: 0.3 }))).toBeNull()
  })

  it('polygonVsPolygon: a→b normal along the minimum-overlap axis', () => {
    const a = makeBall('a', vec(0, 0), { shape: square(0.5), radius: 0.71 })
    const b = makeBall('b', vec(0.9, 0), { shape: square(0.5), radius: 0.71 }) // overlap 0.1 in x
    const c = polygonVsPolygon(a, b)
    expect(c).not.toBeNull()
    expect(c!.normal.x).toBeCloseTo(1) // points a → b (+x)
    expect(c!.normal.y).toBeCloseTo(0)
    expect(c!.penetration).toBeCloseTo(0.1)
    expect(polygonVsPolygon(a, makeBall('b', vec(3, 0), { shape: square(0.5) }))).toBeNull()
  })

  it('polygonVsArc convex (dome): outward normal at the closest point', () => {
    // Upper-semicircle dome, centre (0,0), R = 2. Square resting just on top.
    const dome: Arc = { id: 'd', type: 'arc', position: vec(0, 0), radius: 2, startAngle: 0, endAngle: Math.PI }
    const block = makeBall('b', vec(0, 2.4), { shape: square(0.5), radius: 0.71 })
    const c = polygonVsArc(block, dome)
    expect(c).not.toBeNull()
    expect(c!.normal.x).toBeCloseTo(0)
    expect(c!.normal.y).toBeCloseTo(1) // radially outward (up) at the top
    expect(c!.penetration).toBeCloseTo(0.1) // bottom edge at y=1.9, R−1.9
    // Far above the dome ⇒ no contact.
    expect(polygonVsArc(makeBall('b', vec(0, 5), { shape: square(0.5), radius: 0.71 }), dome)).toBeNull()
  })

  it('polygonVsArc concave (bowl): inward normal at the farthest vertex', () => {
    // Lower-semicircle bowl, centre (0,0), R = 3. Square near the bottom interior.
    const bowl: Arc = { id: 'w', type: 'arc', position: vec(0, 0), radius: 3, startAngle: Math.PI, endAngle: Math.PI * 2, concave: true }
    const block = makeBall('b', vec(0, -2.6), { shape: square(0.5), radius: 0.71 })
    const c = polygonVsArc(block, bowl)
    expect(c).not.toBeNull()
    expect(c!.normal.y).toBeGreaterThan(0) // inward = toward the centre (upward)
    expect(c!.penetration).toBeCloseTo(0.14, 2) // farthest corner ≈3.14 past R=3
  })

  it('a square block dropped onto a convex dome settles on top', () => {
    const dome: Arc = { id: 'd', type: 'arc', position: vec(0, 0), radius: 2, startAngle: 0, endAngle: Math.PI }
    const block = makeBall('b', vec(0, 6), { shape: square(0.5), radius: 0.71 })
    const world = makeWorld([block], [dome])
    for (let i = 0; i < 900; i++) step(world)
    const b = world.balls[0]
    expect(Math.abs(b.position.x)).toBeLessThan(0.2) // stayed on top (no horizontal drift)
    expect(b.position.y).toBeGreaterThan(2.4) // bottom edge resting at R = 2 ⇒ centre ≈ 2.5
    expect(b.position.y).toBeLessThan(2.62)
    expect(length(b.velocity)).toBeLessThan(0.2)
  })

  it('bodyVsBody keeps the a→b convention regardless of which body is the polygon', () => {
    const poly = makeBall('poly', vec(0, 0), { shape: square(0.5), radius: 0.71 })
    const circ = makeBall('circ', vec(0.7, 0), { radius: 0.3 })
    const ab = bodyVsBody(poly, circ) // a = poly, b = circle
    const ba = bodyVsBody(circ, poly) // a = circle, b = poly
    expect(ab!.normal.x).toBeCloseTo(1) // poly → circle = +x
    expect(ba!.normal.x).toBeCloseTo(-1) // circle → poly = −x (flipped)
    // Two circles still go through circleVsCircle unchanged.
    const cc = bodyVsBody(makeBall('x', vec(0, 0), { radius: 0.5 }), makeBall('y', vec(0.8, 0), { radius: 0.5 }))
    expect(cc).not.toBeNull()
    expect(cc!.normal.x).toBeCloseTo(1)
  })
})

describe('body-body friction (geometric mean, polygon-gated)', () => {
  it('combineFriction is the geometric mean, zero if either surface is frictionless', () => {
    expect(combineFriction(0.5, 0.5)).toBeCloseTo(0.5, 12) // equal → that μ
    expect(combineFriction(0.1, 0.9)).toBeCloseTo(0.3, 12) // √0.09
    expect(combineFriction(0, 1)).toBe(0) // a frictionless surface ⇒ frictionless contact
    expect(combineFriction(0.2, 0.8)).toBe(combineFriction(0.8, 0.2)) // symmetric
  })

  it('reduces the tangential slide when a polygon is involved, clamped to μ·j', () => {
    // a = square block, b = circle, given to resolveBallPair with normal +x: b
    // approaches along the normal (so j > 0) AND slides tangentially (+y). Coulomb
    // friction removes part of that relative slide, clamped to μ·j.
    const a = makeBall('block', vec(0, 0), { shape: square(0.5), radius: 0.71, mass: 1, restitution: 0 })
    const b = makeBall('circ', vec(0, 0), { radius: 0.3, mass: 1, restitution: 0 })
    a.velocity = vec(0, 0)
    b.velocity = vec(-1, 2) // approaching (−x) while sliding (+y)
    resolveBallPair(a, b, vec(1, 0), 0.02, 1 / 60, 0.5)
    // Normal impulse j = 0.5 (inelastic, common −0.5 normal velocity). Friction
    // impulse jt = min(tSpeed/invSum=1, μ·j=0.25) = 0.25 (kinetic) along +y on a, −y on b.
    expect(a.velocity.y).toBeCloseTo(0.25, 6)
    expect(b.velocity.y).toBeCloseTo(1.75, 6)
    expect(b.velocity.y - a.velocity.y).toBeLessThan(2) // relative slide reduced (was 2)
    // Friction shows on the free-body diagram, equal and opposite.
    const fa = a.appliedForces.find((f) => f.kind === 'friction')
    const fb = b.appliedForces.find((f) => f.kind === 'friction')
    expect(fa).toBeDefined()
    expect(fb).toBeDefined()
    expect(fa!.vector.y).toBeCloseTo(-fb!.vector.y, 6)
  })

  it('leaves two circles frictionless regardless of μ (bit-invariant)', () => {
    const a = makeBall('c1', vec(0, 0), { radius: 0.3, mass: 1, restitution: 0 })
    const b = makeBall('c2', vec(0, 0), { radius: 0.3, mass: 1, restitution: 0 })
    a.velocity = vec(0, 0)
    b.velocity = vec(-1, 2)
    resolveBallPair(a, b, vec(1, 0), 0.02, 1 / 60, 0.5) // μ passed, but no shape ⇒ no friction
    expect(a.velocity.y).toBe(0) // tangential untouched
    expect(b.velocity.y).toBe(2)
    expect(a.appliedForces.some((f) => f.kind === 'friction')).toBe(false)
  })

  it('nudges the contact arrows toward each body (polygon involved) so the pair is distinct', () => {
    // Small block (a) resting on a large block (b); contact normal a→b points down.
    const a = makeBall('small', vec(0, 1), { shape: square(0.5), radius: 0.71, mass: 1, restitution: 0 })
    const b = makeBall('large', vec(0, 0), { shape: rect(2, 0.5), radius: 2.1, mass: 4, restitution: 0 })
    a.velocity = vec(0, -0.2) // a pressing down onto b (approaching)
    resolveBallPair(a, b, vec(0, -1), 0.02, 1 / 60, 0)
    const fa = a.appliedForces.find((f) => f.kind === 'contact')!
    const fb = b.appliedForces.find((f) => f.kind === 'contact')!
    const originA = add(a.position, fa.at!)
    const originB = add(b.position, fb.at!)
    // The two arrows sit on opposite sides of the contact plane (a above, b below),
    // separated along the normal so each clearly belongs to its own body.
    expect(originA.y).toBeGreaterThan(originB.y)
    expect(originA.y - originB.y).toBeCloseTo(0.02, 6) // 2 × CONTACT_AT_NUDGE (0.01)
  })

  it('settles a block-on-block stack to horizontal motion (no downward velocity bias)', () => {
    // Floor (frictionless: scene μ = 0). A large block (μ 0.7) rests on it; a small
    // block (μ 1) rests on the large one and is launched horizontally. They lock via
    // friction and coast at the common velocity. The stacked block used to keep a
    // small per-frame downward velocity (the floor's support not reaching it in one
    // solver sweep) — the settle sweeps remove it, so both read horizontal.
    const floor: Wall = { id: 'floor', type: 'wall', position: vec(0, 0), half: vec(10, 0.5) }
    const large = makeBall('large', vec(0, 1), { shape: rect(2, 0.5), radius: 2.1, mass: 4, friction: 0.7, restitution: 0 })
    const small = makeBall('small', vec(0, 2), { shape: square(0.5), radius: 0.71, mass: 1, friction: 1, restitution: 0 })
    small.velocity = vec(3, 0)
    const world = makeWorld([large, small], [floor])
    for (let i = 0; i < 400; i++) step(world)
    const [lg, sm] = world.balls
    // Momentum conserved horizontally (frictionless floor): common vx = 3·1/5 = 0.6.
    expect(lg.velocity.x).toBeCloseTo(0.6, 1)
    expect(sm.velocity.x).toBeCloseTo(0.6, 1)
    // Both move horizontally — the downward bias is gone (without the settle pass the
    // stacked block holds ≈ g·dt·m_small/m_large ≈ 0.04 m/s of −vy).
    expect(Math.abs(lg.velocity.y)).toBeLessThan(0.005)
    expect(Math.abs(sm.velocity.y)).toBeLessThan(0.005)
    // The stack stayed intact and didn't sink.
    expect(lg.position.y).toBeCloseTo(1, 1)
    expect(sm.position.y - lg.position.y).toBeCloseTo(1, 1)
  })

  it('keeps the stack acceleration horizontal while friction acts (vertical balance)', () => {
    // Same stack, sampled during the sliding phase: friction decelerates the top block
    // and drags the bottom one, while gravity and the support balance vertically — so
    // a = F_net/m must be essentially horizontal. Before folding the settle support
    // into the acceleration/FBD, the vector leaned sharply down/up off-axis.
    const floor: Wall = { id: 'floor', type: 'wall', position: vec(0, 0), half: vec(10, 0.5) }
    const large = makeBall('large', vec(0, 1), { shape: rect(2, 0.5), radius: 2.1, mass: 4, friction: 0.7, restitution: 0 })
    const small = makeBall('small', vec(0, 2), { shape: square(0.5), radius: 0.71, mass: 1, friction: 1, restitution: 0 })
    small.velocity = vec(3, 0)
    const world = makeWorld([large, small], [floor])
    for (let i = 0; i < 5; i++) step(world) // into the sliding phase, vertically settled
    const [lg, sm] = world.balls
    expect(sm.velocity.x - lg.velocity.x).toBeGreaterThan(0.5) // still sliding ⇒ friction acts
    // Top block decelerates (−x), bottom is dragged forward (+x).
    expect(sm.acceleration.x).toBeLessThan(-1)
    expect(lg.acceleration.x).toBeGreaterThan(0.1)
    // Vertical forces balance, so the acceleration is essentially horizontal.
    expect(Math.abs(sm.acceleration.y)).toBeLessThan(0.3)
    expect(Math.abs(lg.acceleration.y)).toBeLessThan(0.3)
    // And the displayed net force (FBD sum) agrees: its vertical component ≈ 0.
    const netY = (b: (typeof world.balls)[number]) => b.appliedForces.reduce((s, f) => s + f.vector.y, 0)
    expect(Math.abs(netY(sm))).toBeLessThan(0.3 * sm.mass)
    expect(Math.abs(netY(lg))).toBeLessThan(0.3 * lg.mass)
  })

  it('has no periodic vertical-acceleration pulse in a resting stack', () => {
    // Stepping frame-by-frame, the stacked block used to show a large vertical
    // acceleration spike every ~5 frames: when the body-body pair resolved to exactly
    // touching, float noise dropped the contact in the settle pass on some frames and
    // the main pass's one-sweep residual leaked through. Detecting the settle contact
    // with a skin keeps it caught every frame, so vᵧ acceleration stays ≈ 0 throughout.
    const floor: Wall = { id: 'floor', type: 'wall', position: vec(0, 0), half: vec(10, 0.5) }
    const large = makeBall('large', vec(0, 1), { shape: rect(2, 0.5), radius: 2.1, mass: 4, friction: 0.7, restitution: 0 })
    const small = makeBall('small', vec(0, 2), { shape: square(0.5), radius: 0.71, mass: 1, friction: 1, restitution: 0 })
    small.velocity = vec(3, 0)
    const world = makeWorld([large, small], [floor])
    let maxAyAfterSettle = 0
    for (let i = 0; i < 120; i++) {
      step(world)
      if (i >= 3) maxAyAfterSettle = Math.max(maxAyAfterSettle, Math.abs(world.balls[1].acceleration.y))
    }
    // No pulse: the worst vertical acceleration over the whole run stays tiny (it spiked
    // to ≈ 2 m/s² periodically before the skinned settle detection).
    expect(maxAyAfterSettle).toBeLessThan(0.1)
  })
})
