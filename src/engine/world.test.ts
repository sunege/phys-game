import { describe, expect, it } from 'vitest'
import { FIXED_DT, G, type World } from './types'
import { DEFAULT_PARAMS, makeBall, step } from './world'
import {
  attractorGen,
  buoyancyForce,
  buoyancyPotentialEnergy,
  chargePotentialEnergy,
  COULOMB_K,
  coulombGen,
  dissipatedPower,
  electricFieldAt,
  fieldPotentialEnergy,
  fluidDragForce,
  kineticEnergy,
  magneticFieldAt,
  magneticForce,
  netForce,
  oscillationMultiplier,
  potentialEnergy,
  springPotentialEnergy,
  uniformElectricGen,
  uniformFieldPotentialEnergy,
} from './forces'
import { length, scale, vec, type Vec2 } from './vec'
import { angleInArc, arcSpan, circleVsArc } from './collision'
import type { Arc, Attractor, Ball, Charge, FieldZone, FluidZone, Goal, Rope, Slope, Spring, Wall } from './types'

const floor: Wall = { id: 'floor', type: 'wall', position: vec(0, -0.5), half: vec(50, 0.5) }
// Floor top surface sits at y = 0.

function makeWorld(overrides: Partial<World> = {}): World {
  return {
    params: { ...DEFAULT_PARAMS },
    balls: [],
    statics: [],
    reachedGoal: false,
    time: 0,
    ...overrides,
  }
}

function run(world: World, steps: number): World {
  for (let i = 0; i < steps; i++) step(world)
  return world
}

describe('integration', () => {
  it('free fall accelerates downward at -g (semi-implicit Euler is exact for constant a)', () => {
    const ball = makeBall('b', vec(0, 100))
    const world = makeWorld({ balls: [ball] })
    run(world, 60) // 1 second

    expect(world.time).toBeCloseTo(1, 6)
    expect(ball.velocity.y).toBeCloseTo(-G, 6)
    expect(ball.acceleration.y).toBeCloseTo(-G, 6)
    expect(ball.position.y).toBeLessThan(100)
  })

  it('does nothing to a still ball when gravity is disabled', () => {
    const ball = makeBall('b', vec(3, 3))
    const world = makeWorld({
      balls: [ball],
      params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
    run(world, 120)

    expect(ball.velocity).toEqual(vec(0, 0))
    expect(ball.position).toEqual(vec(3, 3))
  })

  it('scales acceleration with gravity strength (0–2G)', () => {
    const ball = makeBall('b', vec(0, 100))
    const world = makeWorld({ balls: [ball], params: { ...DEFAULT_PARAMS, gravityG: 2 } })
    step(world)
    expect(ball.acceleration.y).toBeCloseTo(-2 * G, 6)
  })
})

describe('drag (linear air resistance)', () => {
  it('converges to terminal velocity v_t = m·g / b under linear drag', () => {
    // m=1, g=G, b=2 ⇒ v_t = G/2 = 4.9 m/s downward.
    const ball = makeBall('b', vec(0, 1000), { mass: 1 })
    const world = makeWorld({ balls: [ball], params: { ...DEFAULT_PARAMS, drag: 2 } })
    run(world, 600) // 10 s — τ = m/b = 0.5 s, fully converged
    expect(ball.velocity.y).toBeCloseTo(-G / 2, 4)
    // Net acceleration is ~0 once terminal (drag balances gravity).
    expect(ball.acceleration.y).toBeCloseTo(0, 3)
  })

  it('terminal velocity scales with mass (heavier falls faster: v_t = m·g/b)', () => {
    const light = makeBall('l', vec(0, 1000), { mass: 1 })
    const heavy = makeBall('h', vec(5, 1000), { mass: 2 })
    const world = makeWorld({ balls: [light, heavy], params: { ...DEFAULT_PARAMS, drag: 2 } })
    run(world, 1500) // heavy has τ = m/b = 1 s; run long enough to converge
    expect(light.velocity.y).toBeCloseTo(-G / 2, 4) // 1·g/2
    expect(heavy.velocity.y).toBeCloseTo(-G, 4) // 2·g/2
  })

  it('is identical to plain free fall when drag is 0 (superposition baseline)', () => {
    const ball = makeBall('b', vec(0, 100))
    const world = makeWorld({ balls: [ball], params: { ...DEFAULT_PARAMS, drag: 0 } })
    run(world, 60)
    expect(ball.velocity.y).toBeCloseTo(-G, 6) // unchanged free fall
  })

  it('does not disturb a ball resting on the floor (no creep, no bounce) with drag on', () => {
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0.5 })
    const world = makeWorld({ balls: [ball], statics: [floor], params: { ...DEFAULT_PARAMS, drag: 2 } })
    let maxUp = 0
    for (let i = 0; i < 120; i++) {
      step(world)
      if (ball.velocity.y > maxUp) maxUp = ball.velocity.y
    }
    expect(maxUp).toBeLessThan(0.05)
    expect(ball.position.x).toBeCloseTo(0, 6) // no horizontal creep
  })
})

describe('collision', () => {
  it('rests a falling ball on the floor without sinking through it', () => {
    const ball = makeBall('b', vec(0, 5), { radius: 0.25 })
    const world = makeWorld({ balls: [ball], statics: [floor] })
    run(world, 300) // 5 seconds — plenty of time to fall and settle

    // Ball center should settle near radius above the floor top (y=0).
    expect(ball.position.y).toBeGreaterThan(0.15)
    expect(ball.position.y).toBeLessThan(0.35)
    expect(Math.abs(ball.velocity.y)).toBeLessThan(0.5)
  })
})

describe('restitution', () => {
  // Run a drop and return the largest upward velocity seen (a rebound).
  const maxReboundFromHeight = (y0: number, restitution = 0.5): number => {
    const ball = makeBall('b', vec(0, y0), { radius: 0.25, restitution })
    const world = makeWorld({ balls: [ball], statics: [floor] })
    let maxUp = 0
    for (let i = 0; i < 300; i++) {
      step(world)
      if (ball.velocity.y > maxUp) maxUp = ball.velocity.y
    }
    return maxUp
  }

  it('bounces a dropped ball consistently regardless of the exact start height', () => {
    // Each start height shifts where in a frame the ball reaches the floor.
    // Every one is a clear impact, so every one must rebound. Before the fix,
    // whether it bounced depended on whether the landing frame happened to begin
    // inside the resting-contact skin — a frame-phase lottery.
    for (let k = 0; k < 24; k++) {
      const y0 = 3 + k * 0.011
      expect(maxReboundFromHeight(y0), `drop from ${y0.toFixed(3)}`).toBeGreaterThan(1)
    }
  })

  it('does not bounce a ball already at rest on the floor (no jitter)', () => {
    // Inward speed from one frame of gravity (~0.16 m/s at 1G) is below the
    // impact threshold, so the support absorbs it — the ball never springs up.
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0.5 })
    const world = makeWorld({ balls: [ball], statics: [floor] })
    let maxUp = 0
    for (let i = 0; i < 120; i++) {
      step(world)
      if (ball.velocity.y > maxUp) maxUp = ball.velocity.y
    }
    expect(maxUp).toBeLessThan(0.05)
  })

  it('a bounce decays to rest (each rebound loses energy, then settles)', () => {
    const ball = makeBall('b', vec(0, 4), { radius: 0.25, restitution: 0.4 })
    const world = makeWorld({ balls: [ball], statics: [floor] })
    run(world, 600) // 10 s — long enough for the geometric decay to settle
    expect(ball.position.y).toBeGreaterThan(0.15)
    expect(ball.position.y).toBeLessThan(0.35)
    expect(Math.abs(ball.velocity.y)).toBeLessThan(0.5)
  })

  // A perfectly elastic ball must not GAIN energy over a long bounce sequence. The
  // bounce conserves the symplectic integrator's shadow energy (reboundNormalSpeed),
  // so the apex holds at the drop height instead of climbing every bounce — the old
  // naive reflection injected ≈½·g·|v|·dt per bounce and ran away (+40% in ~30 s).
  it('a perfectly elastic ball (e=1) conserves energy — no runaway gain', () => {
    const ball = makeBall('b', vec(0, 8), { radius: 0.25, restitution: 1 })
    const world = makeWorld({ balls: [ball], statics: [floor] })
    const e0 = kineticEnergy(ball) + potentialEnergy(ball, world.params)
    let maxE = e0
    let maxApex = ball.position.y
    for (let i = 0; i < 6000; i++) {
      // 100 s
      step(world)
      maxE = Math.max(maxE, kineticEnergy(ball) + potentialEnergy(ball, world.params))
      maxApex = Math.max(maxApex, ball.position.y)
    }
    expect(maxE).toBeLessThan(e0 * 1.03) // bounded (within-step wobble only), never grows
    expect(maxApex).toBeLessThan(8.1) // never climbs above the 8 m drop height
  })

  // A high but sub-unity restitution must eventually SETTLE, not bounce forever. The
  // energy injection used to cancel the (1−e²) loss for e≈0.8–0.9, leaving a tiny
  // never-decaying limit cycle (hundreds of bounces still going at 100 s).
  it('a near-elastic ball (e=0.9) still settles to rest', () => {
    const ball = makeBall('b', vec(0, 5), { radius: 0.25, restitution: 0.9 })
    const world = makeWorld({ balls: [ball], statics: [floor] })
    run(world, 3600) // 60 s
    expect(ball.position.y).toBeGreaterThan(0.15)
    expect(ball.position.y).toBeLessThan(0.35)
    expect(Math.abs(ball.velocity.y)).toBeLessThan(0.5)
  })
})

describe('friction', () => {
  it('decelerates a ball sliding on the floor and brings it to rest', () => {
    const ball = makeBall('b', vec(0, 0.25), {
      radius: 0.25,
      restitution: 0,
      velocity: vec(5, 0),
    })
    const world = makeWorld({
      balls: [ball],
      statics: [floor],
      params: { ...DEFAULT_PARAMS, friction: 1 },
    })

    const vxAfter1Step = (() => {
      step(world)
      return ball.velocity.x
    })()
    expect(vxAfter1Step).toBeLessThan(5) // it slowed down

    run(world, 120) // 2 more seconds
    expect(ball.velocity.x).toBeCloseTo(0, 2) // came to rest
    expect(ball.position.x).toBeGreaterThan(0) // and traveled forward first
  })

  it('does not slow a frictionless slide', () => {
    const ball = makeBall('b', vec(0, 0.25), {
      radius: 0.25,
      restitution: 0,
      velocity: vec(5, 0),
    })
    const world = makeWorld({
      balls: [ball],
      statics: [floor],
      params: { ...DEFAULT_PARAMS, friction: 0 },
    })
    run(world, 60)
    expect(ball.velocity.x).toBeCloseTo(5, 6)
  })
})

describe('static vs kinetic friction (separate coefficients)', () => {
  // Slope (-3,0)→(3,3): tanθ = 3/6 = 0.5. A resting ball stays put iff the STATIC
  // coefficient ≥ tanθ; whether it would slide is governed by static alone (the
  // driving grip), not by the kinetic coefficient.
  const slope: Slope = { id: 's', type: 'slope', a: vec(-3, 0), b: vec(3, 3) }
  const theta = Math.atan2(3, 6)
  const restingBall = () => {
    const r = 0.25
    const n = vec(-Math.sin(theta), Math.cos(theta)) // unit up-normal
    return makeBall('b', vec(n.x * r, 1.5 + n.y * r), { radius: r, restitution: 0 })
  }

  it('a high static coefficient holds a rest that a low kinetic one alone would not', () => {
    // μ = 0.8 ≥ tanθ = 0.5 holds it, even though μ′ = 0.2 < tanθ would slide.
    const held = restingBall()
    run(
      makeWorld({
        balls: [held],
        statics: [slope],
        params: { ...DEFAULT_PARAMS, friction: 0.2, staticFriction: 0.8 },
      }),
      200,
    )
    expect(length(held.velocity)).toBeLessThan(0.05) // stuck

    // Same kinetic μ′, but no separate static (μ = μ′ = 0.2 < tanθ): it slides off.
    const sliding = restingBall()
    run(
      makeWorld({
        balls: [sliding],
        statics: [slope],
        params: { ...DEFAULT_PARAMS, friction: 0.2 },
      }),
      200,
    )
    expect(length(sliding.velocity)).toBeGreaterThan(1) // slid away
  })

  it('a moving contact decelerates at the kinetic rate, not the static one', () => {
    // Already sliding at 5 m/s on flat ground: the drop per step is μ′·g·dt (kinetic),
    // independent of a much larger static coefficient.
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0, velocity: vec(5, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [floor],
      params: { ...DEFAULT_PARAMS, friction: 0.2, staticFriction: 1 },
    })
    step(world)
    // Kinetic drop = 0.2·g·dt; a static-governed drop (1·g·dt) would be 5× larger.
    expect(5 - ball.velocity.x).toBeCloseTo(0.2 * G * FIXED_DT, 6)
  })

  it('omitting staticFriction is identical to setting it equal to the kinetic value', () => {
    const mk = (params: Partial<typeof DEFAULT_PARAMS>) => {
      const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0, velocity: vec(5, 0) })
      const world = makeWorld({ balls: [ball], statics: [floor], params: { ...DEFAULT_PARAMS, ...params } })
      run(world, 90)
      return ball.velocity.x
    }
    expect(mk({ friction: 0.5 })).toBe(mk({ friction: 0.5, staticFriction: 0.5 }))
  })
})

