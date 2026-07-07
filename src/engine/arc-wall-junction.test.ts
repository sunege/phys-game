import { describe, expect, it } from 'vitest'
import { circleVsArc } from './collision'
import { makeBall, step } from './world'
import type { Arc, StaticBody, World } from './types'

// A quarter-pipe fillet that takes a ball from horizontal to vertical: a floor
// (top y=0, x∈[-5,2]), a concave arc (centre (0,2), r=2, span -90°→0°) tangent to
// the floor at (0,0) and to a VERTICAL wall (left face x=2, y∈[0,6]) at (2,2). A
// ball rolling right along the floor climbs the arc and should peel smoothly onto
// the wall, continuing up — NOT be kicked off diagonally when the flat wall face
// catches its still-present tangential velocity near the tangent point.
function quarterPipe(withArc: boolean): World {
  const floor: StaticBody = { id: 'floor', type: 'wall', position: { x: -1.5, y: -0.5 }, half: { x: 3.5, y: 0.5 } }
  const arc: StaticBody = {
    id: 'arc', type: 'arc', position: { x: 0, y: 2 }, radius: 2,
    startAngle: -Math.PI / 2, endAngle: 0, concave: true,
  }
  const wall: StaticBody = { id: 'wall', type: 'wall', position: { x: 2.5, y: 3 }, half: { x: 0.5, y: 3 } }
  const ball = makeBall('b', { x: -2, y: 0.3 }, { radius: 0.3, restitution: 0.3, velocity: { x: 8, y: 0 } })
  return {
    params: { gravityG: 1, gravityEnabled: true, friction: 0 }, // g = G·1 = 9.8
    balls: [ball], statics: withArc ? [floor, arc, wall] : [floor, wall],
    reachedGoal: false, failed: false, time: 0,
  }
}

describe('arc tangent-joins a vertical wall face: no junction kick', () => {
  it('a ball climbing the arc peels onto the wall without an impulsive horizontal kick', () => {
    const w = quarterPipe(true)
    const b = w.balls[0]
    let prevVx = b.velocity.x
    let maxDvx = 0 // largest single-step horizontal velocity jump while crossing up
    let minVxClimbing = Infinity // most-leftward vx during the upward junction passage
    let reachedWall = false
    for (let i = 0; i < 200; i++) {
      step(w)
      // Evaluate only the UPWARD passage through the junction band (around the
      // tangent point y=2). The descent re-enters the arc from a projectile fall and
      // is legitimately redirected along the curve — a different motion, not the bug.
      if (b.velocity.y > 0 && b.position.y > 1.3 && b.position.y < 2.8) {
        maxDvx = Math.max(maxDvx, Math.abs(b.velocity.x - prevVx))
        minVxClimbing = Math.min(minVxClimbing, b.velocity.x)
      }
      prevVx = b.velocity.x
      if (b.position.y > 2.8 && b.velocity.y > 0) { reachedWall = true; break } // climbed past the junction, still rising
      if (b.velocity.x < -2) break
    }
    // Pre-fix: the wall face reflected the ~1.16 m/s tangential vx in one step
    // (Δvx ≈ 1.5) and the ball was thrown off to vx ≈ -0.35 while still climbing.
    expect(reachedWall).toBe(true) // peeled onto the wall and kept rising (not deflected back)
    expect(maxDvx).toBeLessThan(0.7) // no impulsive horizontal kick at the junction
    expect(minVxClimbing).toBeGreaterThan(-0.2) // not flung away from the wall
  })

  it('the suppression is arc-gated: a bare vertical wall still bounces a ball', () => {
    // With no arc, a ball driven into the wall face must rebound normally — the
    // junction suppression only applies where a tangent arc owns the surface.
    const floor: StaticBody = { id: 'floor', type: 'wall', position: { x: -1.5, y: -0.5 }, half: { x: 3.5, y: 0.5 } }
    const wall: StaticBody = { id: 'wall', type: 'wall', position: { x: 2.5, y: 3 }, half: { x: 0.5, y: 3 } }
    const ball = makeBall('b', { x: 1.6, y: 1.5 }, { radius: 0.3, restitution: 0.5, velocity: { x: 6, y: 0 } })
    const w: World = {
      params: { gravityG: 1, gravityEnabled: true, friction: 0 },
      balls: [ball], statics: [floor, wall], reachedGoal: false, failed: false, time: 0,
    }
    for (let i = 0; i < 12; i++) step(w)
    expect(ball.velocity.x).toBeLessThan(0) // the exposed wall face reflected it leftward
  })

  it('a fast ball stays ON the arc surface (bounded embedding, not sunk in)', () => {
    // The single-shot soft constraint leaves an embedding ∝ v²/R, so a fast ball
    // visibly sinks into the curve (and pokes the tangent wall). Sub-stepping the
    // constraint keeps it tracking the surface tightly. At 16 m/s on r=0.3 the pre-fix
    // embedding was ~0.066 m (22% of the radius); bounded near the slop now.
    const w = quarterPipe(true)
    w.balls[0].velocity = { x: 16, y: 0 } // the speed shown in the user's setup
    const arc = w.statics[1] as Arc
    const b = w.balls[0]
    let maxEmbed = 0
    for (let i = 0; i < 200; i++) {
      step(w)
      const c = circleVsArc(b, arc, 0)
      if (c) maxEmbed = Math.max(maxEmbed, c.penetration)
      if (b.position.y > 2.8 && b.velocity.y > 0) break
      if (b.velocity.x < -3) break
    }
    expect(maxEmbed).toBeLessThan(0.02) // < 7% of the 0.3 m radius (pre-fix: ~0.066 m)
  })

  it('conserves mechanical energy climbing a sharp arc at speed', () => {
    // A frictionless curved surface does no work, so KE+PE must be ~unchanged across the
    // arc. The single-shot Baumgarte solve removed radial velocity against a stale start-
    // of-step normal, bleeding energy ∝ v²/R on a tight curve at speed (here it lost ~11%
    // of ~75 J climbing once). The resolver now fixes the speed by energy each step, so
    // the arc is genuinely conservative. The small residual measured here (≈1%) is not a
    // loss but the ½·dt·(a·v) offset between the naïve ½v²+gy sampled at the low-v_y entry
    // vs the high-v_y exit; the multi-swing bowl test below (sampled at apexes, v_y≈0)
    // pins the true conservation tighter.
    const w = quarterPipe(true)
    w.balls[0].velocity = { x: 12, y: 0 }
    const arc = w.statics[1] as Arc
    const b = w.balls[0]
    const G = 9.8
    const E = () => 0.5 * (b.velocity.x ** 2 + b.velocity.y ** 2) + G * b.position.y
    let eEnter = NaN
    let eExit = NaN
    let prevOn = false
    for (let i = 0; i < 200; i++) {
      step(w)
      const on = !!circleVsArc(b, arc, 0.02)
      if (on && !prevOn && Number.isNaN(eEnter)) eEnter = E()
      if (prevOn && !on && !Number.isNaN(eEnter) && Number.isNaN(eExit)) eExit = E()
      prevOn = on
      if (b.position.y > 2.8 && b.velocity.y > 0) break
      if (b.velocity.x < -3) break
    }
    expect(Number.isNaN(eEnter)).toBe(false)
    expect(Number.isNaN(eExit)).toBe(false)
    expect(Math.abs(eEnter - eExit)).toBeLessThan(0.02 * eEnter) // < 2% (pre-fix: ~11%)
  })
})

