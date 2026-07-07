import { describe, expect, it } from 'vitest'
import { makeBall, step } from './world'
import type { StaticBody, World } from './types'

// A floor wall (top edge y=0, x∈[-3,3], top-right corner at (3,0)) with a concave
// quarter-pipe arc tangent at that corner, curving up to the right (centre (3,2),
// r=2, span -90°→0°). A ball slides DOWN the arc and crosses the corner onto the
// floor — the case where the box corner used to launch it upward.
function floorAndArc(withArc: boolean): World {
  const floor: StaticBody = { id: 'floor', type: 'wall', position: { x: 0, y: -0.5 }, half: { x: 3, y: 0.5 } }
  const arc: StaticBody = {
    id: 'arc',
    type: 'arc',
    position: { x: 3, y: 2 },
    radius: 2,
    startAngle: -Math.PI / 2,
    endAngle: 0,
    concave: true,
  }
  const theta = (-35 * Math.PI) / 180
  const rc = 2 - 0.3
  const ball = makeBall('b', { x: 3 + rc * Math.cos(theta), y: 2 + rc * Math.sin(theta) }, { radius: 0.3 })
  return {
    params: { gravityG: 9.8, gravityEnabled: true, friction: 0 },
    balls: [ball],
    statics: withArc ? [floor, arc] : [floor],
    reachedGoal: false,
    failed: false,
    time: 0,
  }
}

/** Slide the ball down and record its motion in the corner band (2.4 < x < 3.6). */
function crossCorner(w: World) {
  let maxUpwardVy = 0
  let vxAtCrossing = 0
  let crossed = false
  for (let i = 0; i < 200; i++) {
    const before = w.balls[0].position.x
    step(w)
    const b = w.balls[0]
    if (b.position.x > 2.4 && b.position.x < 3.6 && b.position.y < 0.6) {
      if (b.velocity.y > maxUpwardVy) maxUpwardVy = b.velocity.y
    }
    if (!crossed && before >= 3 && b.position.x < 3) {
      crossed = true
      vxAtCrossing = b.velocity.x // horizontal speed retained through the junction
    }
    if (b.position.x < 1.8) break
  }
  return { maxUpwardVy, vxAtCrossing }
}

describe('arc tangent-joins a wall corner: no ghost-corner kick', () => {
  it('a ball sliding off the arc onto the floor keeps its momentum (no upward launch)', () => {
    const { maxUpwardVy, vxAtCrossing } = crossCorner(floorAndArc(true))
    // Pre-fix this band saw vy ≈ +5.7 m/s and vx collapse from ~11 to ~1.8.
    expect(maxUpwardVy).toBeLessThan(2) // no spurious upward bounce
    expect(Math.abs(vxAtCrossing)).toBeGreaterThan(8) // horizontal momentum preserved
  })

  it('the suppression is arc-gated: a bare wall corner still collides', () => {
    // The fix only suppresses corners a tangent arc covers. With no arc, an
    // exposed convex corner must still deflect a ball driven into it.
    const floor: StaticBody = { id: 'floor', type: 'wall', position: { x: 0, y: -0.5 }, half: { x: 3, y: 0.5 } }
    const ball = makeBall('b', { x: 3.15, y: 0.15 }, { radius: 0.3, velocity: { x: -5, y: -5 } })
    const w: World = { params: { gravityG: 9.8, gravityEnabled: true, friction: 0 }, balls: [ball], statics: [floor], reachedGoal: false, failed: false, time: 0 }
    let maxVy = -Infinity
    for (let i = 0; i < 10; i++) {
      step(w)
      maxVy = Math.max(maxVy, w.balls[0].velocity.y)
    }
    // The exposed corner still deflects the ball: it arrives at (-5,-5) and leaves
    // up-and-out (vx flips positive, vy goes from -5 to a positive peak). The kick is
    // gentle (~0.46 m/s) because the bounce now conserves the integrator's shadow
    // energy at restitution 0.3 instead of the old over-energetic reflection — the
    // point is only that an uncovered corner is *not* suppressed like the arc case.
    expect(maxVy).toBeGreaterThan(0.4)
  })
})