describe('ball–ball collision', () => {
  // Two balls on a frictionless, gravity-free line so the only dynamics are the
  // pairwise impulse — the cleanest setting to audit momentum bookkeeping.
  const lineWorld = (a: Ball, b: Ball): World =>
    makeWorld({ balls: [a, b], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })

  it('conserves total momentum through a collision (Σ m·v unchanged)', () => {
    const a = makeBall('a', vec(-1, 0), { radius: 0.25, velocity: vec(4, 0) })
    const b = makeBall('b', vec(1, 0), { radius: 0.25 })
    const world = lineWorld(a, b)
    const p0 = a.mass * a.velocity.x + b.mass * b.velocity.x
    run(world, 60)
    const p1 = a.mass * a.velocity.x + b.mass * b.velocity.x
    expect(p1).toBeCloseTo(p0, 6)
    expect(b.velocity.x).toBeGreaterThan(0) // the struck ball really moved off
  })

  it('exchanges velocity for an equal-mass elastic head-on hit (e=1)', () => {
    const a = makeBall('a', vec(-1, 0), { radius: 0.25, velocity: vec(4, 0), restitution: 1 })
    const b = makeBall('b', vec(1, 0), { radius: 0.25, restitution: 1 })
    run(lineWorld(a, b), 60)
    expect(a.velocity.x).toBeCloseTo(0, 2) // cue stops dead
    expect(b.velocity.x).toBeCloseTo(4, 2) // target takes the whole speed
  })

  it('moves together (no rebound) for a perfectly inelastic hit (e=0)', () => {
    const a = makeBall('a', vec(-1, 0), { radius: 0.25, velocity: vec(4, 0), restitution: 0 })
    const b = makeBall('b', vec(1, 0), { radius: 0.25, restitution: 0 })
    run(lineWorld(a, b), 60)
    // Both leave at the center-of-mass velocity (m·4)/(2m) = 2 m/s.
    expect(a.velocity.x).toBeCloseTo(2, 1)
    expect(b.velocity.x).toBeCloseTo(2, 1)
  })

  it('lets a heavy ball drive a light one off faster than itself (mass matters)', () => {
    const heavy = makeBall('h', vec(-1, 0), { radius: 0.25, velocity: vec(4, 0), mass: 3, restitution: 1 })
    const light = makeBall('l', vec(1, 0), { radius: 0.25, mass: 1, restitution: 1 })
    const world = lineWorld(heavy, light)
    const p0 = heavy.mass * heavy.velocity.x + light.mass * light.velocity.x
    run(world, 60)
    const p1 = heavy.mass * heavy.velocity.x + light.mass * light.velocity.x
    expect(p1).toBeCloseTo(p0, 6) // momentum still conserved
    expect(light.velocity.x).toBeGreaterThan(heavy.velocity.x) // light flung ahead
    expect(light.velocity.x).toBeCloseTo(6, 1) // 2·m_h/(m_h+m_l)·u = 6
  })

  it('does not jitter two balls already resting in contact (no spurious impulse)', () => {
    // Overlapping but at rest: the impact gate (approach speed below threshold)
    // means no impulse is applied; position correction just separates them.
    const a = makeBall('a', vec(-0.24, 0), { radius: 0.25 })
    const b = makeBall('b', vec(0.24, 0), { radius: 0.25 })
    run(lineWorld(a, b), 60)
    expect(Math.abs(a.velocity.x)).toBeLessThan(0.05)
    expect(Math.abs(b.velocity.x)).toBeLessThan(0.05)
  })

  it('is deterministic for a ball–ball collision (same in, same out)', () => {
    const build = (): World =>
      lineWorld(
        makeBall('a', vec(-1, 0), { radius: 0.25, velocity: vec(4, 0), restitution: 0.6 }),
        makeBall('b', vec(1, 0), { radius: 0.25, mass: 2, restitution: 0.6 }),
      )
    const x = run(build(), 90)
    const y = run(build(), 90)
    expect(x.balls[0].velocity).toEqual(y.balls[0].velocity)
    expect(x.balls[1].velocity).toEqual(y.balls[1].velocity)
  })
})

describe('free-body diagram (applied forces)', () => {
  it('records only gravity as the net force during free fall', () => {
    const ball = makeBall('b', vec(0, 100)) // m = 1
    const world = makeWorld({ balls: [ball] })
    step(world)
    expect(ball.appliedForces.map((f) => f.kind)).toEqual(['gravity'])
    const net = netForce(ball)
    expect(net.x).toBeCloseTo(0, 6)
    expect(net.y).toBeCloseTo(-G, 6) // net = m·g downward
    expect(dissipatedPower(ball)).toBe(0) // no friction/drag → no heat
  })

  it('balances gravity with a normal force ≈ m·g on flat ground (resultant ≈ 0)', () => {
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0 })
    const world = makeWorld({ balls: [ball], statics: [floor] })
    run(world, 200) // settle at rest

    const normal = ball.appliedForces.find((f) => f.kind === 'normal')
    expect(normal).toBeDefined()
    expect(normal!.vector.y).toBeCloseTo(G, 0) // up, ≈ 9.8 N
    expect(Math.abs(normal!.vector.x)).toBeLessThan(0.1)
    expect(length(netForce(ball))).toBeLessThan(0.3) // forces cancel
  })

  it('scales the normal force with mass (heavier presses harder)', () => {
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0, mass: 2 })
    const world = makeWorld({ balls: [ball], statics: [floor] })
    run(world, 200)
    const normal = ball.appliedForces.find((f) => f.kind === 'normal')
    expect(normal!.vector.y).toBeCloseTo(2 * G, 0) // 2·m·g
  })

  it('records a normal force ≈ m·g·cosθ on a resting slope (resultant ≈ 0)', () => {
    // Slope (-3,0)→(3,3): θ = atan2(3,6). Place the ball on the surface, offset
    // by its radius along the up-pointing normal, and let high friction hold it.
    const slope: Slope = { id: 's', type: 'slope', a: vec(-3, 0), b: vec(3, 3) }
    const theta = Math.atan2(3, 6)
    const r = 0.25
    const n = vec(-Math.sin(theta), Math.cos(theta)) // unit up-normal of the slope
    const center = vec(0 + n.x * r, 1.5 + n.y * r) // segment midpoint + r·n
    const ball = makeBall('b', center, { radius: r, restitution: 0 })
    const world = makeWorld({
      balls: [ball],
      statics: [slope],
      params: { ...DEFAULT_PARAMS, friction: 1 }, // μ=1 ≥ tanθ=0.5 → stays put
    })
    run(world, 200)

    const normal = ball.appliedForces.find((f) => f.kind === 'normal')
    expect(normal).toBeDefined()
    expect(length(normal!.vector)).toBeCloseTo(G * Math.cos(theta), 0) // ≈ 8.76 N
    expect(length(netForce(ball))).toBeLessThan(1) // gravity + normal + friction ≈ 0
  })
})

describe('free-body diagram (application points)', () => {
  it('applies normal & friction at the contact point, not the centre', () => {
    // A ball sliding on the floor: both contact forces act at its underside
    // (offset −radius along y), so the FBD arrows start at the surface.
    const r = 0.25
    const ball = makeBall('b', vec(0, r), { radius: r, restitution: 0, velocity: vec(4, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [floor],
      params: { ...DEFAULT_PARAMS, friction: 0.5 },
    })
    step(world)
    const normal = ball.appliedForces.find((f) => f.kind === 'normal')
    const friction = ball.appliedForces.find((f) => f.kind === 'friction')
    expect(normal!.at!.x).toBeCloseTo(0, 6)
    expect(normal!.at!.y).toBeCloseTo(-r, 6) // contact point below the centre
    expect(friction!.at!.y).toBeCloseTo(-r, 6)
  })

  it('leaves body forces (gravity) without an application point', () => {
    const ball = makeBall('b', vec(0, 100))
    step(makeWorld({ balls: [ball] }))
    expect(ball.appliedForces.find((f) => f.kind === 'gravity')!.at).toBeUndefined()
  })

  it('applies the spring force at the attachment point on the ball perimeter', () => {
    const r = 0.3
    const ball = makeBall('m', vec(3, 0), { radius: r })
    const spring: Spring = {
      id: 's', type: 'spring', a: { anchor: vec(0, 0) }, b: { body: 'm' }, k: 20, restLength: 0,
    }
    const world = makeWorld({
      balls: [ball],
      springs: [spring],
      params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
    step(world)
    const sp = ball.appliedForces.find((f) => f.kind === 'spring')
    // The anchor lies at −x of the ball, so the spring attaches at its −x edge.
    expect(sp!.at!.x).toBeCloseTo(-r, 6)
    expect(Math.abs(sp!.at!.y)).toBeLessThan(1e-9)
  })

  it('applies ball–ball contact forces at the shared point between the balls', () => {
    const r = 0.25
    const a = makeBall('a', vec(-1, 0), { radius: r, velocity: vec(4, 0) })
    const b = makeBall('b', vec(1, 0), { radius: r })
    const world = makeWorld({ balls: [a, b], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })
    let ca, cb
    for (let i = 0; i < 60; i++) {
      step(world)
      ca = a.appliedForces.find((f) => f.kind === 'contact')
      cb = b.appliedForces.find((f) => f.kind === 'contact')
      if (ca && cb) break
    }
    // a's point is toward +x (offset +r), b's toward −x (offset −r), and the two
    // coincide in world space — the single shared contact point.
    expect(ca!.at!.x).toBeCloseTo(r, 6)
    expect(cb!.at!.x).toBeCloseTo(-r, 6)
    expect(a.position.x + ca!.at!.x).toBeCloseTo(b.position.x + cb!.at!.x, 6)
  })
})

describe('energy dissipation (heat)', () => {
  it('turns kinetic energy into heat, conserving the total on flat ground', () => {
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0, velocity: vec(5, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [floor],
      params: { ...DEFAULT_PARAMS, friction: 0.5 },
    })
    const ke0 = kineticEnergy(ball) // ½·1·5² = 12.5 J

    let heat = 0
    for (let i = 0; i < 240; i++) {
      step(world)
      heat += dissipatedPower(ball) * FIXED_DT
    }

    expect(ball.velocity.x).toBeCloseTo(0, 2) // came to rest
    // Flat ground ⇒ PE unchanged, so all the lost KE shows up as heat.
    expect(heat).toBeCloseTo(ke0, 0) // within ~0.5 J of 12.5 J
  })

  it('dissipates no heat in a frictionless, dragless slide', () => {
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0, velocity: vec(5, 0) })
    const world = makeWorld({ balls: [ball], statics: [floor], params: { ...DEFAULT_PARAMS, friction: 0 } })
    let heat = 0
    for (let i = 0; i < 60; i++) {
      step(world)
      heat += dissipatedPower(ball) * FIXED_DT
    }
    expect(heat).toBe(0)
  })
})

