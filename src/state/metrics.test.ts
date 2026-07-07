import { describe, expect, it } from 'vitest'
import type { WorldParams } from '@/engine'
import { STAGES, type EditableKey } from '@/stages'
import type { TrialLog } from './log'
import {
  accumulatedTrials,
  metricsFor,
  metricsForLevel,
  REALTIME_METRICS,
  RESULT_METRICS,
  resolveMetric,
  stageHasAdjustableSlope,
} from './metrics'

const params = (): WorldParams => ({ gravityG: 1, gravityEnabled: true, friction: 0 })
const trial = (over: Partial<TrialLog> = {}): TrialLog => ({
  id: 1,
  stageId: 1,
  params: params(),
  success: false,
  posX: 0,
  posY: 0,
  dispX: 0,
  dispY: 0,
  maxSpeed: 0,
  initX: 0,
  initY: 0,
  initVx: 0,
  initVy: 0,
  mass: 1,
  duration: 0,
  hitHazard: false,
  dirty: false,
  ...over,
})

describe('metric gating by observation level', () => {
  it('realtime: level 1 sees only position/time, level 5 sees energy too', () => {
    const lvl1 = metricsForLevel(REALTIME_METRICS, 1).map((m) => m.key)
    expect(lvl1).toEqual(['t', 'x', 'y'])
    expect(lvl1).not.toContain('speed')

    const lvl5 = metricsForLevel(REALTIME_METRICS, 5).map((m) => m.key)
    expect(lvl5).toContain('speed') // velocity unlocked
    expect(lvl5).toContain('ke') // energy unlocked
  })

  it('realtime: heat and total-energy axes unlock with the energy scope (Lv5)', () => {
    const lvl4 = metricsForLevel(REALTIME_METRICS, 4).map((m) => m.key)
    const lvl5 = metricsForLevel(REALTIME_METRICS, 5).map((m) => m.key)
    for (const key of ['thermal', 'eTotal', 'ke', 'pe']) {
      expect(lvl4).not.toContain(key)
      expect(lvl5).toContain(key)
    }
  })

  it('realtime: momentum (incl. system momentum) unlocks with the velocity scope (Lv2)', () => {
    const lvl1 = metricsForLevel(REALTIME_METRICS, 1).map((m) => m.key)
    const lvl2 = metricsForLevel(REALTIME_METRICS, 2).map((m) => m.key)
    for (const key of ['px', 'py', 'pMag', 'sysPx', 'sysPy']) {
      expect(lvl1).not.toContain(key)
      expect(lvl2).toContain(key)
    }
  })

  it('results: speed axes (incl. initial velocity) need level 2 (velocity)', () => {
    const lvl1 = metricsForLevel(RESULT_METRICS, 1).map((m) => m.key)
    const lvl2 = metricsForLevel(RESULT_METRICS, 2).map((m) => m.key)
    for (const key of ['maxSpeed', 'initSpeed', 'initVx', 'initVy']) {
      expect(lvl1).not.toContain(key)
      expect(lvl2).toContain(key)
    }
  })

  it('resolveMetric falls back to an available metric when the key is locked', () => {
    // 'speed' is level 2; at level 1 it falls back to the first available ('t').
    expect(resolveMetric(REALTIME_METRICS, 'speed', 1).key).toBe('t')
    expect(resolveMetric(REALTIME_METRICS, 'speed', 2).key).toBe('speed')
  })
})

describe('result-metric gating by unlocked editables', () => {
  it('parameter axes need their editable; outcome axes do not', () => {
    const base: EditableKey[] = ['gravity', 'initialPosition']
    const keys = metricsFor(RESULT_METRICS, 2, base).map((m) => m.key)
    // outcome axes are available purely by observation level
    expect(keys).toEqual(expect.arrayContaining(['duration', 'dispX', 'maxSpeed']))
    // gravity unlocked → its axis appears; friction / initial speed do not
    expect(keys).toContain('gravityG')
    expect(keys).not.toContain('friction')
    expect(keys).not.toContain('initSpeed')

    const all = metricsFor(RESULT_METRICS, 2, ['gravity', 'friction', 'initialVelocity']).map(
      (m) => m.key,
    )
    expect(all).toEqual(expect.arrayContaining(['friction', 'initSpeed', 'initVx', 'initVy']))
  })

  it('initial-speed axes also require observation level 2', () => {
    const keys = metricsFor(RESULT_METRICS, 1, ['initialVelocity']).map((m) => m.key)
    expect(keys).not.toContain('initSpeed') // editable unlocked, but level 1 < 2
  })
})

describe('slope-angle result axis (per-object, stage-gated)', () => {
  const owned: EditableKey[] = ['slopeAngle']

  it('appears only on a stage that has an angle-adjustable slope', () => {
    const slopeStage = STAGES.find(stageHasAdjustableSlope)
    const plainStage = STAGES.find((s) => !stageHasAdjustableSlope(s))
    // The campaign should contain at least one of each for this to be meaningful.
    if (slopeStage) {
      const keys = metricsFor(RESULT_METRICS, 1, owned, slopeStage).map((m) => m.key)
      expect(keys).toContain('slopeAngle')
    }
    if (plainStage) {
      const keys = metricsFor(RESULT_METRICS, 1, owned, plainStage).map((m) => m.key)
      expect(keys).not.toContain('slopeAngle')
    }
  })

  it('is omitted when no stage is supplied (fail-closed)', () => {
    const keys = metricsFor(RESULT_METRICS, 1, owned).map((m) => m.key)
    expect(keys).not.toContain('slopeAngle')
  })
})

describe('initial-position result axes', () => {
  it('initX / initY require the initialPosition lever, available from level 1', () => {
    // Locked without the lever, even at high observation level.
    const locked = metricsFor(RESULT_METRICS, 5, ['gravity']).map((m) => m.key)
    expect(locked).not.toContain('initX')
    expect(locked).not.toContain('initY')
    // Unlocked with the lever, even at level 1.
    const unlocked = metricsFor(RESULT_METRICS, 1, ['initialPosition']).map((m) => m.key)
    expect(unlocked).toEqual(expect.arrayContaining(['initX', 'initY']))
  })

  it('reads the recorded start coordinates', () => {
    const t = trial({ initX: 3, initY: -2 })
    const ix = RESULT_METRICS.find((m) => m.key === 'initX')!
    const iy = RESULT_METRICS.find((m) => m.key === 'initY')!
    expect(ix.get(t)).toBe(3)
    expect(iy.get(t)).toBe(-2)
  })
})

describe('axis grouping', () => {
  it('every metric declares a non-empty group (so the dropdown can cluster them)', () => {
    for (const m of [...REALTIME_METRICS, ...RESULT_METRICS]) {
      expect(m.group, m.key).toBeTruthy()
    }
  })
})

describe('accumulatedTrials', () => {
  it('keeps this stage’s clean trials and drops dirty / other-stage ones', () => {
    const log = [
      trial({ id: 1, stageId: 1, dirty: false }),
      trial({ id: 2, stageId: 1, dirty: true }), // changed mid-run → excluded
      trial({ id: 3, stageId: 2, dirty: false }), // other stage → excluded
      trial({ id: 4, stageId: 1, dirty: false }),
    ]
    expect(accumulatedTrials(log, 1).map((t) => t.id)).toEqual([1, 4])
  })
})