// A full U-bowl: a flat floor with a concave quarter fillet on EACH side curving up to a
// vertical wall. A ball set rolling oscillates left↔right, climbing each wall and coasting
// back. This is the setup that exposed the slow energy drain and the leaning exit: at
// speed the old solve bled KE on the arcs (the ball lost height every swing) and left the
// climb tilted. The fixed resolver fixes the exit speed by the same shadow energy the flat
// surfaces conserve, so the ball returns to the same height swing after swing and leaves
// the arc straight up the wall.
function uBowl(v0: number): World {
  const floor: StaticBody = { id: 'floor', type: 'wall', position: { x: 0, y: -0.5 }, half: { x: 3, y: 0.5 } }
  const arcL: Arc = { id: 'arcL', type: 'arc', position: { x: -3, y: 2 }, radius: 2, startAngle: Math.PI, endAngle: 1.5 * Math.PI, concave: true }
  const arcR: Arc = { id: 'arcR', type: 'arc', position: { x: 3, y: 2 }, radius: 2, startAngle: 1.5 * Math.PI, endAngle: 2 * Math.PI, concave: true }
  const wallL: StaticBody = { id: 'wallL', type: 'wall', position: { x: -5.5, y: 4 }, half: { x: 0.5, y: 2 } }
  const wallR: StaticBody = { id: 'wallR', type: 'wall', position: { x: 5.5, y: 4 }, half: { x: 0.5, y: 2 } }
  const ball = makeBall('b', { x: 0, y: 0.3 }, { radius: 0.3, restitution: 0.3, velocity: { x: v0, y: 0 } })
  return {
    params: { gravityG: 1, gravityEnabled: true, friction: 0 },
    balls: [ball], statics: [floor, arcL, arcR, wallL, wallR],
    reachedGoal: false, failed: false, time: 0,
  }
}