describe('spring (Hooke connector)', () => {
  // A mass on a horizontal, frictionless, gravity-free track tethered to a fixed
  // anchor at the origin (restLength 0) — pure SHM. Released from rest at x0, it
  // oscillates about the anchor with period T = 2π√(m/k); energy shuttles between
  // kinetic and elastic with a conserved total.
  const shmWorld = (k: number, x0: number, m = 1, damping = 0): World => {
    const ball = makeBall('m', vec(x0, 0), { mass: m })
    const spring: Spring = {
      id: 's', type: 'spring', a: { anchor: vec(0, 0) }, b: { body: 'm' }, k, restLength: 0, damping,
    }
    return makeWorld({
      balls: [ball],
      springs: [spring],
      params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
  }

  it('oscillates at the simple-harmonic period T = 2π√(m/k)', () => {
    const k = 20, m = 1, x0 = 3
    const world = shmWorld(k, x0, m)
    const ball = world.balls[0]
    const xs: number[] = []
    for (let i = 0; i < 200; i++) {
      step(world)
      xs.push(ball.position.x)
    }
    // The deepest trough in the first ~2 s is the far turning point at t = T/2.
    let trough = 10
    for (let i = 11; i < 120; i++) if (xs[i] < xs[trough]) trough = i
    const T = 2 * Math.PI * Math.sqrt(m / k)
    expect((2 * (trough + 1)) / 60).toBeCloseTo(T, 1) // full period within ~0.05 s
  })

  it('records the spring force in the free-body diagram, pulling toward the anchor', () => {
    const world = shmWorld(20, 3)
    step(world)
    const spring = world.balls[0].appliedForces.find((f) => f.kind === 'spring')
    expect(spring).toBeDefined()
    // Stretched from anchor(0)→ball(+3): the force on the ball points back to −x.
    expect(spring!.vector.x).toBeLessThan(0)
    expect(Math.abs(spring!.vector.y)).toBeLessThan(1e-9)
  })

  it('records one spring arrow per spring (not the summed force)', () => {
    const ball = makeBall('m', vec(0, 0))
    const sa: Spring = { id: 'a', type: 'spring', a: { anchor: vec(3, 0) }, b: { body: 'm' }, k: 10, restLength: 0 }
    const sb: Spring = { id: 'b', type: 'spring', a: { anchor: vec(0, 3) }, b: { body: 'm' }, k: 10, restLength: 0 }
    const world = makeWorld({ balls: [ball], springs: [sa, sb], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })
    step(world)
    const arrows = world.balls[0].appliedForces.filter((f) => f.kind === 'spring')
    expect(arrows).toHaveLength(2)
    // Spring A (anchor at +x) pulls the ball toward +x; spring B (anchor at +y) toward +y.
    expect(arrows.some((a) => a.vector.x > 0 && Math.abs(a.vector.y) < 1e-9)).toBe(true)
    expect(arrows.some((a) => a.vector.y > 0 && Math.abs(a.vector.x) < 1e-9)).toBe(true)
    // The arrows still sum to the net spring force that drives the motion.
    const sum = arrows.reduce((s, a) => ({ x: s.x + a.vector.x, y: s.y + a.vector.y }), { x: 0, y: 0 })
    expect(sum).toMatchObject({ x: 30, y: 30 })
  })

  it('conserves KE + elastic PE without damping (total ≈ constant)', () => {
    const k = 20, m = 1, x0 = 3
    const world = shmWorld(k, x0, m)
    const ball = world.balls[0]
    const e0 = springPotentialEnergy(world) + kineticEnergy(ball) // ½·k·x0² = 90 J
    let minE = e0, maxE = e0
    for (let i = 0; i < 600; i++) {
      step(world)
      const e = springPotentialEnergy(world) + kineticEnergy(ball)
      minE = Math.min(minE, e)
      maxE = Math.max(maxE, e)
    }
    // Semi-implicit Euler keeps the energy bounded (no growth), oscillating
    // within a few % — the conservation law, visible to the player.
    expect(maxE).toBeLessThan(e0 * 1.06)
    expect(minE).toBeGreaterThan(e0 * 0.94)
  })

  it('stays bounded across a sweep of k (no semi-implicit blow-up within caps)', () => {
    for (const k of [1, 5, 20, 50, 100, 200]) {
      const world = shmWorld(k, 3)
      const ball = world.balls[0]
      for (let i = 0; i < 600; i++) step(world)
      expect(Number.isFinite(ball.position.x)).toBe(true)
      expect(Math.abs(ball.position.x)).toBeLessThan(10) // amplitude ≈ 3, never diverges
    }
  })

  it('bleeds energy out of the oscillation when damped', () => {
    const world = shmWorld(20, 3, 1, 2) // c = 2 → underdamped, decays over a few s
    const ball = world.balls[0]
    const e0 = springPotentialEnergy(world) + kineticEnergy(ball)
    for (let i = 0; i < 600; i++) step(world)
    const e1 = springPotentialEnergy(world) + kineticEnergy(ball)
    expect(e1).toBeLessThan(e0 * 0.5) // lost well over half its energy to damping
  })
})

describe('rope (inextensible connector)', () => {
  // A ball tethered to a fixed anchor by an inextensible rope of length L. Unlike
  // the spring, the rope is a hard constraint: it transmits tension only and never
  // stretches past L, but goes slack (no force) when the ball is closer than L.
  const ropeWorld = (
    anchor: Vec2,
    ballPos: Vec2,
    L: number,
    opts: { ball?: Parameters<typeof makeBall>[2]; rope?: Partial<Rope>; gravity?: boolean; vel?: Vec2 } = {},
  ): World => {
    const ball = makeBall('m', ballPos, { ...opts.ball, ...(opts.vel ? { velocity: opts.vel } : {}) })
    const rope: Rope = { id: 'r', type: 'rope', a: { anchor }, b: { body: 'm' }, length: L, ...opts.rope }
    return makeWorld({
      balls: [ball],
      ropes: [rope],
      params: { ...DEFAULT_PARAMS, gravityEnabled: opts.gravity ?? true },
    })
  }

  const distTo = (b: Ball, p: Vec2) => length(vec(b.position.x - p.x, b.position.y - p.y))

  it('never stretches past its length (taut hang stays at L)', () => {
    const anchor = vec(0, 5)
    const world = ropeWorld(anchor, vec(0, 2), 3) // hangs straight down, taut at L=3
    const ball = world.balls[0]
    let maxLen = 0
    for (let i = 0; i < 300; i++) {
      step(world)
      maxLen = Math.max(maxLen, distTo(ball, anchor))
    }
    expect(maxLen).toBeLessThan(3 + 0.02) // bounded at L, never creeps longer
    expect(ball.position.y).toBeCloseTo(2, 1) // settles hanging at L below the anchor
  })

  it('records the tension in the free-body diagram ≈ m·g, pulling toward the anchor', () => {
    const anchor = vec(0, 5)
    const world = ropeWorld(anchor, vec(0, 2), 3, { ball: { mass: 1 } })
    const ball = world.balls[0]
    for (let i = 0; i < 200; i++) step(world) // let it settle to a steady hang
    const tension = ball.appliedForces.find((f) => f.kind === 'tension')
    expect(tension).toBeDefined()
    // Steady hang: tension balances weight, T ≈ m·g = 9.8 N, pointing up to the anchor.
    expect(length(tension!.vector)).toBeCloseTo(9.8, 0)
    expect(tension!.vector.y).toBeGreaterThan(0)
    expect(Math.abs(tension!.vector.x)).toBeLessThan(0.5)
    // Attached at the top of the ball (toward the anchor).
    expect(tension!.at!.y).toBeGreaterThan(0)
  })

  it('is inert while slack — a tethered ball below the anchor free-falls until taut', () => {
    const anchor = vec(0, 5)
    const world = ropeWorld(anchor, vec(0, 4), 3) // separation 1 < L=3 → slack
    const ball = world.balls[0]
    for (let i = 0; i < 5; i++) step(world)
    // Pure free fall: no tension force, acceleration ≈ −g.
    expect(ball.appliedForces.some((f) => f.kind === 'tension')).toBe(false)
    expect(ball.acceleration.y).toBeCloseTo(-9.8, 1)
  })

  it('swings as a pendulum (length held, tangential motion preserved)', () => {
    const anchor = vec(0, 5)
    const world = ropeWorld(anchor, vec(3, 5), 3) // released from horizontal, taut at L=3
    const ball = world.balls[0]
    let minLen = Infinity
    let maxLen = 0
    for (let i = 0; i < 200; i++) {
      step(world)
      const len = distTo(ball, anchor)
      minLen = Math.min(minLen, len)
      maxLen = Math.max(maxLen, len)
    }
    expect(maxLen).toBeLessThan(3 + 0.05)
    expect(minLen).toBeGreaterThan(3 - 0.05) // stays on the arc of radius L
    // It actually swings down past the bottom of the arc with real speed.
    expect(ball.position.y).toBeLessThan(3.5)
    expect(length(ball.velocity)).toBeGreaterThan(1)
  })

  it('conserves KE + gravitational PE over many swings (bounded, no secular drift)', () => {
    const anchor = vec(0, 5)
    const world = ropeWorld(anchor, vec(3, 5), 3) // released from horizontal (90°)
    const ball = world.balls[0]
    const energy = () => kineticEnergy(ball) + potentialEnergy(ball, world.params)
    const e0 = energy() // = m·g·5 = 49 J, all potential
    // The rope solves its constraint at the velocity level against the start-of-
    // step geometry (Box2D-style), so an ideal rope does no work: it removes only
    // the radial velocity gravity injects (⟂ to the swing). Over the first swing
    // to the bottom of the arc (~1 s) the total stays within ~1%.
    for (let i = 0; i < 60; i++) step(world)
    expect(energy()).toBeGreaterThan(e0 * 0.97) // < 3% off reaching the goal
    // Over many swings the energy only fluctuates within a small Baumgarte band
    // around the initial value — it does NOT secularly decay (the old hard-snap
    // solver bled ~40% over 30 s) nor blow up. Track the band over 30 s.
    let lo = e0
    let hi = e0
    for (let i = 0; i < 1800; i++) {
      step(world)
      const e = energy()
      lo = Math.min(lo, e)
      hi = Math.max(hi, e)
    }
    expect(lo).toBeGreaterThan(e0 * 0.95) // no secular decay — stays near 100%
    expect(hi).toBeLessThan(e0 * 1.02) // bounded — no runaway energy injection
  })

  it('goes slack above the anchor — a string, not a rigid rod (bob falls freely)', () => {
    // Bob held taut but ABOVE and beside the anchor: gravity points partly inward
    // (toward the anchor = shortening the rope), so a real string goes slack and
    // the bob falls straight down. A rigid rod would instead hold it on the circle
    // and swing it along the arc. This is the tension-only velocity clamp at work.
    const anchor = vec(0, 5)
    const L = Math.sqrt(8) // distance from (0,5) to (2,7): starts exactly taut
    const world = ropeWorld(anchor, vec(2, 7), L)
    const ball = world.balls[0]
    for (let i = 0; i < 30; i++) step(world)
    expect(distTo(ball, anchor)).toBeLessThan(L - 0.3) // slack — not held on the circle
    expect(Math.abs(ball.position.x - 2)).toBeLessThan(0.02) // fell vertically, not along an arc
    expect(ball.appliedForces.some((f) => f.kind === 'tension')).toBe(false)
    expect(ball.acceleration.y).toBeCloseTo(-9.8, 1) // free fall
  })

  it('records tension in the acceleration scope (a = F_net/m, centripetal at the bottom)', () => {
    // Tension is a sustained constraint force, so it belongs in the acceleration
    // the player sees — the displayed acceleration must equal the net free-body
    // force / mass at every step, and point UP (centripetal) near the bottom of
    // the swing rather than merely tracking gravity (which is always −y).
    const anchor = vec(0, 5)
    const world = ropeWorld(anchor, vec(3, 5), 3) // horizontal release, taut pendulum
    const ball = world.balls[0]
    let maxAy = -Infinity
    for (let i = 0; i < 120; i++) {
      step(world)
      const expected = scale(netForce(ball), 1 / ball.mass)
      expect(ball.acceleration.x).toBeCloseTo(expected.x, 4)
      expect(ball.acceleration.y).toBeCloseTo(expected.y, 4)
      maxAy = Math.max(maxAy, ball.acceleration.y)
    }
    expect(maxAy).toBeGreaterThan(5) // net force points up near the bottom (centripetal)
  })

  it('snaps when the tension exceeds breakTension, then free-falls', () => {
    const anchor = vec(0, 5)
    const world = ropeWorld(anchor, vec(0, 2), 3, { rope: { breakTension: 5 } }) // T ≈ m·g ≈ 9.8 > 5
    const ball = world.balls[0]
    run(world, 60)
    expect(world.ropes![0].broken).toBe(true)
    expect(ball.position.y).toBeLessThan(1) // fell well past the old hang point (y=2)
  })

  it('holds (does not break) when the tension stays under breakTension', () => {
    const anchor = vec(0, 5)
    const world = ropeWorld(anchor, vec(0, 2), 3, { rope: { breakTension: 50 } }) // 9.8 < 50
    const ball = world.balls[0]
    run(world, 300)
    expect(world.ropes![0].broken).toBeFalsy()
    expect(ball.position.y).toBeCloseTo(2, 1) // still hanging at L
  })

  it('is deterministic (identical runs give identical state)', () => {
    const a = ropeWorld(vec(0, 5), vec(3, 5), 3)
    const b = ropeWorld(vec(0, 5), vec(3, 5), 3)
    run(a, 200)
    run(b, 200)
    expect(a.balls[0].position).toEqual(b.balls[0].position)
    expect(a.balls[0].velocity).toEqual(b.balls[0].velocity)
  })

  it('leaves a rope-free world bit-identical (empty/undefined ropes are a no-op)', () => {
    const withEmpty = makeWorld({ balls: [makeBall('b', vec(0, 100))], ropes: [] })
    const without = makeWorld({ balls: [makeBall('b', vec(0, 100))] })
    run(withEmpty, 120)
    run(without, 120)
    expect(withEmpty.balls[0].position).toEqual(without.balls[0].position)
    expect(withEmpty.balls[0].velocity).toEqual(without.balls[0].velocity)
  })
})

describe('rigid rod (fixed-length joint)', () => {
  // A rod is a rope with `rigid: true`: a *bidirectional* length constraint that
  // resists both stretching past L and compressing below L (a rope only does the
  // former, going slack when the ends close).
  const rodWorld = (
    anchor: Vec2,
    ballPos: Vec2,
    L: number,
    opts: { ball?: Parameters<typeof makeBall>[2]; gravity?: boolean; vel?: Vec2 } = {},
  ): World => {
    const ball = makeBall('m', ballPos, { ...opts.ball, ...(opts.vel ? { velocity: opts.vel } : {}) })
    const rod: Rope = { id: 'r', type: 'rope', rigid: true, a: { anchor }, b: { body: 'm' }, length: L }
    return makeWorld({
      balls: [ball],
      ropes: [rod],
      params: { ...DEFAULT_PARAMS, gravityEnabled: opts.gravity ?? true },
    })
  }
  const distTo = (b: Ball, p: Vec2) => length(vec(b.position.x - p.x, b.position.y - p.y))

  it('holds its length when the ends are pushed together (resists compression)', () => {
    // Ball sits directly above its anchor at separation 1, with the rod's length 3.
    // A rope would stay slack and let it fall to the anchor; a rod must push it back
    // out to length 3, holding it up like a stiff strut.
    const anchor = vec(0, 2)
    const world = rodWorld(anchor, vec(0, 3), 3) // separation 1 < L=3 → compressed
    const ball = world.balls[0]
    let minLen = Infinity
    for (let i = 0; i < 400; i++) {
      step(world)
      minLen = Math.min(minLen, distTo(ball, anchor))
    }
    // The rod pushes the compressed ball back out (a rope would let it collapse to the
    // anchor): it never gets crushed below its starting separation, and it settles
    // standing straight up at exactly length L above the anchor.
    expect(minLen).toBeGreaterThan(1 - 0.1)
    expect(distTo(ball, anchor)).toBeCloseTo(3, 1)
    expect(ball.position.y).toBeCloseTo(5, 1) // L=3 straight up from the anchor at y=2
  })

  it('never stretches past its length either (taut hang, same as a rope)', () => {
    const anchor = vec(0, 5)
    const world = rodWorld(anchor, vec(0, 2), 3) // hangs straight down at L=3
    const ball = world.balls[0]
    let maxLen = 0
    for (let i = 0; i < 300; i++) {
      step(world)
      maxLen = Math.max(maxLen, distTo(ball, anchor))
    }
    expect(maxLen).toBeLessThan(3 + 0.05)
    expect(ball.position.y).toBeCloseTo(2, 1)
  })

  it('pins a ball that starts exactly at L on the circle of radius L (both bounds active)', () => {
    const anchor = vec(0, 5)
    const world = rodWorld(anchor, vec(3, 5), 3) // released from horizontal, taut at L=3
    const ball = world.balls[0]
    let minLen = Infinity
    let maxLen = 0
    for (let i = 0; i < 200; i++) {
      step(world)
      const len = distTo(ball, anchor)
      minLen = Math.min(minLen, len)
      maxLen = Math.max(maxLen, len)
    }
    // Stays on the rigid circle of radius L from both sides — it swings like a rod
    // pendulum without the length wandering.
    expect(maxLen).toBeLessThan(3 + 0.05)
    expect(minLen).toBeGreaterThan(3 - 0.05)
  })

  it('records an axial force in the free-body diagram (tension when hanging)', () => {
    const anchor = vec(0, 5)
    const world = rodWorld(anchor, vec(0, 2), 3, { ball: { mass: 1 } })
    const ball = world.balls[0]
    for (let i = 0; i < 200; i++) step(world)
    const axial = ball.appliedForces.find((f) => f.kind === 'tension')
    expect(axial).toBeDefined()
    expect(length(axial!.vector)).toBeCloseTo(9.8, 0) // balances weight, pointing up
    expect(axial!.vector.y).toBeGreaterThan(0)
  })

  it('aims each rod force along its own rod for a ball shared by two rods', () => {
    // A ball held by two non-parallel rods to two anchors — the same shared-ball path
    // as a rigid double pendulum's middle joint. Each rod must show its own tension
    // arrow directed along that rod; the bug recorded the ball's *total* Δv for every
    // rope it touched, so both arrows pointed along the resultant (straight up here)
    // instead of along their respective rods.
    const aL = vec(-2, 5)
    const aR = vec(2, 5)
    const L = Math.hypot(2, 2)
    const ball = makeBall('b', vec(0, 3), { mass: 1 }) // hangs in symmetric equilibrium
    const rodL: Rope = { id: 'rL', type: 'rope', rigid: true, a: { anchor: aL }, b: { body: 'b' }, length: L }
    const rodR: Rope = { id: 'rR', type: 'rope', rigid: true, a: { anchor: aR }, b: { body: 'b' }, length: L }
    const world = makeWorld({
      balls: [ball],
      ropes: [rodL, rodR],
      params: { ...DEFAULT_PARAMS, gravityEnabled: true },
    })
    for (let i = 0; i < 60; i++) step(world) // settle to steady hang
    const b = world.balls[0]
    const tensions = b.appliedForces.filter((f) => f.kind === 'tension')
    expect(tensions.length).toBe(2)
    const cross = (u: Vec2, w: Vec2) => Math.abs(u.x * w.y - u.y * w.x)
    const unit = (v: Vec2) => scale(v, 1 / length(v))
    const dirL = unit(vec(aL.x - b.position.x, aL.y - b.position.y))
    const dirR = unit(vec(aR.x - b.position.x, aR.y - b.position.y))
    // Each rod carries a real tension (~mg/(2·sin45°) ≈ 6.9 N) directed along itself,
    // and the two rods clearly diverge — so this fails if both arrows pointed along the
    // resultant (which is vertical here, off both rod axes).
    const alongL = tensions.some((t) => length(t.vector) > 1 && cross(unit(t.vector), dirL) < 0.03)
    const alongR = tensions.some((t) => length(t.vector) > 1 && cross(unit(t.vector), dirR) < 0.03)
    expect(alongL).toBe(true)
    expect(alongR).toBe(true)
    expect(cross(dirL, dirR)).toBeGreaterThan(0.5) // the rods are genuinely non-parallel
  })

  it('a non-rigid rope leaves a compressed ball to fall (contrast with the rod)', () => {
    // Same compressed geometry, but an ordinary rope: it stays slack and the ball
    // free-falls toward the anchor — proving the rod's resistance comes from `rigid`.
    const ball = makeBall('m', vec(0, 3), {})
    const rope: Rope = { id: 'r', type: 'rope', a: { anchor: vec(0, 2) }, b: { body: 'm' }, length: 3 }
    const world = makeWorld({ balls: [ball], ropes: [rope], params: { ...DEFAULT_PARAMS, gravityEnabled: true } })
    for (let i = 0; i < 5; i++) step(world)
    expect(world.balls[0].appliedForces.some((f) => f.kind === 'tension')).toBe(false)
    expect(world.balls[0].acceleration.y).toBeCloseTo(-9.8, 1) // pure free fall
  })
})

describe('pulley (fixed pulley / Atwood machine)', () => {
  // Two balls joined by an inextensible rope routed over two fixed pulley points at
  // the top (the two tangent points of a wheel). Each ball hangs straight down from
  // its own pulley, so both rope segments are vertical — a textbook Atwood machine.
  // The constraint is on the *total path length*: a-seg + (fixed mid) + b-seg ≤ L.
  const atwood = (massA: number, massB: number, opts: { length?: number } = {}): World => {
    // pulleys at (-1,8),(1,8): mid = 2; a-seg from (-1,5) = 3; b-seg from (1,3) = 5;
    // taut total length L = 10.
    const a = makeBall('a', vec(-1, 5), { mass: massA, radius: 0.2, restitution: 0 })
    const b = makeBall('b', vec(1, 3), { mass: massB, radius: 0.2, restitution: 0 })
    const rope: Rope = {
      id: 'r',
      type: 'rope',
      a: { body: 'a' },
      b: { body: 'b' },
      length: opts.length ?? 10,
      pulleys: [vec(-1, 8), vec(1, 8)],
    }
    return makeWorld({ balls: [a, b], ropes: [rope] })
  }

  it('heavier side descends, lighter rises, by equal amounts (inextensible)', () => {
    const world = atwood(3, 1) // a heavy, b light
    const [a, b] = world.balls
    run(world, 30)
    expect(a.velocity.y).toBeLessThan(-1) // heavy a descends
    expect(b.velocity.y).toBeGreaterThan(1) // light b rises
    // Equal and opposite vertical speeds: the rope pays out one side as it takes in
    // the other (total length fixed), and both segments are vertical, so |v_a|=|v_b|.
    expect(Math.abs(a.velocity.y + b.velocity.y)).toBeLessThan(0.05)
    expect(Math.abs(a.velocity.x)).toBeLessThan(1e-6)
    expect(Math.abs(b.velocity.x)).toBeLessThan(1e-6)
  })

  it('accelerates at the Atwood value a = (m1−m2)/(m1+m2)·g', () => {
    const world = atwood(3, 1)
    const [a] = world.balls
    // Average the recorded acceleration over steady steps (the per-step Baumgarte
    // correction wobbles a few % around the ideal value).
    let sum = 0
    let n = 0
    for (let i = 0; i < 20; i++) {
      step(world)
      if (i >= 5) {
        sum += a.acceleration.y
        n++
      }
    }
    const expected = -((3 - 1) / (3 + 1)) * G // heavy a descends ⇒ negative ≈ −4.9
    expect(sum / n).toBeCloseTo(expected, 0)
  })

  it('applies the same tension to both sides (a fixed pulley redirects, no gain)', () => {
    const world = atwood(3, 1)
    const [a, b] = world.balls
    run(world, 10)
    const tA = a.appliedForces.find((f) => f.kind === 'tension')
    const tB = b.appliedForces.find((f) => f.kind === 'tension')
    expect(tA).toBeDefined()
    expect(tB).toBeDefined()
    // One rope, one tension: equal magnitude on both balls, each pulling up toward
    // its own pulley.
    expect(length(tA!.vector)).toBeCloseTo(length(tB!.vector), 4)
    expect(tA!.vector.y).toBeGreaterThan(0)
    expect(tB!.vector.y).toBeGreaterThan(0)
  })

  it('records tension in the acceleration scope (a = F_net/m for both balls)', () => {
    const world = atwood(3, 1)
    const [a, b] = world.balls
    for (let i = 0; i < 30; i++) {
      step(world)
      const ea = scale(netForce(a), 1 / a.mass)
      const eb = scale(netForce(b), 1 / b.mass)
      expect(a.acceleration.y).toBeCloseTo(ea.y, 4)
      expect(b.acceleration.y).toBeCloseTo(eb.y, 4)
    }
  })

  it('conserves KE + gravitational PE (the ideal rope does no work)', () => {
    const world = atwood(3, 1)
    const [a, b] = world.balls
    const energy = () =>
      kineticEnergy(a) +
      potentialEnergy(a, world.params) +
      kineticEnergy(b) +
      potentialEnergy(b, world.params)
    const e0 = energy()
    let lo = e0
    let hi = e0
    for (let i = 0; i < 40; i++) {
      step(world)
      const e = energy()
      lo = Math.min(lo, e)
      hi = Math.max(hi, e)
    }
    expect(lo).toBeGreaterThan(e0 * 0.98) // bounded — no secular loss
    expect(hi).toBeLessThan(e0 * 1.02)
  })

  it('does nothing while slack (total path shorter than the rope)', () => {
    // Same geometry but a longer rope (taut span 10, length 11): the path is slack,
    // so both balls simply free-fall under gravity with no tension.
    const world = atwood(3, 1, { length: 11 })
    const [a, b] = world.balls
    for (let i = 0; i < 4; i++) step(world)
    expect(a.acceleration.y).toBeCloseTo(-9.8, 1)
    expect(b.acceleration.y).toBeCloseTo(-9.8, 1)
    expect(a.appliedForces.some((f) => f.kind === 'tension')).toBe(false)
  })

  it('is deterministic (identical runs give identical state)', () => {
    const a = atwood(3, 1)
    const b = atwood(3, 1)
    run(a, 60)
    run(b, 60)
    expect(a.balls[0].position).toEqual(b.balls[0].position)
    expect(a.balls[1].velocity).toEqual(b.balls[1].velocity)
  })
})

describe('movable pulley (mechanical advantage)', () => {
  // The load is a *movable* pulley: the rope runs anchor a → load → fixed pulley F →
  // effort, so the load is carried by its two adjacent strands and feels ≈2× the rope
  // tension (a 2:1 mechanical advantage). With a and F both at (0,20) the load's two
  // strands are vertical, so the advantage is exactly 2. The load (rising) and the
  // effort (descending) share the x=0 line, so they are started far apart vertically
  // and only the first ~60 steps are measured — before they could meet.
  const movable = (mLoad: number, mEffort: number): World => {
    const a = vec(0, 20)
    const F = vec(0, 20)
    const load = makeBall('load', vec(0, 2), { mass: mLoad, radius: 0.2, restitution: 0 })
    const effort = makeBall('effort', vec(0, 15), { mass: mEffort, radius: 0.2, restitution: 0 })
    const L = 20 - 2 + (20 - 2) + (20 - 15) // taut: a→load + load→F + F→effort
    const rope: Rope = {
      id: 'r',
      type: 'rope',
      a: { anchor: a },
      b: { body: 'effort' },
      length: L,
      pulleys: [{ body: 'load' }, F],
    }
    return makeWorld({ balls: [load, effort], ropes: [rope] })
  }

  it('the load feels twice the rope tension (the two strands share it)', () => {
    const world = movable(4, 5)
    const [load, effort] = world.balls
    run(world, 10)
    const tL = load.appliedForces.find((f) => f.kind === 'tension')
    const tE = effort.appliedForces.find((f) => f.kind === 'tension')
    expect(tL).toBeDefined()
    expect(tE).toBeDefined()
    // The load is held by two strands ⇒ 2× the single-strand tension on the effort.
    expect(length(tL!.vector)).toBeCloseTo(2 * length(tE!.vector), 3)
    expect(tL!.vector.y).toBeGreaterThan(0) // both forces pull up toward the ceiling
    expect(tE!.vector.y).toBeGreaterThan(0)
  })

  it('the load rises at half the effort’s speed (velocity ratio 2:1)', () => {
    const world = movable(4, 5)
    const [load, effort] = world.balls
    run(world, 20)
    expect(load.velocity.y).toBeGreaterThan(0) // load rises
    expect(effort.velocity.y).toBeLessThan(0) // effort descends
    expect(Math.abs(effort.velocity.y)).toBeCloseTo(2 * load.velocity.y, 1)
  })

  it('balances (no motion) when the effort is half the load', () => {
    const world = movable(4, 2) // effort = load/2 ⇒ 2T = mLoad·g and T = mEffort·g
    const [load] = world.balls
    run(world, 40)
    expect(Math.abs(load.velocity.y)).toBeLessThan(0.1)
  })

  it('lifts the load with an effort lighter than it (advantage), above half its weight', () => {
    const heavyEnough = movable(4, 2.5) // 2.5 < 4 but > 2 (= half) ⇒ lifts
    run(heavyEnough, 20)
    expect(heavyEnough.balls[0].velocity.y).toBeGreaterThan(0.2) // load rises
    const tooLight = movable(4, 1.5) // below half ⇒ the load wins, it falls
    run(tooLight, 20)
    expect(tooLight.balls[0].velocity.y).toBeLessThan(-0.2)
  })

  it('records the load’s tension in the acceleration scope (a = F_net/m)', () => {
    const world = movable(4, 5)
    const [load, effort] = world.balls
    for (let i = 0; i < 30; i++) {
      step(world)
      const eL = scale(netForce(load), 1 / load.mass)
      const eE = scale(netForce(effort), 1 / effort.mass)
      expect(load.acceleration.y).toBeCloseTo(eL.y, 4)
      expect(effort.acceleration.y).toBeCloseTo(eE.y, 4)
    }
  })

  it('conserves KE + gravitational PE (the ideal rope does no work)', () => {
    const world = movable(4, 5)
    const [load, effort] = world.balls
    const energy = () =>
      kineticEnergy(load) +
      potentialEnergy(load, world.params) +
      kineticEnergy(effort) +
      potentialEnergy(effort, world.params)
    const e0 = energy()
    let lo = e0
    let hi = e0
    for (let i = 0; i < 60; i++) {
      step(world)
      const e = energy()
      lo = Math.min(lo, e)
      hi = Math.max(hi, e)
    }
    expect(lo).toBeGreaterThan(e0 * 0.98) // bounded — no secular loss
    expect(hi).toBeLessThan(e0 * 1.02)
  })

  it('is deterministic (identical runs give identical state)', () => {
    const a = movable(4, 5)
    const b = movable(4, 5)
    run(a, 60)
    run(b, 60)
    expect(a.balls[0].position).toEqual(b.balls[0].position)
    expect(a.balls[1].velocity).toEqual(b.balls[1].velocity)
  })
})

describe('attractor (central inverse-square force)', () => {
  const star = (gm: number, soft = 0, pos = vec(0, 0)): Attractor => ({
    id: 'star', type: 'attractor', position: pos, gm, softening: soft,
  })
  // A world with one attractor and one ball, gravity off so only the central
  // force acts.
  const fieldWorld = (att: Attractor, ball: Ball): World =>
    makeWorld({ balls: [ball], statics: [att], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })

  it('pulls toward the centre (attractive) along the line to the attractor', () => {
    const ball = makeBall('p', vec(3, 4)) // r = 5 from the origin
    const f = attractorGen(ball, fieldWorld(star(36), ball))
    expect(f.x).toBeLessThan(0)
    expect(f.y).toBeLessThan(0)
    // Parallel to −(3,4): the force points straight at the centre.
    expect(f.y / f.x).toBeCloseTo(4 / 3, 6)
  })

  it('falls off as the inverse square of distance', () => {
    const att = star(36) // softening 0
    const near = makeBall('a', vec(2, 0))
    const far = makeBall('b', vec(4, 0))
    const fNear = attractorGen(near, fieldWorld(att, near))
    const fFar = attractorGen(far, fieldWorld(att, far))
    // Doubling the distance quarters the force.
    expect(length(fNear) / length(fFar)).toBeCloseTo(4, 6)
    expect(length(fNear)).toBeCloseTo(36 / (2 * 2), 6) // gm·m/r²
  })

  it('scales the force with the ball mass (F = gm·m/r²)', () => {
    const att = star(36)
    const light = makeBall('l', vec(3, 0), { mass: 1 })
    const heavy = makeBall('h', vec(3, 0), { mass: 2 })
    const fl = attractorGen(light, fieldWorld(att, light))
    const fh = attractorGen(heavy, fieldWorld(att, heavy))
    expect(length(fh)).toBeCloseTo(2 * length(fl), 6)
  })

  it('stays finite at the centre thanks to softening (no singularity)', () => {
    const att = star(36, 0.5)
    const atCentre = makeBall('c', vec(0, 0))
    const fCentre = attractorGen(atCentre, fieldWorld(att, atCentre))
    expect(Number.isFinite(fCentre.x) && Number.isFinite(fCentre.y)).toBe(true)
    expect(length(fCentre)).toBeCloseTo(0, 6) // r = 0 ⇒ no direction ⇒ zero force
    const veryClose = makeBall('n', vec(0.01, 0))
    const fClose = attractorGen(veryClose, fieldWorld(att, veryClose))
    expect(length(fClose)).toBeLessThan(36 / (0.5 * 0.5)) // capped, not blowing up
  })

  it('holds a circular orbit at a near-constant radius for a tangential launch', () => {
    const gm = 36, r = 5
    const vCirc = Math.sqrt(gm / r) // v = √(gm/r) for a circular orbit
    const ball = makeBall('p', vec(r, 0), { velocity: vec(0, vCirc) })
    const world = fieldWorld(star(gm), ball)
    let minR = Infinity, maxR = 0
    for (let i = 0; i < 360; i++) {
      step(world)
      const rad = length(ball.position)
      minR = Math.min(minR, rad)
      maxR = Math.max(maxR, rad)
    }
    // The radius wobbles only slightly (semi-implicit Euler), never spiralling.
    expect(minR).toBeGreaterThan(r * 0.9)
    expect(maxR).toBeLessThan(r * 1.1)
  })

  it('conserves KE + central PE on a frictionless orbit (E ≈ constant)', () => {
    const gm = 36, r = 5
    const ball = makeBall('p', vec(r, 0), { velocity: vec(0, Math.sqrt(gm / r)) })
    const world = fieldWorld(star(gm), ball)
    const e = () => kineticEnergy(ball) + fieldPotentialEnergy(ball, world)
    const e0 = e()
    let minE = e0, maxE = e0
    for (let i = 0; i < 700; i++) {
      step(world)
      minE = Math.min(minE, e())
      maxE = Math.max(maxE, e())
    }
    // Total mechanical energy stays within a fraction of a percent — the
    // conservation law made visible (faster near the centre, slower far out).
    expect(maxE - minE).toBeLessThan(Math.abs(e0) * 0.02)
  })

  it('records the central pull in the free-body diagram', () => {
    const ball = makeBall('p', vec(3, 0))
    const world = fieldWorld(star(36), ball)
    step(world)
    const pull = world.balls[0].appliedForces.find((f) => f.kind === 'attractor')
    expect(pull).toBeDefined()
    expect(pull!.vector.x).toBeLessThan(0) // toward the centre at −x
  })

  it('leaves attractor-free worlds untouched (zero force and PE)', () => {
    const ball = makeBall('p', vec(3, 4))
    const world = makeWorld({ balls: [ball], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })
    expect(attractorGen(ball, world)).toEqual(vec(0, 0))
    expect(fieldPotentialEnergy(ball, world)).toBe(0)
  })

  describe('solid-surface star (exact 1/r² + crash)', () => {
    const surfaceStar = (gm: number, R: number, pos = vec(0, 0)): Attractor => ({
      id: 'star', type: 'attractor', position: pos, gm, surfaceRadius: R,
    })

    it('uses the exact inverse square outside the surface (no softening)', () => {
      const att = surfaceStar(36, 0.7)
      const ball = makeBall('p', vec(3, 4)) // r = 5
      const f = attractorGen(ball, fieldWorld(att, ball))
      expect(length(f)).toBeCloseTo(36 / 25, 9) // exactly gm·m/r², no softening offset
      expect(f.y / f.x).toBeCloseTo(4 / 3, 9) // straight at the centre
    })

    it('clamps the force at the surface so it never blows up', () => {
      const att = surfaceStar(36, 0.7)
      const justInside = makeBall('p', vec(0.1, 0))
      const f = attractorGen(justInside, fieldWorld(att, justInside))
      expect(Number.isFinite(length(f))).toBe(true)
      expect(length(f)).toBeLessThanOrEqual(36 / (0.7 * 0.7) + 1e-9) // bounded by gm·m/R²
    })

    it('crashes (fails the run) when a ball reaches the surface', () => {
      const att = surfaceStar(36, 0.7)
      // Launched straight at the centre with no tangential speed → falls in.
      const ball = makeBall('p', vec(5, 0), { velocity: vec(-2, 0), radius: 0.3 })
      const world = fieldWorld(att, ball)
      let failed = false
      for (let i = 0; i < 600 && !failed; i++) {
        step(world)
        failed = world.failed === true
      }
      expect(failed).toBe(true)
      expect(world.failReason).toBe('hazard')
    })

    it('does not crash a clean tangential orbit, and keeps it bounded/closed', () => {
      const gm = 36, r = 5
      const ball = makeBall('p', vec(r, 0), { velocity: vec(0, Math.sqrt(gm / r)), radius: 0.3 })
      const world = fieldWorld(surfaceStar(gm, 0.7), ball)
      let minR = Infinity, maxR = 0
      for (let i = 0; i < 720; i++) {
        step(world)
        const rad = length(ball.position)
        minR = Math.min(minR, rad)
        maxR = Math.max(maxR, rad)
      }
      expect(world.failed).toBeFalsy() // never grazed the surface
      expect(minR).toBeGreaterThan(r * 0.95) // exact 1/r² ⇒ tighter than the softened orbit
      expect(maxR).toBeLessThan(r * 1.05)
    })

    it('catches a fast radial plunge without tunnelling through (swept test)', () => {
      const att = surfaceStar(36, 0.7)
      // Very fast, aimed at the centre: a per-step move larger than the surface,
      // so a naive endpoint test could miss it.
      const ball = makeBall('p', vec(5, 0), { velocity: vec(-40, 0), radius: 0.3 })
      const world = fieldWorld(att, ball)
      let failed = false
      for (let i = 0; i < 60 && !failed; i++) {
        step(world)
        failed = world.failed === true
      }
      expect(failed).toBe(true)
    })
  })
})

describe('fluid zone (buoyancy + in-fluid drag)', () => {
  const pool = (
    density: number,
    drag = 0,
    pos = vec(0, 0),
    half = vec(3, 12),
  ): FluidZone => ({ id: 'pool', type: 'fluid', position: pos, half, density, drag })

  it('pushes up with the displaced-fluid weight ρ·V·g (V=(4/3)πr³), independent of mass', () => {
    const r = 0.3
    const vol = (4 / 3) * Math.PI * r * r * r
    const world = makeWorld({ statics: [pool(6)] })
    const light = makeBall('l', vec(0, 0), { radius: r, mass: 1 })
    const heavy = makeBall('h', vec(0, 0), { radius: r, mass: 5 })
    const fl = buoyancyForce(light, world)
    const fh = buoyancyForce(heavy, world)
    expect(fl.x).toBeCloseTo(0, 6)
    expect(fl.y).toBeCloseTo(6 * vol * G, 6) // upthrust = ρ·V·g (fully submerged)
    expect(fh.y).toBeCloseTo(fl.y, 6) // same upthrust regardless of mass
  })

  it('weights buoyancy by the displaced (submerged) volume at the surface', () => {
    const r = 0.5
    const vol = (4 / 3) * Math.PI * r * r * r
    // Pool top at y=0; centre column deep below. A ball whose centre sits exactly
    // on the surface displaces half its volume ⇒ half the full-submerged upthrust.
    const world = makeWorld({ statics: [pool(4, 0, vec(0, -10), vec(3, 10))] })
    const atSurface = makeBall('s', vec(0, 0), { radius: r })
    expect(buoyancyForce(atSurface, world).y).toBeCloseTo(4 * (vol / 2) * G, 6)
    const justAbove = makeBall('a', vec(0, r + 0.01), { radius: r }) // fully out
    expect(buoyancyForce(justAbove, world).y).toBeCloseTo(0, 6)
    const justBelow = makeBall('b', vec(0, -r - 0.01), { radius: r }) // fully in
    expect(buoyancyForce(justBelow, world).y).toBeCloseTo(4 * vol * G, 6)
  })

  it('gives no upthrust outside the zone', () => {
    const world = makeWorld({ statics: [pool(6, 0, vec(0, 0), vec(2, 2))] })
    const out = makeBall('o', vec(0, 5), { radius: 0.3 }) // above the pool
    expect(buoyancyForce(out, world)).toEqual(vec(0, 0))
  })

  it('floats a light body and sinks a heavy one — mass is the float/sink lever', () => {
    // ρ·V with r=0.5, ρ=3 ⇒ threshold mass = 3·(4/3)π·0.5³ ≈ 1.571 kg.
    const r = 0.5
    const make = (m: number) => makeBall(`m${m}`, vec(0, 0), { radius: r, mass: m })
    const light = make(1) // below threshold → floats
    const heavy = make(2.5) // above threshold → sinks
    const world = makeWorld({ balls: [light, heavy], statics: [pool(3, 2)] })
    for (let i = 0; i < 60; i++) step(world)
    expect(light.position.y).toBeGreaterThan(0.5) // rose
    expect(heavy.position.y).toBeLessThan(-0.5) // sank
  })

  it('reaches a terminal rise speed v_t = (ρV − m)·g / b under in-fluid drag', () => {
    const r = 0.5
    const vol = (4 / 3) * Math.PI * r * r * r
    const density = 3
    const m = 1
    const b = 2
    const vT = ((density * vol - m) * G) / b // upward terminal speed
    const ball = makeBall('p', vec(0, -15), { radius: r, mass: m })
    const world = makeWorld({ statics: [pool(density, b, vec(0, 0), vec(3, 20))], balls: [ball] })
    for (let i = 0; i < 300; i++) step(world) // 5 s ≫ τ = m/b = 0.5 s
    expect(ball.position.y).toBeLessThan(20) // still submerged
    expect(ball.velocity.y).toBeCloseTo(vT, 3)
    expect(ball.acceleration.y).toBeCloseTo(0, 3) // drag balances net buoyancy
  })

  it('has no buoyancy without gravity, and none in a fluid-free world', () => {
    const ball = makeBall('p', vec(0, 0), { radius: 0.3 })
    const noG = makeWorld({ statics: [pool(6)], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })
    expect(buoyancyForce(ball, noG)).toEqual(vec(0, 0)) // no weight to displace
    expect(buoyancyPotentialEnergy(ball, noG)).toBe(0)
    const noFluid = makeWorld({})
    expect(buoyancyForce(ball, noFluid)).toEqual(vec(0, 0))
    expect(fluidDragForce(ball, noFluid)).toEqual(vec(0, 0))
    expect(buoyancyPotentialEnergy(ball, noFluid)).toBe(0)
  })

  it('records buoyancy (up) and in-fluid drag in the free-body diagram', () => {
    const ball = makeBall('p', vec(0, 0), { radius: 0.5, mass: 1, velocity: vec(1, 0) })
    const world = makeWorld({ balls: [ball], statics: [pool(2, 2)] })
    step(world)
    const buoy = world.balls[0].appliedForces.find((f) => f.kind === 'buoyancy')
    const drag = world.balls[0].appliedForces.find((f) => f.kind === 'drag')
    expect(buoy).toBeDefined()
    expect(buoy!.vector.y).toBeGreaterThan(0) // upthrust points up
    expect(drag).toBeDefined()
    expect(drag!.vector.x).toBeLessThan(0) // opposes the +x motion
  })

  it('conserves KE + (gravity + buoyancy) PE while submerged with no fluid drag', () => {
    const ball = makeBall('p', vec(0, 0), { radius: 0.5, mass: 1.2 })
    const world = makeWorld({ balls: [ball], statics: [pool(3, 0, vec(0, 0), vec(3, 12))] })
    const e = () =>
      kineticEnergy(ball) + potentialEnergy(ball, world.params) + buoyancyPotentialEnergy(ball, world)
    let minE = e()
    let maxE = e()
    for (let i = 0; i < 120; i++) {
      step(world)
      minE = Math.min(minE, e())
      maxE = Math.max(maxE, e())
    }
    expect(ball.position.y).toBeGreaterThan(1) // it floated up
    expect(ball.position.y).toBeLessThan(12) // and stayed submerged
    expect(maxE - minE).toBeLessThan(0.5) // mechanical energy ~constant (KE ↔ PE)
  })

  it('conserves KE + PE while bobbing through the surface (cap potential is exact)', () => {
    // Buoyant ball, no drag: it rises, crosses the surface and bobs. The
    // displaced-volume buoyancy + its matching cap potential keep the mechanical
    // energy constant right across the surface (deep down it always did).
    const ball = makeBall('p', vec(0, -1.5), { radius: 0.5, mass: 0.95 })
    const world = makeWorld({ balls: [ball], statics: [pool(2, 0, vec(0, 0), vec(3, 2))] })
    const e = () =>
      kineticEnergy(ball) + potentialEnergy(ball, world.params) + buoyancyPotentialEnergy(ball, world)
    let minE = e()
    let maxE = e()
    let crossed = false
    for (let i = 0; i < 300; i++) {
      step(world)
      if (ball.position.y > 2) crossed = true // centre rose above the surface (y_top=2)
      minE = Math.min(minE, e())
      maxE = Math.max(maxE, e())
    }
    expect(crossed).toBe(true) // it actually bobbed through the surface
    expect(maxE - minE).toBeLessThan(0.2) // energy conserved across the surface
  })

  it('settles a float at the surface instead of oscillating out (cap buoyancy fix)', () => {
    // With drag, a buoyant ball released below the surface settles at its
    // equilibrium depth. Before the cap fix it got full buoyancy the instant any
    // part touched the surface, so it shot out, fell back and kept oscillating.
    const r = 0.4
    const ball = makeBall('p', vec(0, -1), { radius: r, mass: 0.8 })
    const world = makeWorld({ balls: [ball], statics: [pool(4, 1.5, vec(0, 0), vec(3, 2))] })
    for (let i = 0; i < 400; i++) step(world)
    // Equilibrium: ρ·V_submerged = m ⇒ floats partly submerged just below the
    // surface (y_top=2); m=0.8 keeps the centre under the surface so it settles.
    expect(ball.position.y).toBeGreaterThan(1.5)
    expect(ball.position.y).toBeLessThan(2 + r) // didn't fly clear of the fluid
    expect(Math.abs(ball.velocity.y)).toBeLessThan(0.2) // came to rest, not bobbing
  })
})

describe('point charge (Coulomb force)', () => {
  const source = (q: number, soft = 0, pos = vec(0, 0)): Charge => ({
    id: 'src', type: 'charge', position: pos, q, softening: soft,
  })
  // One charge source and one ball, gravity off so only the Coulomb force acts.
  const fieldWorld = (ch: Charge, ball: Ball): World =>
    makeWorld({ balls: [ball], statics: [ch], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })

  it('repels a like-signed ball and attracts an opposite-signed one (along the line)', () => {
    const src = source(5)
    const pos = makeBall('p', vec(3, 0), { charge: 2 }) // same sign as the source
    const neg = makeBall('n', vec(3, 0), { charge: -2 }) // opposite sign
    const fp = coulombGen(pos, fieldWorld(src, pos))
    const fn = coulombGen(neg, fieldWorld(src, neg))
    expect(fp.x).toBeGreaterThan(0) // pushed away (+x) from the source
    expect(fn.x).toBeLessThan(0) // pulled toward the source (−x)
    expect(fp.x).toBeCloseTo(-fn.x, 6) // equal magnitude, opposite direction
    expect(fp.y).toBeCloseTo(0, 6)
  })

  it('falls off as the inverse square of distance', () => {
    const src = source(5) // softening 0
    const near = makeBall('a', vec(2, 0), { charge: 3 })
    const far = makeBall('b', vec(4, 0), { charge: 3 })
    const fNear = coulombGen(near, fieldWorld(src, near))
    const fFar = coulombGen(far, fieldWorld(src, far))
    expect(length(fNear) / length(fFar)).toBeCloseTo(4, 6) // double distance ⇒ quarter force
    expect(length(fNear)).toBeCloseTo((COULOMB_K * 3 * 5) / (2 * 2), 6) // kₑ·q₁·q₂/r²
  })

  it('scales the force with the ball charge', () => {
    const src = source(5)
    const weak = makeBall('w', vec(3, 0), { charge: 1 })
    const strong = makeBall('s', vec(3, 0), { charge: 3 })
    const fw = coulombGen(weak, fieldWorld(src, weak))
    const fs = coulombGen(strong, fieldWorld(src, strong))
    expect(length(fs)).toBeCloseTo(3 * length(fw), 6)
  })

  it('stays finite at the centre thanks to softening', () => {
    const src = source(20, 0.5)
    const atCentre = makeBall('c', vec(0, 0), { charge: 2 })
    const f = coulombGen(atCentre, fieldWorld(src, atCentre))
    expect(Number.isFinite(f.x) && Number.isFinite(f.y)).toBe(true)
    expect(length(f)).toBeCloseTo(0, 6) // r = 0 ⇒ no direction ⇒ zero force
  })

  it('conserves KE + electrostatic PE as a repelled ball flies away', () => {
    const src = source(10, 0.5)
    const ball = makeBall('p', vec(3, 0), { charge: 1, mass: 1 }) // like sign, released at rest
    const world = fieldWorld(src, ball)
    const e = () => kineticEnergy(ball) + chargePotentialEnergy(ball, world)
    const e0 = e()
    let minE = e0, maxE = e0
    for (let i = 0; i < 400; i++) {
      step(world)
      minE = Math.min(minE, e())
      maxE = Math.max(maxE, e())
    }
    expect(ball.position.x).toBeGreaterThan(3) // repelled outward
    expect(maxE - minE).toBeLessThan(Math.abs(e0) * 0.03) // PE → KE, total conserved
  })

  it('records the electrostatic force in the free-body diagram', () => {
    const ball = makeBall('p', vec(3, 0), { charge: 2 })
    const world = fieldWorld(source(5), ball)
    step(world)
    const f = world.balls[0].appliedForces.find((af) => af.kind === 'coulomb')
    expect(f).toBeDefined()
    expect(f!.vector.x).toBeGreaterThan(0) // repelled in +x
  })

  it('leaves neutral balls and charge-free worlds untouched (zero force and PE)', () => {
    const neutral = makeBall('p', vec(3, 0)) // no charge
    const charged = makeBall('q', vec(3, 0), { charge: 2 })
    expect(coulombGen(neutral, fieldWorld(source(5), neutral))).toEqual(vec(0, 0))
    expect(chargePotentialEnergy(neutral, fieldWorld(source(5), neutral))).toBe(0)
    const noSource = makeWorld({ balls: [charged], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })
    expect(coulombGen(charged, noSource)).toEqual(vec(0, 0))
    expect(chargePotentialEnergy(charged, noSource)).toBe(0)
  })

  describe('solid-surface charge (exact 1/r² + crash)', () => {
    const surfaceCharge = (q: number, R: number, pos = vec(0, 0)): Charge => ({
      id: 'src', type: 'charge', position: pos, q, surfaceRadius: R,
    })

    it('uses the exact inverse square outside the surface (no softening)', () => {
      const src = surfaceCharge(20, 0.7)
      const ball = makeBall('p', vec(3, 4), { charge: 2 }) // r = 5
      const f = coulombGen(ball, fieldWorld(src, ball))
      expect(length(f)).toBeCloseTo((COULOMB_K * 2 * 20) / 25, 9) // exactly kₑ·q₁·q₂/r²
      expect(f.y / f.x).toBeCloseTo(4 / 3, 9) // straight away from the source
    })

    it('clamps the force at the surface so it never blows up', () => {
      const src = surfaceCharge(20, 0.7)
      const justInside = makeBall('p', vec(0.1, 0), { charge: 2 })
      const f = coulombGen(justInside, fieldWorld(src, justInside))
      expect(Number.isFinite(length(f))).toBe(true)
      expect(length(f)).toBeLessThanOrEqual((COULOMB_K * 2 * 20) / (0.7 * 0.7) + 1e-9)
    })

    it('crashes (fails the run) when an attracted ball reaches the surface', () => {
      // Opposite signs ⇒ the ball is pulled into the source and plunges in.
      const src = surfaceCharge(20, 0.7)
      const ball = makeBall('p', vec(5, 0), { charge: -2, radius: 0.3 })
      const world = fieldWorld(src, ball)
      let failed = false
      for (let i = 0; i < 600 && !failed; i++) {
        step(world)
        failed = world.failed === true
      }
      expect(failed).toBe(true)
      expect(world.failReason).toBe('hazard')
    })

    it('catches a fast attracted plunge without tunnelling through (swept test)', () => {
      const src = surfaceCharge(20, 0.7)
      // Aimed straight at the source and moving fast: a per-step move larger than
      // the surface, so a naive endpoint test could miss it.
      const ball = makeBall('p', vec(5, 0), { charge: -2, velocity: vec(-40, 0), radius: 0.3 })
      const world = fieldWorld(src, ball)
      let failed = false
      for (let i = 0; i < 60 && !failed; i++) {
        step(world)
        failed = world.failed === true
      }
      expect(failed).toBe(true)
    })

    it('lets a repelled ball fly clear (never reaches the surface) and conserves energy', () => {
      const src = surfaceCharge(20, 0.7)
      const ball = makeBall('p', vec(2, 0), { charge: 2, mass: 1 }) // like sign, at rest
      const world = fieldWorld(src, ball)
      const e = () => kineticEnergy(ball) + chargePotentialEnergy(ball, world)
      const e0 = e()
      let minE = e0, maxE = e0
      for (let i = 0; i < 400; i++) {
        step(world)
        minE = Math.min(minE, e())
        maxE = Math.max(maxE, e())
      }
      expect(world.failed).toBeFalsy() // repelled outward, never grazes the surface
      expect(ball.position.x).toBeGreaterThan(2)
      expect(maxE - minE).toBeLessThan(Math.abs(e0) * 0.03) // exact PE = exact force ⇒ KE+PE conserved
    })
  })
})

describe('uniform electric field (F = qE)', () => {
  // One charged ball in a uniform field, gravity off so only F = qE acts.
  const fieldWorld = (E: Vec2, ball: Ball): World =>
    makeWorld({ balls: [ball], params: { ...DEFAULT_PARAMS, gravityEnabled: false, electricField: E } })

  it('applies a constant force F = qE independent of position', () => {
    const E = vec(2, -1)
    const here = makeBall('a', vec(0, 0), { charge: 3 })
    const there = makeBall('b', vec(7, 4), { charge: 3 })
    const fHere = uniformElectricGen(here, fieldWorld(E, here))
    const fThere = uniformElectricGen(there, fieldWorld(E, there))
    expect(fHere).toEqual(vec(6, -3)) // q·E
    expect(fThere).toEqual(fHere) // uniform: same everywhere
  })

  it('accelerates a positive charge along E and a negative one against it', () => {
    const E = vec(0, 4)
    const pos = makeBall('p', vec(0, 0), { charge: 1, mass: 1 })
    const neg = makeBall('n', vec(0, 0), { charge: -1, mass: 1 })
    run(fieldWorld(E, pos), 30)
    run(fieldWorld(E, neg), 30)
    expect(pos.velocity.y).toBeGreaterThan(0) // +q pushed along +E
    expect(neg.velocity.y).toBeLessThan(0) // −q pushed against E
    expect(pos.acceleration.y).toBeCloseTo(4, 6) // a = qE/m
  })

  it('scales acceleration inversely with mass (a = qE/m)', () => {
    const E = vec(3, 0)
    const light = makeBall('l', vec(0, 0), { charge: 2, mass: 1 })
    const heavy = makeBall('h', vec(0, 0), { charge: 2, mass: 3 })
    step(fieldWorld(E, light))
    step(fieldWorld(E, heavy))
    expect(light.acceleration.x).toBeCloseTo(3 * heavy.acceleration.x, 6)
  })

  it('conserves KE + field PE as a charge accelerates', () => {
    const E = vec(2, 0)
    const ball = makeBall('p', vec(0, 0), { charge: 1, mass: 1 })
    const world = fieldWorld(E, ball)
    const e = () => kineticEnergy(ball) + uniformFieldPotentialEnergy(ball, world)
    const e0 = e()
    let minE = e0, maxE = e0
    for (let i = 0; i < 200; i++) {
      step(world)
      minE = Math.min(minE, e())
      maxE = Math.max(maxE, e())
    }
    expect(ball.position.x).toBeGreaterThan(0) // accelerated along E
    // Symplectic-Euler drift is O(dt²) — tiny next to the KE the ball gains
    // (same small drift as gravity, which this game already tolerates).
    expect(maxE - minE).toBeLessThan(kineticEnergy(ball) * 0.02) // PE → KE, ~conserved
  })

  it('records the field force in the free-body diagram', () => {
    const ball = makeBall('p', vec(0, 0), { charge: 2 })
    const world = fieldWorld(vec(0, 3), ball)
    step(world)
    const f = world.balls[0].appliedForces.find((af) => af.kind === 'electric')
    expect(f).toBeDefined()
    expect(f!.vector.y).toBeGreaterThan(0)
  })

  it('leaves neutral balls and field-free worlds untouched (zero force and PE)', () => {
    const neutral = makeBall('p', vec(0, 0)) // no charge
    expect(uniformElectricGen(neutral, fieldWorld(vec(5, 5), neutral))).toEqual(vec(0, 0))
    expect(uniformFieldPotentialEnergy(neutral, fieldWorld(vec(5, 5), neutral))).toBe(0)
    const charged = makeBall('q', vec(0, 0), { charge: 2 })
    const noField = makeWorld({ balls: [charged], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })
    expect(uniformElectricGen(charged, noField)).toEqual(vec(0, 0))
    expect(uniformFieldPotentialEnergy(charged, noField)).toBe(0)
  })
})

describe('uniform magnetic field (Lorentz force, F = q·v×B)', () => {
  // One charged ball in a uniform out-of-plane field B_z, gravity off so the
  // Lorentz force is the only influence (pure cyclotron motion).
  const fieldWorld = (Bz: number, ball: Ball): World =>
    makeWorld({ balls: [ball], params: { ...DEFAULT_PARAMS, gravityEnabled: false, magneticField: Bz } })

  it('gives a force perpendicular to velocity: F = q·B_z·(v_y, −v_x)', () => {
    const ball = makeBall('a', vec(0, 0), { charge: 2, velocity: vec(3, 0) })
    const f = magneticForce(ball, fieldWorld(1.5, ball))
    expect(f).toEqual(vec(2 * 1.5 * 0, -2 * 1.5 * 3)) // (0, −9)
    expect(f.x * ball.velocity.x + f.y * ball.velocity.y).toBeCloseTo(0, 9) // ⟂ v
  })

  it('curves the path into a circle while keeping the speed exactly constant', () => {
    const ball = makeBall('p', vec(0, 0), { charge: 1, mass: 1, velocity: vec(4, 0) })
    const world = fieldWorld(1, ball)
    const speed0 = length(ball.velocity)
    let minS = speed0, maxS = speed0
    for (let i = 0; i < 400; i++) {
      step(world)
      const s = length(ball.velocity)
      minS = Math.min(minS, s)
      maxS = Math.max(maxS, s)
    }
    expect(maxS - minS).toBeLessThan(1e-9) // no work done ⇒ KE/energy conserved
    // After a quarter cyclotron period (T = 2π·m/(qB) ≈ 6.28 s ⇒ ~94 steps) the
    // velocity has turned ~90°: started +x, now mostly along ∓y.
  })

  it('sets the orbit radius r = m·v/(q·B) and reverses with the sign of B', () => {
    const orbitRadius = (Bz: number): number => {
      const ball = makeBall('p', vec(0, 0), { charge: 1, mass: 1, velocity: vec(4, 0) })
      const world = fieldWorld(Bz, ball)
      let minY = 0, maxY = 0, minX = 0, maxX = 0
      for (let i = 0; i < 500; i++) {
        step(world)
        minY = Math.min(minY, ball.position.y); maxY = Math.max(maxY, ball.position.y)
        minX = Math.min(minX, ball.position.x); maxX = Math.max(maxX, ball.position.x)
      }
      return Math.max((maxY - minY) / 2, (maxX - minX) / 2)
    }
    expect(orbitRadius(1)).toBeCloseTo(4, 1) // r = m·v/(qB) = 4
    expect(orbitRadius(2)).toBeCloseTo(2, 1) // double B ⇒ half radius

    // Sign of B flips which way the +x-moving charge first turns.
    const up = makeBall('u', vec(0, 0), { charge: 1, mass: 1, velocity: vec(4, 0) })
    const down = makeBall('d', vec(0, 0), { charge: 1, mass: 1, velocity: vec(4, 0) })
    step(fieldWorld(1, up))
    step(fieldWorld(-1, down))
    expect(Math.sign(up.velocity.y)).toBe(-Math.sign(down.velocity.y))
  })

  it('records the Lorentz force in the free-body diagram', () => {
    const ball = makeBall('p', vec(0, 0), { charge: 1, velocity: vec(2, 0) })
    const world = fieldWorld(1, ball)
    step(world)
    const f = world.balls[0].appliedForces.find((af) => af.kind === 'magnetic')
    expect(f).toBeDefined()
  })

  it('leaves neutral or stationary balls and field-free worlds untouched', () => {
    const neutral = makeBall('n', vec(0, 0), { velocity: vec(3, 0) })
    expect(length(magneticForce(neutral, fieldWorld(2, neutral)))).toBe(0)
    const still = makeBall('s', vec(0, 0), { charge: 2 }) // v = 0
    expect(length(magneticForce(still, fieldWorld(2, still)))).toBe(0)
    const moving = makeBall('m', vec(0, 0), { charge: 2, velocity: vec(3, 0) })
    const noField = makeWorld({ balls: [moving], params: { ...DEFAULT_PARAMS, gravityEnabled: false } })
    expect(length(magneticForce(moving, noField))).toBe(0)
  })
})

describe('field zones (rectangular E/B regions, optionally time-varying)', () => {
  // No gravity so the field is the only influence.
  const noGrav = (statics: FieldZone[], ball: Ball): World =>
    makeWorld({ balls: [ball], statics, params: { ...DEFAULT_PARAMS, gravityEnabled: false } })

  it('oscillationMultiplier: sine, square and phase', () => {
    expect(oscillationMultiplier(undefined, 12.3)).toBe(1) // no oscillation ⇒ constant
    // sine: m = sin(2π·f·t + phase)
    expect(oscillationMultiplier({ waveform: 'sine', frequency: 1, phase: 0 }, 0)).toBeCloseTo(0, 9)
    expect(oscillationMultiplier({ waveform: 'sine', frequency: 1, phase: 0 }, 0.25)).toBeCloseTo(1, 9)
    expect(oscillationMultiplier({ waveform: 'sine', frequency: 1, phase: Math.PI / 2 }, 0)).toBeCloseTo(1, 9)
    // square: sign(sin θ) ∈ {−1, +1}
    expect(oscillationMultiplier({ waveform: 'square', frequency: 1, phase: 0 }, 0.1)).toBe(1)
    expect(oscillationMultiplier({ waveform: 'square', frequency: 1, phase: 0 }, 0.6)).toBe(-1)
  })

  it('electricFieldAt / magneticFieldAt = global + zones containing the point', () => {
    const zone: FieldZone = {
      id: 'z', type: 'field', position: vec(0, 0), half: vec(2, 2),
      electricField: vec(5, 0), magneticField: 3,
    }
    const world = makeWorld({ statics: [zone], params: { ...DEFAULT_PARAMS, electricField: vec(1, 0), magneticField: 0.5 } })
    // Inside the rectangle: global + zone.
    expect(electricFieldAt(world, vec(0, 0), 0)).toEqual(vec(6, 0))
    expect(magneticFieldAt(world, vec(0, 0), 0)).toBe(3.5)
    // Outside: just the global field.
    expect(electricFieldAt(world, vec(10, 0), 0)).toEqual(vec(1, 0))
    expect(magneticFieldAt(world, vec(10, 0), 0)).toBe(0.5)
  })

  it('a ball that never enters a zone is bit-identical to no zone at all', () => {
    const farZone: FieldZone = {
      id: 'far', type: 'field', position: vec(100, 0), half: vec(1, 1), magneticField: 9, electricField: vec(9, 0),
    }
    const a = makeWorld({ balls: [makeBall('b', vec(0, 5), { charge: 2, velocity: vec(1, 0) })], statics: [farZone] })
    const b = makeWorld({ balls: [makeBall('b', vec(0, 5), { charge: 2, velocity: vec(1, 0) })] })
    run(a, 120)
    run(b, 120)
    expect(a.balls[0].position).toEqual(b.balls[0].position)
    expect(a.balls[0].velocity).toEqual(b.balls[0].velocity)
  })

  it('a B-only zone curves a charge inside it but not outside it', () => {
    const zone: FieldZone = { id: 'b', type: 'field', position: vec(0, 0), half: vec(3, 3), magneticField: 1 }
    // Inside: starts at the centre moving +x ⇒ Lorentz force turns it (vy ≠ 0).
    const inside = makeBall('in', vec(0, 0), { charge: 1, mass: 1, velocity: vec(4, 0) })
    step(noGrav([zone], inside))
    expect(Math.abs(inside.velocity.y)).toBeGreaterThan(0.01)
    // Outside (and staying outside, moving away): no field ⇒ straight line, vy stays 0.
    const outside = makeBall('out', vec(20, 0), { charge: 1, mass: 1, velocity: vec(4, 0) })
    const w = noGrav([zone], outside)
    for (let i = 0; i < 20; i++) step(w)
    expect(outside.velocity.y).toBe(0)
    expect(outside.velocity.x).toBeCloseTo(4, 9)
  })

  it('a constant-E zone accelerates a resting charge inside it; outside it does nothing', () => {
    const zone: FieldZone = { id: 'e', type: 'field', position: vec(0, 0), half: vec(5, 5), electricField: vec(4, 0) }
    const inside = makeBall('in', vec(0, 0), { charge: 1, mass: 1 })
    run(noGrav([zone], inside), 30)
    expect(kineticEnergy(inside)).toBeGreaterThan(0)
    expect(inside.velocity.x).toBeGreaterThan(0) // pushed along +E
    const outside = makeBall('out', vec(50, 0), { charge: 1, mass: 1 })
    run(noGrav([zone], outside), 30)
    expect(kineticEnergy(outside)).toBe(0) // never feels the zone
  })

  it('a time-varying E zone does work (energy not conserved) and is deterministic', () => {
    const zone = (): FieldZone => ({
      id: 'gap', type: 'field', position: vec(0, 0), half: vec(5, 5),
      electricField: vec(6, 0), oscillation: { waveform: 'sine', frequency: 0.4, phase: Math.PI / 2 },
    })
    // phase π/2 ⇒ field starts at full +x, so a resting charge gains KE.
    const ball = makeBall('p', vec(0, 0), { charge: 1, mass: 1 })
    const world = noGrav([zone()], ball)
    run(world, 20)
    expect(kineticEnergy(ball)).toBeGreaterThan(0) // the field injected energy

    // Determinism: identical world + time ⇒ identical trajectory.
    const w1 = noGrav([zone()], makeBall('p', vec(0, 0), { charge: 1, mass: 1 }))
    const w2 = noGrav([zone()], makeBall('p', vec(0, 0), { charge: 1, mass: 1 }))
    run(w1, 50)
    run(w2, 50)
    expect(w1.balls[0].position).toEqual(w2.balls[0].position)
    expect(w1.balls[0].velocity).toEqual(w2.balls[0].velocity)
  })

  it('cyclotron: a B field + a phase-locked oscillating-E gap speeds the charge up over orbits', () => {
    // Uniform B over the whole region makes the charge orbit (ω = qB/m = 1 rad/s,
    // period 2π s). A thin vertical E gap at x≈0 reverses with the orbit
    // (frequency = ω/2π) so the charge is pushed forward on each crossing.
    const m = 1, q = 1, B = 1
    const dee: FieldZone = { id: 'B', type: 'field', position: vec(0, -4), half: vec(20, 20), magneticField: B }
    const gap: FieldZone = {
      id: 'gap', type: 'field', position: vec(0, -4), half: vec(0.4, 20),
      electricField: vec(3, 0),
      oscillation: { waveform: 'square', frequency: (q * B) / (m * 2 * Math.PI), phase: 0 },
    }
    const ball = makeBall('p', vec(0, 0), { charge: q, mass: m, velocity: vec(2, 0) })
    const world = noGrav([dee, gap], ball)
    const v0 = length(ball.velocity)
    for (let i = 0; i < 1200; i++) step(world) // ~3 orbits
    expect(length(ball.velocity)).toBeGreaterThan(v0) // net energy gained from the gap
  })
})

describe('goal', () => {
  it('flags reachedGoal when a ball overlaps the goal region', () => {
    const ball = makeBall('b', vec(0, 5))
    const world = makeWorld({
      balls: [ball],
      statics: [
        floor,
        { id: 'goal', type: 'goal', position: vec(0, 0.25), half: vec(0.5, 0.5) },
      ],
    })
    expect(world.reachedGoal).toBe(false)
    run(world, 300)
    expect(world.reachedGoal).toBe(true)
  })

  it('does not clear a speed-conditioned goal while passing through too fast', () => {
    // Goal requires ≤ 0.5 m/s; ball flies through at 8 m/s and exits.
    const ball = makeBall('b', vec(-3, 0.25), { radius: 0.25, restitution: 0, velocity: vec(8, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [
        floor,
        { id: 'goal', type: 'goal', position: vec(0, 0.25), half: vec(0.5, 0.5), maxSpeed: 0.5 },
      ],
      params: { ...DEFAULT_PARAMS, friction: 0 }, // frictionless → never slows
    })
    run(world, 120)
    expect(world.reachedGoal).toBe(false) // passed through too fast, never cleared
    expect(ball.position.x).toBeGreaterThan(0.5) // it really did exit the far side
  })

  it('clears a speed-conditioned goal once the ball stops inside it', () => {
    const ball = makeBall('b', vec(-1.5, 0.25), { radius: 0.25, restitution: 0, velocity: vec(3, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [
        floor,
        { id: 'goal', type: 'goal', position: vec(0, 0.25), half: vec(1.5, 0.5), maxSpeed: 0.4 },
      ],
      params: { ...DEFAULT_PARAMS, friction: 0.6 }, // decelerates and stops inside
    })
    run(world, 200)
    expect(world.reachedGoal).toBe(true)
    expect(Math.abs(ball.position.x)).toBeLessThan(1.5) // came to rest within the goal
  })

  it('does not clear a minSpeed goal while the ball sits in it at rest (too slow)', () => {
    // Ball starts at rest inside a goal that demands ≥ 2 m/s — never satisfied.
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25, restitution: 0, velocity: vec(0, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [
        floor,
        { id: 'goal', type: 'goal', position: vec(0, 0.25), half: vec(0.6, 0.5), minSpeed: 2 },
      ],
    })
    run(world, 120)
    expect(world.reachedGoal).toBe(false)
  })

  it('clears a minSpeed goal when the ball passes through fast enough', () => {
    // A free-falling ball enters a high goal moving well above the minimum.
    // It does not stop, so capture the clear as it happens (reachedGoal is
    // recomputed each step, not latched).
    const ball = makeBall('b', vec(0, 5))
    const world = makeWorld({
      balls: [ball],
      statics: [{ id: 'goal', type: 'goal', position: vec(0, 2), half: vec(0.6, 0.5), minSpeed: 2 }],
    })
    let everReached = false
    for (let i = 0; i < 120; i++) {
      step(world)
      if (world.reachedGoal) everReached = true
    }
    expect(everReached).toBe(true)
  })

  it('respects a goal arrival-time window (minTime / maxTime)', () => {
    // A ball that falls and settles to rest inside a floor-level goal.
    const makeGoalWorld = (window: Pick<Goal, 'minTime' | 'maxTime'>) =>
      makeWorld({
        balls: [makeBall('b', vec(0, 5), { restitution: 0 })],
        statics: [
          floor,
          { id: 'goal', type: 'goal', position: vec(0, 0.25), half: vec(0.6, 0.5), ...window },
        ],
      })

    // Baseline: when (and whether) it would clear with no time window.
    const base = makeGoalWorld({})
    let tReach = 0
    for (let i = 0; i < 300; i++) {
      step(base)
      if (base.reachedGoal) {
        tReach = base.time
        break
      }
    }
    expect(tReach).toBeGreaterThan(0)

    // A deadline before arrival is never met (the run can't beat the clock).
    const tooLate = makeGoalWorld({ maxTime: tReach * 0.5 })
    run(tooLate, 300)
    expect(tooLate.reachedGoal).toBe(false)

    // A lockout after arrival blocks the early clear, then opens once time passes.
    const lockout = makeGoalWorld({ minTime: tReach + 1 })
    let clearedBeforeLockout = false
    for (let i = 0; i < 300; i++) {
      step(lockout)
      if (lockout.time < tReach + 1 && lockout.reachedGoal) clearedBeforeLockout = true
    }
    expect(clearedBeforeLockout).toBe(false) // never cleared while locked out
    expect(lockout.reachedGoal).toBe(true) // ball still in goal once the window opens

    // A window the ball lands inside clears as usual.
    const inWindow = makeGoalWorld({ minTime: tReach * 0.5, maxTime: tReach + 5 })
    run(inWindow, 300)
    expect(inWindow.reachedGoal).toBe(true)
  })
})

describe('hazard', () => {
  it('fails the run terminally when a ball touches a hazard', () => {
    const ball = makeBall('b', vec(0, 5))
    const world = makeWorld({
      balls: [ball],
      statics: [{ id: 'spike', type: 'hazard', position: vec(0, 1), half: vec(1, 1) }],
    })
    expect(world.failed).toBeFalsy()
    run(world, 120)
    expect(world.failed).toBe(true)
    expect(world.failReason).toBe('hazard')
  })

  it('a hazard touch can never be a clear, even overlapping a goal', () => {
    // Goal and hazard occupy the same region: the hazard wins (failed gates the goal).
    const ball = makeBall('b', vec(0, 5))
    const world = makeWorld({
      balls: [ball],
      statics: [
        { id: 'spike', type: 'hazard', position: vec(0, 1), half: vec(1, 1) },
        { id: 'goal', type: 'goal', position: vec(0, 1), half: vec(1, 1) },
      ],
    })
    run(world, 120)
    expect(world.failed).toBe(true)
    expect(world.reachedGoal).toBe(false)
  })

  it('leaves a run untouched when no ball reaches the hazard', () => {
    const ball = makeBall('b', vec(0, 0.25), { radius: 0.25 })
    const world = makeWorld({
      balls: [ball],
      statics: [floor, { id: 'spike', type: 'hazard', position: vec(8, 1), half: vec(0.5, 0.5) }],
    })
    run(world, 120)
    expect(world.failed).toBeFalsy()
  })
})

describe('waypoint', () => {
  it('keeps the goal locked until the gate is passed, then clears once it is', () => {
    // Ball drops onto the floor goal; a gate sits above on the path. Passing the
    // gate first, then resting in the goal, is a clear.
    const ball = makeBall('b', vec(0, 6), { radius: 0.25, restitution: 0 })
    const world = makeWorld({
      balls: [ball],
      statics: [
        floor,
        { id: 'gate', type: 'waypoint', position: vec(0, 3), half: vec(0.6, 0.5) },
        { id: 'goal', type: 'goal', position: vec(0, 0.25), half: vec(0.6, 0.6) },
      ],
    })
    run(world, 300)
    expect(world.reachedWaypoints).toEqual(['gate'])
    expect(world.reachedGoal).toBe(true)
  })

  it('does NOT clear when the ball reaches the goal without passing the gate', () => {
    // The gate is off to the side; a straight drop never touches it, so the
    // goal — though overlapped at rest — stays locked.
    const ball = makeBall('b', vec(0, 6), { radius: 0.25, restitution: 0 })
    const world = makeWorld({
      balls: [ball],
      statics: [
        floor,
        { id: 'gate', type: 'waypoint', position: vec(5, 4), half: vec(0.6, 0.5) },
        { id: 'goal', type: 'goal', position: vec(0, 0.25), half: vec(0.6, 0.6) },
      ],
    })
    run(world, 300)
    expect(world.reachedWaypoints ?? []).toEqual([])
    expect(world.reachedGoal).toBe(false)
  })

  it('counts gates only in their declared order', () => {
    // Ball glides right (no gravity) through gate A (x=0) then gate B (x=3).
    const make = (orderA: number, orderB: number): World =>
      makeWorld({
        balls: [makeBall('b', vec(-3, 1), { velocity: vec(6, 0) })],
        params: { ...DEFAULT_PARAMS, gravityEnabled: false },
        statics: [
          { id: 'A', type: 'waypoint', position: vec(0, 1), half: vec(0.4, 0.6), order: orderA },
          { id: 'B', type: 'waypoint', position: vec(3, 1), half: vec(0.4, 0.6), order: orderB },
        ],
      })

    // Declared order matches the travel order (A then B): both latch.
    const ok = run(make(1, 2), 120)
    expect(ok.reachedWaypoints).toEqual(['A', 'B'])

    // Reversed (B expected first): the ball reaches A first but it is not the
    // expected gate, so A is skipped; only B latches and the sequence never
    // completes (the ball never returns to A).
    const bad = run(make(2, 1), 120)
    expect(bad.reachedWaypoints).toEqual(['B'])
  })
})

describe('break-wall', () => {
  const brick = (breakEnergy: number): Wall => ({
    id: 'brick',
    type: 'wall',
    position: vec(0, 1),
    half: vec(0.3, 1.5),
    breakEnergy,
  })

  it('stops a ball that hits it with too little kinetic energy (stays solid)', () => {
    // ½·1·5² = 12.5 J < 20 J threshold → the wall holds; the ball stops at it.
    const ball = makeBall('b', vec(-3, 1), { radius: 0.25, restitution: 0, velocity: vec(5, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [brick(20)],
      params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
    run(world, 120)
    expect((world.statics[0] as Wall).broken).toBeFalsy()
    expect(ball.position.x).toBeLessThan(-0.3) // never crossed the wall
  })

  it('shatters and passes through when hit with enough kinetic energy', () => {
    // ½·1·8² = 32 J ≥ 20 J → the wall breaks and the ball keeps going.
    const ball = makeBall('b', vec(-3, 1), { radius: 0.25, restitution: 0, velocity: vec(8, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [brick(20)],
      params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
    run(world, 120)
    expect((world.statics[0] as Wall).broken).toBe(true)
    expect(ball.position.x).toBeGreaterThan(0.3) // crossed to the far side
    expect(ball.velocity.x).toBeCloseTo(8, 5) // unimpeded (no impulse applied)
  })

  it('does not break from sliding contact even at high KE (only a real impact)', () => {
    // Ball slides fast along a breakable floor: KE (½·1·8² = 32 J) far exceeds the
    // tiny threshold, but the inward (normal) speed is ~0, so it is not an impact
    // and the floor is never broken — the ball keeps gliding on top of it.
    const breakFloor: Wall = { id: 'f', type: 'wall', position: vec(0, -0.5), half: vec(50, 0.5), breakEnergy: 0.5 }
    const ball = makeBall('b', vec(-5, 0.25), { radius: 0.25, restitution: 0, velocity: vec(8, 0) })
    const world = makeWorld({ balls: [ball], statics: [breakFloor] })
    run(world, 120)
    expect((world.statics[0] as Wall).broken).toBeFalsy()
    expect(ball.position.y).toBeGreaterThan(0.15) // still supported on top
    expect(ball.position.x).toBeGreaterThan(0) // it really did slide across
  })
})

describe('determinism', () => {
  it('produces identical state for identical inputs', () => {
    const build = () =>
      makeWorld({
        balls: [makeBall('b', vec(1, 8), { velocity: vec(2, 0) })],
        statics: [floor],
        params: { ...DEFAULT_PARAMS, gravityG: 1.5, friction: 0.4 },
      })

    const a = run(build(), 200)
    const b = run(build(), 200)
    expect(a.balls[0].position).toEqual(b.balls[0].position)
    expect(a.balls[0].velocity).toEqual(b.balls[0].velocity)
  })
})

describe('circular arc surface', () => {
  // Upper-semicircle dome (convex): centre origin, radius 2, span [0, π].
  const dome: Arc = { id: 'd', type: 'arc', position: vec(0, 0), radius: 2, startAngle: 0, endAngle: Math.PI }

  it('angleInArc / arcSpan handle wraparound and full circles', () => {
    expect(angleInArc(Math.PI / 2, 0, Math.PI)).toBe(true)
    expect(angleInArc(-Math.PI / 2, 0, Math.PI)).toBe(false)
    // A span that wraps through angle 0: [3π/2 → π/2] contains 0 but not π.
    expect(angleInArc(0, Math.PI * 1.5, Math.PI * 0.5)).toBe(true)
    expect(angleInArc(Math.PI, Math.PI * 1.5, Math.PI * 0.5)).toBe(false)
    expect(arcSpan(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2, 6)
    expect(arcSpan(0, Math.PI * 2)).toBeCloseTo(Math.PI * 2, 6)
    expect(angleInArc(123, 0, Math.PI * 2)).toBe(true) // full circle: every angle
  })

  it('convex arc: a ball on the outside contacts with an outward radial normal', () => {
    const ball = makeBall('b', vec(0, 2.1)) // r = 0.25 ⇒ dist 2.1 < 2.25, overlapping
    const c = circleVsArc(ball, dome)
    expect(c).not.toBeNull()
    expect(c!.normal.x).toBeCloseTo(0, 6)
    expect(c!.normal.y).toBeCloseTo(1, 6) // outward = +y at the top
    expect(c!.penetration).toBeCloseTo(2 + 0.25 - 2.1, 6)
  })

  it('the surface exists only within the angular span (off-span ⇒ no contact)', () => {
    const ball = makeBall('b', vec(0, -2.1)) // directly below: −90°, outside [0, π]
    expect(circleVsArc(ball, dome)).toBeNull()
  })

  it('convex dome supports a resting ball instead of letting it fall through', () => {
    const ball = makeBall('b', vec(0, 2.25)) // exactly on the surface at the top
    const world = makeWorld({ balls: [ball], statics: [dome] })
    run(world, 30)
    expect(ball.position.y).toBeGreaterThan(2.0) // didn't sink through
    expect(ball.velocity.y).toBeCloseTo(0, 2) // held by the surface
  })

  it('a ball passing below the dome is unaffected (one-sided, finite span)', () => {
    const ball = makeBall('b', vec(-3, -3), { velocity: vec(4, 0) })
    const world = makeWorld({
      balls: [ball],
      statics: [dome],
      params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
    run(world, 60)
    expect(ball.velocity.x).toBeCloseTo(4, 6) // no deflection
    expect(ball.velocity.y).toBeCloseTo(0, 6)
    expect(ball.position.x).toBeGreaterThan(0) // travelled straight through underneath
  })

  it('concave arc (bowl) contains and supports a ball at the bottom', () => {
    // Lower-semicircle bowl: centre (0,3), radius 3, span [π, 2π], solid outside.
    const bowl: Arc = {
      id: 'bowl', type: 'arc', position: vec(0, 3), radius: 3,
      startAngle: Math.PI, endAngle: Math.PI * 2, concave: true,
    }
    const ball = makeBall('b', vec(0, 1)) // inside the bowl, above the bottom
    const world = makeWorld({ balls: [ball], statics: [bowl] })
    run(world, 240)
    // Rests on the inside of the bowl bottom: centre y = 3 − (radius − r) = 0.25.
    expect(ball.position.y).toBeCloseTo(0.25, 1)
    expect(Math.abs(ball.position.x)).toBeLessThan(0.3)
  })

  it('a ball authored outside a concave rim is behind the surface (no teleport in)', () => {
    // 270° concave arc, centre (0,3), radius 3. A ball started above the rim is on
    // the solid back side: it must not be snapped into the bowl in one resolve step.
    const arc: Arc = {
      id: 'a', type: 'arc', position: vec(0, 3), radius: 3,
      startAngle: 0, endAngle: Math.PI * 1.5, concave: true,
    }
    const ball = makeBall('b', vec(3, 8)) // well outside the circle (dist ≫ radius)
    expect(circleVsArc(ball, arc)).toBeNull()
    const world = makeWorld({
      balls: [ball], statics: [arc],
      params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
    step(world) // one step must not jump the ball across the gap
    expect(ball.position.x).toBeCloseTo(3, 6)
    expect(ball.position.y).toBeCloseTo(8, 6)
  })

  it('records the centripetal normal force at speed (resolved mostly post-move)', () => {
    // A fast ball racing along the inside of a concave bowl is held mostly by the
    // per-frame chord penetration (post-move pass), not the pre-move velocity
    // cancellation. The FBD must still show that large support — N ≈ m(g + v²/r) at
    // the bottom — and stay consistent with the displayed acceleration (a = F/m).
    const bowl: Arc = {
      id: 'bowl', type: 'arc', position: vec(0, 5), radius: 5,
      startAngle: Math.PI, endAngle: Math.PI * 2, concave: true,
    }
    const ball = makeBall('b', vec(0, 0.25), { restitution: 0, velocity: vec(13, 0) })
    const world = makeWorld({ balls: [ball], statics: [bowl] })
    let sawBigNormal = false
    for (let i = 0; i < 8; i++) {
      step(world)
      const normal = ball.appliedForces.find((f) => f.kind === 'normal')
      expect(normal).toBeDefined() // present at every step while in contact
      if (length(normal!.vector) > 2 * G) sawBigNormal = true // > gravity alone
      // FBD consistency: displayed acceleration equals net free-body force / mass.
      const expected = scale(netForce(ball), 1 / ball.mass)
      expect(ball.acceleration.x).toBeCloseTo(expected.x, 4)
      expect(ball.acceleration.y).toBeCloseTo(expected.y, 4)
    }
    expect(sawBigNormal).toBe(true) // centripetal support captured, not just m·g
  })

  it('conserves mechanical energy coasting a concave half-pipe at speed', () => {
    // A frictionless curved surface does no work, so KE+PE must stay bounded as the
    // ball swings up and down the bowl. The old post-integration projection bled
    // energy ∝ v² every step (visible decay at speed); the rope-style constraint
    // keeps it conserved. Bowl centre (0,5), r 5, lower half — ball launched fast
    // along the bottom, contained well within the span (rises ≈2.5 m < the rim).
    const bowl: Arc = {
      id: 'bowl', type: 'arc', position: vec(0, 5), radius: 5,
      startAngle: Math.PI, endAngle: Math.PI * 2, concave: true,
    }
    const ball = makeBall('b', vec(0, 0.25), { restitution: 0, velocity: vec(7, 0) })
    const world = makeWorld({ balls: [ball] /* gravity on */, statics: [bowl] })
    const energy = () =>
      0.5 * ball.mass * (ball.velocity.x ** 2 + ball.velocity.y ** 2) + ball.mass * G * ball.position.y
    const e0 = energy()
    let eMin = e0
    let eMax = e0
    for (let i = 0; i < 600; i++) {
      step(world)
      const e = energy()
      eMin = Math.min(eMin, e)
      eMax = Math.max(eMax, e)
    }
    // Bounded oscillation, no secular drift: stay within a few % of the start energy
    // across ~10 s of swinging (the old projection lost a large fraction here).
    expect(eMax - eMin).toBeLessThan(0.05 * e0)
    expect(energy()).toBeGreaterThan(0.95 * e0)
  })

  it('a ball authored deep inside a convex disc is behind the surface (no teleport out)', () => {
    const ball = makeBall('b', vec(0, 0.1)) // near the centre of the dome disc
    expect(circleVsArc(ball, dome)).toBeNull()
    const world = makeWorld({
      balls: [ball], statics: [dome],
      params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
    step(world)
    expect(ball.position.x).toBeCloseTo(0, 6)
    expect(ball.position.y).toBeCloseTo(0.1, 6)
  })
})

describe('goal target-ball restriction', () => {
  // A goal at the origin (no speed/time window, so a resting overlapping ball is
  // immediately satisfied). `targetBalls` restricts which ball may clear it.
  const goalAt = (targetBalls?: string[]): Goal => ({
    id: 'g',
    type: 'goal',
    position: vec(0, 0),
    half: vec(1, 1),
    targetBalls,
  })
  const noGravity = { ...DEFAULT_PARAMS, gravityEnabled: false }

  it('clears for any ball when no targetBalls are set (default, unchanged)', () => {
    const inGoal = makeBall('b1', vec(0, 0))
    const away = makeBall('b2', vec(10, 10))
    const world = makeWorld({ balls: [inGoal, away], statics: [goalAt()], params: noGravity })
    step(world)
    expect(world.reachedGoal).toBe(true)
  })

  it('does not clear when only a non-target ball is in the goal', () => {
    const inGoal = makeBall('b1', vec(0, 0)) // overlaps the goal but is not a target
    const target = makeBall('b2', vec(10, 10)) // the designated target, not yet here
    const world = makeWorld({ balls: [inGoal, target], statics: [goalAt(['b2'])], params: noGravity })
    step(world)
    expect(world.reachedGoal).toBe(false)
  })

  it('clears when a listed target ball is in the goal', () => {
    const other = makeBall('b1', vec(10, 10))
    const target = makeBall('b2', vec(0, 0)) // designated target, in the goal
    const world = makeWorld({ balls: [other, target], statics: [goalAt(['b2'])], params: noGravity })
    step(world)
    expect(world.reachedGoal).toBe(true)
  })

  it('accepts any one of several listed targets', () => {
    const target = makeBall('b1', vec(0, 0))
    const world = makeWorld({ balls: [target], statics: [goalAt(['b1', 'b2'])], params: noGravity })
    step(world)
    expect(world.reachedGoal).toBe(true)
  })
})

describe('spring / rope attach offset (polygon vertex / edge tie)', () => {
  // A square block (half-size 1) so a vertex offset is a clean (±1, ±1) and an edge
  // midpoint a clean (0, ±1) / (±1, 0) in the body frame.
  const square = (h: number): Vec2[] => [vec(-h, -h), vec(h, -h), vec(h, h), vec(-h, h)]

  it('applies the spring force at the body-frame attach offset, not the centre', () => {
    const at = vec(1, 1) // the +x/+y corner of a unit-square block at world (4, 1)
    const block = makeBall('m', vec(3, 0), { shape: square(1), radius: Math.SQRT2, mass: 1 })
    const spring: Spring = {
      id: 's', type: 'spring', a: { anchor: vec(0, 0) }, b: { body: 'm', at }, k: 20, restLength: 0,
    }
    const world = makeWorld({
      balls: [block], springs: [spring], params: { ...DEFAULT_PARAMS, gravityEnabled: false },
    })
    step(world)
    const sp = block.appliedForces.find((f) => f.kind === 'spring')
    expect(sp).toBeDefined()
    // The FBD arrow originates at the tie (corner) offset, verbatim — not the centre.
    expect(sp!.at!.x).toBeCloseTo(at.x, 6)
    expect(sp!.at!.y).toBeCloseTo(at.y, 6)
    // restLength 0 ⇒ the spring pulls the corner toward the anchor (down-left), so
    // the force has both components negative.
    expect(sp!.vector.x).toBeLessThan(0)
    expect(sp!.vector.y).toBeLessThan(0)
  })

  it('holds the tied edge midpoint (not the centroid) at the rope length', () => {
    const anchor = vec(0, 8)
    const at = vec(0, 1) // top edge midpoint of the unit-square block
    const L = 4
    const block = makeBall('m', vec(0, 2), { shape: square(1), radius: Math.SQRT2, mass: 1 })
    const rope: Rope = { id: 'r', type: 'rope', a: { anchor }, b: { body: 'm', at }, length: L }
    const world = makeWorld({ balls: [block], ropes: [rope], params: { ...DEFAULT_PARAMS, gravityEnabled: true } })
    for (let i = 0; i < 400; i++) step(world)
    // The attach point (centroid + at) hangs at L below the anchor; the centroid is a
    // further `at.y` below, since the tie is the top edge, not the centre.
    const attach = vec(block.position.x + at.x, block.position.y + at.y)
    const sep = length(vec(attach.x - anchor.x, attach.y - anchor.y))
    expect(sep).toBeLessThan(L + 0.02) // never stretches past L
    expect(sep).toBeCloseTo(L, 1)
    expect(block.position.y).toBeCloseTo(anchor.y - L - at.y, 1)
  })

  it('is bit-identical to no offset when the tie is at the centroid (at = 0)', () => {
    const make = (at?: Vec2): Ball => {
      const block = makeBall('m', vec(3, 0), { shape: square(1), radius: Math.SQRT2, mass: 1 })
      const spring: Spring = {
        id: 's', type: 'spring', a: { anchor: vec(0, 0) },
        b: at ? { body: 'm', at } : { body: 'm' }, k: 10, restLength: 0,
      }
      const world = makeWorld({
        balls: [block], springs: [spring], params: { ...DEFAULT_PARAMS, gravityEnabled: false },
      })
      for (let i = 0; i < 30; i++) step(world)
      return block
    }
    const none = make()
    const centre = make(vec(0, 0)) // an explicit centroid tie = the original behaviour
    expect(centre.position.x).toBeCloseTo(none.position.x, 12)
    expect(centre.velocity.x).toBeCloseTo(none.velocity.x, 12)
  })
})
