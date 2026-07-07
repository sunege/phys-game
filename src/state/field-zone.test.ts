import { beforeEach, describe, expect, it } from 'vitest'
import type { FieldZone } from '@/engine'
import type { StageData } from '@/stages'
import { useGame } from './store'
import { BFIELD_ABS_MAX, EFIELD_ABS_MAX, FIELD_FREQ_MAX, useProgress } from './progress'

/** A standalone stage with a charged ball and one rectangular field zone carrying
 *  an authored *diagonal* E (so direction-preservation is testable) plus a sine
 *  oscillation. Loaded in sandbox mode, so the `fieldZone` lever is unlocked and
 *  the zone is the default selection. */
function fieldStage(): StageData {
  return {
    id: 997,
    title: '場ゾーン',
    theme: '場',
    learningGoal: 'ねらい',
    objective: 'ゾーンの場を調整',
    observationLevel: 1,
    initialParams: { gravityG: 1, gravityEnabled: false, friction: 0 },
    camera: { center: { x: 0, y: 0 }, metersWide: 14 },
    balls: [{ id: 'ball', position: { x: -4, y: 0 }, radius: 0.3, charge: 1 }],
    statics: [
      { id: 'goal', type: 'goal', position: { x: 6, y: 0 }, half: { x: 1, y: 1 } },
      {
        id: 'zone',
        type: 'field',
        position: { x: 0, y: 0 },
        half: { x: 2, y: 2 },
        electricField: { x: 3, y: 4 }, // magnitude 5, unit direction (0.6, 0.8)
        oscillation: { waveform: 'sine', frequency: 1, phase: 0 },
      },
    ],
    extraGoals: [],
  }
}

/** Two field zones (zoneA carries E, zoneB carries B) to test that editing acts
 *  only on the selected zone. */
function twoZoneStage(): StageData {
  return {
    ...fieldStage(),
    id: 996,
    statics: [
      { id: 'zoneA', type: 'field', position: { x: -2, y: 0 }, half: { x: 1, y: 1 }, electricField: { x: 4, y: 0 } },
      { id: 'zoneB', type: 'field', position: { x: 2, y: 0 }, half: { x: 1, y: 1 }, magneticField: 1 },
    ],
  }
}

const zone = (id = 'zone') => useGame.getState().world.statics.find((s) => s.id === id) as FieldZone

describe('fieldZone lever — editing a clicked field zone', () => {
  beforeEach(() => {
    // The sandbox now mirrors earned progression (no god-mode), so grant the
    // levers before loading the scene. unlockAllDebug owns every editable.
    useProgress.getState().unlockAllDebug()
    useGame.getState().loadSharedStage(fieldStage())
  })

  it('unlocks the lever in sandbox and selects the first field zone by default', () => {
    expect(useGame.getState().editable.fieldZone).toBe(true)
    expect(useGame.getState().selectedFieldZoneId).toBe('zone')
    expect(useGame.getState().initialFieldZone.hasE).toBe(true)
    expect(useGame.getState().initialFieldZone.eMag).toBeCloseTo(5)
  })

  it('scales the electric magnitude along the authored direction (direction fixed)', () => {
    useGame.getState().setFieldZoneParam({ eMag: 10 })
    const e = zone().electricField!
    expect(Math.hypot(e.x, e.y)).toBeCloseTo(10)
    expect(e.x).toBeCloseTo(6) // 10 × 0.6
    expect(e.y).toBeCloseTo(8) // 10 × 0.8
    expect(useGame.getState().initialFieldZone.eMag).toBeCloseTo(10)
  })

  it('sets the (signed) magnetic field', () => {
    useGame.getState().setFieldZoneParam({ b: 2 })
    expect(zone().magneticField).toBeCloseTo(2)
    useGame.getState().setFieldZoneParam({ b: -1.5 })
    expect(zone().magneticField).toBeCloseTo(-1.5)
  })

  it('edits the oscillation: none removes it, a waveform rebuilds it', () => {
    useGame.getState().setFieldZoneParam({ waveform: 'none' })
    expect(zone().oscillation).toBeUndefined()
    useGame.getState().setFieldZoneParam({ waveform: 'square', frequency: 2, phase: Math.PI / 2 })
    expect(zone().oscillation).toMatchObject({ waveform: 'square', frequency: 2 })
    expect(zone().oscillation!.phase).toBeCloseTo(Math.PI / 2)
  })

  it('clamps each field to its fixed range', () => {
    useGame.getState().setFieldZoneParam({ eMag: 999 })
    const e = zone().electricField!
    expect(Math.hypot(e.x, e.y)).toBeCloseTo(EFIELD_ABS_MAX)
    useGame.getState().setFieldZoneParam({ b: 99 })
    expect(zone().magneticField).toBeCloseTo(BFIELD_ABS_MAX)
    useGame.getState().setFieldZoneParam({ b: -99 })
    expect(zone().magneticField).toBeCloseTo(-BFIELD_ABS_MAX)
    useGame.getState().setFieldZoneParam({ waveform: 'sine', frequency: 99 })
    expect(zone().oscillation!.frequency).toBeCloseTo(FIELD_FREQ_MAX)
  })

  it('does nothing while running (idle-only, like the spring/rope levers)', () => {
    useGame.getState().setFieldZoneParam({ b: 1 })
    useGame.getState().run()
    useGame.getState().setFieldZoneParam({ b: 3 })
    // The override (and the live world built from it) keep the idle-time value.
    expect(useGame.getState().fieldZoneOverrides.zone?.b).toBeCloseTo(1)
  })

  it('edits only the selected zone, and selection can switch zones', () => {
    useGame.getState().loadSharedStage(twoZoneStage())
    expect(useGame.getState().selectedFieldZoneId).toBe('zoneA')
    useGame.getState().setFieldZoneParam({ eMag: 8 })
    expect(Math.hypot(zone('zoneA').electricField!.x, zone('zoneA').electricField!.y)).toBeCloseTo(8)
    // zoneB untouched.
    expect(zone('zoneB').magneticField).toBeCloseTo(1)
    // Switch selection (what a click does) and edit zoneB.
    useGame.getState().setSelectedFieldZone('zoneB')
    expect(useGame.getState().initialFieldZone.b).toBeCloseTo(1)
    useGame.getState().setFieldZoneParam({ b: 2.5 })
    expect(zone('zoneB').magneticField).toBeCloseTo(2.5)
    // zoneA's earlier edit is preserved.
    expect(Math.hypot(zone('zoneA').electricField!.x, zone('zoneA').electricField!.y)).toBeCloseTo(8)
  })
})