describe('U-bowl: a ball coasts many swings without losing height or leaning off the arc', () => {
  it('returns to the same apex energy swing after swing (no secular drain)', () => {
    const w = uBowl(9) // climbs to y≈4.4, well below the y=6 wall top (stays in the bowl)
    const b = w.balls[0]
    const G = 9.8
    const E = () => 0.5 * (b.velocity.x ** 2 + b.velocity.y ** 2) + G * b.position.y
    const e0 = E()
    const apexEnergies: number[] = [] // sampled at the top of each swing (v_y≈0 ⇒ no shadow offset)
    let prevVy = b.velocity.y
    for (let i = 0; i < 1200; i++) { // ~20 s, ~7 full swings
      step(w)
      if (prevVy > 0 && b.velocity.y <= 0 && b.position.y > 1) apexEnergies.push(E())
      prevVy = b.velocity.y
    }
    expect(apexEnergies.length).toBeGreaterThan(5) // it really is swinging back and forth
    const min = Math.min(...apexEnergies)
    const max = Math.max(...apexEnergies)
    // Pre-fix: the apex energy decayed ~1%/swing (≈10% over this window); now it is flat.
    expect((max - min) / e0).toBeLessThan(0.01) // apex energy spread < 1% across all swings
    expect(min).toBeGreaterThan(0.98 * e0) // and never droops below the start
  })

  it('leaves the arc straight up the wall (no horizontal kick at the junction)', () => {
    const w = uBowl(9)
    const b = w.balls[0]
    let worstClimbVx = 0 // most horizontal speed while climbing a wall (should be ~0)
    for (let i = 0; i < 1200; i++) {
      step(w)
      // On the wall proper (past the arc top at |x|=4.7), rising: a clean vertical climb.
      if (Math.abs(b.position.x) > 4.7 && b.velocity.y > 1) worstClimbVx = Math.max(worstClimbVx, Math.abs(b.velocity.x))
    }
    expect(worstClimbVx).toBeLessThan(0.2) // vertical, not flung off at an angle
  })
})

// A concave ramp tangent-joined to a FLAT SLOPE (not a wall). This is the stage-29
// "等速直線運動" geometry: a horizontal slope from (-6,0) to (18,0) meets a concave arc
// (centre (18,4), r=4) at the tangent point (18,0), the arc curving up to the right. A
// ball coasting right along the slope climbs the ramp, stalls, and coasts back down —
// and must re-enter the flat slope *smoothly*. Pre-fix, the slope's flat-face pre-move
// pass fired while the ball still rode the arc near the tangent point (only WALL faces
// were shadowed by a tangent arc, never slopes), reading the ball's gentle downhill
// velocity as an impact and flinging it up into a projectile hop that bounced twice
// before settling — the arc→plane "跳ね" the player reported.
function concaveRampToSlope(v0: number): World {
  const slope: StaticBody = { id: 'slope', type: 'slope', a: { x: -6, y: 0 }, b: { x: 18, y: 0 } }
  const arc: Arc = {
    id: 'arc', type: 'arc', position: { x: 18, y: 4 }, radius: 4,
    startAngle: -Math.PI / 2, endAngle: 0.5, concave: true,
  }
  const ball = makeBall('b', { x: 14, y: 0.5 }, { radius: 0.5, restitution: 0.3, velocity: { x: v0, y: 0 } })
  return {
    params: { gravityG: 1, gravityEnabled: true, friction: 0 },
    balls: [ball], statics: [slope, arc], reachedGoal: false, failed: false, time: 0,
  }
}

describe('arc tangent-joins a flat slope: no junction hop on re-entry', () => {
  it('coasts back onto the slope smoothly (no upward hop, no projectile bounce)', () => {
    const w = concaveRampToSlope(6)
    const b = w.balls[0]
    let climbed = false
    let worstHopVy = 0 // largest upward vy while back down near slope level after the climb
    for (let i = 0; i < 400; i++) {
      step(w)
      if (b.position.y > 1.2) climbed = true // went up the ramp
      // After climbing, once it is back down at slope level (y < 0.65) and left of the
      // tangent point (on the flat slope, x < 18), it should be gliding flat — any real
      // upward vy there is a spurious junction hop (pre-fix it reached ~+1.5 m/s).
      if (climbed && b.position.x < 18 && b.position.y < 0.65) {
        worstHopVy = Math.max(worstHopVy, b.velocity.y)
      }
    }
    expect(climbed).toBe(true) // the ball really did ride up the ramp and come back
    expect(worstHopVy).toBeLessThan(0.2) // glides onto the slope, not flung into a hop
  })

  it('returns along the flat slope at its entry speed (energy conserved, no bleed)', () => {
    // Frictionless throughout, so the ball must come back down the ramp onto the slope at
    // the same speed it went up — "等速直線運動" once it is back on the flat.
    const w = concaveRampToSlope(6)
    const b = w.balls[0]
    let settledSpeed = NaN
    for (let i = 0; i < 400; i++) {
      step(w)
      // Well left of the junction, moving left along the flat slope: record the coasting speed.
      if (b.position.x < 14 && b.velocity.x < 0 && b.position.y < 0.6) {
        settledSpeed = Math.hypot(b.velocity.x, b.velocity.y)
      }
    }
    expect(Number.isNaN(settledSpeed)).toBe(false)
    expect(Math.abs(settledSpeed - 6)).toBeLessThan(0.1) // returns at ~6 m/s (no energy hop/loss)
  })
})
