import { describe, expect, it } from 'vitest'
import { step } from '@/engine'
import { validateStageData, type StageData } from '@/stages'
import { distToArc, distToPolygon, distToSegment, minEnclosingCircle, pointInPolygon, pointInRect, rectFromCorners, snapTo } from './geometry'
import {
  addRopePulley,
  buildWorld,
  collectIds,
  deleteBall,
  emptyStage,
  endAttachWorld,
  insertRopePulley,
  moveRopePulley,
  nearestRopeSegment,
  newArc,
  newAttractor,
  newBreakWall,
  newCharge,
  newFluid,
  newGoal,
  newPolygon,
  newRope,
  newSlope,
  newSpring,
  newWall,
  newWaypoint,
  removeRopePulley,
  retautRope,
  retautRopesForBall,
  ropePathLength,
  ropePathWorld,
  ropeReferencesBall,
  setConnectorAttach,
  setRopePulley,
  toJson,
  uniqueId,
} from './doc'
import type { Rope } from '@/engine'
import { sweepSolvability } from './solver'

describe('geometry', () => {
  it('pointInRect respects half-extents and slop', () => {
    const c = { x: 0, y: 0 }
    const half = { x: 1, y: 0.5 }
    expect(pointInRect({ x: 0.9, y: 0.4 }, c, half)).toBe(true)
    expect(pointInRect({ x: 1.2, y: 0 }, c, half)).toBe(false)
    expect(pointInRect({ x: 1.2, y: 0 }, c, half, 0.3)).toBe(true)
  })

  it('distToSegment measures the perpendicular distance', () => {
    const d = distToSegment({ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 2, y: 0 })
    expect(d).toBeCloseTo(1)
    // beyond the segment end clamps to the endpoint
    expect(distToSegment({ x: 3, y: 0 }, { x: 0, y: 0 }, { x: 2, y: 0 })).toBeCloseTo(1)
  })

  it('snapTo rounds to the grid (0 = no snap)', () => {
    expect(snapTo({ x: 1.2, y: -0.4 }, 0.5)).toEqual({ x: 1, y: -0.5 })
    expect(snapTo({ x: 1.23, y: 4.56 }, 0)).toEqual({ x: 1.23, y: 4.56 })
  })

  it('distToArc is the radial gap in-span, and the endpoint distance off-span', () => {
    // Upper semicircle, centre origin, radius 2, span [0, π].
    const c = { x: 0, y: 0 }
    // In-span (top, +90°): radial gap |dist − radius|.
    expect(distToArc({ x: 0, y: 2.5 }, c, 2, 0, Math.PI)).toBeCloseTo(0.5)
    // Off-span (bottom): distance to the nearer endpoint (2,0) or (−2,0).
    expect(distToArc({ x: 2, y: -0.5 }, c, 2, 0, Math.PI)).toBeCloseTo(0.5)
  })

  it('rectFromCorners pins the fixed corner while the dragged corner moves', () => {
    // Drag the top-right corner of a [0,0]–[4,2] rect out to (6, 5); the bottom-left
    // (0,0) corner stays pinned, the rect grows toward the drag.
    const { position, half } = rectFromCorners({ x: 0, y: 0 }, { x: 6, y: 5 }, 0.1)
    expect(position).toEqual({ x: 3, y: 2.5 })
    expect(half).toEqual({ x: 3, y: 2.5 })
    // The fixed corner is exactly position − half; the dragged corner is position + half.
    expect({ x: position.x - half.x, y: position.y - half.y }).toEqual({ x: 0, y: 0 })
    expect({ x: position.x + half.x, y: position.y + half.y }).toEqual({ x: 6, y: 5 })
  })

  it('pointInPolygon / distToPolygon hit a triangle by its outline, not a bounding box', () => {
    const tri = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 0, y: 3 },
    ]
    expect(pointInPolygon(tri, { x: 1, y: 1 })).toBe(true) // inside
    expect(pointInPolygon(tri, { x: 3, y: 2 })).toBe(false) // past the hypotenuse (bbox would say yes)
    expect(distToPolygon(tri, { x: 1, y: 1 })).toBeGreaterThanOrEqual(0)
    // A point just outside the bottom edge is within grab range of the outline.
    expect(distToPolygon(tri, { x: 2, y: -0.1 })).toBeCloseTo(0.1, 6)
  })

  it('minEnclosingCircle circumscribes a right triangle (centre at the hypotenuse midpoint)', () => {
    // Legs along the axes from the origin: hypotenuse from (4,0) to (0,3), length 5.
    const tri = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 0, y: 3 },
    ]
    const { center, radius } = minEnclosingCircle(tri)
    expect(center.x).toBeCloseTo(2) // midpoint of the hypotenuse
    expect(center.y).toBeCloseTo(1.5)
    expect(radius).toBeCloseTo(2.5) // half the hypotenuse
    // Every vertex is on (not merely inside) the circle ⇒ it truly circumscribes.
    for (const v of tri) expect(Math.hypot(v.x - center.x, v.y - center.y)).toBeCloseTo(2.5)
  })

  it('newPolygon centres the body on the centroid with vertex offsets', () => {
    // A right triangle. The body position is the centroid (so body-force / velocity /
    // acceleration vectors originate there); shape holds each vertex as an offset, so
    // position + shape reproduces the clicked world vertices.
    const tri = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 0, y: 3 },
    ]
    const poly = newPolygon(tri, new Set<string>())
    expect(poly.position.x).toBeCloseTo(4 / 3, 2) // centroid, not the hypotenuse midpoint
    expect(poly.position.y).toBeCloseTo(1, 2)
    expect(poly.shape).toBeDefined()
    poly.shape!.forEach((off, i) => {
      expect(poly.position.x + off.x).toBeCloseTo(tri[i].x, 2)
      expect(poly.position.y + off.y).toBeCloseTo(tri[i].y, 2)
    })
    // radius is the bounding radius from the centroid (reaches the farthest vertex).
    // (+5e-3 slack: shape offsets and radius are each rounded to 3 decimals.)
    for (const off of poly.shape!) expect(Math.hypot(off.x, off.y)).toBeLessThanOrEqual(poly.radius! + 5e-3)
    expect(Math.max(...poly.shape!.map((o) => Math.hypot(o.x, o.y)))).toBeCloseTo(poly.radius!, 2)
  })

  it('minEnclosingCircle is tighter than a centroid circle for a square', () => {
    const sq = [
      { x: -1, y: -1 },
      { x: 1, y: -1 },
      { x: 1, y: 1 },
      { x: -1, y: 1 },
    ]
    const { center, radius } = minEnclosingCircle(sq)
    expect(center.x).toBeCloseTo(0)
    expect(center.y).toBeCloseTo(0)
    expect(radius).toBeCloseTo(Math.SQRT2) // corner distance
  })

  it('rectFromCorners handles a drag that crosses past the fixed corner (flips side)', () => {
    // Drag the corner to the other side of the pinned (2,2) corner.
    const { position, half } = rectFromCorners({ x: 2, y: 2 }, { x: -1, y: -3 }, 0.1)
    expect(half).toEqual({ x: 1.5, y: 2.5 })
    expect(position).toEqual({ x: 0.5, y: -0.5 })
    // Fixed corner unmoved.
    expect({ x: position.x + half.x, y: position.y + half.y }).toEqual({ x: 2, y: 2 })
  })

  it('rectFromCorners clamps a tiny rect away from the fixed corner (min size)', () => {
    // Dragged corner coincides with the fixed one → clamp to min, growing +x/+y so
    // the fixed corner is still a true corner (never recentred onto it).
    const { position, half } = rectFromCorners({ x: 1, y: 1 }, { x: 1, y: 1 }, 0.1)
    expect(half).toEqual({ x: 0.1, y: 0.1 })
    expect({ x: position.x - half.x, y: position.y - half.y }).toEqual({ x: 1, y: 1 })
  })
})

