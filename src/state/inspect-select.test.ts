import { beforeEach, describe, expect, it } from 'vitest'
import type { StageData } from '@/stages'
import { useGame } from './store'
import { useProgress } from './progress'

/** A sandbox stage with two springs and two ropes so spring/rope selection (what the
 *  right-click inspector does before editing) can be tested against the right object. */
function springRopeStage(): StageData {
  return {
    id: 995,
    title: 'バネと糸',
    theme: 'test',
    learningGoal: 'ねらい',
    objective: 'k と L を編集',
    observationLevel: 1,
    initialParams: { gravityG: 1, gravityEnabled: true, friction: 0 },
    camera: { center: { x: 0, y: 0 }, metersWide: 16 },
    balls: [
      { id: 'b1', position: { x: -3, y: 0 }, radius: 0.3 },
      { id: 'b2', position: { x: 3, y: 0 }, radius: 0.3 },
    ],
    statics: [{ id: 'goal', type: 'goal', position: { x: 0, y: -4 }, half: { x: 1, y: 1 } }],
    springs: [
      { id: 's1', type: 'spring', a: { anchor: { x: -5, y: 0 } }, b: { body: 'b1' }, k: 5, restLength: 2 },
      { id: 's2', type: 'spring', a: { anchor: { x: 5, y: 0 } }, b: { body: 'b2' }, k: 8, restLength: 2 },
    ],
    ropes: [
      { id: 'r1', type: 'rope', a: { anchor: { x: -3, y: 4 } }, b: { body: 'b1' }, length: 2 },
      { id: 'r2', type: 'rope', a: { anchor: { x: 3, y: 4 } }, b: { body: 'b2' }, length: 3 },
    ],
    extraGoals: [],
  }
}

describe('setSelectedSpring / setSelectedRope (inspector spring/rope selection)', () => {
  beforeEach(() => {
    useProgress.getState().unlockAllDebug()
    useGame.getState().loadSharedStage(springRopeStage())
  })

  it('defaults to the first spring and rope', () => {
    expect(useGame.getState().selectedSpringId).toBe('s1')
    expect(useGame.getState().initialSpringK).toBeCloseTo(5)
    expect(useGame.getState().selectedRopeId).toBe('r1')
    expect(useGame.getState().initialRopeLength).toBeCloseTo(2)
  })

  it('setSelectedSpring mirrors the new k without rebuilding the world', () => {
    const before = useGame.getState().world
    useGame.getState().setSelectedSpring('s2')
    expect(useGame.getState().selectedSpringId).toBe('s2')
    expect(useGame.getState().initialSpringK).toBeCloseTo(8)
    // Selection is transient UI state: the live world is untouched (no rebuild).
    expect(useGame.getState().world).toBe(before)
  })

  it('setSelectedRope mirrors the new length without rebuilding the world', () => {
    const before = useGame.getState().world
    useGame.getState().setSelectedRope('r2')
    expect(useGame.getState().selectedRopeId).toBe('r2')
    expect(useGame.getState().initialRopeLength).toBeCloseTo(3)
    expect(useGame.getState().world).toBe(before)
  })

  it('selecting the same id is a no-op', () => {
    const before = useGame.getState().world
    useGame.getState().setSelectedSpring('s1')
    useGame.getState().setSelectedRope('r1')
    expect(useGame.getState().world).toBe(before)
  })

  it('editing after selecting acts on the chosen spring / rope only', () => {
    useGame.getState().setSelectedSpring('s2')
    useGame.getState().setSpringK(12)
    const springs = useGame.getState().world.springs!
    expect(springs.find((s) => s.id === 's2')!.k).toBeCloseTo(12)
    expect(springs.find((s) => s.id === 's1')!.k).toBeCloseTo(5) // untouched

    useGame.getState().setSelectedRope('r2')
    useGame.getState().setRopeLength(4)
    const ropes = useGame.getState().world.ropes!
    expect(ropes.find((r) => r.id === 'r2')!.length).toBeCloseTo(4)
    expect(ropes.find((r) => r.id === 'r1')!.length).toBeCloseTo(2) // untouched
  })
})
