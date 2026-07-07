import { beforeEach, describe, expect, it } from 'vitest'
import type { ConstantForce } from '@/engine'
import type { StageData } from '@/stages'
import { useGame } from './store'
import { CONSTANT_FORCE_MAG_MAX } from './progress'

/** A standalone stage with one ball and one constant-force device pulling it with an
 *  authored *diagonal* force (magnitude 5, direction atan2(4,3)), so magnitude- and
 *  direction-preservation are both testable. `lock*` flags choose per-scene editability. */
function cfStage(lock?: { mag?: boolean; dir?: boolean }, id = 995): StageData {
  return {
    id,
    title: '定力装置',
    theme: '力',
    learningGoal: 'F=ma',
    objective: '一定の力で引く',
    observationLevel: 1,
    initialParams: { gravityG: 1, gravityEnabled: false, friction: 0 },
    camera: { center: { x: 0, y: 0 }, metersWide: 14 },
    balls: [{ id: 'ball', position: { x: 0, y: 0 }, radius: 0.3, mass: 2 }],
    statics: [{ id: 'goal', type: 'goal', position: { x: 6, y: 0 }, half: { x: 1, y: 1 } }],
    constantForces: [
      {
        id: 'cf',
        type: 'constantForce',
        body: 'ball',
        force: { x: 3, y: 4 },
        ...(lock?.mag ? { lockMagnitude: true } : {}),
        ...(lock?.dir ? { lockDirection: true } : {}),
      },
    ],
    extraGoals: [],
  }
}

/** Two devices on the same ball, to test that editing acts only on the selected one. */
function twoDeviceStage(): StageData {
  return {
    ...cfStage(undefined, 994),
    constantForces: [
      { id: 'cfA', type: 'constantForce', body: 'ball', force: { x: 5, y: 0 } },
      { id: 'cfB', type: 'constantForce', body: 'ball', force: { x: 0, y: 5 } },
    ],
  }
}

const device = (id = 'cf'): ConstantForce =>
  useGame.getState().world.constantForces!.find((c) => c.id === id)!
const mag = (id = 'cf') => Math.hypot(device(id).force.x, device(id).force.y)

describe('constantForce lever — editing a clicked device (author-gated, not progression)', () => {
  beforeEach(() => {
    useGame.getState().loadSharedStage(cfStage())
  })

  it('selects the first device by default and mirrors its magnitude/direction', () => {
    expect(useGame.getState().selectedConstantForceId).toBe('cf')
    expect(useGame.getState().initialConstantForce.magnitude).toBeCloseTo(5)
    expect(useGame.getState().initialConstantForce.angle).toBeCloseTo(Math.atan2(4, 3))
    expect(useGame.getState().initialConstantForce.lockMagnitude).toBe(false)
    expect(useGame.getState().initialConstantForce.lockDirection).toBe(false)
  })

  it('edits the magnitude while keeping the authored direction', () => {
    useGame.getState().setConstantForceParam({ magnitude: 10 })
    expect(mag()).toBeCloseTo(10)
    expect(device().force.x).toBeCloseTo(6) // 10 × 0.6
    expect(device().force.y).toBeCloseTo(8) // 10 × 0.8
    expect(useGame.getState().initialConstantForce.magnitude).toBeCloseTo(10)
  })

  it('edits the direction while keeping the authored magnitude', () => {
    useGame.getState().setConstantForceParam({ angle: 0 })
    expect(device().force.x).toBeCloseTo(5)
    expect(device().force.y).toBeCloseTo(0)
    expect(mag()).toBeCloseTo(5)
  })

  it('clamps magnitude to [0, CONSTANT_FORCE_MAG_MAX] and wraps the angle', () => {
    useGame.getState().setConstantForceParam({ magnitude: 9999 })
    expect(mag()).toBeCloseTo(CONSTANT_FORCE_MAG_MAX)
    useGame.getState().setConstantForceParam({ magnitude: -5 })
    expect(mag()).toBeCloseTo(0)
    // Angle wraps into [0, 2π): −π/2 → 3π/2 (pointing −y).
    useGame.getState().loadSharedStage(cfStage())
    useGame.getState().setConstantForceParam({ angle: -Math.PI / 2 })
    expect(useGame.getState().constantForceOverrides.cf.angle).toBeCloseTo((3 * Math.PI) / 2)
  })

  it('respects the author lock flags (the per-scene "ユーザーの能力ではなく" gate)', () => {
    useGame.getState().loadSharedStage(cfStage({ mag: true }))
    useGame.getState().setConstantForceParam({ magnitude: 1, angle: 0 })
    expect(mag()).toBeCloseTo(5) // magnitude locked → unchanged
    expect(device().force.x).toBeCloseTo(5) // direction free → rotated to θ=0
    useGame.getState().loadSharedStage(cfStage({ dir: true }))
    useGame.getState().setConstantForceParam({ magnitude: 10, angle: 0 })
    expect(mag()).toBeCloseTo(10) // magnitude free
    // direction locked → still along the authored (3,4) direction
    expect(device().force.x).toBeCloseTo(6)
    expect(device().force.y).toBeCloseTo(8)
  })

  it('does nothing while running (idle-only, like the spring/rope/field levers)', () => {
    useGame.getState().setConstantForceParam({ magnitude: 7 })
    useGame.getState().run()
    useGame.getState().setConstantForceParam({ magnitude: 2 })
    expect(useGame.getState().constantForceOverrides.cf?.magnitude).toBeCloseTo(7)
  })

  it('edits only the selected device, and selection can switch', () => {
    useGame.getState().loadSharedStage(twoDeviceStage())
    expect(useGame.getState().selectedConstantForceId).toBe('cfA')
    useGame.getState().setConstantForceParam({ magnitude: 8 })
    expect(mag('cfA')).toBeCloseTo(8)
    expect(mag('cfB')).toBeCloseTo(5) // untouched
    useGame.getState().setSelectedConstantForce('cfB')
    useGame.getState().setConstantForceParam({ magnitude: 2 })
    expect(mag('cfB')).toBeCloseTo(2)
    expect(mag('cfA')).toBeCloseTo(8) // earlier edit preserved
  })
})
