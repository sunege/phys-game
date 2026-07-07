import { describe, expect, it } from 'vitest'
import type { WorldParams } from '@/engine'
import type { Sample } from './metrics'
import { metricsFor } from './metrics'
import { SNAPSHOT_METRICS, snapshotsFor, type Snapshot } from './snapshot'

const params = (over: Partial<WorldParams> = {}): WorldParams => ({
  gravityG: 2,
  gravityEnabled: true,
  friction: 0,
  ...over,
})

const sample = (over: Partial<Sample> = {}): Sample => ({
  t: 1.5,
  x: 3,
  y: 4,
  vx: 5,
  vy: 0,
  speed: 5,
  px: 5,
  py: 0,
  pMag: 5,
  sysPx: 5,
  sysPy: 0,
  ax: 0,
  ay: -2,
  aMag: 2,
  gForce: 2,
  fForce: 0,
  ke: 12.5,
  pe: 8,
  elasticPE: 0,
  thermal: 0,
  ...over,
})

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  id: 1,
  stageId: 1,
  ballIndex: 0,
  sample: sample(),
  params: params(),
  initX: 0,
  initY: 0,
  initVx: 0,
  initVy: 0,
  mass: 1,
  ...over,
})

describe('SNAPSHOT_METRICS', () => {
  const find = (key: string) => SNAPSHOT_METRICS.find((m) => m.key === key)!

  it('exposes instantaneous (sample) axes that read from the captured sample', () => {
    const s = snap({ sample: sample({ speed: 7, t: 2.25, x: 9 }) })
    expect(find('speed').get(s)).toBe(7)
    expect(find('t').get(s)).toBe(2.25)
    expect(find('x').get(s)).toBe(9)
  })

  it('exposes input-parameter axes that read from the run params / start conditions', () => {
    const s = snap({ params: params({ gravityG: 3, friction: 0.4 }), initVx: 6, initVy: 8 })
    expect(find('gravityG').get(s)).toBe(3)
    expect(find('friction').get(s)).toBe(0.4)
    expect(find('initSpeed').get(s)).toBe(10) // hypot(6, 8)
  })

  it('gates axes by observation level like the realtime/result metrics', () => {
    const lvl1 = metricsFor(SNAPSHOT_METRICS, 1, []).map((m) => m.key)
    expect(lvl1).toContain('t')
    expect(lvl1).not.toContain('speed') // velocity scope is Lv2

    const lvl2 = metricsFor(SNAPSHOT_METRICS, 2, []).map((m) => m.key)
    expect(lvl2).toContain('speed')
  })

  it('gates input axes by the unlocked editable', () => {
    const noLevers = metricsFor(SNAPSHOT_METRICS, 5, []).map((m) => m.key)
    expect(noLevers).not.toContain('gravityG')
    const withGravity = metricsFor(SNAPSHOT_METRICS, 5, ['gravity']).map((m) => m.key)
    expect(withGravity).toContain('gravityG')
  })
})

describe('snapshotsFor', () => {
  it('keeps the given stage + ball and drops the rest', () => {
    const rows = [
      snap({ id: 1, stageId: 1, ballIndex: 0 }),
      snap({ id: 2, stageId: 1, ballIndex: 1 }), // other ball
      snap({ id: 3, stageId: 2, ballIndex: 0 }), // other stage
      snap({ id: 4, stageId: 1, ballIndex: 0 }),
    ]
    expect(snapshotsFor(rows, 1, 0).map((s) => s.id)).toEqual([1, 4])
  })
})
