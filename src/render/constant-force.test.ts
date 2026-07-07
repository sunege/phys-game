import { describe, expect, it } from 'vitest'
import { CFORCE_LEN_BASE, CFORCE_LEN_PER_N, constantForceSegmentWorld } from './renderer'
import { makeBall } from '@/engine/world'
import { vec } from '@/engine/vec'
import type { ConstantForce, World } from '@/engine'

/** Minimal world carrying one ball and one device — just enough for the segment helper. */
const world = (force: { x: number; y: number }, ballId = 'ball'): World => {
  const cf: ConstantForce = { id: 'cf', type: 'constantForce', body: ballId, force }
  return {
    params: { gravityG: 1, gravityEnabled: false, friction: 0 },
    balls: [makeBall('ball', vec(0, 0), { radius: 0.3 })],
    statics: [],
    constantForces: [cf],
    reachedGoal: false,
    time: 0,
  }
}

const cf = (w: World) => w.constantForces![0]

describe('constantForceSegmentWorld', () => {
  it('points the string along the force, length = base + mag·perN beyond the surface', () => {
    const w = world({ x: 6, y: 0 }) // 6 N along +x, ball radius 0.3
    const seg = constantForceSegmentWorld(w, cf(w))!
    expect(seg).not.toBeNull()
    expect(seg.start.x).toBeCloseTo(0.3) // gripped on the perimeter (r·F̂)
    expect(seg.start.y).toBeCloseTo(0)
    expect(seg.end.x).toBeCloseTo(0.3 + CFORCE_LEN_BASE + 6 * CFORCE_LEN_PER_N)
    expect(seg.end.y).toBeCloseTo(0)
  })

  // Regression: dragging/editing the force down to 0 N must NOT make the device vanish.
  // Before the fix this returned null, so the marker disappeared and the device could
  // never be selected or edited again.
  it('still returns a grabbable base-length handle at zero magnitude (fallback +x)', () => {
    const w = world({ x: 0, y: 0 })
    const seg = constantForceSegmentWorld(w, cf(w))
    expect(seg).not.toBeNull()
    // Base-length puller along the +x fallback so it stays visible and draggable.
    expect(seg!.start.x).toBeCloseTo(0.3)
    expect(seg!.end.x).toBeCloseTo(0.3 + CFORCE_LEN_BASE)
    expect(seg!.end.y).toBeCloseTo(0)
    // The handle has real on-screen length the hit-test can land on.
    expect(seg!.end.x - seg!.start.x).toBeGreaterThan(0.1)
  })

  it('returns null only when the attached ball is missing', () => {
    const w = world({ x: 5, y: 0 }, 'missing')
    expect(constantForceSegmentWorld(w, cf(w))).toBeNull()
  })
})
