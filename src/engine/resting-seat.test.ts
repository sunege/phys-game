import { describe, expect, it } from 'vitest'
import { circleVsArc } from './collision'
import { makeBall, step } from './world'
import type { Arc, StaticBody, World } from './types'

// A settling ball must come to rest ON the surface (centre at radius height), not
// float up to CONTACT_SKIN above it. The pre-move contact pass catches a resting ball
// within a 0.02 m skin; before the fix it cancelled ALL inward velocity there, freezing
// the ball hovering the skin gap above the floor. That hover is invisible on a flat
// floor but shows up where an exact constraint tangent to the floor (a circular arc)
// later seats the ball down — a drop that converts to a forward speed-up and a sideways
// "suck" at the junction (the bug the player reported on stage 1's loop).
describe('a settling ball seats onto the surface (no skin hover)', () => {
  it('rests at centre y = radius after bouncing down, not floating above', () => {
    const floor: StaticBody = { id: 'floor', type: 'wall', position: { x: 0, y: -0.5 }, half: { x: 5, y: 0.5 } }
    const w: World = {
      params: { gravityG: 1, gravityEnabled: true, friction: 0 },
      // Drop from a height that lands mid-skin-phase — the case that used to hover.
      balls: [makeBall('b', { x: 0, y: 2.317 }, { radius: 0.3, restitution: 0.3, velocity: { x: 0.4, y: 0 } })],
      statics: [floor], reachedGoal: false, failed: false, time: 0,
    }
    const b = w.balls[0]
    for (let i = 0; i < 600; i++) step(w) // let all the little bounces settle out
    expect(Math.abs(b.velocity.y)).toBeLessThan(1e-3) // at rest vertically
    expect(b.position.y).toBeCloseTo(0.3, 3) // seated on the floor, not floating (pre-fix: up to ~0.32)
  })

  it('crosses a floor→arc tangent junction with no drop, speed-up, or sideways kick', () => {
    // Horizontal slope-less floor (a wall) tangent-joined to a concave arc at (4,0): the
    // arc curves up to the right, tangent to the flat top there — stage 1's arc2 fillet.
    const wall: StaticBody = { id: 'wall', type: 'wall', position: { x: 2, y: -0.5 }, half: { x: 2, y: 0.5 } }
    const arc: Arc = {
      id: 'arc', type: 'arc', position: { x: 4, y: 2 }, radius: 2,
      startAngle: -Math.PI / 2, endAngle: 0, concave: true,
    }
    const w: World = {
      params: { gravityG: 1, gravityEnabled: true, friction: 0 },
      // Land on the flat top then roll right into the tangent — as after a launch.
      balls: [makeBall('b', { x: 1, y: 1.5 }, { radius: 0.3, restitution: 0.3, velocity: { x: 1.2, y: 0 } })],
      statics: [wall, arc as StaticBody], reachedGoal: false, failed: false, time: 0,
    }
    const b = w.balls[0]
    // Let it settle onto the flat top first.
    for (let i = 0; i < 200 && b.position.x < 3.4; i++) step(w)
    const settledY = b.position.y
    const settledVx = b.velocity.x
    expect(settledY).toBeCloseTo(0.3, 2) // seated on the floor before the junction
    // Now roll it across the tangent (x=4). Track the worst forward speed-up and the
    // largest sideways (forward) normal-force component while near the junction.
    let worstSpeedUp = 0
    let worstForwardNormal = 0
    for (let i = 0; i < 60 && b.position.x < 4.05; i++) {
      step(w)
      if (b.position.x > 3.9) {
        worstSpeedUp = Math.max(worstSpeedUp, b.velocity.x - settledVx)
        const n = b.appliedForces.find((f) => f.kind === 'normal')
        if (n) worstForwardNormal = Math.max(worstForwardNormal, n.vector.x) // +x = forward "suck"
      }
    }
    // Pre-fix, the 0.019 m hover was seated out at the tangent: vx jumped ~+0.06 and the
    // normal gained a ~+3.7 forward component (the up-right vector the player saw).
    expect(worstSpeedUp).toBeLessThan(0.02) // no forward speed-up entering the arc
    expect(worstForwardNormal).toBeLessThan(0.5) // normal stays ~vertical, no forward suck
    // Contact really was exercised (the ball reached the arc).
    expect(circleVsArc(b, arc, 0.05)).not.toBeNull()
  })
})