describe('stage document', () => {
  it('emptyStage is a valid StageData', () => {
    expect(() => validateStageData(emptyStage())).not.toThrow()
  })

  it('toJson round-trips through the validator and drops empty extra goals', () => {
    const json = toJson(emptyStage())
    expect(json).not.toContain('extraGoals')
    expect(() => validateStageData(JSON.parse(json))).not.toThrow()
  })

  it('uniqueId avoids collisions', () => {
    const taken = new Set(['wall', 'wall2'])
    expect(uniqueId('wall', taken)).toBe('wall3')
    expect(uniqueId('goal', taken)).toBe('goal')
  })

  it('new bodies are valid statics and keep ids unique', () => {
    const base = emptyStage()
    const ids = collectIds(base)
    const next = {
      ...base,
      statics: [
        ...base.statics,
        newWall(base.camera.center, ids),
        newSlope(base.camera.center, ids),
        newGoal(base.camera.center, ids),
        newWaypoint(base.camera.center, ids),
        newBreakWall(base.camera.center, ids),
        newAttractor(base.camera.center, ids),
        newFluid(base.camera.center, ids),
        newCharge(base.camera.center, ids),
        newArc(base.camera.center, ids),
      ],
    }
    expect(() => validateStageData(next)).not.toThrow()
    const allIds = next.statics.map((s) => s.id)
    expect(new Set(allIds).size).toBe(allIds.length)
  })

  it('newAttractor round-trips and bends a passing ball toward the centre', () => {
    const base = emptyStage()
    const att = newAttractor({ x: 0, y: 3 }, collectIds(base))
    // A ball moving horizontally below the attractor, gravity off so only the
    // central pull acts. The attractor sits above the path, so it adds upward
    // velocity the ball never started with.
    const data: StageData = {
      ...base,
      initialParams: { ...base.initialParams, gravityEnabled: false },
      balls: [{ id: 'p', position: { x: -3, y: 1 }, radius: 0.3, velocity: { x: 4, y: 0 } }],
      statics: [att, ...base.statics],
    }
    expect(() => validateStageData(data)).not.toThrow()
    const round = validateStageData(JSON.parse(toJson(data)))
    expect(round.statics.some((s) => s.type === 'attractor')).toBe(true)
    const world = buildWorld(data)
    for (let i = 0; i < 20; i++) step(world)
    // The attractor (above the ball's path) gives it upward velocity it never had.
    expect(world.balls[0].velocity.y).toBeGreaterThan(0)
  })

  it('newCharge round-trips and repels a like-charged ball away from the source', () => {
    const base = emptyStage()
    const src = newCharge({ x: 0, y: 3 }, collectIds(base))
    // A like-charged ball to the right of the source, gravity off so only the
    // Coulomb force acts. Same sign ⇒ repelled, so it gains +x velocity.
    const data: StageData = {
      ...base,
      initialParams: { ...base.initialParams, gravityEnabled: false },
      balls: [{ id: 'p', position: { x: 2, y: 3 }, radius: 0.3, charge: 2 }],
      statics: [src, ...base.statics.filter((s) => s.type !== 'wall')],
    }
    expect(() => validateStageData(data)).not.toThrow()
    const round = validateStageData(JSON.parse(toJson(data)))
    expect(round.statics.some((s) => s.type === 'charge')).toBe(true)
    const world = buildWorld(data)
    for (let i = 0; i < 20; i++) step(world)
    expect(world.balls[0].velocity.x).toBeGreaterThan(0) // pushed away in +x
  })

  it('newFluid round-trips and floats a light submerged ball upward', () => {
    const base = emptyStage()
    const fluid = newFluid({ x: 0, y: 3 }, collectIds(base))
    // A light ball (mass below ρ·πr²) released at rest inside the pool, gravity on.
    const data: StageData = {
      ...base,
      balls: [{ id: 'p', position: { x: 0, y: 3 }, radius: 0.3, mass: 0.5 }],
      statics: [fluid, ...base.statics.filter((s) => s.type !== 'wall')],
    }
    expect(() => validateStageData(data)).not.toThrow()
    const round = validateStageData(JSON.parse(toJson(data)))
    expect(round.statics.some((s) => s.type === 'fluid')).toBe(true)
    const world = buildWorld(data)
    const y0 = world.balls[0].position.y
    for (let i = 0; i < 30; i++) step(world)
    expect(world.balls[0].position.y).toBeGreaterThan(y0) // buoyancy lifted it
  })

  it('newArc round-trips and a concave arc contains a ball in the bowl', () => {
    const base = emptyStage()
    const arc = newArc({ x: 0, y: 3 }, collectIds(base)) // concave lower-semicircle, r = 2
    // A ball dropped above the bowl, gravity on. The floor is removed so only the
    // arc can hold it — its bottom surface is at y = centre.y − radius = 1.
    const data: StageData = {
      ...base,
      balls: [{ id: 'p', position: { x: 0, y: 2.5 }, radius: 0.3 }],
      statics: [arc, ...base.statics.filter((s) => s.type !== 'wall')],
    }
    expect(() => validateStageData(data)).not.toThrow()
    const round = validateStageData(JSON.parse(toJson(data)))
    expect(round.statics.some((s) => s.type === 'arc')).toBe(true)
    const world = buildWorld(data)
    for (let i = 0; i < 150; i++) step(world)
    // Held on the inside of the bowl (rests near centre.y − (radius − r) = 1.3),
    // not fallen through the surface at y = 1.
    expect(world.balls[0].position.y).toBeGreaterThan(1.1)
    expect(world.balls[0].position.y).toBeLessThan(2.5)
  })

  it('buildWorld produces a steppable world', () => {
    const world = buildWorld(emptyStage())
    const y0 = world.balls[0].position.y
    for (let i = 0; i < 30; i++) step(world)
    // gravity is on in emptyStage, so the ball falls
    expect(world.balls[0].position.y).toBeLessThan(y0)
  })

  it('newSpring is a valid connector that round-trips and steps', () => {
    const base = emptyStage()
    const sp = newSpring(base, collectIds(base))
    const data = { ...base, springs: [sp] }
    // Valid stage data, and toJson round-trips with the spring preserved.
    expect(() => validateStageData(data)).not.toThrow()
    const round = validateStageData(JSON.parse(toJson(data)))
    expect(round.springs?.length).toBe(1)
    // buildWorld carries the spring and the world steps without error.
    const world = buildWorld(data)
    expect(world.springs?.length).toBe(1)
    const y0 = world.balls[0].position.y
    for (let i = 0; i < 30; i++) step(world)
    expect(world.balls[0].position.y).toBeLessThan(y0) // gravity + spring move it
  })

  it('newRope is a valid connector that round-trips and constrains the ball', () => {
    const base = emptyStage()
    const rope = newRope(base, collectIds(base))
    const data = { ...base, ropes: [rope] }
    // Valid stage data, and toJson round-trips with the rope preserved.
    expect(() => validateStageData(data)).not.toThrow()
    const round = validateStageData(JSON.parse(toJson(data)))
    expect(round.ropes?.length).toBe(1)
    // buildWorld carries the rope; under gravity the ball never falls past the
    // rope length below its anchor (newRope tethers it to an anchor 3 m above).
    const world = buildWorld(data)
    expect(world.ropes?.length).toBe(1)
    const anchor = 'anchor' in rope.a ? rope.a.anchor : 'anchor' in rope.b ? rope.b.anchor : { x: 0, y: 0 }
    for (let i = 0; i < 120; i++) step(world)
    const b = world.balls[0]
    const dist = Math.hypot(b.position.x - anchor.x, b.position.y - anchor.y)
    expect(dist).toBeLessThan(rope.length + 0.05) // inextensible: never stretches past L
  })

  it('deleteBall cascades: removes connectors / pulley refs / goal targets on the deleted body', () => {
    const data: StageData = {
      ...emptyStage(),
      balls: [
        { id: 'block', position: { x: 0, y: 0 } },
        { id: 'other', position: { x: 3, y: 0 } },
        { id: 'pull', position: { x: 1, y: 5 } },
      ],
      springs: [
        { id: 's1', type: 'spring', a: { body: 'block' }, b: { anchor: { x: 0, y: 5 } }, k: 10, restLength: 1 },
        { id: 's2', type: 'spring', a: { body: 'other' }, b: { anchor: { x: 3, y: 5 } }, k: 10, restLength: 1 },
      ],
      ropes: [
        { id: 'r1', type: 'rope', a: { body: 'block' }, b: { anchor: { x: 0, y: 6 } }, length: 4 },
        { id: 'r2', type: 'rope', a: { body: 'other' }, b: { anchor: { x: 3, y: 6 } }, length: 4, pulleys: [{ body: 'block' }] },
      ],
      statics: [
        { id: 'g', type: 'goal', position: { x: 6, y: 0 }, half: { x: 1, y: 1 }, targetBalls: ['block', 'other'] },
        ...emptyStage().statics.filter((s) => s.type !== 'goal'),
      ],
    }
    const next = deleteBall(data, 0) // delete 'block'
    expect(next.balls.map((b) => b.id)).toEqual(['other', 'pull'])
    expect(next.springs?.map((s) => s.id)).toEqual(['s2']) // spring on block gone
    expect(next.ropes?.map((r) => r.id)).toEqual([]) // r1 (end) and r2 (pulley) both gone
    const goal = next.statics.find((s) => s.id === 'g') as { targetBalls?: string[] }
    expect(goal.targetBalls).toEqual(['other']) // 'block' dropped from targets
    // The result has no dangling references, so it still validates.
    expect(() => validateStageData(next)).not.toThrow()
    // Original is untouched (pure).
    expect(data.springs?.length).toBe(2)
  })

  it('rope pulley helpers add / move / remove points (last removal reverts to direct)', () => {
    const r0 = newRope(emptyStage(), collectIds(emptyStage()))
    expect(r0.pulleys).toBeUndefined() // a fresh rope is direct

    const r1 = addRopePulley(r0, { x: 1, y: 8 })
    expect(r1.pulleys).toEqual([{ x: 1, y: 8 }])
    expect(r0.pulleys).toBeUndefined() // pure: original untouched

    const r2 = addRopePulley(r1, { x: 2, y: 8 })
    expect(r2.pulleys).toHaveLength(2)

    const r3 = moveRopePulley(r2, 0, { x: -3, y: 9 })
    expect(r3.pulleys).toEqual([{ x: -3, y: 9 }, { x: 2, y: 8 }])
    expect(moveRopePulley(r2, 5, { x: 0, y: 0 })).toBe(r2) // out-of-range is a no-op

    const r4 = removeRopePulley(r3, 0)
    expect(r4.pulleys).toEqual([{ x: 2, y: 8 }])
    const r5 = removeRopePulley(r4, 0)
    expect(r5.pulleys).toBeUndefined() // last one gone → clean direct rope
  })

  it('setRopePulley converts a pulley to a movable (ball) reference and back', () => {
    const r0 = newRope(emptyStage(), collectIds(emptyStage()))
    const r1 = addRopePulley(r0, { x: 1, y: 8 })
    const r2 = setRopePulley(r1, 0, { body: 'load' })
    expect(r2.pulleys).toEqual([{ body: 'load' }]) // now a movable pulley
    expect(r1.pulleys).toEqual([{ x: 1, y: 8 }]) // pure: original untouched
    const r3 = setRopePulley(r2, 0, { x: 2, y: 9 })
    expect(r3.pulleys).toEqual([{ x: 2, y: 9 }]) // back to a fixed point
    expect(setRopePulley(r2, 5, { body: 'x' })).toBe(r2) // out-of-range is a no-op
  })

  it('a movable pulley (the load ball) round-trips and gives it a 2:1 mechanical advantage', () => {
    const base = emptyStage()
    // Load hangs on a movable pulley; effort hauls the free end. The rope routes
    // anchor → load (movable) → fixed pulley → effort.
    let rope = newRope(base, collectIds(base))
    rope = { ...rope, a: { anchor: { x: -0.7, y: 9 } }, b: { body: 'effort' }, length: 14.0814 }
    rope = addRopePulley(rope, { x: 0, y: 0 }) // placeholder, then make it the load ball
    rope = setRopePulley(rope, 0, { body: 'load' })
    rope = addRopePulley(rope, { x: 0.7, y: 9 }) // fixed pulley after the load
    const data: StageData = {
      ...base,
      balls: [
        { id: 'load', position: { x: 0, y: 3 }, radius: 0.3, mass: 4 },
        { id: 'effort', position: { x: 0.7, y: 7 }, radius: 0.3, mass: 3 },
      ],
      statics: base.statics.filter((s) => s.type !== 'goal'),
      ropes: [rope],
    }
    expect(() => validateStageData(data)).not.toThrow()
    const round = validateStageData(JSON.parse(toJson(data)))
    expect(round.ropes?.[0].pulleys).toEqual([{ body: 'load' }, { x: 0.7, y: 9 }])

    const world = buildWorld(data)
    const ly0 = world.balls[0].position.y
    for (let i = 0; i < 20; i++) step(world)
    // An effort (3) lighter than the load (4) still lifts it — the advantage.
    expect(world.balls[0].position.y).toBeGreaterThan(ly0)
    const tL = world.balls[0].appliedForces.find((f) => f.kind === 'tension')
    const tE = world.balls[1].appliedForces.find((f) => f.kind === 'tension')
    expect(tL && tE).toBeTruthy()
    expect(Math.hypot(tL!.vector.x, tL!.vector.y)).toBeGreaterThan(
      1.5 * Math.hypot(tE!.vector.x, tE!.vector.y),
    )
  })

  it('a rope routed over GUI-added pulleys round-trips and runs as an Atwood machine', () => {
    const base = emptyStage()
    // Two balls hung over a pair of ceiling pulleys (the GUI builds the rope then
    // the inspector/canvas appends the pulley points).
    let rope = newRope(base, collectIds(base))
    rope = { ...rope, a: { body: 'counter' }, b: { body: 'load' }, length: 10 }
    rope = addRopePulley(rope, { x: -1, y: 8 })
    rope = addRopePulley(rope, { x: 1, y: 8 }) // taut path 3 + 2 + 5 = 10
    const data: StageData = {
      ...base,
      balls: [
        { id: 'counter', position: { x: -1, y: 5 }, radius: 0.3, mass: 2 },
        { id: 'load', position: { x: 1, y: 3 }, radius: 0.3, mass: 1 },
      ],
      statics: base.statics.filter((s) => s.type !== 'goal'),
      ropes: [rope],
    }
    expect(() => validateStageData(data)).not.toThrow()
    const round = validateStageData(JSON.parse(toJson(data)))
    expect(round.ropes?.[0].pulleys).toHaveLength(2)

    const world = buildWorld(data)
    const cy0 = world.balls[0].position.y
    const ly0 = world.balls[1].position.y
    for (let i = 0; i < 40; i++) step(world)
    // The heavier counterweight descends and lifts the lighter load.
    expect(world.balls[0].position.y).toBeLessThan(cy0)
    expect(world.balls[1].position.y).toBeGreaterThan(ly0)
  })

  it('insertRopePulley inserts at the clicked segment so path order matches the click', () => {
    let r = addRopePulley(newRope(emptyStage(), collectIds(emptyStage())), { x: 1, y: 8 })
    r = addRopePulley(r, { x: 3, y: 8 }) // pulleys now [{1,8},{3,8}]
    // seg 1 = the gap between the two pulleys → the new point lands between them.
    const mid = insertRopePulley(r, 1, { x: 2, y: 8 })
    expect(mid.pulleys).toEqual([{ x: 1, y: 8 }, { x: 2, y: 8 }, { x: 3, y: 8 }])
    // seg 0 = before the first pulley; an out-of-range index clamps to the end.
    expect(insertRopePulley(r, 0, { x: 0, y: 8 }).pulleys?.[0]).toEqual({ x: 0, y: 8 })
    expect(insertRopePulley(r, 99, { x: 9, y: 8 }).pulleys).toHaveLength(3)
    expect(insertRopePulley(r, 0, { body: 'load' }).pulleys?.[0]).toEqual({ body: 'load' })
    expect(r.pulleys).toHaveLength(2) // pure: original untouched
  })

  it('ropePathWorld resolves anchors + fixed/movable pulleys (null on a missing body)', () => {
    const data: StageData = {
      ...emptyStage(),
      balls: [
        { id: 'load', position: { x: 0, y: 3 }, radius: 0.3 },
        { id: 'effort', position: { x: 0.7, y: 7 }, radius: 0.3 },
      ],
      ropes: [
        {
          id: 'rope',
          type: 'rope',
          a: { anchor: { x: -0.7, y: 9 } },
          b: { body: 'effort' },
          length: 14,
          pulleys: [{ body: 'load' }, { x: 0.7, y: 9 }],
        },
      ],
    }
    expect(ropePathWorld(data, data.ropes![0])).toEqual([
      { x: -0.7, y: 9 }, // anchor a
      { x: 0, y: 3 }, // movable pulley = load ball
      { x: 0.7, y: 9 }, // fixed pulley
      { x: 0.7, y: 7 }, // end b = effort ball
    ])
    const dangling: Rope = { ...data.ropes![0], pulleys: [{ body: 'ghost' }] }
    expect(ropePathWorld(data, dangling)).toBeNull()
  })

  it('ropePathLength sums the polyline and retautRope follows the drawing', () => {
    expect(ropePathLength([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 4 }])).toBeCloseTo(7)
    const data: StageData = {
      ...emptyStage(),
      balls: [{ id: 'ball', position: { x: 0, y: 4 }, radius: 0.3 }],
      ropes: [{ id: 'rope', type: 'rope', a: { anchor: { x: 0, y: 9 } }, b: { body: 'ball' }, length: 99 }],
    }
    // 99 → the drawn straight distance (9 − 4 = 5).
    expect(retautRope(data, data.ropes![0]).length).toBeCloseTo(5)
  })

  it('nearestRopeSegment hits the *drawn* bent path and reports the insert segment', () => {
    const data: StageData = {
      ...emptyStage(),
      balls: emptyStage().balls,
      // An L-shaped path: a(0,0) → pulley(4,0) → b(4,4).
      ropes: [
        {
          id: 'rope',
          type: 'rope',
          a: { anchor: { x: 0, y: 0 } },
          b: { anchor: { x: 4, y: 4 } },
          length: 8,
          pulleys: [{ x: 4, y: 0 }],
        },
      ],
    }
    expect(nearestRopeSegment(data, { x: 2, y: 0 }, 0.3)).toEqual({ index: 0, seg: 0 })
    expect(nearestRopeSegment(data, { x: 4, y: 2 }, 0.3)).toEqual({ index: 0, seg: 1 })
    // The straight chord midpoint (2,2) is far from the bent path → no hit.
    expect(nearestRopeSegment(data, { x: 2, y: 2 }, 0.3)).toBeNull()
    expect(nearestRopeSegment(emptyStage(), { x: 0, y: 0 }, 0.3)).toBeNull()
  })

  it('retautRopesForBall re-tauts ropes attached to a moved ball (endpoint or movable pulley)', () => {
    const data: StageData = {
      ...emptyStage(),
      balls: [
        { id: 'load', position: { x: 0, y: 3 }, radius: 0.3 },
        { id: 'effort', position: { x: 0.7, y: 5 }, radius: 0.3 },
        { id: 'free', position: { x: 5, y: 5 }, radius: 0.3 },
      ],
      ropes: [
        // anchor → load (movable pulley) → fixed → effort, deliberately over-long.
        {
          id: 'r1',
          type: 'rope',
          a: { anchor: { x: -0.7, y: 9 } },
          b: { body: 'effort' },
          length: 99,
          pulleys: [{ body: 'load' }, { x: 0.7, y: 9 }],
        },
        // unrelated rope (does not reference 'load').
        { id: 'r2', type: 'rope', a: { anchor: { x: 5, y: 9 } }, b: { body: 'free' }, length: 99 },
      ],
    }
    expect(ropeReferencesBall(data.ropes![0], 'load')).toBe(true) // via movable pulley
    expect(ropeReferencesBall(data.ropes![0], 'effort')).toBe(true) // via endpoint
    expect(ropeReferencesBall(data.ropes![1], 'load')).toBe(false)

    const next = retautRopesForBall(data, 'load')
    const drawn = ropePathLength(ropePathWorld(data, data.ropes![0])!)
    expect(next.ropes![0].length).toBeCloseTo(drawn) // r1 follows the drawing
    expect(next.ropes![1]).toBe(data.ropes![1]) // r2 untouched (same ref)
    expect(retautRopesForBall(data, 'nobody')).toBe(data) // no attached rope → no-op
  })

  it('setConnectorAttach ties a rope/spring end to a polygon offset and re-tauts', () => {
    const data: StageData = {
      ...emptyStage(),
      balls: [
        // a unit-square polygon block centred at (0, 0); top edge midpoint = (0, 1).
        { id: 'blk', position: { x: 0, y: 0 }, radius: Math.SQRT2, shape: [
          { x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 },
        ] },
      ],
      ropes: [{ id: 'r', type: 'rope', a: { anchor: { x: 0, y: 8 } }, b: { body: 'blk' }, length: 4 }],
    }
    // Default (centroid) attach point is the body centre.
    expect(endAttachWorld(data, data.ropes![0].b)).toEqual({ x: 0, y: 0 })

    const tied = setConnectorAttach(data, 'rope', 0, 'b', { x: 0, y: 1 })
    const end = tied.ropes![0].b
    expect('body' in end && end.at).toEqual({ x: 0, y: 1 })
    // The attach point now sits at the top edge midpoint in world space …
    expect(endAttachWorld(tied, end)).toEqual({ x: 0, y: 1 })
    // … and the rope was re-tauted to the new drawn length (anchor (0,8) → (0,1) = 7).
    expect(tied.ropes![0].length).toBeCloseTo(7, 4)
    expect(() => validateStageData(JSON.parse(toJson(tied)))).not.toThrow()

    // Clearing (at = null) returns the end to a plain centroid reference.
    const cleared = setConnectorAttach(tied, 'rope', 0, 'b', null)
    expect('at' in cleared.ropes![0].b).toBe(false)
  })
})

describe('solvability sweep', () => {
  const target = (data: StageData, id: string) => {
    const t = sweepSolvability(data).targets.find((x) => x.id === id)
    if (!t) throw new Error(`no target ${id}`)
    return t
  }

  it('finds the main goal reachable for a sane default stage', () => {
    const main = target(emptyStage(), 'main')
    expect(main.solved).toBe(true)
    expect(main.count).toBeGreaterThan(0)
    expect(main.example).toBeDefined()
  })

  it('reports the main goal unreachable when the goal is out of reach', () => {
    const base = emptyStage()
    const statics = base.statics.map((s) =>
      s.type === 'goal' ? { ...s, position: { x: 100, y: 0.8 } } : s,
    )
    expect(target({ ...base, statics }, 'main').solved).toBe(false)
  })

  it('detects an achievable bonus goal (low gravity) within the sweep grid', () => {
    const base = emptyStage()
    const data: StageData = {
      ...base,
      extraGoals: [
        { id: 'gentle', label: 'そっと', hint: '', coins: 5, condition: { kind: 'gravityAtMost', value: 0.4 } },
      ],
    }
    expect(target(data, 'gentle').solved).toBe(true)
  })

  it('reports an impossible bonus goal as unsolved', () => {
    const base = emptyStage()
    const data: StageData = {
      ...base,
      extraGoals: [
        { id: 'instant', label: '一瞬で', hint: '', coins: 5, condition: { kind: 'durationAtMost', value: 0.01 } },
      ],
    }
    expect(target(data, 'instant').solved).toBe(false)
  })

  // Note: a sweep over real production stage JSON used to live here, but the
  // solver is an inaccurate, auxiliary heuristic — real stages are authored and
  // verified by hand, and many intended solutions (e.g. attraction + launch) are
  // outside the sweep grid. Asserting solver recall on real data produced false
  // failures, so that check was removed. The synthetic sweep tests above cover the
  // solver's own mechanics.
})
